/**
 * SyncController: un único control (play, pausa, posición) para dos videos.
 *
 * - El video "maestro" (por defecto el convencional, que lleva el audio) marca
 *   el reloj. La barra de tiempo es la línea temporal del maestro.
 * - El "esclavo" (el 360) se corrige continuamente:
 *     · desfase pequeño  → ajusta playbackRate (corrección suave, sin saltos)
 *     · desfase grande   → salta (seek) a la posición correcta
 * - Si cualquiera de los dos se queda cargando (buffering), se pausan ambos y
 *   se reanudan juntos cuando los dos tienen datos.
 *
 * Convención de desfase (acordada con el hilo de carga de videos):
 *     maestro.currentTime = esclavo.currentTime + offset
 * Es decir, offset = cuánto va adelantado el convencional respecto al 360.
 * Si la posición del esclavo cae fuera de [0, duración], el esclavo se queda
 * quieto en el borde y el maestro sigue.
 */

export type SyncState = 'idle' | 'paused' | 'playing' | 'buffering' | 'ended';

/** Subconjunto de HTMLVideoElement que usamos (facilita los tests). */
export interface MediaLike extends EventTarget {
  currentTime: number;
  readonly duration: number;
  readonly paused: boolean;
  readonly seeking: boolean;
  readonly ended: boolean;
  readonly readyState: number;
  playbackRate: number;
  play(): Promise<void> | void;
  pause(): void;
}

export interface SyncOptions {
  /** Desfase por debajo del cual no se corrige nada (s). */
  toleranceSec?: number;
  /** Desfase a partir del cual se salta en vez de ajustar velocidad (s). */
  seekThresholdSec?: number;
  /** Máxima variación relativa de velocidad para la corrección suave (0.1 = ±10 %). */
  maxRateAdjust?: number;
  /** Ganancia proporcional: segundos de desfase → variación de velocidad. */
  rateGain?: number;
  /** Tiempo mínimo entre dos saltos correctivos (ms), evita bucles de seek. */
  seekCooldownMs?: number;
  /** Desfase inicial (s). */
  offsetSec?: number;
  /** Planificador del bucle; por defecto requestAnimationFrame. */
  schedule?: (cb: () => void) => number;
  cancel?: (id: number) => void;
  now?: () => number;
}

type Listener = (c: SyncController) => void;

const HAVE_FUTURE_DATA = 3;
const EPS = 0.001;

const MEDIA_EVENTS = [
  'waiting',
  'stalled',
  'canplay',
  'canplaythrough',
  'playing',
  'seeked',
  'seeking',
  'ended',
  'loadedmetadata',
  'durationchange',
  'emptied',
  'pause',
] as const;

export class SyncController {
  master: MediaLike | null = null;
  slave: MediaLike | null = null;

  private opts: Required<Omit<SyncOptions, 'offsetSec'>>;
  private offset: number;
  private wantsPlay = false;
  private _state: SyncState = 'idle';
  private loopId: number | null = null;
  private lastSeekAt = -Infinity;
  private baseRate = 1;
  private pendingSeek: number | null = null;
  private listeners = new Set<Listener>();
  private boundHandler = (e: Event) => this.onMediaEvent(e);
  private lastDrift = 0;
  /** Sin segundo video: un solo video marca el tiempo y el desfase no se aplica. */
  private solo = false;
  /** Histéresis: una vez corrigiendo, seguir hasta bajar a tolerance/4. */
  private correcting = false;

