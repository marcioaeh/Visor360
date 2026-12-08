import { describe, it, expect } from 'vitest';
import { groundPoint, directionOf, pathLength, polygonArea, perimeter, level, unlevel, directionToVec, type GroundParams } from './ground';

const deg = (x: number) => (Math.atan(x) * 180) / Math.PI;

describe('medir sobre el suelo', () => {
  const p: GroundParams = { altura: 2 };

  it('un punto 45° bajo el horizonte al frente está a la altura de la cámara', () => {
    const g = groundPoint({ yaw: 0, pitch: -45 }, p)!;
    expect(g.f).toBeCloseTo(2, 6);
    expect(g.r).toBeCloseTo(0, 6);
  });

  it('a la derecha (yaw 90) la coordenada r es positiva', () => {
    const g = groundPoint({ yaw: 90, pitch: -deg(2 / 4) }, p)!;
    expect(g.r).toBeCloseTo(4, 6);
    expect(g.f).toBeCloseTo(0, 6);
  });

  it('sobre el horizonte o muy lejos no hay punto', () => {
    expect(groundPoint({ yaw: 0, pitch: 5 }, p)).toBeNull();
    expect(groundPoint({ yaw: 0, pitch: 0 }, p)).toBeNull();
    expect(groundPoint({ yaw: 0, pitch: -0.5 }, p)).toBeNull(); // ~229 m
  });

  it('ancho de un carril de 3,5 m visto a ambos lados', () => {
    // Cámara en el centro: bordes a 1,75 m a cada lado, 6 m por delante.
    const a = directionOf({ f: 6, r: -1.75 }, p);
    const b = directionOf({ f: 6, r: 1.75 }, p);
    const ga = groundPoint(a, p)!;
    const gb = groundPoint(b, p)!;
    expect(pathLength([ga, gb])).toBeCloseTo(3.5, 6);
  });

  it('área y perímetro de un bache cuadrado de 1 m', () => {
    const sq = [
      { f: 3, r: 0 },
      { f: 4, r: 0 },
      { f: 4, r: 1 },
      { f: 3, r: 1 },
    ];
    expect(polygonArea(sq)).toBeCloseTo(1, 9);
    expect(perimeter(sq)).toBeCloseTo(4, 9);
  });

  it('la distancia escala con la altura (calibración con medida conocida)', () => {
    const d = { yaw: 30, pitch: -20 };
    const g1 = groundPoint(d, { altura: 2 })!;
    const g2 = groundPoint(d, { altura: 2.5 })!;
    expect(Math.hypot(g2.f, g2.r) / Math.hypot(g1.f, g1.r)).toBeCloseTo(1.25, 9);
  });

  it('cabeceo: con la cámara inclinada, el horizonte real se ve sobre el centro', () => {
    const t = { altura: 2, cabeceo: 3 };
    const v = level(directionToVec({ yaw: 0, pitch: 3 }), t);
    expect(v[2]).toBeCloseTo(0, 9);
    // Al frente, el mismo pixel corta el suelo más cerca que sin corrección.
    const sin = groundPoint({ yaw: 0, pitch: -15 }, p)!;
    const con = groundPoint({ yaw: 0, pitch: -15 }, t)!;
    expect(con.f).toBeLessThan(sin.f);
  });

  it('alabeo: horizonte más alto a la derecha', () => {
    const v = level(directionToVec({ yaw: 90, pitch: 2 }), { altura: 2, alabeo: 2 });
    expect(v[2]).toBeCloseTo(0, 9);
  });

  it('level y unlevel son inversas', () => {
    const t = { altura: 2, cabeceo: 4, alabeo: -3 };
    const v = directionToVec({ yaw: 37, pitch: -12 });
    const w = unlevel(level(v, t), t);
    for (let i = 0; i < 3; i++) expect(w[i]).toBeCloseTo(v[i], 9);
    const g = { f: 5, r: -2 };
    const back = groundPoint(directionOf(g, t), t)!;
    expect(back.f).toBeCloseTo(5, 6);
    expect(back.r).toBeCloseTo(-2, 6);
  });
});
