import './style.css';
import { createStage } from './stage';
import { Viewer360 } from './viewer360/Viewer360';
import { setupSync } from './sync';
import { SourcePanel } from './loader/SourcePanel';

const stage = createStage(document.querySelector<HTMLElement>('#app')!);
const viewer = new Viewer360(stage.pane360, stage.video360);

// Control único: play/pausa/posición para ambos videos, sincronizados.
// El convencional es el reloj maestro (y lleva el audio); el 360 se corrige contra él.
const { sync, controlBar } = setupSync(stage.video360, stage.videoFlat, stage.controlsSlot);

// Panel para abrir archivos locales o URLs y ajustar el desfase inicial.
// Se crea después de la sincronización para que el desfase de la URL (?offset=) llegue a sync.
const sources = new SourcePanel({
  container: stage.sourcesSlot,
  video360: stage.video360,
  videoFlat: stage.videoFlat,
  sync,
});

// Expuesto para depurar desde la consola del navegador.
window.visor = Object.assign(window.visor ?? {}, { stage, viewer, sync, controlBar, sources });

export { stage, viewer, sync, controlBar, sources };
