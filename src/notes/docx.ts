import type { Note } from './types';
import { formatTime } from './format';
import { noteColor } from './colors';
import { categoryById } from './categories';
import { dataUrlBytes, jpegSize } from './shots';

/**
 * Exporta las notas a un documento de Word (.docx) sin dependencias: el .docx es un zip
 * con tres XML (tipos de contenido, relaciones y el documento). Se guarda sin comprimir.
 */

export interface DocxInfo {
  title?: string;
  /** Líneas de cabecera bajo el título (videos, desfase, fecha…). */
  details?: string[];
  /** Columna extra por nota (p. ej. kilometraje); se omite si ninguna nota la tiene. */
  noteDetail?: (note: Note) => string | undefined;
  noteDetailLabel?: string;
  /** Número de cada nota (columna N°); por defecto, su posición en la lista. */
  numberOf?: (note: Note) => number;
  /** Incluir las capturas (360 y mapa) bajo cada nota. Por defecto, sí. */
  images?: boolean;
}

interface DocImage {
  rid: string;
  file: string;
  bytes: Uint8Array;
  width: number;
  height: number;
}

export function notesToDocx(notes: readonly Note[], info: DocxInfo = {}): Blob {
  const images: DocImage[] = [];
  const doc = documentXml(notes, info, images);
  const enc = new TextEncoder();
  const files: (readonly [string, Uint8Array])[] = [
    ['[Content_Types].xml', enc.encode(CONTENT_TYPES)],
    ['_rels/.rels', enc.encode(RELS)],
    ['word/document.xml', enc.encode(doc)],
    [
      'word/_rels/document.xml.rels',
      enc.encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          images
            .map((im) => `<Relationship Id="${im.rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${im.file}"/>`)
            .join('') +
          '</Relationships>',
      ),
    ],
    ...images.map((im) => [`word/media/${im.file}`, im.bytes] as const),
  ];
  return new Blob([zipStore(files) as BlobPart], {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}

const CONTENT_TYPES =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Default Extension="xml" ContentType="application/xml"/>' +
  '<Default Extension="jpg" ContentType="image/jpeg"/>' +
  '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
  '</Types>';

const RELS =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
  '</Relationships>';

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // Caracteres de control no permitidos en XML 1.0.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
}

interface RunOpts { bold?: boolean; size?: number; color?: string }

function run(text: string, o: RunOpts = {}): string {
  const props =
    (o.bold ? '<w:b/>' : '') + (o.color ? `<w:color w:val="${o.color}"/>` : '') + (o.size ? `<w:sz w:val="${o.size}"/>` : '');
  const rPr = props ? `<w:rPr>${props}</w:rPr>` : '';
  // Cada salto de línea de la nota se mantiene como salto dentro del párrafo.
  const parts = text.split('\n').map((l) => `<w:t xml:space="preserve">${esc(l)}</w:t>`);
  return `<w:r>${rPr}${parts.join('<w:br/>')}</w:r>`;
}

function para(content: string, spacingAfter = 120): string {
  return `<w:p><w:pPr><w:spacing w:after="${spacingAfter}"/></w:pPr>${content}</w:p>`;
}

function cell(content: string, width: number, header = false, span = 1): string {
  const shade = header ? '<w:shd w:val="clear" w:color="auto" w:fill="E7E9EE"/>' : '';
  const grid = span > 1 ? `<w:gridSpan w:val="${span}"/>` : '';
  return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${grid}${shade}</w:tcPr>${para(content, 0)}</w:tc>`;
}

const EMU_PER_DXA = 635;

/** Imagen en línea (DrawingML) de `w` dxa de ancho. */
function picture(im: DocImage, w: number, id: number): string {
  const cx = Math.round(w * EMU_PER_DXA);
  const cy = Math.round((cx * im.height) / im.width);
  return (
    `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/>` +
    `<wp:docPr id="${id}" name="Captura ${id}"/>` +
    '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
    `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${id}" name="${im.file}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${im.rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>'
  );
}


