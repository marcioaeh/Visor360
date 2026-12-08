/**
 * Medidas sobre el mapa: longitud de una polilínea y área del polígono que forman sus puntos.
 * Se mide en una proyección plana local (equirectangular centrada en los puntos), con error
 * despreciable a escala de obra (unos pocos km).
 */
import type { LonLat } from './kml';

const R = 6371008.8;
const RAD = Math.PI / 180;

function toLocal(pts: LonLat[]): { x: number; y: number }[] {
  const lat0 = pts.reduce((a, p) => a + p.lat, 0) / Math.max(1, pts.length);
  const kx = Math.cos(lat0 * RAD) * R * RAD;
  const ky = R * RAD;
  return pts.map((p) => ({ x: p.lon * kx, y: p.lat * ky }));
}

/** Longitud de la polilínea, en metros. */
export function pathLength(pts: LonLat[]): number {
  const xy = toLocal(pts);
  let d = 0;
  for (let i = 1; i < xy.length; i++) d += Math.hypot(xy[i].x - xy[i - 1].x, xy[i].y - xy[i - 1].y);
  return d;
}

/** Área del polígono (cerrado automáticamente), en m². 0 con menos de 3 puntos. */
export function polygonArea(pts: LonLat[]): number {
  if (pts.length < 3) return 0;
  const xy = toLocal(pts);
  let s = 0;
  for (let i = 0; i < xy.length; i++) {
    const a = xy[i];
    const b = xy[(i + 1) % xy.length];
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
}

/** 12.345 → "12.35 m"; 1534 → "1.534 km". */
export function formatDistance(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(3)} km` : `${m.toFixed(2)} m`;
}

/** 850 → "850.0 m²"; 25000 → "25000.0 m² (2.500 ha)". */
export function formatArea(m2: number): string {
  const base = `${m2.toFixed(1)} m²`;
  return m2 >= 10000 ? `${base} (${(m2 / 10000).toFixed(3)} ha)` : base;
}
