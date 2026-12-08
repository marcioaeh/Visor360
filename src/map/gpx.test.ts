// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { parseGpx, pointTimes, positionAt, headingAt, timeNearest, bearing, distance } from './gpx';
import { angleDelta } from './MapPanel';

const timed = `<?xml version="1.0"?>
<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>Paseo</name><trkseg>
  <trkpt lat="-12.0000" lon="-77.0000"><ele>100</ele><time>2026-12-08T10:00:00Z</time></trkpt>
  <trkpt lat="-12.0000" lon="-76.9990"><time>2026-12-08T10:00:10Z</time></trkpt>
  <trkpt lat="-11.9990" lon="-76.9990"><time>2026-12-08T10:00:20Z</time></trkpt>
</trkseg></trk></gpx>`;

const untimed = `<gpx><rte><rtept lat="0" lon="0"/><rtept lat="0" lon="0.001"/><rtept lat="0" lon="0.002"/><rtept lat="0" lon="0.003"/></rte></gpx>`;

describe('parseGpx', () => {
  it('lee puntos de track con hora y nombre', () => {
    const t = parseGpx(timed, 'a.gpx');
    expect(t.name).toBe('Paseo');
    expect(t.timed).toBe(true);
    expect(t.points.map((p) => p.t)).toEqual([0, 10, 20]);
    expect(t.points[0].ele).toBe(100);
  });

  it('acepta rutas sin hora', () => {
    const t = parseGpx(untimed, 'r.gpx');
    expect(t.timed).toBe(false);
    expect(t.points).toHaveLength(4);
  });

  it('rechaza archivos sin puntos o mal formados', () => {
    expect(() => parseGpx('<gpx></gpx>')).toThrow();
    expect(() => parseGpx('no es xml <')).toThrow();
  });
});

describe('tiempos y posición', () => {
  it('con hora: primer punto = segundo 0 del video, más el desfase', () => {
    const t = parseGpx(timed);
    expect(pointTimes(t, 999, 0)).toEqual([0, 10, 20]);
    expect(pointTimes(t, 999, 5)).toEqual([5, 15, 25]);
  });

  it('sin hora: reparte los puntos a lo largo de la duración del video', () => {
    const t = parseGpx(untimed);
    expect(pointTimes(t, 30)).toEqual([0, 10, 20, 30]);
  });

  it('interpola la posición y marca lo que cae fuera de la ruta', () => {
    const t = parseGpx(timed);
    const times = pointTimes(t, 0);
    const p = positionAt(t.points, times, 5);
    expect(p.lon).toBeCloseTo(-76.9995, 6);
    expect(p.index).toBe(0);
    expect(positionAt(t.points, times, -1).outside).toBe(true);
    expect(positionAt(t.points, times, 25).outside).toBe(true);
    expect(positionAt(t.points, times, 15).outside).toBe(false);
  });

  it('rumbo de la marcha: este y luego norte', () => {
    const t = parseGpx(timed);
    const times = pointTimes(t, 0);
    expect(headingAt(t.points, times, 2)!).toBeCloseTo(90, 0);
    expect(headingAt(t.points, times, 14)!).toBeCloseTo(0, 0);
    // al final mira hacia atrás para seguir teniendo rumbo
    expect(headingAt(t.points, times, 20)!).toBeCloseTo(0, 0);
  });

  it('clic en el mapa: instante del punto de la ruta más cercano', () => {
    const t = parseGpx(timed);
    const times = pointTimes(t, 0);
    expect(timeNearest(t.points, times, { lat: -12.0001, lon: -76.9995 })).toBeCloseTo(5, 1);
    expect(timeNearest(t.points, times, { lat: -11.9995, lon: -76.9989 })).toBeCloseTo(15, 1);
  });

  it('distancia, rumbo y diferencia angular', () => {
    expect(distance({ lat: 0, lon: 0 }, { lat: 0, lon: 0.001 })).toBeCloseTo(111.2, 0);
    expect(bearing({ lat: 0, lon: 0 }, { lat: -1, lon: 0 })).toBeCloseTo(180, 5);
    expect(angleDelta(350, 10)).toBe(20);
    expect(angleDelta(10, 350)).toBe(-20);
  });
});
