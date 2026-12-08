import type { Note } from './types';
import { formatTime } from './format';
import { categoryById, categoryName, countByCategory } from './categories';
import { noteColor } from './colors';
import { zipStore } from './docx';
import { dataUrlBytes, jpegSize } from './shots';

/**
 * Exportaciones de las notas para otras herramientas:
 *  - CSV (hoja de cálculo, Civil 3D),
 *  - Excel (.xlsx, con hoja de resumen por tipo),
 *  - KML/KMZ (Google Earth; el KMZ lleva las capturas).
 * Todas usan el mismo número de nota (orden por tiempo de todas las notas) que el Word y el PDF.
 */

export interface ExportContext {
  /** Número de cada nota (1…N en el orden de todas las notas, aunque se exporte un filtro). */
  numberOf: (n: Note) => number;
  /** Kilometraje de la nota («1+234»), si hay eje. */
  pk?: (n: Note) => string | undefined;
  /** Líneas de la ruta y del eje, en [lon, lat]. */
  routeLines?: { ruta?: [number, number][]; eje?: [number, number][] };
  title?: string;
}

export interface NoteRow {
  numero: number;
  tiempo: string;
  segundos: number;
  pk: string;
  categoria: string;
  nota: string;
  latitud: number | null;
  longitud: number | null;
  zona: string;
  este: number | null;
  norte: number | null;
  vista: string;
  creada: string;
}

export const ROW_COLUMNS: { key: keyof NoteRow; title: string; width: number }[] = [
  { key: 'numero', title: 'N°', width: 5 },
  { key: 'tiempo', title: 'Tiempo', width: 9 },
  { key: 'segundos', title: 'Segundo', width: 9 },
  { key: 'pk', title: 'PK', width: 10 },
  { key: 'categoria', title: 'Categoría', width: 22 },
  { key: 'nota', title: 'Nota', width: 60 },
  { key: 'latitud', title: 'Latitud', width: 12 },
  { key: 'longitud', title: 'Longitud', width: 13 },
  { key: 'zona', title: 'Zona UTM', width: 9 },
  { key: 'este', title: 'Este (m)', width: 12 },
  { key: 'norte', title: 'Norte (m)', width: 13 },
  { key: 'vista', title: 'Vista 360', width: 10 },
  { key: 'creada', title: 'Creada', width: 18 },
];

export function noteRows(notes: readonly Note[], ctx: ExportContext): NoteRow[] {
  return notes.map((n) => ({
    numero: ctx.numberOf(n),
    tiempo: formatTime(n.time),
    segundos: Math.round(n.time * 10) / 10,
    pk: ctx.pk?.(n) ?? '',
    categoria: categoryName(n.categoria),
    nota: n.text,
    latitud: n.coords ? n.coords.lat : null,
    longitud: n.coords ? n.coords.lon : null,
    zona: n.utm?.zona ?? '',
    este: n.utm ? n.utm.este : null,
    norte: n.utm ? n.utm.norte : null,
    vista: n.view ? `${Math.round(n.view.yaw)}°, ${Math.round(n.view.pitch)}°` : '',
    creada: formatDate(n.createdAt),
  }));
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

// --- CSV ---

function csvCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV separado por comas, UTF-8 con BOM (para que Excel lea bien las tildes), punto decimal. */
export function notesToCsv(notes: readonly Note[], ctx: ExportContext): string {
  const rows = noteRows(notes, ctx);
  const lines = [ROW_COLUMNS.map((c) => csvCell(c.title)).join(',')];
  for (const r of rows) lines.push(ROW_COLUMNS.map((c) => csvCell(r[c.key])).join(','));
  return '﻿' + lines.join('\r\n') + '\r\n';
}

// --- Excel (.xlsx) ---

function xmlEsc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
}

function colName(i: number): string {
  let s = '';
  for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
  return s;
}

type XCell = string | number | null | { v: string | number; s: number };

interface SheetOpts {
  freeze?: boolean;
  filter?: boolean;
  /** Alto de filas (índice desde 0 → puntos). */
  heights?: Record<number, number>;
  /** Rangos combinados, p. ej. "A2:F2". */
  merges?: string[];
  /** La hoja tiene imágenes (rId1 → su dibujo). */
  drawing?: boolean;
  /** Sin líneas de cuadrícula (portada, plano, fichas). */
  noGrid?: boolean;
}

