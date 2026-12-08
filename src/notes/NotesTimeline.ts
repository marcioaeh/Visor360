import type { NotesStore } from './NotesStore';
import type { Note } from './types';
import { firstLine, formatTime } from './format';
import { noteColor } from './colors';

/**
 * Eje de la barra donde se pintan los marcadores. Las notas guardan el tiempo del video 360,
 * pero la barra del control único usa la línea temporal del maestro (convencional), que va
 * desplazada por el desfase: maestro = 360 + offset.
 */
export interface TimelineAxis {
  /** Convierte un tiempo del 360 (el de la nota) a la posición en la barra, en segundos. */
  toAxis(t: number): number;
  /** Duración total de la barra, en segundos. */
  duration(): number;
  /** Avisa cuando cambian el desfase o la duración. Devuelve la función para darse de baja. */
  subscribe?(cb: () => void): () => void;
}

/**
 * Marcadores de notas sobre una barra de tiempo. Si la app da una capa sobre la barra de
 * progreso (markersEl) los pinta ahí; si no, crea una franja propia con indicador de posición.
 */
export class NotesTimeline {
  readonly el: HTMLElement;
  private layer: HTMLElement;
  private playhead: HTMLElement | null = null;
  private unsub: () => void;
  private unsubAxis: () => void = () => {};
  private axis: TimelineAxis;

  constructor(
    private store: NotesStore,
    private media: HTMLMediaElement,
    private jump: (note: Note) => void,
    markersEl?: HTMLElement | null,
    axis?: TimelineAxis,
  ) {
    this.axis = axis ?? { toAxis: (t) => t, duration: () => this.media.duration };
    if (markersEl) {
      this.el = markersEl;
      this.layer = document.createElement('div');
      this.layer.className = 'notes-markers notes-markers--overlay';
      markersEl.appendChild(this.layer);
    } else {
      this.el = document.createElement('div');
      this.el.className = 'notes-strip';
      this.el.title = 'Clic para ir a ese momento';
      this.layer = document.createElement('div');
      this.layer.className = 'notes-markers';
      this.playhead = document.createElement('div');
      this.playhead.className = 'notes-strip__playhead';
      this.el.append(this.layer, this.playhead);
      this.el.addEventListener('click', (e) => {
        if ((e.target as HTMLElement).closest('.notes-marker')) return;
        const d = this.media.duration;
        if (!Number.isFinite(d) || d <= 0) return;
        const r = this.el.getBoundingClientRect();
        const t = ((e.clientX - r.left) / r.width) * d;
        this.jump({ id: '', time: t, text: '', createdAt: '', updatedAt: '' });
      });
    }
    this.unsub = store.subscribe(() => this.render());
    if (this.axis.subscribe) this.unsubAxis = this.axis.subscribe(this.render);
    media.addEventListener('loadedmetadata', this.render);
    media.addEventListener('durationchange', this.render);
    media.addEventListener('timeupdate', this.tick);
  }

  private render = (): void => {
    const d = this.axis.duration();
    this.layer.replaceChildren();
    if (!Number.isFinite(d) || d <= 0) return;
    for (const n of this.store.visible()) {
      const m = document.createElement('button');
      m.type = 'button';
      m.className = 'notes-marker';
      m.style.background = noteColor(n);
      const pos = this.axis.toAxis(n.time);
      m.style.left = `${Math.max(0, Math.min(100, (pos / d) * 100))}%`;
      if (pos < 0 || pos > d) m.classList.add('is-outside');
      m.title = `${formatTime(n.time)} · ${firstLine(n.text, 60)}`;
      m.dataset.id = n.id;
      m.addEventListener('click', (e) => {
        e.stopPropagation();
        this.jump(n);
      });
      this.layer.appendChild(m);
    }
    this.tick();
  };

  private tick = (): void => {
    const d = this.media.duration;
    if (this.playhead && Number.isFinite(d) && d > 0) {
      this.playhead.style.left = `${(this.media.currentTime / d) * 100}%`;
    }
    const active = this.store.activeAt(this.media.currentTime)?.id;
    for (const m of this.layer.querySelectorAll<HTMLElement>('.notes-marker')) {
      m.classList.toggle('is-active', m.dataset.id === active);
    }
  };

  destroy(): void {
    this.unsub();
    this.unsubAxis();
    this.media.removeEventListener('loadedmetadata', this.render);
    this.media.removeEventListener('durationchange', this.render);
    this.media.removeEventListener('timeupdate', this.tick);
    this.layer.remove();
    if (this.playhead) this.el.remove();
  }
}
