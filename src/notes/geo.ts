/**
 * Coordenadas de las notas: grados decimales (WGS84) y UTM (WGS84, zona calculada
 * automáticamente a partir de la longitud; p. ej. 16N en buena parte de Honduras).
 */

export interface NoteCoords {
  lat: number;
  lon: number;
}

export interface Utm {
  /** Zona y hemisferio, p. ej. "16N". */
  zona: string;
  este: number;
  norte: number;
}

const A = 6378137;
const F = 1 / 298.257223563;
const K0 = 0.9996;

/** Convierte latitud/longitud WGS84 a UTM (Transverse Mercator, serie de Krüger). */
export function toUtm(lat: number, lon: number): Utm {
  const zone = Math.min(60, Math.max(1, Math.floor((lon + 180) / 6) + 1));
  const lon0 = (zone - 1) * 6 - 180 + 3;
  const n = F / (2 - F);
  const a = (A / (1 + n)) * (1 + n ** 2 / 4 + n ** 4 / 64);
  const al = [
    n / 2 - (2 / 3) * n ** 2 + (5 / 16) * n ** 3,
    (13 / 48) * n ** 2 - (3 / 5) * n ** 3,
    (61 / 240) * n ** 3,
  ];
  const phi = (lat * Math.PI) / 180;
  const dl = ((lon - lon0) * Math.PI) / 180;
  const e = (2 * Math.sqrt(n)) / (1 + n);
  const t = Math.sinh(Math.atanh(Math.sin(phi)) - e * Math.atanh(e * Math.sin(phi)));
  const xi = Math.atan(t / Math.cos(dl));
  const eta = Math.atanh(Math.sin(dl) / Math.sqrt(1 + t * t));
  let E = eta;
  let N = xi;
  for (let j = 1; j <= 3; j++) {
    E += al[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
    N += al[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
  }
  const este = 500000 + K0 * a * E;
  let norte = K0 * a * N;
  if (lat < 0) norte += 10000000;
  return { zona: `${zone}${lat >= 0 ? 'N' : 'S'}`, este: Math.round(este * 100) / 100, norte: Math.round(norte * 100) / 100 };
}

/** "14.072345, -87.192112" */
export function formatDecimal(c: NoteCoords): string {
  return `${c.lat.toFixed(6)}, ${c.lon.toFixed(6)}`;
}

/** "16N 478123.4 E 1556123.9 N" */
export function formatUtm(u: Utm): string {
  return `${u.zona} ${u.este.toFixed(1)} E ${u.norte.toFixed(1)} N`;
}
