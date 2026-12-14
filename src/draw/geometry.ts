/**
 * Geometría del dibujo en el visor 360: pasar de un punto del fotograma equirectangular
 * (u, v) a una dirección en la esfera, y de ahí a la pantalla con la vista actual.
 * Mismas convenciones que Viewer360: yaw 0 = centro del video, + = derecha; pitch + = arriba.
 */

export type V3 = [number, number, number];

const RAD = Math.PI / 180;

/** Dirección (unitaria) a la que mira yaw/pitch en grados. Igual que la cámara de Viewer360. */
export function dirFromYawPitch(yaw: number, pitch: number): V3 {
  const lon = yaw * RAD;
  const lat = pitch * RAD;
  return [-Math.cos(lat) * Math.cos(lon), Math.sin(lat), -Math.cos(lat) * Math.sin(lon)];
}

/** Punto del fotograma equirectangular (u: 0 izquierda → 1 derecha, v: 0 arriba → 1 abajo) a dirección. */
export function uvToDir(u: number, v: number): V3 {
  return dirFromYawPitch((u - 0.5) * 360, (0.5 - v) * 180);
}

/** Dirección a punto del fotograma equirectangular (u en [0, 1), v en [0, 1]). */
export function dirToUv(d: V3): [number, number] {
  const n = Math.hypot(d[0], d[1], d[2]) || 1;
  const lat = Math.asin(Math.max(-1, Math.min(1, d[1] / n)));
  const lon = Math.atan2(-d[2], -d[0]);
  let u = lon / (2 * Math.PI) + 0.5;
  if (u >= 1) u -= 1;
  if (u < 0) u += 1;
  return [u, 0.5 - lat / Math.PI];
}

function dot(a: V3, b: V3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: V3, b: V3): V3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function norm(a: V3): V3 {
  const n = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / n, a[1] / n, a[2] / n];
}

/** Cámara del visor 360: vista en grados y tamaño del panel en píxeles CSS. */
export interface Cam360 {
  yaw: number;
  pitch: number;
  /** Campo de visión vertical en grados. */
  fov: number;
  w: number;
  h: number;
}

/** Ejes de la cámara (adelante, derecha, arriba) y escala de proyección. */
export class Projector {
  readonly f: V3;
  readonly r: V3;
  readonly up: V3;
  private readonly t: number;
  private readonly aspect: number;

  constructor(readonly cam: Cam360) {
    this.f = dirFromYawPitch(cam.yaw, cam.pitch);
    this.r = norm(cross(this.f, [0, 1, 0]));
    this.up = cross(this.r, this.f);
    this.t = Math.tan((cam.fov * RAD) / 2);
    this.aspect = cam.w / cam.h;
  }

  /** Profundidad (coseno con la dirección de la mirada): > 0 delante de la cámara. */
  depth(d: V3): number {
    return dot(d, this.f);
  }

  /** Proyección a píxeles del panel. Solo vale para puntos delante (depth > 0). */
  toScreen(d: V3): [number, number] {
    const z = dot(d, this.f);
    const ax = dot(d, this.r) / z / (this.t * this.aspect);
    const ay = dot(d, this.up) / z / this.t;
    return [((ax + 1) / 2) * this.cam.w, ((1 - ay) / 2) * this.cam.h];
  }

  /** Dirección que se ve en un punto del panel (píxeles). */
  fromScreen(x: number, y: number): V3 {
    const ax = ((2 * x) / this.cam.w - 1) * this.t * this.aspect;
    const ay = (1 - (2 * y) / this.cam.h) * this.t;
    return norm([
      this.f[0] + this.r[0] * ax + this.up[0] * ay,
      this.f[1] + this.r[1] * ax + this.up[1] * ay,
      this.f[2] + this.r[2] * ax + this.up[2] * ay,
    ]);
  }

  /** Píxeles que ocupa en el centro de la pantalla una «unidad de video» (el alto entero, 180°). */
  videoUnitPx(): number {
    return (this.cam.h / (2 * this.t)) * Math.PI;
  }

  /**
   * Segmento entre dos direcciones, recortado a lo que queda delante de la cámara.
   * Un arco de círculo máximo se proyecta como recta, así que basta con los extremos.
   * null si queda entero detrás.
   */
  segment(a: V3, b: V3, near = 0.02): [[number, number], [number, number]] | null {
    const da = this.depth(a);
    const db = this.depth(b);
    if (da < near && db < near) return null;
    // Ángulo grande (> ~170°): el arco corto no es el de la cuerda; no se dibuja.
    if (dot(a, b) < -0.98) return null;
    let p = a;
    let q = b;
    if (da < near) p = lerpTo(a, b, (near - da) / (db - da));
    else if (db < near) q = lerpTo(a, b, (near - da) / (db - da));
    return [this.toScreen(p), this.toScreen(q)];
  }
}

function lerpTo(a: V3, b: V3, k: number): V3 {
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}
