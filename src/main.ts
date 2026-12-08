import './style.css';
import { createStage, HAS_SAMPLES } from './stage';
import { Viewer360 } from './viewer360/Viewer360';
import { setupSync } from './sync';
import { SourcePanel } from './loader/SourcePanel';
import { attachNotes } from './notes/attach';
import { StartScreen } from './start/StartScreen';
import { Splitters } from './layout/Splitters';
import { MapPanel } from './map/MapPanel';
import { MeasureTool } from './viewer360/MeasureTool';

const stage = createStage(document.querySelector<HTMLElement>('#app')!);
const viewer = new Viewer360(stage.pane360, stage.video360);

// Bordes arrastrables entre los paneles (tamaños guardados en el navegador).
const splitters = new Splitters(stage.pane360.parentElement!, stage.notesSlot, stage.paneFlat);

// Control único: play/pausa/posición para ambos videos, sincronizados.
// El convencional es el reloj maestro (y lleva el audio); el 360 se corrige contra él.
// setupSync publica window.visor.sync y window.visor.controlBar, que usan las notas.
const { sync, controlBar, setFlatVideo } = setupSync(stage.video360, stage.videoFlat, stage.controlsSlot);

// Panel para abrir archivos locales o URLs y ajustar el desfase inicial.
// Se crea después de la sincronización para que el desfase de la URL (?offset=) llegue a sync.
const sources = new SourcePanel({
  container: stage.sourcesSlot,
  video360: stage.video360,
  videoFlat: stage.videoFlat,
  sync,
});

// Notas del recorrido, ancladas al tiempo del video 360 y a la dirección de vista.
// Saltan con sync.seek (traduciendo el desfase) y pintan sus marcadores en la barra de control.
// El kilometraje (PK) y las coordenadas de cada nota salen del mapa (GPX + eje), que se crea después.
let mapRef: MapPanel | null = null;
const notes = attachNotes({
  slot: stage.notesSlot,
  media: stage.video360,
  other: stage.videoFlat,
  viewer,
  noteDetail: (n) => mapRef?.stationLabel(n.time),
  noteDetailLabel: 'PK',
  coordsAt: (t) => mapRef?.coordsAt(t),
  // Capturas de cada nota: lo que se ve en el 360 y el mapa con la posición.
  snapshot360: () => viewer.snapshot(),
  snapshotMap: async () => mapRef?.snapshot(),
  routeLines: () => mapRef?.routeLines() ?? {},
  reportFiles: () => {
    const out: string[] = [];
    const v = stage.video360.dataset.name || decodeURIComponent((stage.video360.currentSrc || '').split('/').pop() ?? '');
    if (v) out.push(`Video 360: ${v}`);
    if (mapRef?.loaded) out.push(`Ruta GPX: ${mapRef.fileName}`);
    if (mapRef?.axisFileName) out.push(`Eje de kilometraje: ${mapRef.axisFileName}`);
    return out;
  },
});

// Mapa de la ruta .gpx (opcional), abajo a la derecha y sincronizado con el tiempo del 360.
// Al mostrarse, la columna derecha pasa a tres filas: notas, video convencional y mapa.
const map = new MapPanel({
  container: stage.paneMap,
  onVisibilityChange: (visible) => {
    stage.paneMap.hidden = !visible;
    splitters.setMapPane(visible ? stage.paneMap : null);
  },
  video360: stage.video360,
  sync,
  viewer,
  // El mapa muestra solo las notas del filtro por tipo.
  notes: { all: () => notes.store.visible(), subscribe: (fn) => notes.store.subscribe(() => fn(notes.store.visible())) },
  onChange: () => notes.file.touch(),
  onAxisChange: () => notes.panel.refresh(),
  onTrackChange: () => fillCoords(true),
});
mapRef = map;
// PK actual también sobre el visor 360.
stage.pane360.appendChild(map.stationBadge);
// Medir sobre la imagen 360 (suelo plano + altura de cámara). «Añadir a nota» abre una nota
// con el resultado; su captura del 360 incluye el dibujo de la medida.
const measure = new MeasureTool({
  pane: stage.pane360,
  viewer,
  media: stage.video360,
  addNote: (text) => {
    notes.panel.setTab('timeline');
    notes.panel.openComposer({ text });
  },
  onParamsChange: () => notes.file.touch(),
});
// Notas sin coordenadas (p. ej. creadas antes de cargar el GPX): se completan con la ruta.
// Con `all`, se recalculan todas (tras corregir el desfase del GPX con «Fijar aquí» o a mano).
function fillCoords(all = false) {
  for (const n of notes.store.all()) {
    const c = map.coordsAt(n.time);
    if (!c) continue;
    if (n.coords && (!all || (Math.abs(n.coords.lat - c.lat) < 1e-7 && Math.abs(n.coords.lon - c.lon) < 1e-7))) continue;
    notes.store.update(n.id, { coords: c });
  }
}

