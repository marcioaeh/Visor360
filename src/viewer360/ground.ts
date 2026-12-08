/**
 * Medidas aproximadas sobre el suelo a partir de una sola imagen 360.
 *
 * Una imagen 360 no tiene profundidad, pero si la cámara está a una altura conocida `h`
 * sobre un pavimento plano, cada dirección que mira por debajo del horizonte corta el suelo
 * en un único punto: a una distancia horizontal h / tan(ángulo bajo el horizonte).
 * Con esos puntos se miden distancias (anchos de carril, de calzada) y áreas (baches).
 *
 * Marco local: `f` hacia delante (yaw 0, centro del video), `r` a la derecha, `u` hacia arriba.
 * La inclinación de la cámara se corrige con dos ángulos (grados):
 *  - `cabeceo`: positivo si el horizonte real se ve por encima del centro, mirando al frente
 *    (la cámara apunta un poco hacia abajo).
 *  - `alabeo`: positivo si el horizonte real se ve más alto a la derecha que a la izquierda.
 * En la app se ajustan mirando la línea de horizonte que se dibuja sobre la imagen.
 */

export interface Direction {
  /** Grados a izquierda/derecha; 0 = centro del video equirectangular, + = derecha. */
  yaw: number;
  /** Grados sobre (+) o bajo (-) el horizonte de la imagen. */
  pitch: number;
}

export interface GroundParams {
  /** Altura de la cámara sobre el suelo, en metros. */
  altura: number;
  cabeceo?: number;
  alabeo?: number;
}

/** Punto sobre el suelo, en metros: `f` hacia delante, `r` a la derecha de la cámara. */
export interface GroundPoint {
  f: number;
  r: number;
}

type Vec = [number, number, number]; // [f, r, u]

const RAD = Math.PI / 180;

/** Distancia máxima que se acepta para un punto (más lejos el error se dispara). */
export const MAX_GROUND_DISTANCE = 60;

export function directionToVec({ yaw, pitch }: Direction): Vec {
  const cy = Math.cos(yaw * RAD);
  const sy = Math.sin(yaw * RAD);
  const cp = Math.cos(pitch * RAD);
  return [cp * cy, cp * sy, Math.sin(pitch * RAD)];
}

export function vecToDirection([f, r, u]: Vec): Direction {
  const n = Math.hypot(f, r, u) || 1;
  return { yaw: Math.atan2(r, f) / RAD, pitch: Math.asin(Math.max(-1, Math.min(1, u / n))) / RAD };
}

/** De la imagen (cámara inclinada) al marco nivelado. */
export function level(v: Vec, p: GroundParams): Vec {
  const a = (p.cabeceo ?? 0) * RAD;
  const b = (p.alabeo ?? 0) * RAD;
  let [f, r, u] = v;
  // Cabeceo: lo que en la imagen está `a` grados sobre el centro (al frente) es el horizonte real.
  [f, u] = [f * Math.cos(a) + u * Math.sin(a), -f * Math.sin(a) + u * Math.cos(a)];
  // Alabeo: lo que en la imagen está `b` grados por encima a la derecha es el horizonte real.
  [r, u] = [r * Math.cos(b) + u * Math.sin(b), -r * Math.sin(b) + u * Math.cos(b)];
  return [f, r, u];
}

/** Inversa de `level`: del marco nivelado a la imagen. */
export function unlevel(v: Vec, p: GroundParams): Vec {
  const a = (p.cabeceo ?? 0) * RAD;
  const b = (p.alabeo ?? 0) * RAD;
  let [f, r, u] = v;
  [r, u] = [r * Math.cos(b) - u * Math.sin(b), r * Math.sin(b) + u * Math.cos(b)];
  [f, u] = [f * Math.cos(a) - u * Math.sin(a), f * Math.sin(a) + u * Math.cos(a)];
  return [f, r, u];
}

/**
 * Punto del suelo que se ve en una dirección de la imagen, o null si la dirección
 * no corta el suelo (por encima del horizonte) o lo corta demasiado lejos.
 */
export function groundPoint(d: Direction, p: GroundParams): GroundPoint | null {
  const [f, r, u] = level(directionToVec(d), p);
  if (u >= -1e-6) return null;
  const t = p.altura / -u;
  const g = { f: f * t, r: r * t };
  if (Math.hypot(g.f, g.r) > MAX_GROUND_DISTANCE) return null;
  return g;
}

/** Dirección de la imagen en la que se ve un punto del suelo. */
export function directionOf(g: GroundPoint, p: GroundParams): Direction {
  return vecToDirection(unlevel([g.f, g.r, -p.altura], p));
}

/** Longitud de la polilínea, en metros. */
export function pathLength(pts: GroundPoint[]): number {
  let d = 0;
  for (let i = 1; i < pts.length; i++) d += Math.hypot(pts[i].f - pts[i - 1].f, pts[i].r - pts[i - 1].r);
  return d;
}

/** Perímetro del polígono cerrado, en metros. */
export function perimeter(pts: GroundPoint[]): number {
  if (pts.length < 3) return pathLength(pts);
  return pathLength([...pts, pts[0]]);
}

/** Área del polígono (cerrado automáticamente), en m². 0 con menos de 3 puntos. */
export function polygonArea(pts: GroundPoint[]): number {
  if (pts.length < 3) return 0;
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    s += a.f * b.r - b.f * a.r;
  }
  return Math.abs(s) / 2;
}

/**
 * Error aproximado (m) de la distancia horizontal a un punto a `dist` metros cuando
 * la dirección se marca con un error angular `errDeg`: Δd ≈ (d² + h²) / h · Δθ.
 */
export function rangeError(dist: number, altura: number, errDeg = 0.3): number {
  return ((dist * dist + altura * altura) / altura) * errDeg * RAD;
}

/** 3.456 → "3,46 m" (coma decimal, como en el resto de la app en español). */
export function fmtM(m: number): string {
  return `${m.toFixed(2).replace('.', ',')} m`;
}

export function fmtM2(m2: number): string {
  return `${m2.toFixed(2).replace('.', ',')} m²`;
}
