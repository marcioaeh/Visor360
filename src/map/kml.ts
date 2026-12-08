/**
 * Lectura de ejes en .kml / .kmz (Google Earth, AutoCAD Civil 3D, QGIS…).
 *
 * Supuesto: el eje es la LineString más larga del archivo (si hay varias, p. ej. bordes
 * o ejes secundarios, se elige la más larga). Los puntos sueltos se ignoran.
 */

export interface LonLat {
  lon: number;
  lat: number;
}

export interface KmlAxis {
  name: string;
  points: LonLat[];
}

function parseCoords(text: string): LonLat[] {
  const out: LonLat[] = [];
  for (const tuple of text.trim().split(/\s+/)) {
    const [lon, lat] = tuple.split(',').map(Number);
    if (Number.isFinite(lon) && Number.isFinite(lat)) out.push({ lon, lat });
  }
  return out;
}

function roughLength(pts: LonLat[]): number {
  let d = 0;
  for (let i = 1; i < pts.length; i++) {
    const k = Math.cos((pts[i].lat * Math.PI) / 180);
    d += Math.hypot((pts[i].lon - pts[i - 1].lon) * k, pts[i].lat - pts[i - 1].lat);
  }
  return d;
}

/** Eje (LineString más larga) de un texto KML. */
export function parseKml(text: string, fileName = 'eje.kml'): KmlAxis {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('El archivo no es un KML válido.');
  const byTag = (root: Element | Document, tag: string) => {
    const a = root.getElementsByTagNameNS('*', tag);
    return Array.from(a.length ? a : root.getElementsByTagName(tag));
  };
  let best: { pts: LonLat[]; len: number; name?: string } | null = null;
  for (const ls of byTag(doc, 'LineString')) {
    const c = byTag(ls, 'coordinates')[0];
    if (!c?.textContent) continue;
    const pts = parseCoords(c.textContent);
    if (pts.length < 2) continue;
    const len = roughLength(pts);
    if (!best || len > best.len) {
      // Nombre del Placemark que contiene la línea, si lo hay.
      let p: Element | null = ls.parentElement;
      while (p && p.localName !== 'Placemark') p = p.parentElement;
      const name = p ? byTag(p, 'name')[0]?.textContent?.trim() : undefined;
      best = { pts, len, name };
    }
  }
  if (!best) throw new Error('El archivo no tiene ninguna línea (LineString) que usar como eje.');
  return { name: best.name || fileName, points: best.pts };
}

/** Extrae el primer .kml de un .kmz (zip). Admite entradas sin comprimir y "deflate". */
export async function kmlFromKmz(data: ArrayBuffer): Promise<string> {
  const bytes = new Uint8Array(data);
  const view = new DataView(data);
  // Fin del directorio central: firma 0x06054b50, buscando desde el final.
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('El .kmz no es un zip válido.');
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const entries: { name: string; method: number; size: number; local: number }[] = [];
  for (let i = 0; i < count; i++) {
    if (view.getUint32(p, true) !== 0x02014b50) break;
    const method = view.getUint16(p + 10, true);
    const size = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const local = view.getUint32(p + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen));
    entries.push({ name, method, size, local });
    p += 46 + nameLen + extraLen + commentLen;
  }
  // doc.kml es el principal por convención; si no, el primer .kml.
  const kmls = entries.filter((e) => /\.kml$/i.test(e.name));
  const entry = kmls.find((e) => /(^|\/)doc\.kml$/i.test(e.name)) ?? kmls[0];
  if (!entry) throw new Error('El .kmz no contiene ningún .kml.');
  const lp = entry.local;
  const start = lp + 30 + view.getUint16(lp + 26, true) + view.getUint16(lp + 28, true);
  const raw = bytes.subarray(start, start + entry.size);
  let out: Uint8Array;
  if (entry.method === 0) out = raw;
  else if (entry.method === 8) {
    const stream = new Response(raw as BodyInit).body!.pipeThrough(new DecompressionStream('deflate-raw'));
    out = new Uint8Array(await new Response(stream).arrayBuffer());
  } else throw new Error('El .kmz usa una compresión que no se puede leer.');
  return new TextDecoder().decode(out);
}

/** Lee un archivo .kml o .kmz y devuelve su eje. */
export async function readAxisFile(file: File): Promise<KmlAxis> {
  const buf = await file.arrayBuffer();
  const head = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
  const isZip = head[0] === 0x50 && head[1] === 0x4b;
  const text = isZip ? await kmlFromKmz(buf) : new TextDecoder().decode(buf);
  return parseKml(text, file.name);
}
