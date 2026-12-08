import { ControlBar } from './ControlBar';
import { SyncController, type SyncOptions } from './SyncController';

export { SyncController, ControlBar };
export type { SyncOptions, SyncState, MediaLike } from './SyncController';

declare global {
  interface Window {
    visor?: { sync?: SyncController; controlBar?: ControlBar; [k: string]: unknown };
  }
  interface WindowEventMap {
    'visor:offset': CustomEvent<{ seconds: number }>;
  }
}

/**
 * Conecta los dos videos a un control único y monta la barra en `barParent`.
 * El convencional es el maestro (reloj y audio); el 360 se corrige contra él.
 * Desfase: convencional.currentTime = video360.currentTime + offset.
 */
export function setupSync(
  video360: HTMLVideoElement,
  videoFlat: HTMLVideoElement,
  barParent: HTMLElement,
  options: SyncOptions = {},
): { sync: SyncController; controlBar: ControlBar; destroy: () => void } {
  // Los controles nativos competirían con el control único.
  for (const v of [video360, videoFlat]) {
    v.controls = false;
    v.autoplay = false;
    v.playsInline = true;
    v.preload = 'auto';
  }
  // El audio sale del convencional; el 360 va en silencio para no duplicar sonido.
  // La reproducción siempre arranca con un gesto del usuario (clic o espacio),
  // así que el navegador permite el sonido del convencional.
  video360.muted = true;
  videoFlat.muted = false;

  const sync = new SyncController(videoFlat, video360, options);
  const controlBar = new ControlBar(sync, barParent);

  const onOffset = (e: CustomEvent<{ seconds: number }>) => sync.setOffset(Number(e.detail?.seconds));
  window.addEventListener('visor:offset', onOffset);

  window.visor = { ...(window.visor ?? {}), sync, controlBar };

  return {
    sync,
    controlBar,
    destroy() {
      window.removeEventListener('visor:offset', onOffset);
      controlBar.destroy();
      sync.destroy();
    },
  };
}
