/**
 * Lectura de archivos .gpx y cálculo de la posición en un instante del video 360.
 *
 * Alineación de tiempos (supuesto):
 *  - Si los puntos traen <time>, el primer punto corresponde al segundo 0 del video 360
 *    y el resto se coloca según la diferencia de hora con él. Un desfase manual
 *    (`gpxOffset`, s) permite corregirlo: t_video = (hora − hora del primer punto) + gpxOffset.
 *  - Si no traen hora, se reparten por igual a lo largo de la duración del video 360
 *    (un punto por fotograma o cada cierto intervalo fijo encaja con este caso).
 */

export interface GpxPoint {
  lat: number;
  lon: number;
  ele?: number;
  /** Segundos desde el primer punto (si el GPX trae horas). */
  t?: number;
}

export interface GpxTrack {
  name: string;
  points: GpxPoint[];
  /** true si todos los puntos traen hora válida y creciente. */
  timed: boolean;
  /** Hora (ms epoch) del primer punto, si la hay. */
  startMs?: number;
}

/** Lee el texto de un .gpx. Usa los puntos de track; si no hay, los de ruta o waypoints. */
export function parseGpx(text: string, name = 'ruta.gpx'): GpxTrack {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('El archivo no es un GPX válido.');
  let nodes: Element[] = [];
  for (const tag of ['trkpt', 'rtept', 'wpt']) {
    nodes = Array.from(doc.getElementsByTagNameNS('*', tag));
    if (!nodes.length) nodes = Array.from(doc.getElementsByTagName(tag));
    if (nodes.length) break;
  }
  const child = (el: Element, tag: string) =>
    (el.getElementsByTagNameNS('*', tag)[0] ?? el.getElementsByTagName(tag)[0])?.textContent?.trim();

  const raw: { lat: number; lon: number; ele?: number; ms?: number }[] = [];
  for (const el of nodes) {
    const lat = parseFloat(el.getAttribute('lat') ?? '');
    const lon = parseFloat(el.getAttribute('lon') ?? '');
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const ele = parseFloat(child(el, 'ele') ?? '');
    const time = child(el, 'time');
    const ms = time ? Date.parse(time) : NaN;
    raw.push({ lat, lon, ele: Number.isFinite(ele) ? ele : undefined, ms: Number.isFinite(ms) ? ms : undefined });
  }
  if (raw.length < 2) throw new Error('El GPX necesita al menos dos puntos con coordenadas.');

  // Con hora: válida en todos y nunca hacia atrás (se toleran horas repetidas).
  let timed = raw.every((p) => p.ms !== undefined);
  if (timed) for (let i = 1; i < raw.length; i++) if (raw[i].ms! < raw[i - 1].ms!) timed = false;
  if (timed && raw[raw.length - 1].ms === raw[0].ms) timed = false;
  const startMs = timed ? raw[0].ms : undefined;
  const points: GpxPoint[] = raw.map((p) => ({
    lat: p.lat,
    lon: p.lon,
    ele: p.ele,
    t: timed ? (p.ms! - startMs!) / 1000 : undefined,
  }));
  const trkName = child(doc.documentElement, 'name');
  return { name: trkName || name, points, timed, startMs };
}

/** Tiempos (en segundos del video 360) de cada punto. */
export function pointTimes(track: GpxTrack, videoDuration: number, gpxOffset = 0): number[] {
  const n = track.points.length;
  if (track.timed) return track.points.map((p) => p.t! + gpxOffset);
  const span = videoDuration > 0 ? videoDuration : n - 1;
  return track.points.map((_, i) => (i / (n - 1)) * span + gpxOffset);
}

const R = 6371008.8;
const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

/** Distancia en metros entre dos puntos. */
export function distance(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Rumbo de a hacia b en grados (0 = norte, 90 = este). */
export function bearing(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const y = Math.sin(rad(b.lon - a.lon)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lon - a.lon));
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

export interface TrackPosition {
  lat: number;
  lon: number;
  /** Índice del punto anterior (o igual) al instante. */
  index: number;
  /** El instante cae antes del primer punto o después del último. */
  outside: boolean;
}

/** Posición interpolada en el instante t (s del video 360). `times` debe ser no decreciente. */
export function positionAt(points: GpxPoint[], times: number[], t: number): TrackPosition {
  const n = points.length;
  if (t <= times[0]) return { ...points[0], index: 0, outside: t < times[0] };
  if (t >= times[n - 1]) return { ...points[n - 1], index: n - 1, outside: t > times[n - 1] };
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid;
    else hi = mid;
  }
  const a = points[lo];
  const b = points[hi];
  const f = times[hi] > times[lo] ? (t - times[lo]) / (times[hi] - times[lo]) : 0;
  return { lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f, index: lo, outside: false };
}

/**
 * Rumbo de avance en t: de la posición actual hacia la de unos segundos después
 * (o desde unos segundos antes, al final). null si apenas hay movimiento.
 */
export function headingAt(points: GpxPoint[], times: number[], t: number, windowSec = 2, minMeters = 1.5): number | null {
  for (const w of [windowSec, windowSec * 3, windowSec * 10]) {
    let a = positionAt(points, times, t);
    let b = positionAt(points, times, t + w);
    if (distance(a, b) < minMeters) {
      b = a;
      a = positionAt(points, times, t - w);
    }
    if (distance(a, b) >= minMeters) return bearing(a, b);
  }
  return null;
}

/** Instante (s del video 360) del punto de la ruta más cercano a una coordenada. */
export function timeNearest(points: GpxPoint[], times: number[], ll: { lat: number; lon: number }): number {
  // Proyección local plana (suficiente a escala de una ruta).
  const k = Math.cos(rad(ll.lat));
  let best = Infinity;
  let bestT = times[0];
  for (let i = 0; i < points.length - 1; i++) {
    const ax = (points[i].lon - ll.lon) * k;
    const ay = points[i].lat - ll.lat;
    const bx = (points[i + 1].lon - ll.lon) * k;
    const by = points[i + 1].lat - ll.lat;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const f = len2 > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len2)) : 0;
    const px = ax + dx * f;
    const py = ay + dy * f;
    const d = px * px + py * py;
    if (d < best) {
      best = d;
      bestT = times[i] + (times[i + 1] - times[i]) * f;
    }
  }
  return bestT;
}
