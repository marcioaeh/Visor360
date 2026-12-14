import { mountNotes } from './index';
import type { NotesHost, ViewDirection } from './types';
import type { TimelineAxis } from './NotesTimeline';

/** Lo que las notas usan del controlador de src/sync (window.visor.sync). */
interface SyncLike {
  seek(t: number): void;
  readonly duration: number;
  getOffset?(): number;
  on?(fn: () => void): () => void;
}

interface AttachOptions {
  slot: HTMLElement;
  /** Video maestro del recorrido (el que marca el tiempo). */
  media: HTMLVideoElement;
  /** Video secundario: su nombre forma parte de la clave de almacenamiento. */
  other?: HTMLVideoElement;
  /** Visor del video principal; en modo plano (`isFlat`) las notas no guardan dirección de vista. */
  viewer?: { getView(): ViewDirection; setView(v: Partial<ViewDirection>): void; readonly isFlat?: boolean };
  /** Dato extra por nota (kilometraje) y su título en el Word. */
  noteDetail?: NotesHost['noteDetail'];
  noteDetailLabel?: string;
  coordsAt?: NotesHost['coordsAt'];
  snapshot360?: NotesHost['snapshot360'];
  snapshotMap?: NotesHost['snapshotMap'];
  routeLines?: NotesHost['routeLines'];
  reportFiles?: NotesHost['reportFiles'];
  editDrawings?: NotesHost['editDrawings'];
  clearDrawings?: NotesHost['clearDrawings'];
}

function nameOf(v?: HTMLVideoElement): string {
  const src = v?.currentSrc || v?.src || '';
  if (!src) return '';
  // Para archivos locales (blob:) el nombre real lo debe fijar el cargador con data-name.
  if (src.startsWith('blob:')) return v?.dataset.name ?? 'local';
  return decodeURIComponent(src.split('?')[0].split('/').pop() ?? '');
}

/**
 * Conecta las notas a la página: panel en el aside, marcadores en la barra de controles si
 * existe (window.visor.controlBar.markersEl) o en una franja propia, y salto sincronizado
 * con window.visor.sync.seek si existe. Las notas se guardan por par de videos.
 */
export function attachNotes({ slot, media, other, viewer, noteDetail, noteDetailLabel, coordsAt, snapshot360, snapshotMap, routeLines, reportFiles, editDrawings, clearDrawings }: AttachOptions) {
  const visor = () => (window as unknown as { visor?: Record<string, any> }).visor ?? {};
  const host = document.createElement('div');
  host.className = 'notes-host';
  slot.appendChild(host);

  const sync = visor().sync as SyncLike | undefined;
  const markersEl: HTMLElement | null = visor().controlBar?.markersEl ?? null;
  // Las notas guardan el tiempo del 360; el control único trabaja en el tiempo del maestro
  // (convencional = 360 + desfase), así que se traduce al saltar y al pintar marcadores.
  const offset = () => sync?.getOffset?.() ?? 0;
  const markersAxis: TimelineAxis | undefined =
    sync && markersEl
      ? {
          toAxis: (t) => t + offset(),
          duration: () => sync.duration,
          subscribe: (cb) => {
            let last = '';
            // sync emite en cada cambio de estado; solo repintar si cambia desfase o duración.
            return sync.on?.(() => {
              const now = `${offset()}|${sync.duration}`;
              if (now !== last) {
                last = now;
                cb();
              }
            }) ?? (() => {});
          },
        }
      : undefined;

  const keyFor = () => [nameOf(media), nameOf(other)].filter(Boolean).join('|') || 'default';
  const notes = mountNotes({
    container: host,
    media,
    storageKey: keyFor(),
    seek: (t) => {
      if (sync) sync.seek(t + offset());
      else media.currentTime = t;
    },
    getView: viewer ? () => (viewer.isFlat ? undefined : viewer.getView()) : undefined,
    setView: viewer ? (v) => { if (!viewer.isFlat) viewer.setView({ yaw: v.yaw, pitch: v.pitch }); } : undefined,
    markersEl,
    markersAxis,
    noteDetail,
    noteDetailLabel,
    coordsAt,
    snapshot360,
    snapshotMap,
    routeLines,
    reportFiles,
    editDrawings,
    clearDrawings,
    exportDetails: () => {
      const out: string[] = [];
      if (nameOf(media)) out.push(`Video 360: ${nameOf(media)}`);
      // Sin video convencional (solo 360) no hay nombre ni desfase que contar.
      const solo = (sync as { isSolo?: boolean } | undefined)?.isSolo;
      if (!solo && nameOf(other)) out.push(`Video convencional: ${nameOf(other)}`);
      if (sync && !solo) out.push(`Desfase: ${offset().toFixed(3)} s (convencional = 360 + desfase)`);
      return out;
    },
  });

  // Al cambiar de videos, cada recorrido carga sus propias notas.
  const rekey = () => notes.store.setKey(keyFor());
  media.addEventListener('loadedmetadata', rekey);
  other?.addEventListener('loadedmetadata', rekey);
  return { ...notes, rekey };
}
