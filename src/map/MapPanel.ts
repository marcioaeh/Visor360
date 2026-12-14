import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import './map.css';
import { parseGpx, pointTimes, positionAt, headingAt, timeNearest, type GpxTrack } from './gpx';
import { buildStyle, LABEL_LAYERS } from './style';
import { pathLength, polygonArea, formatDistance, formatArea } from './measure';
import { readAxisFile, type KmlAxis } from './kml';
import { Alignment, formatStation, parseStation } from './chainage';
import { noteColor } from '../notes/colors';
import { formatTime } from '../notes/format';
import { toJpeg } from '../notes/shots';
import { drawOverlays } from './domOverlay';

type GeoJSONFeatureLine = { type: 'Feature'; properties: Record<string, never>; geometry: { type: 'LineString'; coordinates: [number, number][] } };

/** Lo que el mapa usa del control único (window.visor.sync). */
interface SyncLike {
  seek(t: number): void;
  readonly currentTime: number;
  getOffset(): number;
  on(fn: () => void): () => void;
}

interface NoteLike {
  id: string;
  time: number;
  text: string;
  color?: string;
  view?: { yaw: number; pitch: number };
}

export interface MapPanelOptions {
  /** Panel donde va el mapa (abajo a la derecha). */
  container: HTMLElement;
  /** Avisa cuando el mapa se muestra u oculta, para ajustar la distribución. */
  onVisibilityChange?: (visible: boolean) => void;
  video360: HTMLVideoElement;
  sync: SyncLike;
  viewer?: { getView(): { yaw: number; pitch: number }; setView(v: { yaw?: number; pitch?: number }): void; readonly isFlat?: boolean };
  notes?: { all(): readonly NoteLike[]; subscribe(fn: (n: readonly NoteLike[]) => void): () => void };
  /** Se llama cuando cambia algo que debe guardarse en el .json (desfase del GPX, eje). */
  onChange?: () => void;
  /** Cambió el eje de kilometraje (cargado, quitado, inicio o sentido): repintar PK de las notas. */
  onAxisChange?: () => void;
  /** Cambió la alineación de la ruta GPX con el video (desfase o archivo): recalcular coordenadas de notas. */
  onTrackChange?: () => void;
}

export type CameraMode = 'drone' | 'top' | 'free';
const PREFS_KEY = 'visor360.map';
interface Prefs {
  mode: CameraMode;
  terrain: boolean;
  zoom: number;
  pitch: number;
  /** Etiquetas de calles, lugares de interés, barrios… */
  labels: boolean;
  /** Mostrar el kilometraje (marcas de PK en el mapa y PK actual). */
  pk: boolean;
  /** Separación de las marcas de kilometraje, en metros. */
  interval: number;
}

/** Estado del eje que se guarda en el .json de notas. */
export interface AxisState {
  archivo: string;
  inicio: number;
  invertido: boolean;
  intervalo: number;
  /** Índice de la línea del KML usada como eje. */
  linea?: number;
}
const INTERVALS = [10, 20, 50, 100, 200, 500, 1000];
const DEFAULT_PREFS: Prefs = { mode: 'drone', terrain: false, zoom: 17, pitch: 62, labels: true, pk: true, interval: 100 };

const MODE_LABEL: Record<CameraMode, string> = { drone: 'Dron', top: 'Cenital', free: 'Libre' };
const MODE_TITLE: Record<CameraMode, string> = {
  drone: 'Cámara de dron: inclinada, detrás de la posición y girando con la marcha',
  top: 'Vista desde arriba, con el norte arriba, siguiendo la posición',
  free: 'Mapa libre: muévelo tú (el marcador sigue moviéndose)',
};
const OFFLINE = 'Sin conexión: el mapa satelital necesita internet. La ruta se ve igual.';

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}

/** Diferencia angular más corta de a hacia b, en grados [−180, 180). */
export function angleDelta(a: number, b: number): number {
  return ((((b - a) % 360) + 540) % 360) - 180;
}