// El desfase (y el de la ruta GPX) viaja dentro del .json de notas: al abrirlo se recupera y al cambiarlo se guarda.
notes.file.setExtras({
  get: () => ({
    desfase: sources.getOffset(),
    ...(map.loaded ? { gpx: { archivo: map.fileName, desfase: map.getGpxOffset() } } : {}),
    ...(map.hasAxis ? { eje: map.getAxisState() } : {}),
    medicion: measure.getParams(),
  }),
  apply: (data) => {
    if (typeof data.desfase === 'number' && Number.isFinite(data.desfase)) sources.setOffset(data.desfase);
    const gpx = data.gpx as { desfase?: unknown } | undefined;
    if (gpx && typeof gpx.desfase === 'number' && Number.isFinite(gpx.desfase)) map.setGpxOffset(gpx.desfase, false);
    if (data.eje && typeof data.eje === 'object') map.applyAxisState(data.eje as Record<string, never>);
    if (data.medicion && typeof data.medicion === 'object') measure.setParams(data.medicion as Record<string, unknown>);
    fillCoords();
  },
});
let lastOffset = sources.getOffset();
window.addEventListener('visor:offset', (e) => {
  const s = (e as CustomEvent<{ seconds: number }>).detail.seconds;
  if (s !== lastOffset) {
    lastOffset = s;
    notes.file.touch();
  }
});

// El video convencional es opcional: sin él, el 360 marca el tiempo, lleva el audio
// y la columna derecha queda para las notas (y el mapa).
const setFlat = (present: boolean) => {
  if (!present && stage.videoFlat.getAttribute('src')) sources.clear('flat');
  setFlatVideo(present);
  splitters.setFlat(present);
};
// Si se carga un convencional desde «Cargar videos», vuelve su panel.
stage.videoFlat.addEventListener('loadedmetadata', () => setFlat(true));

// Avisar antes de cerrar si quedan notas sin guardar en el .json.
window.addEventListener('beforeunload', (e) => {
  if (notes.file.hasPending) e.preventDefault();
});

// Pantalla inicial: elegir los dos videos y el .json de notas (o crear uno nuevo).
const start = new StartScreen({
  loadVideo: (kind, file) => sources.loadFile(kind, file),
  setFlat,
  rekeyNotes: () => notes.rekey(),
  notesFile: notes.file,
  loadGpx: async (file) => {
    if (file) {
      await map.loadFile(file);
      fillCoords();
    } else map.clear();
  },
  loadAxis: async (file) => (file ? map.loadAxisFile(file) : map.clearAxis()),
  dismissLabel: HAS_SAMPLES ? 'Ver ejemplo' : undefined,
});
document.body.appendChild(start.el);
const openTrip = document.createElement('button');
openTrip.type = 'button';
openTrip.className = 'open-trip';
openTrip.textContent = 'Abrir recorrido…';
openTrip.addEventListener('click', () => start.show());
stage.sourcesSlot.before(openTrip);
stage.sourcesSlot.before(map.reopenBtn);
// Se muestra al arrancar salvo que la dirección ya traiga los videos (?v360=…&video=…).
const params = new URLSearchParams(location.search);
if (!params.get('v360') && !params.get('video')) start.show();
else if (!params.get('video')) setFlat(false);

// Expuesto para depurar desde la consola del navegador.
window.visor = Object.assign(window.visor ?? {}, { stage, viewer, sync, controlBar, sources, notes, start, splitters, map, setFlat, measure });

export { stage, viewer, sync, controlBar, sources, notes, start, splitters, map, measure };