  constructor(master?: MediaLike, slave?: MediaLike, options: SyncOptions = {}) {
    this.opts = {
      toleranceSec: options.toleranceSec ?? 0.04,
      seekThresholdSec: options.seekThresholdSec ?? 0.5,
      maxRateAdjust: options.maxRateAdjust ?? 0.1,
      rateGain: options.rateGain ?? 1,
      seekCooldownMs: options.seekCooldownMs ?? 1000,
      schedule:
        options.schedule ??
        ((cb) => (typeof requestAnimationFrame !== 'undefined' ? requestAnimationFrame(cb) : (setTimeout(cb, 16) as unknown as number))),
      cancel:
        options.cancel ??
        ((id) => (typeof cancelAnimationFrame !== 'undefined' ? cancelAnimationFrame(id) : clearTimeout(id))),
      now: options.now ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now())),
    };
    this.offset = options.offsetSec ?? 0;
    if (master && slave) this.attach(master, slave);
  }

  // ───────────────────────── API pública ─────────────────────────

  attach(master: MediaLike, slave: MediaLike): void {
    this.detach();
    this.solo = false;
    this.master = master;
    this.slave = slave;
    for (const ev of MEDIA_EVENTS) {
      master.addEventListener(ev, this.boundHandler);
      slave.addEventListener(ev, this.boundHandler);
    }
    this.baseRate = master.playbackRate || 1;
    this.setState(this.wantsPlay ? 'buffering' : 'paused');
    this.alignSlave(true);
    this.startLoop();
  }

  /**
   * Un solo video (p. ej. solo el 360): él marca el tiempo y el desfase deja de aplicarse
   * (getOffset() devuelve 0 mientras tanto; el valor guardado vuelve con attach()).
   */
  attachSolo(media: MediaLike): void {
    this.attach(media, new NullMedia());
    this.solo = true;
    this.emit();
  }

  get isSolo(): boolean {
    return this.solo;
  }

  detach(): void {
    this.stopLoop();
    for (const m of [this.master, this.slave]) {
      if (!m) continue;
      for (const ev of MEDIA_EVENTS) m.removeEventListener(ev, this.boundHandler);
    }
    this.master = this.slave = null;
  }

  destroy(): void {
    this.detach();
    this.listeners.clear();
  }

  get state(): SyncState {
    return this._state;
  }

  get isPlaying(): boolean {
    return this.wantsPlay;
  }

  /** Posición en la línea temporal (la del maestro). */
  get currentTime(): number {
    if (this.pendingSeek !== null) return this.pendingSeek;
    return this.master?.currentTime ?? 0;
  }

  get duration(): number {
    const d = this.master?.duration;
    return d && Number.isFinite(d) ? d : 0;
  }

  /** Último desfase medido del esclavo respecto a su posición ideal (s). */
  get drift(): number {
    return this.lastDrift;
  }

  getOffset(): number {
    return this.solo ? 0 : this.offset;
  }

  setOffset(seconds: number): void {
    if (!Number.isFinite(seconds)) return;
    this.offset = seconds;
    this.alignSlave(true);
    this.emit();
  }

  setRate(rate: number): void {
    this.baseRate = rate;
    if (this.master) this.master.playbackRate = rate;
    if (this.slave) this.slave.playbackRate = rate;
  }

  play(): void {
    this.wantsPlay = true;
    if (this._state === 'ended' || (this.master && this.duration && this.master.currentTime >= this.duration - EPS)) {
      this.seek(0);
      return;
    }
    this.setState('buffering');
    this.tryResume();
  }

  pause(): void {
    this.wantsPlay = false;
    this.setState('paused');
    this.pauseBoth();
  }

  toggle(): void {
    if (this.wantsPlay) this.pause();
    else this.play();
  }

  /** Salta ambos videos a la posición t (línea temporal del maestro). */
  seek(t: number): void {
    const m = this.master;
    if (!m) return;
    const d = this.duration;
    const target = Math.max(0, d ? Math.min(t, d) : t);
    this.pendingSeek = target;
    this.setState(this.wantsPlay ? 'buffering' : 'paused');
    this.pauseBoth();
    m.currentTime = target;
    this.alignSlave(true);
    if (d && target >= d - EPS) {
      // Saltar al final = terminado (play() en un video terminado lo reinicia desde 0).
      this.wantsPlay = false;
      this.setState('ended');
      return;
    }
    // Si el navegador resolvió el seek al instante (datos en caché), reanudar ya.
    this.tryResume();
  }

  on(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Un paso del bucle de corrección. Público para tests. */
  tick(): void {
    const m = this.master;
    const s = this.slave;
    if (!m || !s) return;

    if (this.pendingSeek !== null && !m.seeking) this.pendingSeek = null;

    if (this._state === 'playing') {
      // ¿Alguno se quedó sin datos? (algunos navegadores no emiten 'waiting')
      if (!this.ready(m) || (this.slaveInRange() && !this.ready(s))) {
        this.enterBuffering();
      } else {
        this.correctDrift();
      }
    } else if (this._state === 'buffering') {
      this.tryResume();
    }
    this.emit();
  }

  // ───────────────────────── internos ─────────────────────────

  private slaveTarget(): number {
    return (this.pendingSeek ?? this.master!.currentTime) - this.offset;
  }

  private slaveDuration(): number {
    const d = this.slave?.duration;
    return d && Number.isFinite(d) ? d : Infinity;
  }

  private slaveInRange(): boolean {
    if (this.solo) return false;
    const t = this.slaveTarget();
    return t >= 0 && t < this.slaveDuration() - EPS;
  }

  private ready(v: MediaLike): boolean {
    return v.readyState >= HAVE_FUTURE_DATA && !v.seeking;
  }

  /** Coloca el esclavo en su posición ideal (con clamp a sus bordes). */
  private alignSlave(force: boolean): void {
    const m = this.master;
    const s = this.slave;
    if (!m || !s || this.solo) return;
    const sd = this.slaveDuration();
    const target = Math.min(Math.max(this.slaveTarget(), 0), Number.isFinite(sd) ? sd : Infinity);
    if (force || Math.abs(s.currentTime - target) > this.opts.toleranceSec) {
      s.currentTime = target;
      this.lastSeekAt = this.opts.now();
    }
    s.playbackRate = this.baseRate;
  }

  private correctDrift(): void {
    const m = this.master!;
    const s = this.slave!;

    // Esclavo fuera de rango: quieto en el borde, esperando.
    if (!this.slaveInRange()) {
      if (!s.paused) s.pause();
      this.alignSlave(false);
      this.lastDrift = 0;
      return;
    }
    if (s.paused && !m.paused) {
      this.alignSlave(true);
      this.safePlay(s, false);
      return;
    }

    const drift = s.currentTime - this.slaveTarget(); // >0: esclavo adelantado
    this.lastDrift = drift;
    const abs = Math.abs(drift);

    if (abs >= this.opts.seekThresholdSec) {
      if (this.opts.now() - this.lastSeekAt < this.opts.seekCooldownMs) return;
      // Salto: pausamos ambos para que el maestro no avance mientras el esclavo
      // busca, y reanudamos juntos cuando el esclavo tenga datos.
      this.setState('buffering');
      this.pauseBoth();
      this.alignSlave(true);
      return;
    }

    const stopAt = this.correcting ? this.opts.toleranceSec / 4 : this.opts.toleranceSec;
    if (abs <= stopAt) {
      this.correcting = false;
      s.playbackRate = this.baseRate;
      return;
    }
    this.correcting = true;

    const adj = Math.max(-this.opts.maxRateAdjust, Math.min(this.opts.maxRateAdjust, drift * this.opts.rateGain));
    s.playbackRate = this.baseRate * (1 - adj);
  }

  private enterBuffering(): void {
    this.setState('buffering');
    this.pauseBoth();
  }

  private tryResume(): void {
    const m = this.master;
    const s = this.slave;
    if (!m || !s || !this.wantsPlay) return;
    const slaveNeeded = this.slaveInRange();
    if (!this.ready(m) || (slaveNeeded && !this.ready(s))) return;
    this.pendingSeek = null;
    // Re-alinear justo antes de arrancar, con ambos parados.
    if (slaveNeeded) this.alignSlave(false);
    if (slaveNeeded && !this.ready(s)) return; // el re-alineado disparó un seek
    this.setState('playing');
    this.safePlay(m, true);
    if (slaveNeeded) this.safePlay(s, false);
  }

  private safePlay(v: MediaLike, isMaster: boolean): void {
    const p = v.play();
    if (p && typeof (p as Promise<void>).catch === 'function') {
      (p as Promise<void>).catch((err: unknown) => {
        if (isMaster) this.onPlayRejected(err);
      });
    }
  }

  private onPlayRejected(err: unknown): void {
    // Política de autoplay u otro error: volver a pausa sin dejar uno solo andando.
    if ((err as { name?: string })?.name === 'AbortError') return; // pausa/seek posterior, normal
    this.wantsPlay = false;
    this.setState('paused');
    this.pauseBoth();
    console.warn('[sync] play() rechazado:', err);
  }

  /** Pausa ambos. Llamar SIEMPRE después de cambiar el estado fuera de 'playing',
   *  así un evento 'pause' con estado 'playing' significa una pausa ajena. */
  private pauseBoth(): void {
    this.master?.pause();
    this.slave?.pause();
  }

  private onMediaEvent(e: Event): void {
    const m = this.master;
    const s = this.slave;
    if (!m || !s) return;
    const fromMaster = e.target === m;

    switch (e.type) {
      case 'waiting':
      case 'stalled':
        if (this._state === 'playing' && (fromMaster || this.slaveInRange())) {
          const v = fromMaster ? m : s;
          if (!this.ready(v)) this.enterBuffering();
        }
        break;
      case 'seeking':
        // Un seek del maestro hecho desde fuera (master.currentTime = t) arrastra al esclavo.
        if (fromMaster && this.pendingSeek === null) this.alignSlave(false);
        if (this._state === 'playing' && (fromMaster || this.slaveInRange())) this.enterBuffering();
        break;
      case 'canplay':
      case 'canplaythrough':
      case 'seeked':
      case 'playing':
        if (this._state === 'buffering') this.tryResume();
        break;
      case 'ended':
        if (fromMaster) {
          this.wantsPlay = false;
          this.setState('ended');
          this.pauseBoth();
        }
        break;
      case 'loadedmetadata':
      case 'durationchange':
      case 'emptied':
        // Cambio de fuente (p. ej. el cargador de videos): resincronizar.
        if (e.type === 'loadedmetadata') this.alignSlave(true);
        if (this._state === 'playing') this.enterBuffering();
        break;
      case 'pause':
        // Pausa ajena del maestro (p. ej. tecla multimedia del sistema): pausar ambos.
        if (fromMaster && this._state === 'playing' && !m.ended && !m.seeking) this.pause();
        break;
    }
    this.emit();
  }

  private setState(s: SyncState): void {
    if (this._state === s) return;
    this._state = s;
    if (s !== 'playing' && this.slave) {
      this.slave.playbackRate = this.baseRate;
      this.correcting = false;
    }
    this.emit();
  }

  private emit(): void {
    for (const fn of this.listeners) fn(this);
  }

  private startLoop(): void {
    this.stopLoop();
    const step = () => {
      this.tick();
      this.loopId = this.opts.schedule(step);
    };
    this.loopId = this.opts.schedule(step);
  }

  private stopLoop(): void {
    if (this.loopId !== null) this.opts.cancel(this.loopId);
    this.loopId = null;
  }
}

/** Video vacío que ocupa el lugar del esclavo en modo de un solo video. */
class NullMedia extends EventTarget implements MediaLike {
  currentTime = 0;
  readonly duration = NaN;
  readonly paused = true;
  readonly seeking = false;
  readonly ended = false;
  readonly readyState = 4;
  playbackRate = 1;
  play(): void {}
  pause(): void {}
}
