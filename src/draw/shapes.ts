/**
 * Dibujos sobre el video (flechas, rectángulos, elipses, trazo libre y texto).
 *
 * Los puntos se guardan en coordenadas del fotograma del video: [u, v] con u de 0 (izquierda)
 * a 1 (derecha) y v de 0 (arriba) a 1 (abajo). En un video 360 (equirectangular) eso equivale
 * a una dirección en la esfera, así que el dibujo sigue al girar la vista; en un video normal,
 * sigue al zoom y al desplazamiento. Si se cambia el modo, el dibujo queda sobre los mismos píxeles.
 */

export type ShapeKind = 'flecha' | 'rect' | 'elipse' | 'trazo' | 'polilinea' | 'poligono' | 'texto';

export interface Shape {
  tipo: ShapeKind;
  /** Color #rrggbb. */
  color: string;
  /** Grosor de la línea en píxeles de pantalla. */
  grosor: number;
  /** Puntos [u, v] en fracción del fotograma (ver arriba). Rect, elipse y polígono: contorno cerrado. */
  pts: [number, number][];
  /** Solo en texto. */
  texto?: string;
  /** Alto de la letra, en fracción del alto del video (texto). */
  tam?: number;
}

const KINDS: readonly ShapeKind[] = ['flecha', 'rect', 'elipse', 'trazo', 'polilinea', 'poligono', 'texto'];
const MAX_SHAPES = 200;
const MAX_POINTS = 2000;

/** Colores de la paleta de dibujo. */
export const DRAW_COLORS = ['#ff3b30', '#ffcc00', '#34c759', '#39c5cf', '#ffffff', '#111111'] as const;
/** Grosores (px): fino, medio, grueso. */
export const DRAW_WIDTHS = [2, 4, 7] as const;

/** Redondea a 5 decimales (≈ 0,1 px en un video 8K): el .json queda pequeño. */
export function roundPt(p: [number, number]): [number, number] {
  return [Math.round(p[0] * 1e5) / 1e5, Math.round(p[1] * 1e5) / 1e5];
}

/** Valida y limpia una lista de dibujos leída del .json. undefined si no queda ninguno. */
export function validShapes(raw: unknown): Shape[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: Shape[] = [];
  for (const r of raw.slice(0, MAX_SHAPES)) {
    if (!r || typeof r !== 'object') continue;
    const s = r as Partial<Shape>;
    if (!KINDS.includes(s.tipo as ShapeKind)) continue;
    if (!Array.isArray(s.pts)) continue;
    const pts: [number, number][] = [];
    for (const p of s.pts.slice(0, MAX_POINTS)) {
      if (Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])) pts.push(roundPt([p[0], Math.min(1, Math.max(0, p[1]))]));
    }
    const need = s.tipo === 'texto' ? 1 : s.tipo === 'poligono' ? 3 : 2;
    if (pts.length < need) continue;
    const shape: Shape = {
      tipo: s.tipo as ShapeKind,
      color: typeof s.color === 'string' && /^#[0-9a-f]{6}$/i.test(s.color) ? s.color.toLowerCase() : DRAW_COLORS[0],
      grosor: Number.isFinite(s.grosor) ? Math.min(20, Math.max(1, s.grosor as number)) : DRAW_WIDTHS[1],
      pts,
    };
    if (s.tipo === 'texto') {
      const t = typeof s.texto === 'string' ? s.texto.trim().slice(0, 300) : '';
      if (!t) continue;
      shape.texto = t;
      shape.tam = Number.isFinite(s.tam) && (s.tam as number) > 0 ? Math.min(0.5, s.tam as number) : 0.03;
    }
    out.push(shape);
  }
  return out.length ? out : undefined;
}
