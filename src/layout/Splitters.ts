/**
 * Divisores arrastrables de la distribución principal:
 *  - vertical, entre el 360 (izquierda) y la columna derecha;
 *  - horizontal, entre las notas (arriba a la derecha) y el video convencional;
 *  - con mapa GPX, otro horizontal entre el video convencional y el mapa (abajo a la derecha).
 * Los tamaños se guardan en localStorage. Doble clic en un divisor vuelve al tamaño inicial;
 * con el foco en un divisor, las flechas lo mueven.
 */

export interface SplitSizes {
  /** Ancho de la columna del 360, en % del total. */
  x: number;
  /** Alto de las notas, en % de la columna derecha (sin mapa). */
  y: number;
  /** Con mapa: alto de las notas, en % de la columna derecha. */
  top: number;
  /** Con mapa: alto del mapa, en % de la columna derecha (el video convencional ocupa el resto). */
  map: number;
  /** Con mapa y sin video convencional: alto del mapa, en % de la columna derecha (notas el resto). */
  solo: number;
}

export const DEFAULT_SIZES: SplitSizes = { x: 60, y: 50, top: 30, map: 38, solo: 55 };
const KEY = 'visor360.layout';
const LIMITS = { x: [20, 85], y: [12, 88], top: [10, 70], map: [12, 75], solo: [12, 88] } as const;
/** Con mapa, el video convencional conserva al menos este % de la columna. */
const MIN_FLAT = 12;