function sheetXml(rows: XCell[][], widths: number[], opts: SheetOpts = {}): string {
  const cols = `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`;
  const data = rows
    .map((r, ri) => {
      const cells = r
        .map((c, ci) => {
          if (c === null || c === '') return '';
          const ref = `${colName(ci)}${ri + 1}`;
          const style = typeof c === 'object' ? c.s : ri === 0 && opts.filter ? 1 : 2;
          const v = typeof c === 'object' ? c.v : c;
          if (typeof v === 'number') return `<c r="${ref}" s="${style}"><v>${v}</v></c>`;
          return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xmlEsc(v)}</t></is></c>`;
        })
        .join('');
      const ht = opts.heights?.[ri];
      return `<row r="${ri + 1}"${ht ? ` ht="${ht}" customHeight="1"` : ''}>${cells}</row>`;
    })
    .join('');
  const view = `<sheetView workbookViewId="0"${opts.noGrid ? ' showGridLines="0"' : ''}>${opts.freeze ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' : ''}</sheetView>`;
  const lastCol = colName(Math.max(0, widths.length - 1));
  const filter = opts.filter && rows.length > 1 ? `<autoFilter ref="A1:${lastCol}${rows.length}"/>` : '';
  const merges = opts.merges?.length ? `<mergeCells count="${opts.merges.length}">${opts.merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '';
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    `<sheetViews>${view}</sheetViews>${cols}<sheetData>${data}</sheetData>${filter}${merges}` +
    `<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>${opts.drawing ? '<drawing r:id="rId1"/>' : ''}</worksheet>`
  );
}

// Estilos: 0 normal, 1 cabecera (negrita, fondo gris), 2 texto con ajuste de línea arriba,
// 3 número 0.000000 (grados), 4 número 0.00 (metros), 5 número 0.0, 6 título grande,
// 7 etiqueta pequeña gris, 8 subtítulo en negrita, 9 texto gris pequeño con ajuste.
const STYLES =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<numFmts count="3"><numFmt numFmtId="164" formatCode="0.000000"/><numFmt numFmtId="165" formatCode="0.00"/><numFmt numFmtId="166" formatCode="0.0"/></numFmts>' +
  '<fonts count="6"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font>' +
  '<font><b/><sz val="20"/><color rgb="FF1F2A37"/><name val="Calibri"/></font><font><b/><sz val="8"/><color rgb="FF5B6573"/><name val="Calibri"/></font>' +
  '<font><b/><sz val="13"/><color rgb="FF1F2A37"/><name val="Calibri"/></font><font><sz val="9"/><color rgb="FF5B6573"/><name val="Calibri"/></font></fonts>' +
  '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
  '<fill><patternFill patternType="solid"><fgColor rgb="FFE7E9EE"/><bgColor indexed="64"/></patternFill></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="10">' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf>' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' +
  '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="top"/></xf>' +
  '<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="top"/></xf>' +
  '<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="top"/></xf>' +
  '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
  '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="top"/></xf>' +
  '<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
  '<xf numFmtId="0" fontId="5" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' +
  '</cellXfs></styleSheet>';

const NUM_STYLE: Partial<Record<keyof NoteRow, number>> = { latitud: 3, longitud: 3, este: 4, norte: 4, segundos: 5 };

/** Formato de informe para Excel y Word (como el PDF). */
export interface XlsxReport {
  titulo: string;
  proyecto?: string;
  autor?: string;
  archivos?: string[];
  filtro?: string;
  /** Plano de la ruta (JPEG data URL). */
  plan?: string;
}

interface XImage {
  bytes: Uint8Array;
  width: number;
  height: number;
  /** Celda (0-based) donde se ancla y tamaño en píxeles. */
  col: number;
  row: number;
  wPx: number;
  hPx: number;
}

interface XSheet {
  name: string;
  xml: string;
  images: XImage[];
}

const EMU_PER_PX = 9525;

function drawingXml(images: XImage[], relBase: number): string {
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    images
      .map((im, i) => {
        const cx = Math.round(im.wPx * EMU_PER_PX);
        const cy = Math.round(im.hPx * EMU_PER_PX);
        return (
          `<xdr:oneCellAnchor><xdr:from><xdr:col>${im.col}</xdr:col><xdr:colOff>38100</xdr:colOff><xdr:row>${im.row}</xdr:row><xdr:rowOff>38100</xdr:rowOff></xdr:from>` +
          `<xdr:ext cx="${cx}" cy="${cy}"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${i + 2}" name="Imagen ${relBase + i}"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>` +
          `<xdr:blipFill><a:blip r:embed="rId${i + 1}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>` +
          `<xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor>`
        );
      })
      .join('') +
    '</xdr:wsDr>'
  );
}

