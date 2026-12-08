// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { parseKml, kmlFromKmz } from './kml';
import { Alignment, formatStation, parseStation } from './chainage';
import { toUtm } from '../notes/geo';
import { zipStore } from '../notes/docx';

const kml = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document>
<Placemark><name>Borde</name><LineString><coordinates>-87.0,14.0,0 -87.0001,14.0,0</coordinates></LineString></Placemark>
<Placemark><name>Eje carretera</name><MultiGeometry><LineString><coordinates>
  -87.0000,14.0000,0 -87.0000,14.0090,0 -86.9910,14.0090,0
</coordinates></LineString></MultiGeometry></Placemark>
<Placemark><Point><coordinates>-87,14</coordinates></Point></Placemark>
</Document></kml>`;

/** Zip con una entrada comprimida (deflate) a mano, como los .kmz de Google Earth. */
async function zipDeflate(name: string, data: Uint8Array): Promise<Uint8Array> {
  const comp = new Uint8Array(await new Response(new Response(data as BodyInit).body!.pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
  const nameB = new TextEncoder().encode(name);
  const local = new Uint8Array(30 + nameB.length + comp.length);
  const lv = new DataView(local.buffer);
  lv.setUint32(0, 0x04034b50, true);
  lv.setUint16(8, 8, true);
  lv.setUint32(18, comp.length, true);
  lv.setUint32(22, data.length, true);
  lv.setUint16(26, nameB.length, true);
  local.set(nameB, 30);
  local.set(comp, 30 + nameB.length);
  const central = new Uint8Array(46 + nameB.length);
  const cv = new DataView(central.buffer);
  cv.setUint32(0, 0x02014b50, true);
  cv.setUint16(10, 8, true);
  cv.setUint32(20, comp.length, true);
  cv.setUint32(24, data.length, true);
  cv.setUint16(28, nameB.length, true);
  cv.setUint32(42, 0, true);
  central.set(nameB, 46);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, 1, true);
  ev.setUint16(10, 1, true);
  ev.setUint32(12, central.length, true);
  ev.setUint32(16, local.length, true);
  const out = new Uint8Array(local.length + central.length + end.length);
  out.set(local);
  out.set(central, local.length);
  out.set(end, local.length + central.length);
  return out;
}

describe('KML / KMZ', () => {
  it('elige la línea más larga como eje', () => {
    const a = parseKml(kml, 'eje.kml');
    expect(a.name).toBe('Eje carretera');
    expect(a.points).toHaveLength(3);
    expect(a.points[2]).toEqual({ lon: -86.991, lat: 14.009 });
  });

  it('lee también las demás líneas, polígonos, puntos con nombre y colores de estilo', () => {
    const k = `<kml><Document>
      <Style id="rojo"><LineStyle><color>ff0000ff</color></LineStyle></Style>
      <StyleMap id="m"><Pair><key>normal</key><styleUrl>#rojo</styleUrl></Pair></StyleMap>
      <Placemark><name>Cuneta</name><styleUrl>#m</styleUrl><LineString><coordinates>0,0 0,0.001</coordinates></LineString></Placemark>
      <Placemark><name>Eje</name><LineString><coordinates>0,0 0,0.01</coordinates></LineString></Placemark>
      <Placemark><name>Lote 3</name><Polygon><outerBoundaryIs><LinearRing><coordinates>0,0 0.001,0 0.001,0.001 0,0</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>
      <Placemark><name>Puente</name><Point><coordinates>0.0005,0.005</coordinates></Point></Placemark>
    </Document></kml>`;
    const a = parseKml(k);
    expect(a.lines.map((l) => l.name)).toEqual(['Cuneta', 'Eje']);
    expect(a.axisIndex).toBe(1);
    expect(a.lines[0].color).toBe('#ff0000');
    expect(a.polygons[0]).toMatchObject({ name: 'Lote 3' });
    expect(a.placemarks[0]).toMatchObject({ name: 'Puente', lon: 0.0005, lat: 0.005 });
  });

  it('sin líneas da un error claro', () => {
    expect(() => parseKml('<kml><Placemark><Point><coordinates>1,2</coordinates></Point></Placemark></kml>')).toThrow(/LineString/);
  });

  it('lee el .kml de dentro de un .kmz (sin comprimir y comprimido)', async () => {
    const bytes = new TextEncoder().encode(kml);
    const stored = zipStore([['doc.kml', bytes]]);
    expect(parseKml(await kmlFromKmz(stored.slice().buffer)).name).toBe('Eje carretera');
    const deflated = await zipDeflate('files/doc.kml', bytes);
    expect(parseKml(await kmlFromKmz(deflated.slice().buffer)).points).toHaveLength(3);
  });
});

describe('kilometraje', () => {
  const pts = parseKml(kml).points;

  it('longitud y proyección de un punto', () => {
    const al = new Alignment(pts);
    expect(al.length).toBeGreaterThan(1960);
    expect(al.length).toBeLessThan(1975);
    // a mitad del primer tramo, 20 m al este (derecha yendo hacia el norte)
    const r = al.project({ lat: 14.0045, lon: -87.0 + 20 / (111320 * Math.cos((14 * Math.PI) / 180)) });
    expect(r.station).toBeCloseTo(500, -1);
    expect(r.offset).toBeCloseTo(20, 0);
    expect(r.outside).toBe(false);
  });

  it('PK inicial y sentido invertido', () => {
    const al = new Alignment(pts, 12000, true);
    const r = al.project(pts[0]);
    expect(r.station).toBeCloseTo(12000 + al.length, 3);
    expect(al.project(pts[2]).station).toBeCloseTo(12000, 3);
  });

  it('marcas cada intervalo', () => {
    const al = new Alignment(pts, 950);
    const t = al.ticks(500);
    expect(t.map((x) => x.station)).toEqual([1000, 1500, 2000, 2500]);
  });

  it('formato y lectura de PK', () => {
    expect(formatStation(1234.56)).toBe('1+235');
    expect(formatStation(1234.56, 1)).toBe('1+234.6');
    expect(formatStation(50)).toBe('0+050');
    expect(parseStation('12+350')).toBe(12350);
    expect(parseStation('0+050.5')).toBe(50.5);
    expect(parseStation('800')).toBe(800);
    expect(parseStation('abc')).toBeNull();
  });
});

describe('UTM', () => {
  // Referencias calculadas con las fórmulas de Snyder (USGS).
  it('Tegucigalpa: zona 16N', () => {
    const u = toUtm(14.0723, -87.1921);
    expect(u.zona).toBe('16N');
    expect(u.este).toBeCloseTo(479261.44, 0);
    expect(u.norte).toBeCloseTo(1555730.8, 0);
  });
  it('hemisferio sur y otra zona', () => {
    const s = toUtm(-12.3, -85.5);
    expect(s.zona).toBe('16S');
    expect(s.este).toBeCloseTo(663122.9, 0);
    expect(s.norte).toBeCloseTo(8639817.64, 0);
    expect(toUtm(51.5, -0.12)).toMatchObject({ zona: '30N' });
  });
});
