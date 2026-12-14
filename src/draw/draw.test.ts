import { describe, expect, it } from 'vitest';
import { dirFromYawPitch, dirToUv, Projector, uvToDir } from './geometry';
import { validShapes } from './shapes';
import { NotesStore } from '../notes/NotesStore';

const close = (a: number, b: number, eps = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(eps);

describe('geometría del dibujo en 360', () => {
  it('el centro del video es yaw 0 y la derecha es yaw +', () => {
    const c = uvToDir(0.5, 0.5);
    const f = dirFromYawPitch(0, 0);
    c.forEach((x, i) => close(x, f[i]));
    const r = uvToDir(0.75, 0.5);
    dirFromYawPitch(90, 0).forEach((x, i) => close(x, r[i]));
    const up = uvToDir(0.5, 0.25);
    dirFromYawPitch(0, 45).forEach((x, i) => close(x, up[i]));
  });

  it('uv → dirección → uv vuelve al mismo punto', () => {
    for (const [u, v] of [[0.1, 0.2], [0.5, 0.5], [0.9, 0.7], [0.33, 0.95]]) {
      const [u2, v2] = dirToUv(uvToDir(u, v));
      close(u2, u);
      close(v2, v);
    }
  });

  it('proyecta al centro lo que se mira y deshace la proyección', () => {
    const p = new Projector({ yaw: 30, pitch: -10, fov: 75, w: 800, h: 500 });
    const [x, y] = p.toScreen(dirFromYawPitch(30, -10));
    close(x, 400);
    close(y, 250);
    const d = p.fromScreen(123, 456);
    const [x2, y2] = p.toScreen(d);
    close(x2, 123, 1e-6);
    close(y2, 456, 1e-6);
    // A la derecha de la mirada → derecha de la pantalla; arriba → arriba.
    expect(p.toScreen(dirFromYawPitch(40, -10))[0]).toBeGreaterThan(400);
    expect(p.toScreen(dirFromYawPitch(30, 0))[1]).toBeLessThan(250);
  });

  it('recorta los tramos que quedan detrás de la cámara', () => {
    const p = new Projector({ yaw: 0, pitch: 0, fov: 75, w: 800, h: 500 });
    expect(p.segment(dirFromYawPitch(170, 0), dirFromYawPitch(-170, 0))).toBeNull();
    const s = p.segment(dirFromYawPitch(0, 0), dirFromYawPitch(120, 0));
    expect(s).not.toBeNull();
    close(s![0][0], 400);
    expect(s![1][0]).toBeGreaterThan(800); // sale por la derecha
  });
});

describe('dibujos en las notas', () => {
  it('valida y limpia los dibujos del .json', () => {
    const out = validShapes([
      { tipo: 'flecha', color: '#FF3B30', grosor: 4, pts: [[0.1, 0.2], [0.3, 0.4]] },
      { tipo: 'texto', color: '#ffffff', grosor: 2, pts: [[0.5, 0.5]], texto: '  Bache  ', tam: 0.02 },
      { tipo: 'texto', color: '#ffffff', grosor: 2, pts: [[0.5, 0.5]], texto: '   ' },
      { tipo: 'cosa', pts: [[0, 0], [1, 1]] },
      { tipo: 'rect', color: 'rojo', grosor: 99, pts: [[0.1, -1], [0.2, 2]] },
      { tipo: 'trazo', pts: [[0.1, 0.1]] },
    ])!;
    expect(out).toHaveLength(3);
    expect(out[0].color).toBe('#ff3b30');
    expect(out[1].texto).toBe('Bache');
    expect(out[2]).toMatchObject({ tipo: 'rect', grosor: 20, pts: [[0.1, 0], [0.2, 1]] });
    expect(validShapes([])).toBeUndefined();
    // Polígono cerrado: al menos 3 vértices; abierto: 2.
    expect(validShapes([{ tipo: 'poligono', pts: [[0.1, 0.1], [0.2, 0.2]] }])).toBeUndefined();
    expect(validShapes([{ tipo: 'polilinea', pts: [[0.1, 0.1], [0.2, 0.2]] }])).toHaveLength(1);
    expect(validShapes([{ tipo: 'poligono', pts: [[0.1, 0.1], [0.2, 0.2], [0.1, 0.3]] }])![0].tipo).toBe('poligono');
  });

  it('se guardan con la nota, se actualizan y viajan en el archivo', () => {
    const store = new NotesStore('t', null);
    const dibujos = [{ tipo: 'elipse' as const, color: '#ffcc00', grosor: 4, pts: [[0.1, 0.1], [0.2, 0.1], [0.2, 0.2]] as [number, number][] }];
    const n = store.add(5, 'Grieta', undefined, undefined, undefined, { dibujos });
    expect(store.all()[0].dibujos).toEqual(dibujos);
    const file = JSON.parse(JSON.stringify(store.toFile()));
    const other = new NotesStore('u', null);
    other.importFile(file, false);
    expect(other.all()[0].dibujos).toEqual(dibujos);
    store.update(n.id, { dibujos: [] });
    expect(store.all()[0].dibujos).toBeUndefined();
  });
});
