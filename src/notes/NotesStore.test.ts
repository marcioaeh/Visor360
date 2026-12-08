import { describe, expect, it } from 'vitest';
import { NotesStore } from './NotesStore';
import { formatTime, parseTime, toMarkdown } from './format';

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

describe('NotesStore', () => {
  it('mantiene las notas ordenadas por tiempo y las persiste por recorrido', () => {
    const s = memStorage();
    const a = new NotesStore('rec1', s);
    a.add(30, 'segunda');
    a.add(5, 'primera', { yaw: 90, pitch: -10 });
    expect(a.all().map((n) => n.text)).toEqual(['primera', 'segunda']);
    expect(a.all()[0].view).toEqual({ yaw: 90, pitch: -10 });

    const b = new NotesStore('rec1', s);
    expect(b.all()).toHaveLength(2);
    expect(new NotesStore('otro', s).all()).toHaveLength(0);

    b.setKey('otro');
    expect(b.all()).toHaveLength(0);
  });

  it('edita, borra y avisa a los suscriptores', () => {
    const st = new NotesStore('x', memStorage());
    let calls = 0;
    st.subscribe(() => calls++);
    const n = st.add(10, ' hola ');
    expect(n.text).toBe('hola');
    st.update(n.id, { time: 2, text: 'adiós' });
    expect(st.all()[0]).toMatchObject({ time: 2, text: 'adiós' });
    st.remove(n.id);
    expect(st.all()).toHaveLength(0);
    expect(calls).toBe(4);
  });

  it('activeAt devuelve la última nota ya alcanzada', () => {
    const st = new NotesStore('x', memStorage());
    st.add(10, 'a');
    st.add(20, 'b');
    expect(st.activeAt(5)).toBeUndefined();
    expect(st.activeAt(10)?.text).toBe('a');
    expect(st.activeAt(25)?.text).toBe('b');
  });

  it('exporta e importa sin duplicar', () => {
    const a = new NotesStore('a', memStorage());
    a.add(1, 'uno');
    const file = JSON.parse(JSON.stringify(a.toFile()));
    const b = new NotesStore('b', memStorage());
    expect(b.importFile(file)).toBe(1);
    b.importFile(file);
    expect(b.all()).toHaveLength(1);
    expect(() => b.importFile({ foo: 1 })).toThrow();
  });
});

describe('format', () => {
  it('formatea y parsea tiempos', () => {
    expect(formatTime(75.4)).toBe('1:15');
    expect(formatTime(3725)).toBe('1:02:05');
    expect(parseTime('1:15')).toBe(75);
    expect(parseTime('1:02:05')).toBe(3725);
    expect(parseTime('abc')).toBeNull();
  });

  it('genera markdown del resumen', () => {
    const md = toMarkdown([{ id: '1', time: 65, text: 'Puerta norte\ncon grieta', view: { yaw: 12.4, pitch: 0 }, createdAt: '', updatedAt: '' }]);
    expect(md).toContain('- **1:05** Puerta norte _(vista 12°, 0°)_');
    expect(md).toContain('  con grieta');
  });
});

describe('color y coordenadas de las notas', () => {
  it('guarda color, coordenadas y UTM, y los conserva al importar', () => {
    const s = new NotesStore('k', null);
    const n = s.add(5, 'Alcantarilla', undefined, '#e5534b', { lat: 14.0723, lon: -87.1921 });
    expect(n.color).toBe('#e5534b');
    expect(n.coords).toEqual({ lat: 14.0723, lon: -87.1921 });
    expect(n.utm?.zona).toBe('16N');
    s.update(n.id, { color: 'rojo' as string }); // inválido: se ignora
    expect(s.all()[0].color).toBe('#e5534b');
    const copy = new NotesStore('k2', null);
    copy.importFile(JSON.parse(JSON.stringify(s.toFile())), false);
    expect(copy.all()[0]).toMatchObject({ color: '#e5534b', coords: { lat: 14.0723 }, utm: { zona: '16N' } });
  });
});
