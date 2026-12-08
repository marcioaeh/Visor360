// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { Splitters, clampSizes, gridTemplates } from './Splitters';

function memStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, v),
  };
}

describe('divisores de paneles', () => {
  it('limita los tamaños y usa valores por defecto si faltan', () => {
    expect(clampSizes({ x: 5, y: 99 })).toEqual({ x: 20, y: 88, top: 30, map: 38, solo: 55 });
    expect(clampSizes({ x: Number.NaN })).toEqual({ x: 60, y: 50, top: 30, map: 38, solo: 55 });
    // con mapa, el video convencional conserva al menos un 12 %
    expect(clampSizes({ top: 60, map: 60 })).toMatchObject({ top: 60, map: 28 });
  });

  it('genera las plantillas del grid en fr', () => {
    expect(gridTemplates({ x: 70, y: 30, top: 30, map: 40, solo: 60 })).toEqual({
      cols: 'minmax(0, 70fr) var(--gap) minmax(0, 30fr)',
      rows: 'minmax(0, 30fr) var(--gap) minmax(0, 70fr)',
      rowsMap: 'minmax(0, 30fr) var(--gap) minmax(0, 30fr) var(--gap) minmax(0, 40fr)',
      rowsSolo: 'minmax(0, 40fr) var(--gap) minmax(0, 60fr)',
    });
  });

  it('guarda los tamaños, los recupera y se mueve con el teclado', () => {
    const storage = memStorage();
    const layout = document.createElement('div');
    const top = document.createElement('div');
    const bottom = document.createElement('div');
    const s = new Splitters(layout, top, bottom, storage);
    s.setSizes({ x: 72 });
    s.horizontal.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(s.getSizes()).toMatchObject({ x: 72, y: 52 });
    expect(layout.style.getPropertyValue('--split-cols')).toContain('72fr');

    const again = new Splitters(document.createElement('div'), top, bottom, storage);
    expect(again.getSizes()).toMatchObject({ x: 72, y: 52 });
    again.vertical.dispatchEvent(new MouseEvent('dblclick'));
    expect(again.getSizes().x).toBe(60);
  });

  it('con mapa: el divisor de arriba mueve las notas y el de abajo el mapa', () => {
    const layout = document.createElement('div');
    const s = new Splitters(layout, document.createElement('div'), document.createElement('div'), memStorage());
    s.setMapPane(document.createElement('div'));
    expect(layout.classList.contains('has-map')).toBe(true);
    s.horizontal.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    s.horizontalMap.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(s.getSizes()).toMatchObject({ y: 50, top: 32, map: 36 });
    expect(layout.style.getPropertyValue('--split-rows-map')).toContain('36fr');
    // sin video convencional, el divisor de abajo reparte notas y mapa
    s.setFlat(false);
    expect(layout.classList.contains('no-flat')).toBe(true);
    s.horizontalMap.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    expect(s.getSizes()).toMatchObject({ map: 36, solo: 57 });
    s.setMapPane(null);
    expect(layout.classList.contains('has-map')).toBe(false);
  });
});
