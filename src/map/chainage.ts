/**
 * Kilometraje (progresivas / PK) a lo largo de un eje.
 *
 * - La distancia se mide sobre el eje en una proyección plana local (equirectangular
 *   centrada en el eje), suficiente para obras de decenas de kilómetros.
 * - PK = inicio + distancia recorrida sobre el eje desde su primer punto
 *   (o desde el último si el sentido está invertido).
 * - Un punto (p. ej. la posición GPS) se proyecta perpendicularmente al tramo más cercano.
 */
import type { LonLat } from './kml';

const R = 6371008.8;
const RAD = Math.PI / 180;

export interface StationResult {
  /** PK en metros. */
  station: number;
  /** Distancia lateral al eje en metros (+ derecha, − izquierda, según el sentido del PK). */
  offset: number;
  /** Proyección sobre el eje. */
  at: LonLat;
  /** La proyección cae antes del inicio o después del final del eje. */
  outside: boolean;
}

export class Alignment {
  readonly points: LonLat[];
  /** Distancia acumulada en metros desde el primer punto. */
  readonly cum: number[];
  readonly length: number;
  private lat0: number;
  private kx: number;
  private xy: { x: number; y: number }[];

  constructor(
    points: LonLat[],
    /** PK del inicio, en metros. */
    public start = 0,
    /** Contar desde el último punto hacia el primero. */
    public reversed = false,
  ) {
    if (points.length < 2) throw new Error('El eje necesita al menos dos puntos.');
    this.points = points;
    this.lat0 = points.reduce((a, p) => a + p.lat, 0) / points.length;
    this.kx = Math.cos(this.lat0 * RAD) * R * RAD;
    this.xy = points.map((p) => this.toXY(p));
    this.cum = [0];
    for (let i = 1; i < points.length; i++) {
      const a = this.xy[i - 1];
      const b = this.xy[i];
      this.cum.push(this.cum[i - 1] + Math.hypot(b.x - a.x, b.y - a.y));
    }
    this.length = this.cum[this.cum.length - 1];
  }

  private toXY(p: LonLat): { x: number; y: number } {
    return { x: p.lon * this.kx, y: p.lat * R * RAD };
  }

  /** Distancia sobre el eje (desde el primer punto) → PK. */
  stationOf(dist: number): number {
    return this.start + (this.reversed ? this.length - dist : dist);
  }

  /** PK → distancia sobre el eje desde el primer punto. */
  distOf(station: number): number {
    const d = station - this.start;
    return this.reversed ? this.length - d : d;
  }

  /** Punto del eje a una distancia (m) desde el primer punto. */
  pointAtDist(dist: number): LonLat {
    const d = Math.max(0, Math.min(this.length, dist));
    let lo = 0;
    let hi = this.cum.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.cum[mid] <= d) lo = mid;
      else hi = mid;
    }
    const seg = this.cum[hi] - this.cum[lo];
    const f = seg > 0 ? (d - this.cum[lo]) / seg : 0;
    const a = this.points[lo];
    const b = this.points[hi];
    return { lon: a.lon + (b.lon - a.lon) * f, lat: a.lat + (b.lat - a.lat) * f };
  }

  /** Proyecta un punto sobre el eje. */
  project(p: LonLat): StationResult {
    const q = this.toXY(p);
    let best = Infinity;
    let bestDist = 0;
    let bestSide = 0;
    let rawOutside = false;
    for (let i = 0; i < this.xy.length - 1; i++) {
      const a = this.xy[i];
      const b = this.xy[i + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len2 = dx * dx + dy * dy;
      const fRaw = len2 > 0 ? ((q.x - a.x) * dx + (q.y - a.y) * dy) / len2 : 0;
      const f = Math.max(0, Math.min(1, fRaw));
      const px = a.x + dx * f;
      const py = a.y + dy * f;
      const d2 = (q.x - px) ** 2 + (q.y - py) ** 2;
      if (d2 < best) {
        best = d2;
        bestDist = this.cum[i] + Math.sqrt(len2) * f;
        // Lado: producto vectorial (negativo = a la derecha del sentido de avance del eje).
        bestSide = dx * (q.y - a.y) - dy * (q.x - a.x);
        rawOutside = (i === 0 && fRaw < 0) || (i === this.xy.length - 2 && fRaw > 1);
      }
    }
    const lateral = Math.sqrt(best) * (bestSide < 0 ? 1 : -1) * (this.reversed ? -1 : 1);
    return { station: this.stationOf(bestDist), offset: lateral, at: this.pointAtDist(bestDist), outside: rawOutside };
  }

  /** Marcas cada `interval` metros de PK: PK redondos dentro del eje. */
  ticks(interval: number): { station: number; at: LonLat }[] {
    const s0 = this.stationOf(0);
    const s1 = this.stationOf(this.length);
    const lo = Math.min(s0, s1);
    const hi = Math.max(s0, s1);
    const out: { station: number; at: LonLat }[] = [];
    if (!(interval > 0)) return out;
    const first = Math.ceil(lo / interval - 1e-9) * interval;
    for (let s = first; s <= hi + 1e-6 && out.length < 5000; s += interval) {
      out.push({ station: s, at: this.pointAtDist(this.distOf(s)) });
    }
    return out;
  }
}

/** 1234.5 → "1+234.5" (decimales opcionales); negativos como "-0+050". */
export function formatStation(m: number, decimals = 0): string {
  const sign = m < 0 ? '-' : '';
  const a = Math.abs(m);
  const fixed = a.toFixed(decimals);
  const [int, dec] = fixed.split('.');
  const n = Number(int);
  const km = Math.floor(n / 1000);
  const rest = String(n % 1000).padStart(3, '0');
  return `${sign}${km}+${rest}${dec ? '.' + dec : ''}`;
}

/** "1+234.5", "1234.5" o "1+234" → metros; null si no es válido. */
export function parseStation(input: string): number | null {
  const s = input.trim().replace(',', '.');
  const m = /^(-?)(\d+)\+(\d{1,3}(?:\.\d+)?)$/.exec(s);
  if (m) return (m[1] ? -1 : 1) * (Number(m[2]) * 1000 + Number(m[3]));
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  return null;
}
