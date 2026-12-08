import type { SyncController } from './SyncController';
import './controlBar.css';

const fmt = (t: number): string => {
  if (!Number.isFinite(t) || t < 0) t = 0;
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = Math.floor(t % 60);
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return (h ? `${h}:` : '') + `${mm}:${String(s).padStart(2, '0')}`;
};

/**
 * Barra de control única: play/pausa, barra de tiempo (con arrastre),
 * tiempo actual / total e indicador de carga.
 * Atajos: espacio = play/pausa, ← / → = ±5 s (si el foco no está en un input de texto).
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
  private scrubbing = false;
  private off: () => void;
  private onKey = (e: KeyboardEvent) => this.handleKey(e);

  constructor(private sync: SyncController, parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'sync-bar';
    this.el.innerHTML = `
      <button class="sync-play" type="button" aria-label="Reproducir">▶</button>
      <div class="sync-track">
        <input class="sync-range" type="range" min="0" max="0" step="0.01" value="0" aria-label="Posición" />
        <div class="sync-markers"></div>
      </div>
      <span class="sync-time">0:00 / 0:00</span>
      <span class="sync-status" aria-live="polite"></span>
    `;
    this.playBtn = this.el.querySelector('.sync-play')!;
    this.trackEl = this.el.querySelector('.sync-track')!;
    this.range = this.el.querySelector('.sync-range')!;
    this.markersEl = this.el.querySelector('.sync-markers')!;
    this.timeEl = this.el.querySelector('.sync-time')!;
    this.statusEl = this.el.querySelector('.sync-status')!;

    this.playBtn.addEventListener('click', () => sync.toggle());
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

  private handleKey(e: KeyboardEvent): void {
    const t = e.target as HTMLElement | null;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) && t !== this.range) return;
    if (e.code === 'Space') {
      e.preventDefault();
      this.sync.toggle();
    } else if (e.code === 'ArrowRight' || e.code === 'ArrowLeft') {
      e.preventDefault();
      this.sync.seek(this.sync.currentTime + (e.code === 'ArrowRight' ? 5 : -5));
    }
  }

  private render(): void {
    const { state, isPlaying, duration } = this.sync;
    this.playBtn.textContent = isPlaying ? '❚❚' : '▶';
    this.playBtn.setAttribute('aria-label', isPlaying ? 'Pausar' : 'Reproducir');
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
