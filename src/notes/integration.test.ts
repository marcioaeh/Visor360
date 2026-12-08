// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { attachNotes } from './attach';

/** Simula window.visor.sync: línea temporal del maestro (convencional = 360 + offset). */
function fakeSync(offset: number, duration: number) {
  const listeners = new Set<() => void>();
  const s = {
    seeks: [] as number[],
    offset,
    duration,
    seek(t: number) { s.seeks.push(t); },
    getOffset: () => s.offset,
    setOffset(v: number) { s.offset = v; listeners.forEach((f) => f()); },
    on(fn: () => void) { listeners.add(fn); return () => listeners.delete(fn); },
  };
  return s;
}

function setup(offset: number) {
  const sync = fakeSync(offset, 100);
  const markersEl = document.createElement('div');
  (window as unknown as { visor: unknown }).visor = { sync, controlBar: { markersEl } };
  const slot = document.createElement('div');
  const media = document.createElement('video');
  Object.defineProperty(media, 'duration', { value: 90, configurable: true });
  const notes = attachNotes({ slot, media });
  return { sync, markersEl, notes };
}

afterEach(() => {
  delete (window as unknown as { visor?: unknown }).visor;
  localStorage.clear();
});

describe('notas + sincronización con desfase', () => {
  it('al saltar a una nota traduce el tiempo del 360 al del maestro', () => {
    const { sync, markersEl, notes } = setup(10);
    notes.store.add(20, 'palmada');
    markersEl.querySelector<HTMLButtonElement>('.notes-marker')!.click();
    expect(sync.seeks).toEqual([30]);
  });

  it('pinta el marcador sobre la barra del maestro y lo mueve si cambia el desfase', () => {
    const { sync, markersEl, notes } = setup(10);
    notes.store.add(20, 'palmada');
    const left = () => markersEl.querySelector<HTMLElement>('.notes-marker')!.style.left;
    expect(left()).toBe('30%');
    sync.setOffset(-5);
    expect(left()).toBe('15%');
  });
});
