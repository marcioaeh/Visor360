import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import './map.css';
import { parseGpx, pointTimes, positionAt, headingAt, timeNearest, type GpxTrack } from './gpx';
import { buildStyle } from './style';
import { formatTime } from '../notes/format';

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
  view?: { yaw: number; pitch: number };
}

export interface MapPanelOptions {
  /** Panel donde va el mapa (abajo a la derecha). */
  container: HTMLElement;
  /** Avisa cuando el mapa se muestra u oculta, para ajustar la distribución. */
  onVisibilityChange?: (visible: boolean) => void;
  video360: HTMLVideoElement;
  sync: SyncLike;
  viewer?: { getView(): { yaw: number; pitch: number }; setView(v: { yaw?: number; pitch?: number }): void };
  notes?: { all(): readonly NoteLike[]; subscribe(fn: (n: readonly NoteLike[]) => void): () => void };
  /** Se llama cuando cambia algo que debe guardarse en el .json (desfase del GPX). */
  onChange?: () => void;
}

export type CameraMode = 'drone' | 'top' | 'free';
const PREFS_KEY = 'visor360.map';
interface Prefs {
  mode: CameraMode;
  terrain: boolean;
  zoom: number;
  pitch: number;
}
const DEFAULT_PREFS: Prefs = { mode: 'drone', terrain: false, zoom: 17, pitch: 62 };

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
 *  - el marcador lleva un cono hacia donde mira la vista 360
 *    (supuesto: el centro del video 360, yaw 0, mira hacia delante en el sentido de la marcha);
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
    bar.append(this.titleEl, offLabel, pick, this.modeBtn, this.terrainBtn, close);

    this.mapEl = h('div', 'map-canvas');
    this.noticeEl = h('div', 'map-notice');
    this.noticeEl.hidden = true;
    this.el.append(bar, this.mapEl, this.noticeEl);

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
    if (notify) this.opts.onChange?.();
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
    this.setVisible(false);
    this.reopenBtn.hidden = true;
  }

  setVisible(v: boolean): void {
    this.el.hidden = !v || !this.track;
    this.reopenBtn.hidden = v || !this.track;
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
    const p0 = this.track!.points[0];
    const map = new maplibregl.Map({
      container: this.mapEl,
      style: buildStyle(),
      center: [p0.lon, p0.lat],
      zoom: this.prefs.zoom,
      maxPitch: 80,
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
    this.drawTrack();
  }

  private notice(text: string): void {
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
      el.innerHTML = `<svg viewBox="-40 -40 80 80" width="80" height="80" aria-hidden="true">
        <path class="map-pos__cone" d="M0 0 L-17 -34 A38 38 0 0 1 17 -34 Z"/>
        <circle r="7" class="map-pos__dot"/></svg>`;
      this.marker = new maplibregl.Marker({ element: el, rotationAlignment: 'map', pitchAlignment: 'map' })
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
      const label = `${formatTime(n.time)} · ${n.text || '(sin texto)'}`;
      el.title = label.length > 120 ? label.slice(0, 119) + '…' : label;
      el.setAttribute('aria-label', `Nota: ${el.title}`);
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        this.seek360(n.time);
        if (n.view) this.opts.viewer?.setView({ yaw: n.view.yaw, pitch: n.view.pitch });
      });
      this.noteMarkers.push(new maplibregl.Marker({ element: el }).setLngLat([p.lon, p.lat]).addTo(this.map));
    }
  }

  private onMapClick(e: maplibregl.MapMouseEvent): void {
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
    // La vista 360 cambia aunque el video esté en pausa: se revisa en cada fotograma.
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
    const yaw = this.opts.viewer?.getView().yaw ?? 0;
    const mode = this.prefs.mode;
    // En modo dron la cámara gira suavemente: seguir actualizando mientras no alcance el rumbo.
    const turning = mode === 'drone' && Math.abs(angleDelta(this.camBearing, this.heading)) > 0.3;
    const key = `${t.toFixed(2)}|${yaw.toFixed(1)}|${mode}`;
    if (key === this.lastKey && !turning && !this.flyIn) return;
    this.lastKey = key;

    const pts = this.track.points;
    const pos = positionAt(pts, this.times, t);
    const hd = headingAt(pts, this.times, t);
    if (hd !== null) this.heading = hd;
    const lngLat: [number, number] = [pos.lon, pos.lat];
    const viewDir = this.heading + yaw;
    this.marker.setLngLat(lngLat).setRotation(viewDir);
    const mEl = this.marker.getElement();
    mEl.classList.toggle('is-outside', pos.outside);
    mEl.title = `Vista 360 hacia ${Math.round(((viewDir % 360) + 360) % 360)}° (0° = norte)`;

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

  destroy(): void {
    this.stop();
    this.unsubNotes?.();
    this.map?.remove();
    this.el.remove();
    this.reopenBtn.remove();
  }
}
