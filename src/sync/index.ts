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
): {
  sync: SyncController;
  controlBar: ControlBar;
  /** Con o sin video convencional. Sin él, el 360 marca el tiempo y lleva el audio. */
  setFlatVideo: (present: boolean) => void;
  destroy: () => void;
} {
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

  // Duración de un cuadro para el avance cuadro a cuadro, medida del video que marca el tiempo.
  for (const v of [video360, videoFlat]) {
    watchFrameRate(v, (sec) => {
      if (sync.master === v) sync.frameDuration = sec;
    });
  }

  const setFlatVideo = (present: boolean) => {
    if (present === !sync.isSolo) return;
    sync.pause();
    if (present) {
      video360.muted = true;
      videoFlat.muted = false;
      sync.attach(videoFlat, video360);
    } else {
      videoFlat.pause();
      video360.muted = false;
      sync.attachSolo(video360);
    }
  };

  return {
    sync,
    controlBar,
    setFlatVideo,
    destroy() {
      window.removeEventListener('visor:offset', onOffset);
      controlBar.destroy();
      sync.destroy();
    },
  };
}

type FrameMeta = { mediaTime: number; presentedFrames: number };
type RVFCVideo = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: (now: number, meta: FrameMeta) => void) => number;
};

/**
 * Mide los cuadros por segundo de un video mientras se reproduce (requestVideoFrameCallback:
 * diferencia de mediaTime entre dos cuadros seguidos) y avisa con la duración de un cuadro.
 * Se reinicia al cambiar de fuente. Sin soporte del navegador se queda en 1/30 s.
 */
function watchFrameRate(video: HTMLVideoElement, onFrame: (sec: number) => void): void {
  const v = video as RVFCVideo;
  if (typeof v.requestVideoFrameCallback !== 'function') return;
  const COMMON = [24000 / 1001, 24, 25, 30000 / 1001, 30, 50, 60000 / 1001, 60, 120];
  let last: FrameMeta | null = null;
  let samples: number[] = [];
  const reset = () => {
    last = null;
    samples = [];
  };
  video.addEventListener('emptied', reset);
  video.addEventListener('seeked', () => (last = null));
  const cb = (_now: number, meta: FrameMeta) => {
    // Solo a velocidad normal o menor: más rápido, el navegador se salta cuadros.
    if (last && meta.presentedFrames - last.presentedFrames === 1 && video.playbackRate <= 1.05) {
      const d = meta.mediaTime - last.mediaTime;
      if (d > 0.004 && d < 0.2) {
        samples.push(d);
        if (samples.length > 15) samples.shift();
        if (samples.length >= 5) {
          const med = [...samples].sort((a, b) => a - b)[samples.length >> 1];
          // Ajustar a la tasa habitual más cercana (25, 29,97, 30, 60…) si coincide.
          const fps = 1 / med;
          const near = COMMON.find((f) => Math.abs(f - fps) / f < 0.03);
          onFrame(1 / (near ?? fps));
        }
      }
    }
    last = meta;
    v.requestVideoFrameCallback!(cb);
  };
  v.requestVideoFrameCallback(cb);
}
