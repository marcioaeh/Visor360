import './notes.css';
import { NotesStore } from './NotesStore';
import { NotesPanel } from './NotesPanel';
import { NotesTimeline } from './NotesTimeline';
import type { Note, NotesHost } from './types';

export { NotesStore, NotesPanel, NotesTimeline };
export type { Note, NotesHost, ViewDirection } from './types';
export { formatTime, parseTime, toMarkdown } from './format';

export interface MountNotesOptions extends NotesHost {
  /** Dónde va el panel (lista + resumen). */
  container: HTMLElement;
  /** Dónde va la franja de marcadores si no hay markersEl. Por defecto, encima del panel. */
  stripContainer?: HTMLElement;
  /** Identifica el recorrido para guardar sus notas aparte (p. ej. nombres de los videos). */
  storageKey?: string;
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
  const panel = new NotesPanel(store, opts, jump);
  const timeline = new NotesTimeline(store, opts.media, jump, opts.markersEl);
  if (!opts.markersEl) (opts.stripContainer ?? opts.container).appendChild(timeline.el);
  opts.container.appendChild(panel.el);
  return {
    store,
    panel,
    timeline,
    destroy() {
      panel.destroy();
      timeline.destroy();
    },
  };
}
