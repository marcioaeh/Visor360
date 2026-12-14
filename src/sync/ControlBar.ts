import { MAX_RATE, MIN_RATE, type SyncController } from './SyncController';
import './controlBar.css';

const fmt = (t: number): string => {
  if (!Number.isFinite(t) || t < 0) t = 0;
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = Math.floor(t % 60);
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return (h ? `${h}:` : '') + `${mm}:${String(s).padStart(2, '0')}`;
};

/** Velocidades del selector. */
export const RATES = [0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 8];

/** Salto de los botones ⟲ / ⟳ (s). */
const JUMP = 10;

/**
 * Barra de control única: saltos, reversa, play/pausa, cuadro a cuadro, barra de tiempo
 * (con arrastre), tiempo actual / total, bucle A-B, velocidad e indicador de carga.
 * Atajos (si el foco no está en un campo de texto):
 *   espacio = play/pausa · R = reversa · ← / → = ±5 s (Mayús: ±30 s)
 *   , / . = cuadro anterior / siguiente · < / > (o - / +) = más lenta / más rápida
 *   0 = velocidad normal · B = bucle A-B (marca A, marca B, quita)
 */
export class ControlBar {
  readonly el: HTMLDivElement;
  /** Capa sobre la pista para marcadores externos (p. ej. notas). */
  readonly markersEl: HTMLDivElement;
  readonly trackEl: HTMLDivElement;
  private playBtn: HTMLButtonElement;
  private range: HTMLInputElement;
  private timeEl: HTMLSpanElement;
  private statusEl: HTMLSpanElement;
  private reverseBtn: HTMLButtonElement;
  private abBtn: HTMLButtonElement;
  private rateSel: HTMLSelectElement;
  private loopEl: HTMLDivElement;
  /** Punto A marcado, esperando el B. */
  private pendingA: number | null = null;
  private scrubbing = false;
  private off: () => void;
  private onKey = (e: KeyboardEvent) => this.handleKey(e);

  constructor(private sync: SyncController, parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'sync-bar';
    this.el.innerHTML = `
      <div class="sync-group">
        <button class="sync-btn sync-back" type="button" title="Retroceder ${JUMP} s (Mayús + ←: 30 s)" aria-label="Retroceder ${JUMP} segundos">⟲${JUMP}</button>
        <button class="sync-btn sync-frame-prev" type="button" title="Cuadro anterior (tecla ,)" aria-label="Cuadro anterior">❘◀</button>
        <button class="sync-btn sync-reverse" type="button" title="Reproducir hacia atrás (R)" aria-label="Reproducir hacia atrás">◀</button>
        <button class="sync-play" type="button" aria-label="Reproducir" title="Reproducir / pausar (espacio)">▶</button>
        <button class="sync-btn sync-frame-next" type="button" title="Cuadro siguiente (tecla .)" aria-label="Cuadro siguiente">▶❘</button>
        <button class="sync-btn sync-fwd" type="button" title="Avanzar ${JUMP} s (Mayús + →: 30 s)" aria-label="Avanzar ${JUMP} segundos">${JUMP}⟳</button>
      </div>
      <div class="sync-track">
        <input class="sync-range" type="range" min="0" max="0" step="0.01" value="0" aria-label="Posición" />
        <div class="sync-loop" hidden></div>
        <div class="sync-markers"></div>
      </div>
      <span class="sync-time">0:00 / 0:00</span>
      <div class="sync-group">
        <button class="sync-btn sync-ab" type="button" title="Bucle A-B: marca el inicio (A), luego el final (B); otro clic lo quita (tecla B)" aria-label="Bucle A-B">A-B</button>
        <select class="sync-rate" title="Velocidad (teclas &lt; y &gt;; 0 = normal)" aria-label="Velocidad">
          ${RATES.map((r) => `<option value="${r}"${r === 1 ? ' selected' : ''}>${String(r).replace('.', ',')}×</option>`).join('')}
        </select>
      </div>
      <span class="sync-status" aria-live="polite"></span>
    `;
    this.playBtn = this.el.querySelector('.sync-play')!;
    this.trackEl = this.el.querySelector('.sync-track')!;
    this.range = this.el.querySelector('.sync-range')!;
    this.markersEl = this.el.querySelector('.sync-markers')!;
    this.timeEl = this.el.querySelector('.sync-time')!;
    this.statusEl = this.el.querySelector('.sync-status')!;
    this.reverseBtn = this.el.querySelector('.sync-reverse')!;
    this.abBtn = this.el.querySelector('.sync-ab')!;
    this.rateSel = this.el.querySelector('.sync-rate')!;
    this.loopEl = this.el.querySelector('.sync-loop')!;

    this.playBtn.addEventListener('click', () => sync.toggle());
    this.reverseBtn.addEventListener('click', () => sync.toggleReverse());
    const on = (sel: string, fn: () => void) => this.el.querySelector(sel)!.addEventListener('click', fn);
    on('.sync-back', () => this.jump(-JUMP));
    on('.sync-fwd', () => this.jump(JUMP));
    on('.sync-frame-prev', () => sync.stepFrames(-1));
    on('.sync-frame-next', () => sync.stepFrames(1));
    this.abBtn.addEventListener('click', () => this.cycleLoop());
    this.rateSel.addEventListener('change', () => {
      sync.setRate(Number(this.rateSel.value));
      // Devolver el foco para que espacio y flechas sigan controlando el video.
      this.rateSel.blur();
    });
    this.range.addEventListener('input', () => {
      this.scrubbing = true;
      this.renderTime(Number(this.range.value));
    });
    this.range.addEventListener('change', () => {
      this.scrubbing = false;
      sync.seek(Number(this.range.value));
    });
    window.addEventListener('keydown', this.onKey);

    parent.appendChild(this.el);
    this.off = sync.on(() => this.render());
    this.render();
  }

