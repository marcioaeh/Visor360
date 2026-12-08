import './notes.css';
import { NotesStore } from './NotesStore';
import { NotesPanel } from './NotesPanel';
import { NotesTimeline, type TimelineAxis } from './NotesTimeline';
import { NotesFileLink } from './NotesFile';
import type { Note, NotesHost } from './types';

export { NotesStore, NotesPanel, NotesTimeline, NotesFileLink };
export type { Note, NotesHost, ViewDirection } from './types';
export type { TimelineAxis } from './NotesTimeline';
export { formatTime, parseTime, toMarkdown } from './format';

export interface MountNotesOptions extends NotesHost {
  /** Dónde va el panel (lista + resumen). */
  container: HTMLElement;
  /** Dónde va la franja de marcadores si no hay markersEl. Por defecto, encima del panel. */
  stripContainer?: HTMLElement;
  /** Identifica el recorrido para guardar sus notas aparte (p. ej. nombres de los videos). */
  storageKey?: string;
  /** Eje de la barra de marcadores (por defecto, el tiempo y la duración de media). */
  markersAxis?: TimelineAxis;
}

/**
 * Monta notas sobre la app: panel con "Línea de tiempo" y "Resumen" + marcadores en la barra.
 * Devuelve el store (para cambiar de recorrido con store.setKey) y destroy().
 */
export function mountNotes(opts: MountNotesOptions) {
  const store = new NotesStore(opts.storageKey ?? 'default');
  const jump = (n: Note) => {
    if (opts.seek) opts.seek(n.time);
    else opts.media.currentTime = n.time;
    if (n.view && opts.setView) opts.setView(n.view);
  };
  const file = new NotesFileLink(store);
  const panel = new NotesPanel(store, opts, jump, file);
  const timeline = new NotesTimeline(store, opts.media, jump, opts.markersEl, opts.markersAxis);
  if (!opts.markersEl) (opts.stripContainer ?? opts.container).appendChild(timeline.el);
  opts.container.appendChild(panel.el);
  return {
    store,
    file,
    panel,
    timeline,
    destroy() {
      panel.destroy();
      timeline.destroy();
    },
  };
}
