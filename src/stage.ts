import APP_ICON_RAW from './assets/icon.svg?raw';
/** Ícono de la app (también es el favicon), en línea para que funcione desde file://. */
const APP_ICON = APP_ICON_RAW.replace('<svg ', '<svg class="app-icon" aria-hidden="true" ');
/**
 * Estructura de la página y punto de acceso compartido.
 *
 * Otros módulos (sincronización, carga de videos) usan `getStage()` para
 * obtener los dos elementos <video> y los contenedores donde montar su UI.
 * Los videos se crean sin `controls` ni `autoplay`, con `muted` y `playsinline`:
 * la reproducción la controla la app, no el navegador.
 */
export interface Stage {
  /** Video principal: equirectangular (360) o normal (plano); alimenta la textura del visor. No se muestra directamente. */
  video360: HTMLVideoElement;
  /** Video convencional, visible en su panel. */
  videoFlat: HTMLVideoElement;
  /** Panel donde se dibuja el visor 360 (canvas de Three.js). */
  pane360: HTMLElement;
  /** Panel del video convencional. */
  paneFlat: HTMLElement;
  /** Contenedor para el panel de carga de videos. */
  sourcesSlot: HTMLElement;
  /** Contenedor para la barra de controles (play/pausa/posición). */
  controlsSlot: HTMLElement;
  /** Contenedor del panel de notas (arriba a la derecha). */
  notesSlot: HTMLElement;
  /** Panel del mapa de la ruta GPX (abajo a la derecha; oculto si no hay ruta). */
  paneMap: HTMLElement;
}

/** La versión de un solo .html no lleva videos de ejemplo: se eligen al abrir. */
export const HAS_SAMPLES = import.meta.env.MODE !== 'single';
export const SAMPLE_360_URL = `${import.meta.env.BASE_URL}media/ejemplo-360.mp4`;
export const SAMPLE_FLAT_URL = `${import.meta.env.BASE_URL}media/ejemplo-normal.mp4`;

let stage: Stage | null = null;

function createVideo(src: string, label: string): HTMLVideoElement {
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.setAttribute('playsinline', '');
  v.setAttribute('webkit-playsinline', '');
  v.preload = 'auto';
  v.loop = false;
  v.setAttribute('aria-label', label);
  if (src) v.src = src;
  return v;
}

export function createStage(root: HTMLElement): Stage {
  root.innerHTML = `
    <header class="topbar">
      <h1>${APP_ICON}Visor 360</h1>
      <div class="slot" id="sources-slot"></div>
    </header>
    <main class="layout">
      <section class="pane pane-360" aria-label="Video principal">
        <button type="button" class="pane-label view-mode-btn" title="Cambiar entre video 360° y video normal (plano)">360°</button>
        <p class="pane-hint">Arrastra para mirar · rueda o pellizco para zoom</p>
      </section>
      <aside class="slot" id="notes-slot" aria-label="Notas"></aside>
      <section class="pane pane-flat" aria-label="Video convencional">
        <span class="pane-label">Video</span>
      </section>
      <section class="pane pane-map" aria-label="Mapa de la ruta" hidden></section>
    </main>
    <footer class="slot" id="controls-slot"></footer>
  `;

  const pane360 = root.querySelector<HTMLElement>('.pane-360')!;
  const paneFlat = root.querySelector<HTMLElement>('.pane-flat')!;

  const video360 = createVideo(HAS_SAMPLES ? SAMPLE_360_URL : '', 'Video 360');
  video360.classList.add('video-360-source');
  // El video 360 debe estar en el DOM (oculto) para que iOS Safari lo decodifique.
  pane360.appendChild(video360);

  const videoFlat = createVideo(HAS_SAMPLES ? SAMPLE_FLAT_URL : '', 'Video convencional');
  videoFlat.classList.add('video-flat');
  paneFlat.appendChild(videoFlat);

  stage = {
    video360,
    videoFlat,
    pane360,
    paneFlat,
    sourcesSlot: root.querySelector<HTMLElement>('#sources-slot')!,
    controlsSlot: root.querySelector<HTMLElement>('#controls-slot')!,
    notesSlot: root.querySelector<HTMLElement>('#notes-slot')!,
    paneMap: root.querySelector<HTMLElement>('.pane-map')!,
  };
  return stage;
}

/** Devuelve la estructura ya creada por `createStage`. */
export function getStage(): Stage {
  if (!stage) throw new Error('createStage() todavía no se ha llamado');
  return stage;
}
