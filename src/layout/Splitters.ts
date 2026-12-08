/**
 * Divisores arrastrables de la distribución principal:
 *  - vertical, entre el 360 (izquierda) y la columna derecha;
 *  - horizontal, entre las notas (arriba a la derecha) y el video convencional (abajo).
 * Los tamaños se guardan en localStorage. Doble clic en un divisor vuelve al tamaño inicial;
 * con el foco en un divisor, las flechas lo mueven.
 */

export interface SplitSizes {
  /** Ancho de la columna del 360, en % del total. */
  x: number;
  /** Alto de las notas, en % de la columna derecha. */
  y: number;
}

export const DEFAULT_SIZES: SplitSizes = { x: 60, y: 50 };
const KEY = 'visor360.layout';
const LIMITS = { x: [20, 85], y: [12, 88] } as const;

export function clampSizes(s: Partial<SplitSizes>): SplitSizes {
  const c = (v: unknown, [lo, hi]: readonly [number, number], d: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
  return { x: c(s.x, LIMITS.x, DEFAULT_SIZES.x), y: c(s.y, LIMITS.y, DEFAULT_SIZES.y) };
}

/** Valores de grid-template para unos tamaños (fr para que el hueco del divisor no desborde). */
export function gridTemplates(s: SplitSizes): { cols: string; rows: string } {
  const f = (n: number) => +n.toFixed(3);
  return {
    cols: `minmax(0, ${f(s.x)}fr) var(--gap) minmax(0, ${f(100 - s.x)}fr)`,
    rows: `minmax(0, ${f(s.y)}fr) var(--gap) minmax(0, ${f(100 - s.y)}fr)`,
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
  private sizes: SplitSizes;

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
    layout.append(this.vertical, this.horizontal);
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

  reset(axis?: 'x' | 'y'): void {
    this.setSizes(axis ? { [axis]: DEFAULT_SIZES[axis] } : DEFAULT_SIZES);
  }

  private apply(): void {
    const t = gridTemplates(this.sizes);
    this.layout.style.setProperty('--split-cols', t.cols);
    this.layout.style.setProperty('--split-rows', t.rows);
    this.vertical.setAttribute('aria-valuenow', String(Math.round(this.sizes.x)));
    this.horizontal.setAttribute('aria-valuenow', String(Math.round(this.sizes.y)));
  }

  private make(dir: 'v' | 'h', label: string): HTMLDivElement {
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
      const move = (ev: PointerEvent) => this.setSizes({ [axis]: this.fraction(dir, ev) }, false);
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
    el.addEventListener('dblclick', () => this.reset(axis));
    el.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 10 : 2;
      const keys: Record<string, number> =
        dir === 'v' ? { ArrowLeft: -step, ArrowRight: step } : { ArrowUp: -step, ArrowDown: step };
      if (e.key in keys) {
        e.preventDefault();
        e.stopPropagation(); // que no salte el video (←/→ del control único)
        this.setSizes({ [axis]: this.sizes[axis] + keys[e.key] });
      } else if (e.key === 'Home' || e.key === 'Enter') {
        e.preventDefault();
        this.reset(axis);
      }
    });
    return el;
  }

  /** Posición del puntero como % del eje del divisor. */
  private fraction(dir: 'v' | 'h', e: PointerEvent): number {
    if (dir === 'v') {
      const r = this.layout.getBoundingClientRect();
      return r.width > 0 ? ((e.clientX - r.left) / r.width) * 100 : this.sizes.x;
    }
    const top = this.rightTop.getBoundingClientRect().top;
    const bottom = this.rightBottom.getBoundingClientRect().bottom;
    return bottom > top ? ((e.clientY - top) / (bottom - top)) * 100 : this.sizes.y;
  }
}
