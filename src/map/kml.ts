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

export interface KmlLine {
  name: string;
  points: LonLat[];
  /** Color CSS (#rrggbb) del estilo del KML, si lo tiene. */
  color?: string;
  /** Longitud aproximada en metros. */
  length: number;
}

export interface KmlPoint extends LonLat {
  name: string;
}

export interface KmlPolygon {
  name: string;
  ring: LonLat[];
  color?: string;
}

/** Contenido de un KML: el eje (por defecto la línea más larga) y todo lo demás para dibujarlo. */
export interface KmlAxis {
  name: string;
  points: LonLat[];
  lines: KmlLine[];
  placemarks: KmlPoint[];
  polygons: KmlPolygon[];
  /** Índice en `lines` de la línea usada como eje. */
  axisIndex: number;
}

function parseCoords(text: string): LonLat[] {
  const out: LonLat[] = [];
  for (const tuple of text.trim().split(/\s+/)) {
    const [lon, lat] = tuple.split(',').map(Number);
    if (Number.isFinite(lon) && Number.isFinite(lat)) out.push({ lon, lat });
  }
  return out;
}

function lengthMeters(pts: LonLat[]): number {
  let d = 0;
  for (let i = 1; i < pts.length; i++) {
    const k = Math.cos((pts[i].lat * Math.PI) / 180);
    d += Math.hypot((pts[i].lon - pts[i - 1].lon) * k, pts[i].lat - pts[i - 1].lat) * 111195;
  }
  return d;
}

/** Color KML (aabbggrr) → #rrggbb. */
function kmlColor(v: string | null | undefined): string | undefined {
  const m = /^\s*([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})\s*$/i.exec(v ?? '');
  return m ? `#${m[4]}${m[3]}${m[2]}`.toLowerCase() : undefined;
}

/** Todo el contenido de un KML. El eje es la línea más larga (se puede cambiar después). */
export function parseKml(text: string, fileName = 'eje.kml'): KmlAxis {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('El archivo no es un KML válido.');
  const byTag = (root: Element | Document, tag: string) => {
    const a = root.getElementsByTagNameNS('*', tag);
    return Array.from(a.length ? a : root.getElementsByTagName(tag));
  };
  const childText = (el: Element, tag: string) => {
    for (const c of Array.from(el.children)) if (c.localName === tag) return c.textContent?.trim() ?? '';
    return '';
  };
  // Estilos por id (Style y StyleMap → su estilo "normal").
  const styles = new Map<string, { line?: string; poly?: string }>();
  for (const st of byTag(doc, 'Style')) {
    const id = st.getAttribute('id');
    if (!id) continue;
    const line = byTag(st, 'LineStyle')[0];
    const poly = byTag(st, 'PolyStyle')[0];
    styles.set(id, {
      line: line ? kmlColor(byTag(line, 'color')[0]?.textContent) : undefined,
      poly: poly ? kmlColor(byTag(poly, 'color')[0]?.textContent) : undefined,
    });
  }
  for (const sm of byTag(doc, 'StyleMap')) {
    const id = sm.getAttribute('id');
    if (!id) continue;
    for (const pair of byTag(sm, 'Pair')) {
      if (childText(pair, 'key') !== 'normal') continue;
      const ref = childText(pair, 'styleUrl').replace(/^.*#/, '');
      const st = styles.get(ref);
      if (st) styles.set(id, st);
    }
  }
  const styleOf = (pm: Element) => {
    const inline = byTag(pm, 'Style')[0];
    if (inline) {
      const line = byTag(inline, 'LineStyle')[0];
      const poly = byTag(inline, 'PolyStyle')[0];
      return { line: line ? kmlColor(byTag(line, 'color')[0]?.textContent) : undefined, poly: poly ? kmlColor(byTag(poly, 'color')[0]?.textContent) : undefined };
    }
    return styles.get(childText(pm, 'styleUrl').replace(/^.*#/, '')) ?? {};
  };

  const lines: KmlLine[] = [];
  const placemarks: KmlPoint[] = [];
  const polygons: KmlPolygon[] = [];
  for (const pm of byTag(doc, 'Placemark')) {
    const name = childText(pm, 'name');
    const st = styleOf(pm);
    for (const ls of byTag(pm, 'LineString')) {
      const pts = parseCoords(byTag(ls, 'coordinates')[0]?.textContent ?? '');
      if (pts.length >= 2) lines.push({ name: name || `Línea ${lines.length + 1}`, points: pts, color: st.line, length: lengthMeters(pts) });
    }
    for (const pg of byTag(pm, 'Polygon')) {
      const outer = byTag(pg, 'outerBoundaryIs')[0] ?? pg;
      const ring = parseCoords(byTag(outer, 'coordinates')[0]?.textContent ?? '');
      if (ring.length >= 3) polygons.push({ name, ring, color: st.poly ?? st.line });
    }
    for (const pt of byTag(pm, 'Point')) {
      const [p] = parseCoords(byTag(pt, 'coordinates')[0]?.textContent ?? '');
      if (p) placemarks.push({ ...p, name });
    }
  }
  if (!lines.length) throw new Error('El archivo no tiene ninguna línea (LineString) que usar como eje.');
  let axisIndex = 0;
  for (let i = 1; i < lines.length; i++) if (lines[i].length > lines[axisIndex].length) axisIndex = i;
  const ax = lines[axisIndex];
  return { name: ax.name || fileName, points: ax.points, lines, placemarks, polygons, axisIndex };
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
