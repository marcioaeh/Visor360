import type { Note } from './types';
import { formatTime } from './format';
import { noteColor } from './colors';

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
}

export function notesToDocx(notes: readonly Note[], info: DocxInfo = {}): Blob {
  const files: [string, string][] = [
    ['[Content_Types].xml', CONTENT_TYPES],
    ['_rels/.rels', RELS],
    ['word/document.xml', documentXml(notes, info)],
  ];
  const enc = new TextEncoder();
  return new Blob([zipStore(files.map(([n, c]) => [n, enc.encode(c)] as const)) as BlobPart], {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}

const CONTENT_TYPES =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Default Extension="xml" ContentType="application/xml"/>' +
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

function cell(content: string, width: number, header = false): string {
  const shade = header ? '<w:shd w:val="clear" w:color="auto" w:fill="E7E9EE"/>' : '';
  return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${shade}</w:tcPr>${para(content, 0)}</w:tc>`;
}


function documentXml(notes: readonly Note[], info: DocxInfo): string {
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
    const cols: Col[] = [
      { title: 'Tiempo', width: 1150, cell: (n) => run('● ', { color: dotColor(n) }) + run(formatTime(n.time), { bold: true }) },
      ...(withExtra ? [{ title: info.noteDetailLabel ?? 'Dato', width: 1150, cell: (_n: Note, i: number) => run(extra[i]) }] : []),
      { title: 'Nota', width: 0, cell: (n) => run(n.text) },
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
      ...notes.map((n, i) => `<w:tr>${cols.map((c) => cell(c.cell(n, i), c.width)).join('')}</w:tr>`),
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
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    `<w:body>${body.join('')}${sect}</w:body></w:document>`
  );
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
