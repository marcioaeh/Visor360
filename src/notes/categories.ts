/**
 * Categorías de nota para inspección vial. Cada una tiene su color (el de la marca en la barra,
 * la lista, el mapa y los informes). Las notas sin categoría cuentan como «Sin categoría».
 */
export interface Category {
  id: string;
  name: string;
  color: string;
}

export const CATEGORIES: readonly Category[] = [
  { id: 'bache', name: 'Bache', color: '#e5534b' },
  { id: 'fisura', name: 'Fisura / grieta', color: '#f0883e' },
  { id: 'senal', name: 'Señalización / defensas', color: '#f2b705' },
  { id: 'drenaje', name: 'Drenaje', color: '#58a6ff' },
  { id: 'talud', name: 'Talud / deslizamiento', color: '#bc8cff' },
  { id: 'estructura', name: 'Puente / estructura', color: '#db61a2' },
  { id: 'vegetacion', name: 'Vegetación / limpieza', color: '#3fb950' },
  { id: 'afectacion', name: 'Afectación', color: '#c08552' },
  { id: 'interes', name: 'Punto de interés', color: '#39c5cf' },
  { id: 'otro', name: 'Otro', color: '#e6edf3' },
];

/** Filtro para las notas sin categoría. */
export const NO_CATEGORY = '';
export const NO_CATEGORY_NAME = 'Sin categoría';

export function categoryById(id: string | undefined): Category | undefined {
  return id ? CATEGORIES.find((c) => c.id === id) : undefined;
}

export function isCategory(v: unknown): v is string {
  return typeof v === 'string' && CATEGORIES.some((c) => c.id === v);
}

export function categoryName(id: string | undefined): string {
  return categoryById(id)?.name ?? NO_CATEGORY_NAME;
}

/** Conteo por categoría en el orden de CATEGORIES (y «Sin categoría» al final); solo las que tienen notas. */
export function countByCategory(notes: readonly { categoria?: string }[]): { id: string; name: string; color: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const n of notes) {
    const k = isCategory(n.categoria) ? n.categoria : NO_CATEGORY;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const out = CATEGORIES.filter((c) => counts.has(c.id)).map((c) => ({ ...c, count: counts.get(c.id)! }));
  if (counts.has(NO_CATEGORY)) out.push({ id: NO_CATEGORY, name: NO_CATEGORY_NAME, color: '#8b949e', count: counts.get(NO_CATEGORY)! });
  return out;
}

const KEY = 'visor360.noteCategory';
/** Última categoría elegida: las notas nuevas la usan. */
export function lastCategory(): string {
  try {
    const v = localStorage.getItem(KEY) ?? '';
    return isCategory(v) ? v : NO_CATEGORY;
  } catch {
    return NO_CATEGORY;
  }
}
export function rememberCategory(id: string): void {
  try {
    localStorage.setItem(KEY, id);
  } catch {
    /* sin almacenamiento */
  }
}

/** Selector de categoría (lista desplegable). Elegir una cambia también el color de la marca. */
export function categorySelect(current: string, onPick: (id: string) => void): HTMLSelectElement {
  const sel = document.createElement('select');
  sel.className = 'notes-category';
  sel.title = 'Tipo de nota';
  sel.setAttribute('aria-label', 'Tipo de nota');
  const none = document.createElement('option');
  none.value = NO_CATEGORY;
  none.textContent = `— ${NO_CATEGORY_NAME} —`;
  sel.appendChild(none);
  for (const c of CATEGORIES) {
    const o = document.createElement('option');
    o.value = c.id;
    o.textContent = `● ${c.name}`;
    o.style.color = c.color === '#e6edf3' ? '' : c.color;
    sel.appendChild(o);
  }
  sel.value = isCategory(current) ? current : NO_CATEGORY;
  sel.addEventListener('change', () => onPick(sel.value));
  return sel;
}