export function clampSizes(s: Partial<SplitSizes>): SplitSizes {
  const c = (v: unknown, [lo, hi]: readonly [number, number], d: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
  const out = {
    x: c(s.x, LIMITS.x, DEFAULT_SIZES.x),
    y: c(s.y, LIMITS.y, DEFAULT_SIZES.y),
    top: c(s.top, LIMITS.top, DEFAULT_SIZES.top),
    map: c(s.map, LIMITS.map, DEFAULT_SIZES.map),
    solo: c(s.solo, LIMITS.solo, DEFAULT_SIZES.solo),
  };
  if (out.top + out.map > 100 - MIN_FLAT) out.map = Math.max(LIMITS.map[0], 100 - MIN_FLAT - out.top);
  if (out.top + out.map > 100 - MIN_FLAT) out.top = 100 - MIN_FLAT - out.map;
  return out;
}

/** Valores de grid-template para unos tamaños (fr para que el hueco del divisor no desborde). */
export function gridTemplates(s: SplitSizes): { cols: string; rows: string; rowsMap: string; rowsSolo: string } {
  const f = (n: number) => +n.toFixed(3);
  return {
    cols: `minmax(0, ${f(s.x)}fr) var(--gap) minmax(0, ${f(100 - s.x)}fr)`,
    rows: `minmax(0, ${f(s.y)}fr) var(--gap) minmax(0, ${f(100 - s.y)}fr)`,
    rowsMap: `minmax(0, ${f(s.top)}fr) var(--gap) minmax(0, ${f(100 - s.top - s.map)}fr) var(--gap) minmax(0, ${f(s.map)}fr)`,
    rowsSolo: `minmax(0, ${f(100 - s.solo)}fr) var(--gap) minmax(0, ${f(s.solo)}fr)`,
  };
}

function load(storage: Storage | null): SplitSizes {
  try {
    return clampSizes(JSON.parse(storage?.getItem(KEY) ?? '{}'));
  } catch {
    return { ...DEFAULT_SIZES };
  }
}

export class Splitters {
  readonly vertical: HTMLDivElement;
  readonly horizontal: HTMLDivElement;
  /** Entre el video convencional y el mapa (solo visible con mapa). */
  readonly horizontalMap: HTMLDivElement;
  private sizes: SplitSizes;
  private mapPane: HTMLElement | null = null;
  private flat = true;

  constructor(
    private layout: HTMLElement,
    /** Elementos que delimitan la columna derecha (arriba y abajo), para medir el divisor horizontal. */
    private rightTop: HTMLElement,
    private rightBottom: HTMLElement,
    private storage: Storage | null = globalThis.localStorage ?? null,
  ) {
    this.sizes = load(storage);
    this.vertical = this.make('v', 'Cambiar el ancho del visor 360 y de la columna derecha');
    this.horizontal = this.make('h', 'Cambiar el alto de las notas y del video convencional');
    this.horizontalMap = this.make('m', 'Cambiar el alto del video convencional y del mapa');
    layout.append(this.vertical, this.horizontal, this.horizontalMap);
    this.apply();
  }

  getSizes(): SplitSizes {
    return { ...this.sizes };
  }

  setSizes(s: Partial<SplitSizes>, save = true): void {
    this.sizes = clampSizes({ ...this.sizes, ...s });
    this.apply();
    if (save) {
      try {
        this.storage?.setItem(KEY, JSON.stringify(this.sizes));
      } catch {
        /* almacenamiento lleno o bloqueado: no pasa nada */
      }
    }
  }

  /** Muestra u oculta la fila del mapa (abajo a la derecha). */
  setMapPane(el: HTMLElement | null): void {
    this.mapPane = el;
    this.layout.classList.toggle('has-map', !!el);
    this.apply();
  }

  /** Con o sin video convencional en la columna derecha. */
  setFlat(present: boolean): void {
    this.flat = present;
    this.layout.classList.toggle('no-flat', !present);
    this.apply();
  }

  get hasMap(): boolean {
    return !!this.mapPane;
  }

  reset(axis?: keyof SplitSizes): void {
    this.setSizes(axis ? { [axis]: DEFAULT_SIZES[axis] } : DEFAULT_SIZES);
  }

  private apply(): void {
    const t = gridTemplates(this.sizes);
    this.layout.style.setProperty('--split-cols', t.cols);
    this.layout.style.setProperty('--split-rows', t.rows);
    this.layout.style.setProperty('--split-rows-map', t.rowsMap);
    this.layout.style.setProperty('--split-rows-solo', t.rowsSolo);
    this.vertical.setAttribute('aria-valuenow', String(Math.round(this.sizes.x)));
    this.horizontal.setAttribute('aria-valuenow', String(Math.round(this.mapPane ? this.sizes.top : this.sizes.y)));
    this.horizontalMap.setAttribute('aria-valuenow', String(Math.round(100 - (this.flat ? this.sizes.map : this.sizes.solo))));
  }

  /** Qué tamaño mueve cada divisor. */
  private axisOf(dir: 'v' | 'h' | 'm'): keyof SplitSizes {
    if (dir === 'v') return 'x';
    if (dir === 'm') return this.flat ? 'map' : 'solo';
    return this.mapPane ? 'top' : 'y';
  }

  /** Nuevo valor del tamaño a partir de la posición (en %) del divisor. */
  private valueFor(dir: 'v' | 'h' | 'm', pos: number): number {
    return dir === 'm' ? 100 - pos : pos;
  }

  private make(dir: 'v' | 'h' | 'm', label: string): HTMLDivElement {
    const axis = dir === 'v' ? 'x' : 'y';
    const el = document.createElement('div');
    el.className = `splitter splitter-${dir}`;
    el.tabIndex = 0;
    el.title = `${label} (arrastra; doble clic para restablecer)`;
    el.setAttribute('role', 'separator');
    el.setAttribute('aria-label', label);
    el.setAttribute('aria-orientation', dir === 'v' ? 'vertical' : 'horizontal');
    el.setAttribute('aria-valuemin', String(LIMITS[axis][0]));
    el.setAttribute('aria-valuemax', String(LIMITS[axis][1]));

    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      el.classList.add('is-dragging');
      document.body.classList.add(dir === 'v' ? 'is-resizing-x' : 'is-resizing-y');
      const move = (ev: PointerEvent) => this.setSizes({ [this.axisOf(dir)]: this.valueFor(dir, this.fraction(dir, ev)) }, false);
      const up = (ev: PointerEvent) => {
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerup', up);
        el.removeEventListener('pointercancel', up);
        el.classList.remove('is-dragging');
        document.body.classList.remove('is-resizing-x', 'is-resizing-y');
        if (el.hasPointerCapture(ev.pointerId)) el.releasePointerCapture(ev.pointerId);
        this.setSizes({}, true);
      };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    });
    el.addEventListener('dblclick', () => this.reset(this.axisOf(dir)));
    el.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 10 : 2;
      const keys: Record<string, number> =
        dir === 'v' ? { ArrowLeft: -step, ArrowRight: step } : { ArrowUp: -step, ArrowDown: step };
      if (e.key in keys) {
        e.preventDefault();
        e.stopPropagation(); // que no salte el video (←/→ del control único)
        const a = this.axisOf(dir);
        this.setSizes({ [a]: this.sizes[a] + (dir === 'm' ? -keys[e.key] : keys[e.key]) });
      } else if (e.key === 'Home' || e.key === 'Enter') {
        e.preventDefault();
        this.reset(this.axisOf(dir));
      }
    });
    return el;
  }

  /** Posición del puntero como % del eje del divisor. */
  private fraction(dir: 'v' | 'h' | 'm', e: PointerEvent): number {
    if (dir === 'v') {
      const r = this.layout.getBoundingClientRect();
      return r.width > 0 ? ((e.clientX - r.left) / r.width) * 100 : this.sizes.x;
    }
    const top = this.rightTop.getBoundingClientRect().top;
    const bottom = (this.mapPane ?? this.rightBottom).getBoundingClientRect().bottom;
    return bottom > top ? ((e.clientY - top) / (bottom - top)) * 100 : 50;
  }
}