function loadPrefs(): Prefs {
  try {
    return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

/**
 * Mapa satelital con la ruta del .gpx, sincronizado con el video 360, en vista de dron:
 *  - la cámara va inclinada detrás de la posición actual y gira con el rumbo de la marcha;
 *  - un punto marca la posición (sin dirección de vista: la orientación del 360 no es fiable);
 *  - el contenido del .kml/.kmz (líneas, polígonos y puntos con nombre) se dibuja encima;
 *  - clic en la ruta salta a ese momento; las notas aparecen como puntos amarillos.
 * Satélite, etiquetas y relieve necesitan internet; sin conexión se ve la ruta sobre fondo liso.
 */
export class MapPanel {
  readonly el: HTMLDivElement;
  /** Botón para volver a mostrar el mapa tras cerrarlo. */
  readonly reopenBtn: HTMLButtonElement;
  private map: maplibregl.Map | null = null;
  private mapReady = false;
  private mapEl: HTMLDivElement;
  private titleEl: HTMLElement;
  private noticeEl: HTMLElement;
  private offsetInput: HTMLInputElement;
  private modeBtn: HTMLButtonElement;
  private terrainBtn: HTMLButtonElement;
  private labelsBtn: HTMLButtonElement;
  private track: GpxTrack | null = null;
  private times: number[] = [];
  private gpxOffset = 0;
  private prefs = loadPrefs();
  private marker: maplibregl.Marker | null = null;
  private noteMarkers: maplibregl.Marker[] = [];
  private lastKey = '';
  private heading = 0;
  private camBearing = 0;
  private doneIndex = -1;
  private doneCoords: [number, number][] = [];
  private flyIn = false;
  private cameraOwned = false;
  private raf = 0;
  private unsubSync: (() => void) | null = null;
  private unsubNotes: (() => void) | null = null;
  private tileErrors = 0;
  private axis: Alignment | null = null;
  private axisName = '';
  private axisBar: HTMLElement;
  private axisNameEl: HTMLElement;
  private startInput: HTMLInputElement;
  private intervalSelect: HTMLSelectElement;
  private axisTicks: maplibregl.Marker[] = [];
  private kml: KmlAxis | null = null;
  private kmlMarkers: maplibregl.Marker[] = [];
  private showKml = true;
  private axisSelect: HTMLSelectElement;
  private kmlBtn: HTMLButtonElement;
  private pkBtn: HTMLButtonElement;
  private measureBtn: HTMLButtonElement;
  private measureEl: HTMLElement;
  private measurePts: { lon: number; lat: number }[] = [];
  private measuring = false;
  private modeBeforeMeasure: CameraMode | null = null;
  private gotoInput: HTMLInputElement;
  /** Kilometraje actual, encima del mapa. */
  private pkEl: HTMLElement;
  /** Kilometraje actual para mostrar en otro sitio (lo coloca main.ts sobre el 360). */
  readonly stationBadge: HTMLElement;

  constructor(private opts: MapPanelOptions) {
    this.el = h('div', 'map-panel');
    this.el.hidden = true;
    this.el.setAttribute('aria-label', 'Mapa de la ruta GPX');
    // Que arrastrar o hacer zoom en el mapa no mueva la vista 360 ni dispare atajos.
    for (const ev of ['pointerdown', 'wheel', 'touchstart', 'dblclick', 'keydown'] as const)
      this.el.addEventListener(ev, (e) => e.stopPropagation(), { passive: true });

    const bar = h('div', 'map-bar');
    this.titleEl = h('span', 'map-title', 'Ruta');
    const offLabel = h('label', 'map-offset');
    offLabel.title =
      'Desfase del GPX en segundos: momento del video 360 en el que cae el primer punto. Ajústalo si el marcador va adelantado o atrasado.';
    this.offsetInput = h('input');
    this.offsetInput.type = 'number';
    this.offsetInput.step = '0.5';
    this.offsetInput.value = '0';
    this.offsetInput.addEventListener('change', () => this.setGpxOffset(Number(this.offsetInput.value) || 0));
    offLabel.append('Desfase ', this.offsetInput, ' s');
    const pick = this.button(
      'Fijar aquí',
      'Alinear: pulsa y haz clic en el punto de la ruta donde está la cámara en este instante del video',
      () => this.el.classList.toggle('is-picking'),
    );
    pick.classList.add('map-btn--pick');
    this.modeBtn = this.button('', '', () => {
      const order: CameraMode[] = ['drone', 'top', 'free'];
      this.setMode(order[(order.indexOf(this.prefs.mode) + 1) % order.length]);
    });
    this.terrainBtn = this.button('Relieve', 'Relieve 3D del terreno (experimental; activar/desactivar)', () => this.setTerrain(!this.prefs.terrain));
    const close = this.button('×', 'Ocultar el mapa', () => this.setVisible(false));
    const axisBtn = this.button('Eje KML…', 'Cargar el eje (.kml o .kmz) para ver el kilometraje (PK)', () => void this.pickAxis());
    this.labelsBtn = this.button('Etiquetas', 'Nombres de calles, lugares de interés, barrios, ríos y cerros (OpenStreetMap)', () =>
      this.setLabels(!this.prefs.labels),
    );
    this.measureBtn = this.button('Medir', 'Medir distancias y áreas: haz clic en el mapa para poner puntos (Esc para terminar)', () =>
      this.setMeasuring(!this.measuring),
    );
    bar.append(this.titleEl, offLabel, pick, this.modeBtn, this.labelsBtn, this.terrainBtn, this.measureBtn, axisBtn, close);

    // Segunda fila: datos del eje de kilometraje (solo con eje cargado).
    this.axisBar = h('div', 'map-bar map-axis-bar');
    this.axisBar.hidden = true;
    this.axisNameEl = h('span', 'map-title');
    const startLabel = h('label', 'map-offset');
    startLabel.title = 'PK del inicio del eje (p. ej. 0+000 o 12+350)';
    this.startInput = h('input');
    this.startInput.value = '0+000';
    this.startInput.size = 8;
    this.startInput.addEventListener('change', () => {
      const v = parseStation(this.startInput.value);
      if (v === null) this.startInput.value = formatStation(this.axis?.start ?? 0);
      else this.setAxisOptions({ inicio: v });
    });
    startLabel.append('Inicio ', this.startInput);
    const intLabel = h('label', 'map-offset');
    intLabel.title = 'Separación de las marcas de kilometraje en el mapa';
    this.intervalSelect = h('select');
    for (const m of INTERVALS) {
      const o = h('option', undefined, m >= 1000 ? `${m / 1000} km` : `${m} m`);
      o.value = String(m);
      this.intervalSelect.appendChild(o);
    }
    this.intervalSelect.value = String(this.prefs.interval);
    this.intervalSelect.addEventListener('change', () => this.setAxisOptions({ intervalo: Number(this.intervalSelect.value) }));
    intLabel.append('Marcas cada ', this.intervalSelect);
    const rev = this.button('⇄ Sentido', 'Invertir el sentido del kilometraje (contar desde el otro extremo del eje)', () =>
      this.setAxisOptions({ invertido: !this.axis?.reversed }),
    );
    const removeAxis = this.button('Quitar KML', 'Quitar el eje y el contenido del KML', () => this.clearAxis());
    // Qué línea del KML es el eje (por defecto la más larga).
    const axLabel = h('label', 'map-offset');
    axLabel.title = 'Línea del KML que se usa como eje para el kilometraje';
    this.axisSelect = h('select');
    this.axisSelect.addEventListener('change', () => this.chooseAxisLine(Number(this.axisSelect.value)));
    axLabel.append('Eje ', this.axisSelect);
    this.kmlBtn = this.button('Ver KML', 'Mostrar u ocultar las líneas, polígonos y puntos del KML', () => {
      this.showKml = !this.showKml;
      this.kmlBtn.classList.toggle('is-on', this.showKml);
      if (this.mapReady) this.drawKml();
    });
    this.kmlBtn.classList.add('is-on');
    this.pkBtn = this.button('PK', 'Encender o apagar el kilometraje: marcas de PK en el mapa y PK actual (mapa y 360)', () =>
      this.setPkVisible(!this.prefs.pk),
    );
    this.pkBtn.classList.toggle('is-on', this.prefs.pk);
    // Ir a un PK: el video salta al momento en que la ruta GPX pasa por ese PK.
    const gotoLabel = h('label', 'map-offset');
    gotoLabel.title = 'Escribe un PK (p. ej. 2+350) y pulsa Enter: el video va al momento en que pasas por ahí';
    this.gotoInput = h('input');
    this.gotoInput.placeholder = '0+000';
    this.gotoInput.size = 8;
    this.gotoInput.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const v = parseStation(this.gotoInput.value);
      const err = v === null ? 'PK no válido: escribe p. ej. 2+350' : this.goToStation(v);
      this.gotoInput.classList.toggle('is-invalid', !!err);
      if (err) this.notice(err, true);
    });
    gotoLabel.append('Ir a PK ', this.gotoInput);
    this.axisBar.append(this.axisNameEl, this.pkBtn, gotoLabel, axLabel, startLabel, intLabel, rev, this.kmlBtn, removeAxis);

    this.pkEl = h('div', 'map-pk');
    this.pkEl.hidden = true;
    this.stationBadge = h('span', 'pk-badge');
    this.stationBadge.hidden = true;

    this.mapEl = h('div', 'map-canvas');
    this.noticeEl = h('div', 'map-notice');
    this.noticeEl.hidden = true;
    this.measureEl = h('div', 'map-measure');
    this.measureEl.hidden = true;
    this.el.append(bar, this.axisBar, this.mapEl, this.pkEl, this.noticeEl);
    // Dentro del área del mapa, para no tapar las barras de botones.
    this.mapEl.appendChild(this.measureEl);
    this.el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.measuring) this.setMeasuring(false);
    });

    this.reopenBtn = h('button', 'map-reopen', 'Mapa');
    this.reopenBtn.type = 'button';
    this.reopenBtn.title = 'Mostrar el mapa de la ruta GPX';
    this.reopenBtn.hidden = true;
    this.reopenBtn.addEventListener('click', () => this.setVisible(true));

    // El botón para reabrirlo lo coloca main.ts (en la cabecera).
    opts.container.append(this.el);
    this.refreshButtons();
    new ResizeObserver(() => this.map?.resize()).observe(this.el);
  }

  get loaded(): boolean {
    return !!this.track;
  }

  get hasAxis(): boolean {
    return !!this.axis;
  }

  // ───────────── Eje de kilometraje (.kml / .kmz) ─────────────

  /** Abre el selector de archivos para el eje. */
  async pickAxis(): Promise<void> {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.kml,.kmz,application/vnd.google-earth.kml+xml,application/vnd.google-earth.kmz';
    const file = await new Promise<File | null>((res) => {
      input.addEventListener('change', () => res(input.files?.[0] ?? null));
      input.addEventListener('cancel', () => res(null));
      input.click();
    });
    if (!file) return;
    try {
      await this.loadAxisFile(file);
    } catch (err) {
      this.notice((err as Error).message, true);
    }
  }

  async loadAxisFile(file: File): Promise<void> {
    this.setAxis(await readAxisFile(file), file.name);
  }

  /** Carga un eje ya leído. Conserva inicio/sentido si es el mismo archivo. */
  setAxis(axis: KmlAxis, fileName: string): void {
    const same = this.axisName === fileName && this.axis;
    const start = same ? this.axis!.start : (this.pendingAxis?.archivo === fileName ? this.pendingAxis.inicio : 0);
    const rev = same ? this.axis!.reversed : this.pendingAxis?.archivo === fileName ? this.pendingAxis.invertido : false;
    const pendingLine = !same && this.pendingAxis?.archivo === fileName ? this.pendingAxis.linea : undefined;
    const line = same ? this.axisLine : pendingLine !== undefined && axis.lines[pendingLine] ? pendingLine : axis.axisIndex;
    this.kml = axis;
    this.axisLine = line;
    this.axis = new Alignment(axis.lines[line].points, start, rev);
    this.axisName = fileName;
    this.axisNameEl.textContent = fileName;
    this.axisNameEl.title = `${axis.lines.length} líneas · ${axis.polygons.length} polígonos · ${axis.placemarks.length} puntos`;
    this.axisSelect.replaceChildren();
    axis.lines.forEach((l, i) => {
      const o = h('option', undefined, `${l.name} · ${(l.length / 1000).toFixed(2)} km`);
      o.value = String(i);
      this.axisSelect.appendChild(o);
    });
    this.axisSelect.value = String(line);
    this.startInput.value = formatStation(start);
    this.axisBar.hidden = false;
    if (!this.track && !this.map) {
      // Sin GPX también se puede ver el eje.
      this.setVisible(true);
    }
    this.setVisible(true);
    this.ensureMap();
    if (this.mapReady) {
      this.drawKml();
      this.drawAxis();
    }
    this.lastKey = '';
    this.opts.onAxisChange?.();
    this.opts.onChange?.();
  }

  private axisLine = 0;

  /** Usa otra línea del KML como eje (conserva inicio y sentido). */
  chooseAxisLine(i: number, notify = true): void {
    if (!this.kml || !this.axis || !this.kml.lines[i]) return;
    this.axisLine = i;
    this.axisSelect.value = String(i);
    this.axis = new Alignment(this.kml.lines[i].points, this.axis.start, this.axis.reversed);
    if (this.mapReady) {
      this.drawKml();
      this.drawAxis();
    }
    this.lastKey = '';
    this.update();
    this.opts.onAxisChange?.();
    if (notify) this.opts.onChange?.();
  }

  /** Líneas, polígonos y puntos con nombre del KML, sobre el satélite. */
  private drawKml(): void {
    const map = this.map!;
    for (const m of this.kmlMarkers) m.remove();
    this.kmlMarkers = [];
    const feats: object[] = [];
    if (this.kml && this.showKml) {
      this.kml.lines.forEach((l, i) => {
        if (i === this.axisLine) return; // el eje se dibuja aparte
        feats.push({
          type: 'Feature',
          properties: { color: l.color ?? '#ff9f43' },
          geometry: { type: 'LineString', coordinates: l.points.map((p) => [p.lon, p.lat]) },
        });
      });
      for (const pg of this.kml.polygons) {
        feats.push({
          type: 'Feature',
          properties: { color: pg.color ?? '#ff9f43' },
          geometry: { type: 'Polygon', coordinates: [pg.ring.map((p) => [p.lon, p.lat])] },
        });
      }
      // Nombres: puntos del KML y, en el centro de cada línea o polígono con nombre propio.
      const label = (name: string, at: { lon: number; lat: number }, kind: string) => {
        if (this.kmlMarkers.length >= 400) return;
        const el = h('div', `map-place map-place--${kind}`);
        el.append(h('span', 'map-place__text', name));
        this.kmlMarkers.push(new maplibregl.Marker({ element: el, anchor: kind === 'point' ? 'left' : 'center' }).setLngLat([at.lon, at.lat]).addTo(map));
      };
      for (const p of this.kml.placemarks) label(p.name || '•', p, 'point');
      this.kml.lines.forEach((l, i) => {
        if (i !== this.axisLine && l.name && !/^Línea \d+$/.test(l.name)) label(l.name, l.points[Math.floor(l.points.length / 2)], 'line');
      });
      for (const pg of this.kml.polygons) {
        if (!pg.name) continue;
        const c = pg.ring.reduce((a, p) => ({ lon: a.lon + p.lon / pg.ring.length, lat: a.lat + p.lat / pg.ring.length }), { lon: 0, lat: 0 });
        label(pg.name, c, 'area');
      }
    }
    const data = { type: 'FeatureCollection', features: feats } as never;
    if (!map.getSource('kml')) {
      map.addSource('kml', { type: 'geojson', data });
      const before = map.getLayer('axis-casing') ? 'axis-casing' : map.getLayer('route-casing') ? 'route-casing' : undefined;
      map.addLayer(
        { id: 'kml-fill', type: 'fill', source: 'kml', filter: ['==', '$type', 'Polygon'], paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.18 } },
        before,
      );
      map.addLayer(
        { id: 'kml-lines', type: 'line', source: 'kml', paint: { 'line-color': ['get', 'color'], 'line-width': 2.5, 'line-opacity': 0.95 } },
        before,
      );
    } else this.source('kml')!.setData(data);
  }

  clearAxis(): void {
    this.kml = null;
    for (const m of this.kmlMarkers) m.remove();
    this.kmlMarkers = [];
    if (this.mapReady) this.source('kml')?.setData({ type: 'FeatureCollection', features: [] } as never);
    this.axis = null;
    this.axisName = '';
    this.axisBar.hidden = true;
    this.pkEl.hidden = true;
    this.stationBadge.hidden = true;
    for (const m of this.axisTicks) m.remove();
    this.axisTicks = [];
    if (this.mapReady) this.source('axis')?.setData(this.lineData([]));
    if (!this.track) this.setVisible(false);
    this.opts.onAxisChange?.();
    this.opts.onChange?.();
  }

  getAxisState(): AxisState | null {
    if (!this.axis) return null;
    return { archivo: this.axisName, inicio: this.axis.start, invertido: this.axis.reversed, intervalo: this.prefs.interval, linea: this.axisLine };
  }

  /** Estado guardado en el .json: se aplica ya si el eje está cargado, o al cargarlo. */
  private pendingAxis: AxisState | null = null;
  applyAxisState(st: Partial<AxisState>): void {
    const clean: AxisState = {
      archivo: typeof st.archivo === 'string' ? st.archivo : '',
      inicio: typeof st.inicio === 'number' && Number.isFinite(st.inicio) ? st.inicio : 0,
      invertido: st.invertido === true,
      intervalo: INTERVALS.includes(Number(st.intervalo)) ? Number(st.intervalo) : this.prefs.interval,
      linea: Number.isInteger(st.linea) ? st.linea : undefined,
    };
    this.pendingAxis = clean;
    if (this.axis && (!clean.archivo || clean.archivo === this.axisName)) {
      if (clean.linea !== undefined && clean.linea !== this.axisLine) this.chooseAxisLine(clean.linea, false);
      this.setAxisOptions(clean, false);
    }
    else if (INTERVALS.includes(clean.intervalo)) {
      this.prefs.interval = clean.intervalo;
      this.intervalSelect.value = String(clean.intervalo);
    }
  }

  setAxisOptions(o: Partial<Pick<AxisState, 'inicio' | 'invertido' | 'intervalo'>>, notify = true): void {
    if (o.intervalo && INTERVALS.includes(o.intervalo)) {
      this.prefs.interval = o.intervalo;
      this.intervalSelect.value = String(o.intervalo);
      this.savePrefs();
    }
    if (this.axis) {
      if (o.inicio !== undefined) this.axis.start = o.inicio;
      if (o.invertido !== undefined) this.axis.reversed = o.invertido;
      this.startInput.value = formatStation(this.axis.start);
      if (this.mapReady) this.drawAxis();
      this.lastKey = '';
      this.update();
      this.opts.onAxisChange?.();
    }
    if (notify) this.opts.onChange?.();
  }

  /** PK de la posición GPS en un instante del 360 ("PK 1+234"); undefined sin GPX o sin eje. */
  stationLabel(t360: number): string | undefined {
    const r = this.stationAt(t360);
    return r ? `PK ${formatStation(r.station)}` : undefined;
  }

  /** Posición GPS (del .gpx) en un instante del 360; undefined fuera de la ruta o sin GPX. */
  coordsAt(t360: number): { lat: number; lon: number } | undefined {
    if (!this.track || !this.times.length) return undefined;
    const pos = positionAt(this.track.points, this.times, t360);
    return pos.outside ? undefined : { lat: pos.lat, lon: pos.lon };
  }

  stationAt(t360: number): { station: number; offset: number } | null {
    if (!this.axis || !this.track || !this.times.length) return null;
    const pos = positionAt(this.track.points, this.times, t360);
    if (pos.outside) return null;
    const r = this.axis.project(pos);
    return r.outside ? null : r;
  }

  private drawAxis(): void {
    const map = this.map!;
    for (const m of this.axisTicks) m.remove();
    this.axisTicks = [];
    if (!this.axis) return;
    const coords = this.axis.points.map((p) => [p.lon, p.lat] as [number, number]);
    if (!map.getSource('axis')) {
      map.addSource('axis', { type: 'geojson', data: this.lineData(coords) });
      const before = map.getLayer('route-casing') ? 'route-casing' : undefined;
      map.addLayer(
        { id: 'axis-casing', type: 'line', source: 'axis', paint: { 'line-color': '#0d1117', 'line-width': 5, 'line-opacity': 0.5 } },
        before,
      );
      map.addLayer(
        { id: 'axis', type: 'line', source: 'axis', paint: { 'line-color': '#ffffff', 'line-width': 2.5, 'line-dasharray': [3, 2] } },
        before,
      );
    } else this.source('axis')!.setData(this.lineData(coords));
    // Marcas de PK: si son demasiadas, se espacian más.
    let interval = this.prefs.interval;
    while (this.axis.length / interval > 400 && interval < 100000) interval *= 2;
    for (const t of this.axis.ticks(interval)) {
      const el = h('div', 'map-tick');
      el.hidden = !this.prefs.pk;
      el.textContent = formatStation(t.station);
      const big = Math.abs(t.station % 1000) < 1e-6;
      if (big) el.classList.add('is-km');
      this.axisTicks.push(new maplibregl.Marker({ element: el, anchor: 'left' }).setLngLat([t.at.lon, t.at.lat]).addTo(map));
    }
    if (!this.track) {
      const b = new maplibregl.LngLatBounds(coords[0], coords[0]);
      for (const c of coords) b.extend(c);
      map.fitBounds(b, { padding: 30, duration: 0 });
    }
  }

  get fileName(): string {
    return this.track?.name ?? '';
  }

  get mode(): CameraMode {
    return this.prefs.mode;
  }

  getGpxOffset(): number {
    return this.gpxOffset;
  }

  setGpxOffset(s: number, notify = true): void {
    if (!Number.isFinite(s)) return;
    s = Math.round(s * 1000) / 1000;
    this.gpxOffset = s;
    this.offsetInput.value = String(s);
    this.recomputeTimes();
    if (notify) {
      this.opts.onTrackChange?.();
      this.opts.onChange?.();
    }
  }

  async loadFile(file: File): Promise<void> {
    this.loadText(await file.text(), file.name);
  }

  loadText(text: string, name = 'ruta.gpx'): void {
    const track = parseGpx(text, name);
    track.name = name;
    // Otra ruta: el desfase vuelve a 0 (el .json de notas puede traer el suyo después).
    if (this.track && this.track.name !== name) this.setGpxOffset(0, false);
    this.track = track;
    this.titleEl.textContent = name;
    this.titleEl.title = track.timed
      ? `${track.points.length} puntos con hora: el primero es el segundo 0 del video 360 (más el desfase).`
      : `${track.points.length} puntos sin hora: repartidos por igual a lo largo del video 360.`;
    this.recomputeTimes();
    this.setVisible(true);
    this.ensureMap();
    if (this.mapReady) this.drawTrack();
    this.opts.onChange?.();
  }

  clear(): void {
    this.track = null;
    this.times = [];
    if (this.mapReady) {
      this.source('route')?.setData(this.lineData([]));
      this.source('done')?.setData(this.lineData([]));
    }
    this.marker?.remove();
    this.marker = null;
    this.clearNoteMarkers();
    this.pkEl.hidden = true;
    this.stationBadge.hidden = true;
    this.setVisible(!!this.axis);
  }

  setVisible(v: boolean): void {
    const any = !!this.track || !!this.axis;
    this.el.hidden = !v || !any;
    this.reopenBtn.hidden = v || !any;
    this.opts.onVisibilityChange?.(!this.el.hidden);
    if (!this.el.hidden) {
      this.map?.resize();
      this.lastKey = '';
      this.start();
    } else this.stop();
  }

  setMode(m: CameraMode): void {
    this.prefs.mode = m;
    this.savePrefs();
    this.refreshButtons();
    this.lastKey = '';
  }

  // ───────────── Ir a un PK ─────────────

  /**
   * Lleva el video al momento en que la ruta GPX pasa más cerca del PK dado.
   * Devuelve un mensaje de error, o null si saltó.
   */
  goToStation(station: number): string | null {
    if (!this.axis) return 'Carga primero el eje (.kml/.kmz).';
    if (!this.track || !this.times.length) return 'Carga la ruta GPS (.gpx) para saber cuándo pasas por ese PK.';
    const d = this.axis.distOf(station);
    if (d < -1 || d > this.axis.length + 1) {
      const a = this.axis.stationOf(0);
      const b = this.axis.stationOf(this.axis.length);
      return `El eje va de ${formatStation(Math.min(a, b))} a ${formatStation(Math.max(a, b))}.`;
    }
    const target = this.axis.pointAtDist(d);
    const t = timeNearest(this.track.points, this.times, target);
    const pos = positionAt(this.track.points, this.times, t);
    const r = this.axis.project(pos);
    if (Math.abs(r.station - station) > 30)
      return `La ruta GPX no pasa por ${formatStation(station)} (lo más cerca es ${formatStation(r.station)}).`;
    this.seek360(t);
    return null;
  }

  // ───────────── Medir ─────────────

  /** Entra o sale del modo medir. Mientras se mide, la cámara queda libre. */
  setMeasuring(on: boolean): void {
    this.measuring = on;
    this.measureBtn.classList.toggle('is-on', on);
    this.el.classList.toggle('is-measuring', on);
    if (on) {
      this.el.classList.remove('is-picking');
      if (this.prefs.mode !== 'free') {
        this.modeBeforeMeasure = this.prefs.mode;
        this.setMode('free');
      }
      this.map?.doubleClickZoom.disable();
      this.measurePts = [];
      this.el.tabIndex = -1;
      this.el.focus({ preventScroll: true });
    } else {
      this.map?.doubleClickZoom.enable();
      this.measurePts = [];
      if (this.modeBeforeMeasure) this.setMode(this.modeBeforeMeasure);
      this.modeBeforeMeasure = null;
    }
    this.drawMeasure();
  }

  private drawMeasure(): void {
    const pts = this.measurePts;
    this.measureEl.hidden = !this.measuring;
    if (this.mapReady) {
      const map = this.map!;
      const coords = pts.map((p) => [p.lon, p.lat] as [number, number]);
      const feats: object[] = [];
      if (coords.length >= 3) feats.push({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[...coords, coords[0]]] } });
      if (coords.length >= 2) feats.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } });
      for (const c of coords) feats.push({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: c } });
      const data = { type: 'FeatureCollection', features: feats } as never;
      if (!map.getSource('measure')) {
        map.addSource('measure', { type: 'geojson', data });
        map.addLayer({ id: 'measure-fill', type: 'fill', source: 'measure', filter: ['==', '$type', 'Polygon'], paint: { 'fill-color': '#ff4fd8', 'fill-opacity': 0.15 } });
        map.addLayer({ id: 'measure-line', type: 'line', source: 'measure', filter: ['==', '$type', 'LineString'], paint: { 'line-color': '#ff4fd8', 'line-width': 3 } });
        map.addLayer({
          id: 'measure-pts',
          type: 'circle',
          source: 'measure',
          filter: ['==', '$type', 'Point'],
          paint: { 'circle-radius': 5, 'circle-color': '#ff4fd8', 'circle-stroke-color': '#0d1117', 'circle-stroke-width': 2 },
        });
      } else this.source('measure')!.setData(data);
    }
    if (!this.measuring) return;
    this.measureEl.replaceChildren();
    const row = (k: string, v: string) => {
      const d = h('div', 'map-measure__row');
      d.append(h('span', undefined, k), h('strong', undefined, v));
      this.measureEl.appendChild(d);
    };
    if (!pts.length) this.measureEl.appendChild(h('p', 'map-measure__hint', 'Haz clic en el mapa para poner puntos.'));
    if (pts.length >= 2) row('Distancia', formatDistance(pathLength(pts)));
    if (pts.length >= 3) {
      row('Perímetro', formatDistance(pathLength([...pts, pts[0]])));
      row('Área', formatArea(polygonArea(pts)));
    }
    if (this.axis && pts.length >= 1) {
      const a = this.axis.project(pts[0]);
      const b = this.axis.project(pts[pts.length - 1]);
      row('PK inicio', `${formatStation(a.station, 1)}${a.outside ? ' (fuera del eje)' : ''}`);
      if (pts.length >= 2) {
        row('PK fin', `${formatStation(b.station, 1)}${b.outside ? ' (fuera del eje)' : ''}`);
        row('ΔPK', formatDistance(Math.abs(b.station - a.station)));
      }
    }
    const actions = h('div', 'map-measure__actions');
    const undo = this.button('Deshacer', 'Quitar el último punto', () => {
      this.measurePts.pop();
      this.drawMeasure();
    });
    undo.disabled = !pts.length;
    const clear = this.button('Borrar', 'Empezar una medida nueva', () => {
      this.measurePts = [];
      this.drawMeasure();
    });
    const done = this.button('Terminar', 'Salir de medir (Esc)', () => this.setMeasuring(false));
    actions.append(undo, clear, done);
    this.measureEl.appendChild(actions);
  }

  /** Enciende o apaga el kilometraje en pantalla (las notas y el Word conservan su PK). */
  setPkVisible(on: boolean): void {
    this.prefs.pk = on;
    this.savePrefs();
    this.pkBtn.classList.toggle('is-on', on);
    for (const m of this.axisTicks) m.getElement().hidden = !on;
    this.lastKey = '';
    this.updateStation(this.time360());
  }

  get pkVisible(): boolean {
    return this.prefs.pk;
  }

  /** Muestra u oculta las etiquetas (calles, lugares de interés, poblados…). */
  setLabels(on: boolean): void {
    this.prefs.labels = on;
    this.savePrefs();
    this.refreshButtons();
    if (this.mapReady) this.applyLabels();
  }

  private applyLabels(): void {
    const map = this.map!;
    const v = this.prefs.labels ? 'visible' : 'none';
    for (const id of LABEL_LAYERS) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', v);
  }

  setTerrain(on: boolean): void {
    this.prefs.terrain = on;
    this.savePrefs();
    this.refreshButtons();
    if (this.mapReady) this.map!.setTerrain(on ? { source: 'dem', exaggeration: 1.2 } : null);
    this.lastKey = '';
  }

  private savePrefs(): void {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(this.prefs));
    } catch {
      /* sin almacenamiento */
    }
  }

  private refreshButtons(): void {
    this.modeBtn.textContent = `Vista: ${MODE_LABEL[this.prefs.mode]}`;
    this.modeBtn.title = `${MODE_TITLE[this.prefs.mode]} · clic para cambiar`;
    this.terrainBtn.classList.toggle('is-on', this.prefs.terrain);
    this.labelsBtn.classList.toggle('is-on', this.prefs.labels);
  }

  /** Segundo actual del video 360 (tiempo del control único menos el desfase de videos). */
  private time360(): number {
    return this.opts.sync.currentTime - this.opts.sync.getOffset();
  }

  private button(text: string, title: string, fn: () => void): HTMLButtonElement {
    const b = h('button', 'map-btn', text);
    b.type = 'button';
    b.title = title;
    b.addEventListener('click', fn);
    return b;
  }

  private source(id: string): maplibregl.GeoJSONSource | undefined {
    return this.map?.getSource(id) as maplibregl.GeoJSONSource | undefined;
  }

  private lineData(coords: [number, number][]): GeoJSONFeatureLine {
    return { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } };
  }

  private ensureMap(): void {
    if (this.map) return;
    const p0 = this.track?.points[0] ?? this.axis!.points[0];
    const map = new maplibregl.Map({
      container: this.mapEl,
      style: buildStyle(),
      center: [p0.lon, p0.lat],
      zoom: this.prefs.zoom,
      maxPitch: 80,
      // Más allá del 20 la imagen ampliada ya no aporta nada.
      maxZoom: 20,
      attributionControl: { compact: true },
      fadeDuration: 0,
    });
    this.map = map;
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
    // 'style.load' basta para añadir la ruta (no hace falta esperar a las teselas, que sin internet no llegan).
    map.on('style.load', () => this.onMapReady());
    if (map.isStyleLoaded()) this.onMapReady();
    // Teselas que no llegan (sin internet o servicio caído): aviso; la ruta se sigue viendo.
    map.on('error', () => {
      if (++this.tileErrors >= 3) this.notice(OFFLINE);
    });
    map.on('sourcedata', (e) => {
      if (e.tile && e.sourceId === 'sat') {
        this.tileErrors = 0;
        this.notice('');
      }
    });
    if (typeof navigator !== 'undefined' && navigator.onLine === false) this.notice(OFFLINE);
    // Zoom e inclinación elegidos con el ratón se recuerdan para la cámara.
    map.on('zoomend', (e) => {
      if (e.originalEvent) {
        this.prefs.zoom = map.getZoom();
        this.savePrefs();
      }
    });
    map.on('pitchend', (e) => {
      if (e.originalEvent && this.prefs.mode === 'drone') {
        this.prefs.pitch = map.getPitch();
        this.savePrefs();
      }
    });
    // Arrastrar o girar el mapa pasa a vista libre (si no, la cámara lo devolvería enseguida).
    map.on('dragstart', (e) => {
      if (e.originalEvent && this.prefs.mode !== 'free') this.setMode('free');
    });
    map.on('rotatestart', (e) => {
      if (e.originalEvent && this.prefs.mode !== 'free') this.setMode('free');
    });
    map.on('click', (e) => this.onMapClick(e));
    this.unsubNotes = this.opts.notes?.subscribe(() => this.drawNotes()) ?? null;
    this.opts.video360.addEventListener('loadedmetadata', () => this.recomputeTimes());
  }

  private onMapReady(): void {
    if (this.mapReady || !this.map) return;
    this.mapReady = true;
    // Créditos plegados en la (i): el panel es pequeño.
    this.mapEl.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
    if (this.prefs.terrain) this.map.setTerrain({ source: 'dem', exaggeration: 1.2 });
    this.applyLabels();
    if (this.kml) this.drawKml();
    if (this.axis) this.drawAxis();
    this.drawTrack();
  }

  private noticeUntil = 0;

  /** Aviso sobre el mapa. Un aviso `transient` (p. ej. un error de «Ir a PK») no lo pisa el de sin conexión. */
  private notice(text: string, transient = false): void {
    const now = Date.now();
    if (!transient && now < this.noticeUntil) return;
    if (transient) {
      this.noticeUntil = now + 4000;
      setTimeout(() => {
        if (Date.now() >= this.noticeUntil) this.notice('');
      }, 4100);
    }
    this.noticeEl.textContent = text;
    this.noticeEl.hidden = !text;
  }

  private recomputeTimes(): void {
    if (!this.track) return;
    this.times = pointTimes(this.track, this.opts.video360.duration, this.gpxOffset);
    this.drawNotes();
    this.lastKey = '';
    this.doneIndex = -1;
    this.update();
  }

  private drawTrack(): void {
    const map = this.map!;
    if (!this.track) return;
    const coords = this.track.points.map((p) => [p.lon, p.lat] as [number, number]);
    if (!map.getSource('route')) {
      map.addSource('route', { type: 'geojson', data: this.lineData(coords) });
      map.addSource('done', { type: 'geojson', data: this.lineData([]) });
      const layout = { 'line-join': 'round', 'line-cap': 'round' } as const;
      map.addLayer({ id: 'route-casing', type: 'line', source: 'route', layout, paint: { 'line-color': '#0d1117', 'line-width': 8, 'line-opacity': 0.55 } });
      map.addLayer({ id: 'route', type: 'line', source: 'route', layout, paint: { 'line-color': '#58a6ff', 'line-width': 4 } });
      map.addLayer({ id: 'done', type: 'line', source: 'done', layout, paint: { 'line-color': '#f2b705', 'line-width': 4 } });
    } else this.source('route')!.setData(this.lineData(coords));

    if (!this.marker) {
      const el = h('div', 'map-pos');
      el.title = 'Posición en este momento del video';
      this.marker = new maplibregl.Marker({ element: el })
        .setLngLat(coords[0])
        .addTo(map);
    }
    // Primer vistazo: toda la ruta; luego la cámara baja hasta la posición, como un dron.
    const b = new maplibregl.LngLatBounds(coords[0], coords[0]);
    for (const c of coords) b.extend(c);
    map.fitBounds(b, { padding: 30, pitch: 0, bearing: 0, duration: 0 });
    this.drawNotes();
    this.lastKey = '';
    this.doneIndex = -1;
    this.flyIn = this.prefs.mode !== 'free';
    this.update();
  }

  private clearNoteMarkers(): void {
    for (const m of this.noteMarkers) m.remove();
    this.noteMarkers = [];
  }

  private drawNotes(): void {
    this.clearNoteMarkers();
    if (!this.track || !this.map || !this.opts.notes || !this.times.length) return;
    for (const n of this.opts.notes.all()) {
      const p = positionAt(this.track.points, this.times, n.time);
      if (p.outside) continue;
      const el = h('button', 'map-note');
      el.type = 'button';
      el.style.background = noteColor(n);
      const label = `${formatTime(n.time)} · ${n.text || '(sin texto)'}`;
      el.title = label.length > 120 ? label.slice(0, 119) + '…' : label;
      el.setAttribute('aria-label', `Nota: ${el.title}`);
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        this.seek360(n.time);
        if (n.view && !this.opts.viewer?.isFlat) this.opts.viewer?.setView({ yaw: n.view.yaw, pitch: n.view.pitch });
      });
      this.noteMarkers.push(new maplibregl.Marker({ element: el }).setLngLat([p.lon, p.lat]).addTo(this.map));
    }
  }

  private onMapClick(e: maplibregl.MapMouseEvent): void {
    if (this.measuring) {
      this.measurePts.push({ lon: e.lngLat.lng, lat: e.lngLat.lat });
      this.drawMeasure();
      return;
    }
    if (!this.track || !this.map || !this.times.length) return;
    const t = timeNearest(this.track.points, this.times, { lat: e.lngLat.lat, lon: e.lngLat.lng });
    const p = positionAt(this.track.points, this.times, t);
    const px = this.map.project([p.lon, p.lat]);
    if (Math.hypot(px.x - e.point.x, px.y - e.point.y) > 30) return; // clic lejos de la ruta
    if (this.el.classList.contains('is-picking')) {
      // "Fijar aquí": el instante actual del 360 pasa a ser ese punto de la ruta.
      this.el.classList.remove('is-picking');
      this.setGpxOffset(this.gpxOffset + (this.time360() - t));
      return;
    }
    this.seek360(t);
  }

  private seek360(t360: number): void {
    this.opts.sync.seek(Math.max(0, t360 + this.opts.sync.getOffset()));
  }

  private start(): void {
    if (!this.unsubSync) this.unsubSync = this.opts.sync.on(() => this.update());
    // Se revisa en cada fotograma (la cámara de dron gira suavemente aunque el video esté en pausa).
    const loop = () => {
      this.update();
      this.raf = requestAnimationFrame(loop);
    };
    if (!this.raf) this.raf = requestAnimationFrame(loop);
  }

  private stop(): void {
    this.unsubSync?.();
    this.unsubSync = null;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  /** Mueve el marcador al instante actual, gira el cono según la vista 360 y lleva la cámara. */
  update(): void {
    const map = this.map;
    if (map && !this.mapReady && map.isStyleLoaded()) this.onMapReady();
    if (!this.track || !this.marker || !map || !this.mapReady || this.el.hidden || !this.times.length) return;
    const t = this.time360();
    const mode = this.prefs.mode;
    // En modo dron la cámara gira suavemente: seguir actualizando mientras no alcance el rumbo.
    const turning = mode === 'drone' && Math.abs(angleDelta(this.camBearing, this.heading)) > 0.3;
    const key = `${t.toFixed(2)}|${mode}`;
    if (key === this.lastKey && !turning && !this.flyIn) return;
    this.lastKey = key;

    const pts = this.track.points;
    const pos = positionAt(pts, this.times, t);
    const hd = headingAt(pts, this.times, t);
    if (hd !== null) this.heading = hd;
    const lngLat: [number, number] = [pos.lon, pos.lat];
    this.marker.setLngLat(lngLat);
    this.updateStation(t);
    const mEl = this.marker.getElement();
    mEl.classList.toggle('is-outside', pos.outside);

    // Tramo ya recorrido: se rehace solo al pasar de punto (las rutas pueden tener miles).
    if (pos.index !== this.doneIndex) {
      this.doneIndex = pos.index;
      this.doneCoords = pts.slice(0, pos.index + 1).map((p) => [p.lon, p.lat] as [number, number]);
    }
    this.source('done')?.setData(this.lineData([...this.doneCoords, lngLat]));

    if (mode === 'free') return;
    if (mode === 'drone') {
      // Giro suave hacia el rumbo de la marcha (evita sacudidas por el ruido del GPS).
      const d = angleDelta(this.camBearing, this.heading);
      this.camBearing = Math.abs(d) < 0.3 ? this.heading : this.camBearing + d * 0.08;
    } else this.camBearing = 0;
    const cam = {
      center: lngLat,
      bearing: this.camBearing,
      pitch: mode === 'drone' ? this.prefs.pitch : 0,
      zoom: this.prefs.zoom,
      // Con relieve, la cámara se coloca a la altura del terreno en la posición
      // (si no, en zonas altas quedaría por debajo del suelo).
      elevation: map.getTerrain() ? (map.queryTerrainElevation(lngLat) ?? 0) : 0,
    };
    if (this.flyIn) {
      this.flyIn = false;
      this.cameraOwned = true;
      map.once('moveend', () => (this.cameraOwned = false));
      map.flyTo({ ...cam, duration: 1800, essential: true });
      return;
    }
    // Mientras dura el vuelo inicial o el usuario hace zoom con la rueda, no pisar la cámara.
    if (this.cameraOwned || map.isZooming()) return;
    map.jumpTo(cam);
  }

  private updateStation(t: number): void {
    const r = this.stationAt(t);
    const show = !!this.axis && this.prefs.pk && !!this.track;
    this.pkEl.hidden = !show;
    this.stationBadge.hidden = !show;
    if (!show) return;
    if (!r) {
      this.pkEl.textContent = 'PK —';
      this.pkEl.title = 'La posición está fuera del eje';
      this.stationBadge.textContent = 'PK —';
      return;
    }
    const side = Math.abs(r.offset) < 0.5 ? 'sobre el eje' : `${Math.abs(r.offset).toFixed(1)} m ${r.offset > 0 ? 'dcha.' : 'izda.'}`;
    this.pkEl.textContent = `PK ${formatStation(r.station, 1)}`;
    this.pkEl.title = `Desplazamiento lateral: ${side}`;
    const sub = h('small', undefined, side);
    this.pkEl.append(sub);
    this.stationBadge.textContent = `PK ${formatStation(r.station)}`;
  }

  /**
   * Captura del mapa tal como se ve, con el punto de la posición dibujado encima (los marcadores
   * son HTML y no salen en el canvas). undefined si el mapa no está visible o no se puede leer.
   */
  snapshot(maxW = 560, maxH = 400): Promise<string | undefined> {
    const map = this.map;
    if (!map || !this.mapReady || !this.track || this.el.hidden || !this.el.isConnected) return Promise.resolve(undefined);
    return new Promise((resolve) => {
      let done = false;
      const finish = (v: string | undefined) => {
        if (done) return;
        done = true;
        resolve(v);
      };
      const capture = () => {
        // El búfer de WebGL solo se puede leer justo después de dibujar: se fuerza un fotograma.
        map.once('render', () => {
          try {
            const canvas = map.getCanvas();
            const rect = canvas.getBoundingClientRect();
            const ratio = canvas.width / Math.max(1, rect.width || canvas.width);
            // Nombres del KML, marcas de PK, notas, posición y PK actual son HTML encima del mapa.
            const overlays = this.el.querySelectorAll('.maplibregl-marker, .map-pk');
            finish(toJpeg(canvas, maxW, maxH, (ctx, scale) => drawOverlays(ctx, overlays, rect, ratio * scale)));
          } catch {
            finish(undefined);
          }
        });
        map.triggerRepaint();
      };
      // Con teselas o etiquetas aún cargando, se espera a que el mapa termine (como mucho 1,5 s).
      if (map.loaded()) capture();
      else {
        const t = setTimeout(capture, 1500);
        map.once('idle', () => {
          clearTimeout(t);
          capture();
        });
      }
      setTimeout(() => finish(undefined), 4000);
    });
  }

  /** Ruta del GPX y eje de kilometraje en [lon, lat], para el plano del informe y el KML. */
  routeLines(): { ruta?: [number, number][]; eje?: [number, number][] } {
    return {
      ...(this.track ? { ruta: this.track.points.map((p) => [p.lon, p.lat] as [number, number]) } : {}),
      ...(this.axis ? { eje: this.axis.points.map((p) => [p.lon, p.lat] as [number, number]) } : {}),
    };
  }

  /** Nombre del archivo del eje (.kml/.kmz), si hay. */
  get axisFileName(): string {
    return this.axis ? this.axisName : '';
  }

  destroy(): void {
    this.stop();
    this.unsubNotes?.();
    this.map?.remove();
    this.el.remove();
    this.reopenBtn.remove();
  }
}