  destroy(): void {
    this.off();
    window.removeEventListener('keydown', this.onKey);
    this.el.remove();
  }

  /** Velocidad anterior (-1) o siguiente (+1) de la lista. */
  stepRate(dir: 1 | -1): void {
    const r = this.sync.rate;
    const next = dir > 0 ? RATES.find((x) => x > r + 1e-6) : [...RATES].reverse().find((x) => x < r - 1e-6);
    if (next !== undefined) this.sync.setRate(Math.min(MAX_RATE, Math.max(MIN_RATE, next)));
  }

  /** Bucle A-B: primer uso marca A, el segundo marca B y lo activa, el tercero lo quita. */
  cycleLoop(): void {
    const t = this.sync.currentTime;
    if (this.sync.getLoop()) {
      this.sync.setLoop(null);
      this.pendingA = null;
    } else if (this.pendingA === null) {
      this.pendingA = t;
    } else {
      const a = this.pendingA;
      this.pendingA = null;
      this.sync.setLoop(a, t);
    }
    this.render();
  }

  private jump(sec: number): void {
    this.sync.seek(this.sync.currentTime + sec);
  }

  private handleKey(e: KeyboardEvent): void {
    const t = e.target as HTMLElement | null;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) && t !== this.range) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    let handled = true;
    if (e.code === 'Space') {
      this.sync.toggle();
    } else if (e.code === 'ArrowRight' || e.code === 'ArrowLeft') {
      const step = e.shiftKey ? 30 : 5;
      this.jump(e.code === 'ArrowRight' ? step : -step);
    } else if (e.key === 'r' || e.key === 'R') {
      this.sync.toggleReverse();
    } else if (e.key === ',') {
      this.sync.stepFrames(-1);
    } else if (e.key === '.') {
      this.sync.stepFrames(1);
    } else if (e.key === '<' || e.key === '-') {
      this.stepRate(-1);
    } else if (e.key === '>' || e.key === '+') {
      this.stepRate(1);
    } else if (e.key === '0') {
      this.sync.setRate(1);
    } else if (e.key === 'b' || e.key === 'B') {
      this.cycleLoop();
    } else {
      handled = false;
    }
    if (handled) e.preventDefault();
  }

  private render(): void {
    const { state, isPlaying, isReversing, duration, rate } = this.sync;
    const forward = isPlaying && !isReversing;
    this.playBtn.textContent = forward ? '❚❚' : '▶';
    this.playBtn.setAttribute('aria-label', forward ? 'Pausar' : 'Reproducir');
    this.reverseBtn.textContent = isReversing ? '❚❚' : '◀';
    this.reverseBtn.classList.toggle('is-active', isReversing);
    this.reverseBtn.setAttribute('aria-label', isReversing ? 'Pausar la reversa' : 'Reproducir hacia atrás');
    this.el.dataset.reverse = String(isReversing);

    // Velocidad: si no está en la lista (p. ej. puesta desde fuera), añadirla.
    const rv = String(rate);
    if (this.rateSel.value !== rv) {
      if (![...this.rateSel.options].some((o) => o.value === rv)) {
        const o = new Option(`${rv.replace('.', ',')}×`, rv);
        this.rateSel.add(o);
      }
      this.rateSel.value = rv;
    }
    this.rateSel.classList.toggle('is-changed', rate !== 1);

    // Bucle A-B.
    const loop = this.sync.getLoop();
    this.abBtn.classList.toggle('is-active', !!loop);
    this.abBtn.classList.toggle('is-pending', this.pendingA !== null);
    this.abBtn.textContent = loop ? 'A-B ✕' : this.pendingA !== null ? `A ${fmt(this.pendingA)} → B` : 'A-B';
    this.abBtn.setAttribute('aria-pressed', String(!!loop));
    const band = loop ?? (this.pendingA !== null ? { a: this.pendingA, b: this.pendingA } : null);
    this.loopEl.hidden = !band || !duration;
    if (band && duration) {
      this.loopEl.style.left = `${(band.a / duration) * 100}%`;
      this.loopEl.style.width = loop ? `${((band.b - band.a) / duration) * 100}%` : '2px';
    }

    this.range.max = String(duration || 0);
    this.range.disabled = !duration;
    this.el.dataset.state = state;
    this.statusEl.textContent = state === 'buffering' ? 'Cargando…' : '';
    if (!this.scrubbing) {
      const t = this.sync.currentTime;
      this.range.value = String(t);
      this.renderTime(t);
    }
  }

  private renderTime(t: number): void {
    const d = this.sync.duration;
    this.timeEl.textContent = `${fmt(t)} / ${fmt(d)}`;
    const pct = d ? (t / d) * 100 : 0;
    this.range.style.setProperty('--progress', `${pct}%`);
  }
}
