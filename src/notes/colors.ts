/** Colores para las marcas de las notas (barra de tiempo, lista y mapa). */
export const NOTE_COLORS: readonly { value: string; name: string }[] = [
  { value: '#f2b705', name: 'Amarillo' },
  { value: '#f0883e', name: 'Naranja' },
  { value: '#e5534b', name: 'Rojo' },
  { value: '#db61a2', name: 'Rosa' },
  { value: '#bc8cff', name: 'Morado' },
  { value: '#58a6ff', name: 'Azul' },
  { value: '#3fb950', name: 'Verde' },
  { value: '#c08552', name: 'Marrón' },
  { value: '#39c5cf', name: 'Cian' },
  { value: '#e6edf3', name: 'Blanco' },
];
export const DEFAULT_NOTE_COLOR = NOTE_COLORS[0].value;

export function isColor(v: unknown): v is string {
  return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
}

/** Color de una nota (el de por defecto si no tiene). */
export function noteColor(n: { color?: string }): string {
  return isColor(n.color) ? n.color : DEFAULT_NOTE_COLOR;
}

const KEY = 'visor360.noteColor';
/** Último color elegido: las notas nuevas lo usan. */
export function lastColor(): string {
  try {
    const v = localStorage.getItem(KEY);
    return isColor(v) ? v : DEFAULT_NOTE_COLOR;
  } catch {
    return DEFAULT_NOTE_COLOR;
  }
}
export function rememberColor(c: string): void {
  try {
    localStorage.setItem(KEY, c);
  } catch {
    /* sin almacenamiento */
  }
}

/** Fila de muestras de color; `onPick` recibe el color elegido. */
export function colorPicker(current: string, onPick: (c: string) => void): HTMLElement {
  const row = document.createElement('div');
  row.className = 'notes-colors';
  row.setAttribute('role', 'radiogroup');
  row.setAttribute('aria-label', 'Color de la marca');
  const paint = (sel: string) => {
    for (const b of row.querySelectorAll<HTMLButtonElement>('button')) {
      const on = b.dataset.color === sel;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-checked', String(on));
    }
  };
  for (const c of NOTE_COLORS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'notes-color';
    b.dataset.color = c.value;
    b.style.background = c.value;
    b.title = c.name;
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-label', c.name);
    b.addEventListener('click', () => {
      paint(c.value);
      onPick(c.value);
    });
    row.appendChild(b);
  }
  paint(current);
  return row;
}
