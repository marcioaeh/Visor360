import './style.css';
import { createStage } from './stage';
import { Viewer360 } from './viewer360/Viewer360';
import { SourcePanel } from './loader/SourcePanel';

const stage = createStage(document.querySelector<HTMLElement>('#app')!);
const viewer = new Viewer360(stage.pane360, stage.video360);

// Botón provisional para probar la base: arranca/pausa los dos videos a la vez,
// sin sincronización. Lo sustituye la barra de controles del módulo de sincronización.
const tempPlay = document.createElement('button');
tempPlay.className = 'temp-play';
tempPlay.textContent = '▶ Reproducir ambos';
tempPlay.addEventListener('click', () => {
  const videos = [stage.video360, stage.videoFlat];
  const playing = !stage.video360.paused;
  if (playing) videos.forEach((v) => v.pause());
  else videos.forEach((v) => void v.play());
  tempPlay.textContent = playing ? '▶ Reproducir ambos' : '⏸ Pausar ambos';
});
stage.controlsSlot.appendChild(tempPlay);

// Panel para abrir archivos locales o URLs y ajustar el desfase inicial.
// El desfase se envía a window.visor.sync (si existe) y como evento "visor:offset".
const sources = new SourcePanel({
  container: stage.sourcesSlot,
  video360: stage.video360,
  videoFlat: stage.videoFlat,
});

// Expuesto para depurar desde la consola del navegador.
const w = window as unknown as { visor?: Record<string, unknown> };
w.visor = Object.assign(w.visor ?? {}, { stage, viewer, sources });

export { stage, viewer, sources };
