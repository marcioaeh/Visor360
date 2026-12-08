import { describe, it, expect } from 'vitest';
import { pathLength, polygonArea, formatDistance } from './measure';

describe('medir', () => {
  // Cuadrado de ~100 m de lado cerca del ecuador.
  const d = 100 / 111195;
  const sq = [
    { lon: 0, lat: 0 },
    { lon: d, lat: 0 },
    { lon: d, lat: d },
    { lon: 0, lat: d },
  ];
  it('longitud de la polilínea', () => {
    expect(pathLength(sq)).toBeCloseTo(300, 0);
    expect(pathLength([sq[0]])).toBe(0);
  });
  it('área del polígono cerrado', () => {
    expect(polygonArea(sq)).toBeCloseTo(10000, -1);
    expect(polygonArea(sq.slice(0, 2))).toBe(0);
  });
  it('formato', () => {
    expect(formatDistance(12.345)).toBe('12.35 m');
    expect(formatDistance(1534)).toBe('1.534 km');
  });
});