function documentXml(notes: readonly Note[], info: DocxInfo, images: DocImage[]): string {
  const body: string[] = [];
  body.push(para(run(info.title ?? 'Notas del recorrido', { bold: true, size: 36 }), 200));
  for (const d of info.details ?? []) body.push(para(run(d, { color: '555555', size: 20 }), 40));
  body.push(para(run(`${notes.length} nota${notes.length === 1 ? '' : 's'}`, { color: '555555', size: 20 }), 240));

  if (notes.length) {
    const border = '<w:top w:val="single" w:sz="4" w:color="BFC4CC"/><w:left w:val="single" w:sz="4" w:color="BFC4CC"/>' +
      '<w:bottom w:val="single" w:sz="4" w:color="BFC4CC"/><w:right w:val="single" w:sz="4" w:color="BFC4CC"/>' +
      '<w:insideH w:val="single" w:sz="4" w:color="BFC4CC"/><w:insideV w:val="single" w:sz="4" w:color="BFC4CC"/>';
    // Columnas: Tiempo · [PK] · Nota · [Coordenadas] · Vista 360. Las opcionales solo si alguna nota las tiene.
    const extra = notes.map((n) => info.noteDetail?.(n) ?? '');
    const withExtra = extra.some(Boolean);
    const withCoords = notes.some((n) => n.coords);
    // Tiempo con un punto del color de la marca (oscurecido si es muy claro, para leerse en papel).
    const dotColor = (n: Note) => {
      const c = noteColor(n).slice(1).toUpperCase();
      return c === 'E6EDF3' ? '555555' : c;
    };
    type Col = { title: string; width: number; cell: (n: Note, i: number) => string };
    const small = (t: string) => run(t, { color: '555555', size: 18 });
    const num = (n: Note, i: number) => info.numberOf?.(n) ?? i + 1;
    const cols: Col[] = [
      { title: 'N°', width: 500, cell: (n, i) => run(String(num(n, i)), { bold: true }) },
      { title: 'Tiempo', width: 1050, cell: (n) => run('● ', { color: dotColor(n) }) + run(formatTime(n.time), { bold: true }) },
      ...(withExtra ? [{ title: info.noteDetailLabel ?? 'Dato', width: 1150, cell: (_n: Note, i: number) => run(extra[i]) }] : []),
      {
        title: 'Nota',
        width: 0,
        cell: (n) => {
          const cat = categoryById(n.categoria);
          return (cat ? run(cat.name.toUpperCase(), { bold: true, size: 16, color: dotColor({ ...n, color: cat.color }) }) + '<w:r><w:br/></w:r>' : '') + run(n.text);
        },
      },
      ...(withCoords
        ? [
            {
              title: 'Coordenadas (WGS84)',
              width: 2500,
              cell: (n: Note) =>
                n.coords
                  ? small(`${n.coords.lat.toFixed(6)}, ${n.coords.lon.toFixed(6)}`) +
                    (n.utm ? '<w:r><w:br/></w:r>' + small(`UTM ${n.utm.zona}`) + '<w:r><w:br/></w:r>' + small(`E ${n.utm.este.toFixed(1)}  N ${n.utm.norte.toFixed(1)}`) : '')
                  : '',
            },
          ]
        : []),
      { title: 'Vista 360', width: 1100, cell: (n) => small(n.view ? `${Math.round(n.view.yaw)}°, ${Math.round(n.view.pitch)}°` : '') },
    ];
    const TOTAL = 9600; // ancho útil de A4 con márgenes de 2 cm
    cols.find((c) => c.title === 'Nota')!.width = TOTAL - cols.reduce((a, c) => a + c.width, 0);
    const rows = [
      `<w:tr><w:trPr><w:tblHeader/></w:trPr>${cols.map((c) => cell(run(c.title, { bold: true }), c.width, true)).join('')}</w:tr>`,
      ...notes.flatMap((n, i) => {
        const row = `<w:tr><w:trPr><w:cantSplit/></w:trPr>${cols.map((c) => cell(c.cell(n, i), c.width)).join('')}</w:tr>`;
        const pics = info.images === false ? [] : shotsOf(n, num(n, i), images);
        if (!pics.length) return [row];
        // Capturas en una fila bajo la nota, a lo ancho de la tabla: 360 grande y mapa al lado.
        const avail = TOTAL - 200 - (pics.length - 1) * 120;
        const totalRatio = pics.reduce((a, p) => a + p.width / p.height, 0);
        const content = pics
          .map((p, k) => (k ? run('  ') : '') + picture(p, Math.min(avail * ((p.width / p.height) / totalRatio), 6200), images.indexOf(p) + 1))
          .join('');
        return [row, `<w:tr><w:trPr><w:cantSplit/></w:trPr>${cell(content, TOTAL, false, cols.length)}</w:tr>`];
      }),
    ];
    body.push(
      `<w:tbl><w:tblPr><w:tblW w:w="${TOTAL}" w:type="dxa"/><w:tblBorders>${border}</w:tblBorders>` +
        `<w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr>` +
        `<w:tblGrid>${cols.map((c) => `<w:gridCol w:w="${c.width}"/>`).join('')}</w:tblGrid>${rows.join('')}</w:tbl>`,
    );
    body.push('<w:p/>');
  }
  const sect = '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>';
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"' +
    ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"' +
    ' xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">' +
    `<w:body>${body.join('')}${sect}</w:body></w:document>`
  );
}

/** Registra las capturas JPEG de la nota como imágenes del documento. */
function shotsOf(n: Note, num: number, images: DocImage[]): DocImage[] {
  const out: DocImage[] = [];
  for (const k of ['v360', 'mapa'] as const) {
    const url = n.fotos?.[k];
    if (!url || !url.startsWith('data:image/jpeg')) continue;
    const bytes = dataUrlBytes(url);
    const size = jpegSize(bytes);
    if (!size) continue;
    const im: DocImage = { rid: `rIdImg${images.length + 1}`, file: `nota-${num}-${k}-${images.length + 1}.jpg`, bytes, ...size };
    images.push(im);
    out.push(im);
  }
  return out;
}

// --- zip mínimo (método "store", sin compresión) ---

let crcTable: Uint32Array | null = null;
function crc32(data: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[i] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) crc = crcTable[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export function zipStore(files: readonly (readonly [string, Uint8Array])[]): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const [name, data] of files) {
    const nameBytes = enc.encode(name);
    const crc = crc32(data);
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // versión necesaria
    lv.setUint16(6, 0x0800, true); // nombres en UTF-8
    lv.setUint16(8, 0, true); // store
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0x21, true); // fecha 1980-01-01
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);

    const cen = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cen.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x21, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cen.set(nameBytes, 46);

    chunks.push(local, data);
    central.push(cen);
    offset += local.length + data.length;
  }
  const cenSize = central.reduce((a, c) => a + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cenSize, true);
  ev.setUint32(16, offset, true);
  const all = [...chunks, ...central, end];
  const out = new Uint8Array(all.reduce((a, c) => a + c.length, 0));
  let p = 0;
  for (const c of all) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}
