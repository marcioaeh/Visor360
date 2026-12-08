import type { Note } from './types';
import { formatTime } from './format';
import { categoryById, categoryName, countByCategory } from './categories';
import { noteColor } from './colors';
import { zipStore } from './docx';
import { dataUrlBytes } from './shots';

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

function sheetXml(rows: XCell[][], widths: number[], opts: { freeze?: boolean; filter?: boolean } = {}): string {
  const cols = `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`;
  const data = rows
    .map((r, ri) => {
      const cells = r
        .map((c, ci) => {
          if (c === null || c === '') return '';
          const ref = `${colName(ci)}${ri + 1}`;
          const style = typeof c === 'object' ? c.s : ri === 0 ? 1 : 2;
          const v = typeof c === 'object' ? c.v : c;
          if (typeof v === 'number') return `<c r="${ref}" s="${style}"><v>${v}</v></c>`;
          return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xmlEsc(v)}</t></is></c>`;
        })
        .join('');
      return `<row r="${ri + 1}">${cells}</row>`;
    })
    .join('');
  const pane = opts.freeze
    ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
    : '';
  const lastCol = colName(Math.max(0, widths.length - 1));
  const filter = opts.filter && rows.length > 1 ? `<autoFilter ref="A1:${lastCol}${rows.length}"/>` : '';
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `${pane}${cols}<sheetData>${data}</sheetData>${filter}</worksheet>`
  );
}

// Estilos: 0 normal, 1 cabecera (negrita, fondo gris), 2 texto con ajuste de línea arriba,
// 3 número 0.000000 (grados), 4 número 0.00 (metros), 5 número 0.0.
const STYLES =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<numFmts count="3"><numFmt numFmtId="164" formatCode="0.000000"/><numFmt numFmtId="165" formatCode="0.00"/><numFmt numFmtId="166" formatCode="0.0"/></numFmts>' +
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
  '<fill><patternFill patternType="solid"><fgColor rgb="FFE7E9EE"/><bgColor indexed="64"/></patternFill></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="6">' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' +
  '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="top"/></xf>' +
  '<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="top"/></xf>' +
  '<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="top"/></xf>' +
  '</cellXfs></styleSheet>';

const NUM_STYLE: Partial<Record<keyof NoteRow, number>> = { latitud: 3, longitud: 3, este: 4, norte: 4, segundos: 5 };

/** Libro de Excel con la hoja «Notas» (una fila por nota, con filtro) y la hoja «Resumen» por tipo. */
export function notesToXlsx(notes: readonly Note[], ctx: ExportContext): Blob {
  const rows = noteRows(notes, ctx);
  const sheet1: XCell[][] = [ROW_COLUMNS.map((c) => c.title)];
  for (const r of rows) {
    sheet1.push(
      ROW_COLUMNS.map((c) => {
        const v = r[c.key];
        if (v === null || v === '') return null;
        const s = NUM_STYLE[c.key];
        return s && typeof v === 'number' ? { v, s } : v;
      }),
    );
  }
  const counts = countByCategory(notes);
  const sheet2: XCell[][] = [['Categoría', 'Notas'], ...counts.map((c) => [c.name, c.count] as XCell[]), [{ v: 'Total', s: 1 }, { v: notes.length, s: 1 }]];
  const enc = new TextEncoder();
  const files: [string, string][] = [
    [
      '[Content_Types].xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        '</Types>',
    ],
    [
      '_rels/.rels',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        '</Relationships>',
    ],
    [
      'xl/workbook.xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        '<sheets><sheet name="Notas" sheetId="1" r:id="rId1"/><sheet name="Resumen" sheetId="2" r:id="rId2"/></sheets>' +
        (rows.length ? `<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">Notas!$A$1:$${colName(ROW_COLUMNS.length - 1)}$${rows.length + 1}</definedName></definedNames>` : '') +
        '</workbook>',
    ],
    [
      'xl/_rels/workbook.xml.rels',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>' +
        '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
        '</Relationships>',
    ],
    ['xl/styles.xml', STYLES],
    ['xl/worksheets/sheet1.xml', sheetXml(sheet1, ROW_COLUMNS.map((c) => c.width), { freeze: true, filter: true })],
    ['xl/worksheets/sheet2.xml', sheetXml(sheet2, [28, 10])],
  ];
  return new Blob([zipStore(files.map(([n, c]) => [n, enc.encode(c)] as const)) as BlobPart], {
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