function rels(items: [string, string][]): string {
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    items.map(([type, target], i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`).join('') +
    '</Relationships>'
  );
}

function imageOf(url: string | undefined): { bytes: Uint8Array; width: number; height: number } | null {
  if (!url || !url.startsWith('data:image/jpeg')) return null;
  const bytes = dataUrlBytes(url);
  const size = jpegSize(bytes);
  return size ? { bytes, ...size } : null;
}

/** Hoja con la tabla de notas (una fila por nota, con filtro). */
function notesSheet(notes: readonly Note[], ctx: ExportContext): XSheet {
  const rows = noteRows(notes, ctx);
  const sheet: XCell[][] = [ROW_COLUMNS.map((c) => c.title)];
  for (const r of rows) {
    sheet.push(
      ROW_COLUMNS.map((c) => {
        const v = r[c.key];
        if (v === null || v === '') return null;
        const s = NUM_STYLE[c.key];
        return s && typeof v === 'number' ? { v, s } : v;
      }),
    );
  }
  return { name: 'Notas', xml: sheetXml(sheet, ROW_COLUMNS.map((c) => c.width), { freeze: true, filter: true }), images: [] };
}

function summaryRows(notes: readonly Note[]): XCell[][] {
  return [
    [{ v: 'Tipo', s: 1 }, { v: 'Notas', s: 1 }, { v: '%', s: 1 }],
    ...countByCategory(notes).map((c) => [c.name, c.count, Math.round((c.count / Math.max(1, notes.length)) * 100)] as XCell[]),
    [{ v: 'Total', s: 1 }, { v: notes.length, s: 1 }, null],
  ];
}

/** Portada: título, datos del recorrido y resumen por tipo. */
function coverSheet(notes: readonly Note[], ctx: ExportContext, r: XlsxReport): XSheet {
  const today = new Date().toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' });
  const rows: XCell[][] = [
    [{ v: 'INFORME DE INSPECCIÓN VIAL', s: 7 }],
    [{ v: r.titulo || 'Recorrido', s: 6 }],
    r.proyecto ? [{ v: r.proyecto, s: 8 }] : [null],
    [null],
  ];
  const pks = notes.map((n) => ctx.pk?.(n)).filter((v): v is string => !!v);
  const field = (k: string, v: string | number) => rows.push([{ v: k.toUpperCase(), s: 7 }, v]);
  if (r.autor) field('Elaborado por', r.autor);
  field('Fecha del informe', today);
  field('Notas', notes.length);
  if (r.filtro) field('Filtro', r.filtro);
  if (pks.length) field('Tramo con notas', `PK ${pks[0]} a PK ${pks[pks.length - 1]}`);
  if (notes.length) field('Tiempo del video', `${formatTime(notes[0].time)} a ${formatTime(notes[notes.length - 1].time)}`);
  for (const line of r.archivos ?? []) {
    const i = line.indexOf(':');
    if (i > 0) field(line.slice(0, i), line.slice(i + 1).trim());
  }
  rows.push([null], [{ v: 'Resumen por tipo', s: 8 }], ...summaryRows(notes));
  return { name: 'Portada', xml: sheetXml(rows, [24, 40, 10], { noGrid: true, heights: { 1: 30 } }), images: [] };
}

/** Plano de la ruta como imagen. */
function planSheet(notes: readonly Note[], plan: string): XSheet | null {
  const im = imageOf(plan);
  if (!im) return null;
  const wPx = 760;
  const hPx = Math.round((wPx * im.height) / im.width);
  const legend = countByCategory(notes)
    .map((c) => `● ${c.name} (${c.count})`)
    .join('    ');
  const rows: XCell[][] = [
    [{ v: 'Plano de la ruta', s: 8 }],
    [{ v: 'Notas numeradas con el color de su tipo · ruta GPX en azul · eje en amarillo discontinuo · inicio verde, fin rojo', s: 9 }],
    [null],
    [{ v: legend, s: 9 }],
  ];
  return {
    name: 'Plano',
    xml: sheetXml(rows, [110], { noGrid: true, drawing: true, heights: { 2: Math.min(409, hPx * 0.75 + 6) } }),
    images: [{ ...im, col: 0, row: 2, wPx: Math.min(wPx, (409 / 0.75) * (im.width / im.height)), hPx: Math.min(hPx, 409 / 0.75) }],
  };
}

/** Una ficha por nota: cabecera, texto, coordenadas y capturas en una fila alta. */
function cardsSheet(notes: readonly Note[], ctx: ExportContext): XSheet {
  const rows: XCell[][] = [[{ v: 'Fichas de notas', s: 8 }], [null]];
  const heights: Record<number, number> = {};
  const merges: string[] = [];
  const images: XImage[] = [];
  // Columnas A-C para la vista 360 (≈365 px) y D-F para el mapa (≈325 px).
  const widths = [6, 14, 30, 14, 14, 16];
  const IMG_H = 210;
  for (const n of notes) {
    const r0 = rows.length;
    const pk = ctx.pk?.(n);
    rows.push([
      { v: `Nota ${ctx.numberOf(n)}`, s: 1 },
      { v: pk ? `PK ${pk}` : '', s: 1 },
      { v: categoryName(n.categoria), s: 1 },
      { v: `Video ${formatTime(n.time)}`, s: 1 },
      { v: '', s: 1 },
      { v: '', s: 1 },
    ]);
    heights[r0] = 20;
    merges.push(`D${r0 + 1}:F${r0 + 1}`);
    rows.push([n.text]);
    merges.push(`A${r0 + 2}:F${r0 + 2}`);
    heights[r0 + 1] = Math.max(1, Math.ceil(n.text.length / 95) + n.text.split('\n').length - 1) * 15;
    const data = [
      n.coords ? `Coordenadas: ${n.coords.lat.toFixed(6)}, ${n.coords.lon.toFixed(6)}${n.utm ? `   ·   UTM ${n.utm.zona} E ${n.utm.este.toFixed(1)} N ${n.utm.norte.toFixed(1)}` : ''}` : '',
      n.view ? `Vista 360: ${Math.round(n.view.yaw)}°, ${Math.round(n.view.pitch)}°` : '',
    ]
      .filter(Boolean)
      .join('   ·   ');
    rows.push([data ? { v: data, s: 9 } : null]);
    merges.push(`A${r0 + 3}:F${r0 + 3}`);
    const shots = (['v360', 'mapa'] as const).map((k) => imageOf(n.fotos?.[k]));
    if (shots.some(Boolean)) {
      const ri = rows.length;
      rows.push([null]);
      let maxH = 0;
      shots.forEach((im, k) => {
        if (!im) return;
        const maxW = k === 0 ? 355 : 315;
        let h = IMG_H;
        let w = (h * im.width) / im.height;
        if (w > maxW) {
          w = maxW;
          h = (w * im.height) / im.width;
        }
        maxH = Math.max(maxH, h);
        images.push({ ...im, col: k === 0 ? 0 : 3, row: ri, wPx: Math.round(w), hPx: Math.round(h) });
      });
      heights[ri] = Math.round(maxH * 0.75 + 8);
    }
    rows.push([null]);
  }
  return { name: 'Fichas', xml: sheetXml(rows, widths, { noGrid: true, heights, merges, drawing: images.length > 0 }), images };
}

/**
 * Libro de Excel. Sin `report`: hojas «Notas» (una fila por nota, con filtro) y «Resumen».
 * Con `report`, en formato de informe: «Portada», «Plano», «Notas» y «Fichas» (con capturas).
 */
export function notesToXlsx(notes: readonly Note[], ctx: ExportContext, report?: XlsxReport): Blob {
  const sheets: XSheet[] = [];
  if (report) {
    sheets.push(coverSheet(notes, ctx, report));
    const plan = report.plan ? planSheet(notes, report.plan) : null;
    if (plan) sheets.push(plan);
    sheets.push(notesSheet(notes, ctx), cardsSheet(notes, ctx));
  } else {
    sheets.push(notesSheet(notes, ctx), { name: 'Resumen', xml: sheetXml(summaryRows(notes), [28, 10, 8]), images: [] });
  }
  const enc = new TextEncoder();
  const files: (readonly [string, Uint8Array])[] = [];
  const notesIdx = sheets.findIndex((s) => s.name === 'Notas');
  const overrides: string[] = [];
  let imgCount = 0;
  let drawCount = 0;
  sheets.forEach((s, i) => {
    files.push([`xl/worksheets/sheet${i + 1}.xml`, enc.encode(s.xml)]);
    overrides.push(`<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);
    if (!s.images.length) return;
    const d = ++drawCount;
    files.push([`xl/worksheets/_rels/sheet${i + 1}.xml.rels`, enc.encode(rels([['drawing', `../drawings/drawing${d}.xml`]]))]);
    files.push([`xl/drawings/drawing${d}.xml`, enc.encode(drawingXml(s.images, imgCount + 1))]);
    overrides.push(`<Override PartName="/xl/drawings/drawing${d}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`);
    const imgRels: [string, string][] = [];
    for (const im of s.images) {
      const name = `image${++imgCount}.jpg`;
      files.push([`xl/media/${name}`, im.bytes]);
      imgRels.push(['image', `../media/${name}`]);
    }
    files.push([`xl/drawings/_rels/drawing${d}.xml.rels`, enc.encode(rels(imgRels))]);
  });
  const notesRows = notes.length + 1;
  const head: [string, string][] = [
    [
      '[Content_Types].xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Default Extension="jpg" ContentType="image/jpeg"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        overrides.join('') +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        '</Types>',
    ],
    ['_rels/.rels', rels([['officeDocument', 'xl/workbook.xml']])],
    [
      'xl/workbook.xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        `<sheets>${sheets.map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>` +
        (notes.length ? `<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="${notesIdx}" hidden="1">Notas!$A$1:$${colName(ROW_COLUMNS.length - 1)}$${notesRows}</definedName></definedNames>` : '') +
        '</workbook>',
    ],
    ['xl/_rels/workbook.xml.rels', rels([...sheets.map((_, i) => ['worksheet', `worksheets/sheet${i + 1}.xml`] as [string, string]), ['styles', 'styles.xml']])],
    ['xl/styles.xml', STYLES],
  ];
  return new Blob([zipStore([...head.map(([n, c]) => [n, enc.encode(c)] as const), ...files]) as BlobPart], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

// --- KML / KMZ (Google Earth) ---

/** #rrggbb → aabbggrr de KML. */
function kmlColor(hex: string, alpha = 'ff'): string {
  const h = hex.replace('#', '');
  return alpha + h.slice(4, 6) + h.slice(2, 4) + h.slice(0, 2);
}

function lineString(name: string, coords: [number, number][], color: string, width: number): string {
  return (
    `<Placemark><name>${xmlEsc(name)}</name><Style><LineStyle><color>${kmlColor(color)}</color><width>${width}</width></LineStyle></Style>` +
    `<LineString><tessellate>1</tessellate><coordinates>${coords.map(([lon, lat]) => `${lon.toFixed(7)},${lat.toFixed(7)},0`).join(' ')}</coordinates></LineString></Placemark>`
  );
}

/**
 * Notas como puntos de Google Earth, coloreados por tipo, con la ruta y el eje.
 * Con `withImages` devuelve un .kmz (zip) con las capturas en files/; si no, el .kml en texto.
 */
export function notesToKml(notes: readonly Note[], ctx: ExportContext, withImages = false): { data: Blob; ext: 'kml' | 'kmz' } {
  const images: [string, Uint8Array][] = [];
  const styles = new Map<string, string>();
  const placemarks: string[] = [];
  for (const n of notes) {
    if (!n.coords) continue;
    const color = noteColor(n);
    const styleId = `c${color.slice(1)}`;
    if (!styles.has(styleId)) {
      styles.set(
        styleId,
        `<Style id="${styleId}"><IconStyle><color>${kmlColor(color)}</color><scale>1.1</scale>` +
          '<Icon><href>http://maps.google.com/mapfiles/kml/shapes/placemark_circle.png</href></Icon></IconStyle>' +
          '<LabelStyle><scale>0.8</scale></LabelStyle></Style>',
      );
    }
    const num = ctx.numberOf(n);
    const pk = ctx.pk?.(n);
    const cat = categoryById(n.categoria);
    const name = [`${num}`, pk ? `PK ${pk}` : '', cat?.name ?? ''].filter(Boolean).join(' · ');
    const desc: string[] = [`<p><b>${xmlEsc(n.text).replace(/\n/g, '<br/>')}</b></p>`, '<p>'];
    desc.push(`Tiempo del video: ${formatTime(n.time)}<br/>`);
    if (pk) desc.push(`PK: ${xmlEsc(pk)}<br/>`);
    desc.push(`Categoría: ${xmlEsc(categoryName(n.categoria))}<br/>`);
    desc.push(`Lat/Lon: ${n.coords.lat.toFixed(6)}, ${n.coords.lon.toFixed(6)}<br/>`);
    if (n.utm) desc.push(`UTM ${n.utm.zona}: E ${n.utm.este.toFixed(2)} · N ${n.utm.norte.toFixed(2)}`);
    desc.push('</p>');
    if (withImages && n.fotos) {
      for (const [k, label] of [['v360', 'Vista 360'], ['mapa', 'Mapa']] as const) {
        const url = n.fotos[k];
        if (!url) continue;
        const file = `files/nota-${num}-${k}.jpg`;
        images.push([file, dataUrlBytes(url)]);
        desc.push(`<p>${label}<br/><img src="${file}" width="${k === 'v360' ? 480 : 320}"/></p>`);
      }
    }
    placemarks.push(
      `<Placemark><name>${xmlEsc(name)}</name><styleUrl>#${styleId}</styleUrl>` +
        `<ExtendedData><Data name="Nota"><value>${xmlEsc(n.text)}</value></Data><Data name="Tiempo"><value>${formatTime(n.time)}</value></Data>` +
        `<Data name="PK"><value>${xmlEsc(pk ?? '')}</value></Data><Data name="Categoria"><value>${xmlEsc(categoryName(n.categoria))}</value></Data>` +
        (n.utm ? `<Data name="UTM"><value>${n.utm.zona} ${n.utm.este.toFixed(2)} ${n.utm.norte.toFixed(2)}</value></Data>` : '') +
        `</ExtendedData><description><![CDATA[${desc.join('')}]]></description>` +
        `<Point><coordinates>${n.coords.lon.toFixed(7)},${n.coords.lat.toFixed(7)},0</coordinates></Point></Placemark>`,
    );
  }
  const lines: string[] = [];
  if (ctx.routeLines?.ruta?.length) lines.push(lineString('Ruta del recorrido (GPX)', ctx.routeLines.ruta, '#58a6ff', 3));
  if (ctx.routeLines?.eje?.length) lines.push(lineString('Eje de kilometraje', ctx.routeLines.eje, '#f2b705', 2));
  const kml =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<kml xmlns="http://www.opengis.net/kml/2.2"><Document>' +
    `<name>${xmlEsc(ctx.title ?? 'Notas del recorrido')}</name>${[...styles.values()].join('')}` +
    `<Folder><name>Notas</name>${placemarks.join('')}</Folder>` +
    (lines.length ? `<Folder><name>Ruta</name>${lines.join('')}</Folder>` : '') +
    '</Document></kml>';
  if (!withImages || !images.length) return { data: new Blob([kml], { type: 'application/vnd.google-earth.kml+xml' }), ext: 'kml' };
  const zip = zipStore([['doc.kml', new TextEncoder().encode(kml)], ...images]);
  return { data: new Blob([zip as BlobPart], { type: 'application/vnd.google-earth.kmz' }), ext: 'kmz' };
}
