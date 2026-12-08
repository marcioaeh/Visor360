import { mountNotes } from './index';
import type { ViewDirection } from './types';

interface AttachOptions {
  slot: HTMLElement;
  /** Video maestro del recorrido (el que marca el tiempo). */
  media: HTMLVideoElement;
  /** Video secundario: su nombre forma parte de la clave de almacenamiento. */
  other?: HTMLVideoElement;
  viewer?: { getView(): ViewDirection; setView(v: Partial<ViewDirection>): void };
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
export function attachNotes({ slot, media, other, viewer }: AttachOptions) {
  const visor = () => (window as unknown as { visor?: Record<string, any> }).visor ?? {};
  const host = document.createElement('div');
  host.className = 'notes-host';
  slot.appendChild(host);

  const keyFor = () => [nameOf(media), nameOf(other)].filter(Boolean).join('|') || 'default';
  const notes = mountNotes({
    container: host,
    media,
    storageKey: keyFor(),
    seek: (t) => {
      const sync = visor().sync;
      if (sync?.seek) sync.seek(t);
      else media.currentTime = t;
    },
    getView: viewer ? () => viewer.getView() : undefined,
    setView: viewer ? (v) => viewer.setView({ yaw: v.yaw, pitch: v.pitch }) : undefined,
    markersEl: visor().controlBar?.markersEl ?? null,
  });

  // Al cambiar de videos, cada recorrido carga sus propias notas.
  const rekey = () => notes.store.setKey(keyFor());
  media.addEventListener('loadedmetadata', rekey);
  other?.addEventListener('loadedmetadata', rekey);
  return notes;
}
