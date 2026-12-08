import './style.css';
import { createStage } from './stage';
import { Viewer360 } from './viewer360/Viewer360';
import { attachNotes } from './notes/attach';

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

// Notas del recorrido, ancladas al tiempo del video 360 y a la dirección de vista.
const notes = attachNotes({ slot: stage.notesSlot, media: stage.video360, other: stage.videoFlat, viewer });

// Expuesto para depurar desde la consola del navegador.
const w = window as unknown as { visor?: object };
w.visor = Object.assign(w.visor ?? {}, { stage, viewer, notes });

export { stage, viewer, notes };
