import { describe, expect, it } from 'vitest';
import type { Note } from './types';
import { notesToCsv, notesToKml, notesToXlsx, type ExportContext } from './exporters';
import { countByCategory } from './categories';
import { PdfDoc, wrapText } from './pdf';
import { buildReport } from './report';
import { dataUrlBytes, jpegSize } from './shots';
import { NotesStore } from './NotesStore';
import { toUtm } from './geo';
import { TINY_JPEG } from './testJpeg';

function note(p: Partial<Note> & { id: string; time: number }): Note {
  return { text: 'nota', createdAt: '2026-12-08T10:00:00Z', updatedAt: '', ...p };
}

const coords = { lat: 14.0723456, lon: -87.1921123 };
const NOTES: Note[] = [
  note({ id: 'a', time: 12, text: 'Bache, "grande"\nen carril derecho', categoria: 'bache', color: '#e5534b', coords, utm: toUtm(coords.lat, coords.lon) }),
  note({ id: 'b', time: 75, text: 'Cuneta tapada', categoria: 'drenaje', fotos: { v360: TINY_JPEG } }),
  note({ id: 'c', time: 90, text: 'Sin tipo' }),
];
const CTX: ExportContext = {
  numberOf: (n) => NOTES.indexOf(n) + 1,
  pk: (n) => (n.id === 'a' ? '1+234' : undefined),
  routeLines: { ruta: [[-87.19, 14.07], [-87.18, 14.08]] },
};

function unzipNames(bytes: Uint8Array): Record<string, Uint8Array> {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: Record<string, Uint8Array> = {};
  let p = 0;
  while (dv.getUint32(p, true) === 0x04034b50) {
    const size = dv.getUint32(p + 18, true);
    const nameLen = dv.getUint16(p + 26, true);
    const name = new TextDecoder().decode(bytes.subarray(p + 30, p + 30 + nameLen));
    out[name] = bytes.subarray(p + 30 + nameLen, p + 30 + nameLen + size);
    p += 30 + nameLen + size;
  }
  return out;
}

describe('categorías', () => {
  it('cuenta por tipo en orden fijo, con «Sin categoría» al final', () => {
    expect(countByCategory(NOTES).map((c) => [c.name, c.count])).toEqual([
      ['Bache', 1],
      ['Drenaje', 1],
      ['Sin categoría', 1],
    ]);
  });

  it('el store filtra por tipo sin tocar las notas, e importa categoría y capturas', () => {
    const store = new NotesStore('t', null);
    store.importFile({ notes: [...NOTES, { id: 'x', time: 1, text: 'mala', categoria: 'inventada', fotos: { v360: 'javascript:alert(1)' } }] }, false);
    expect(store.all()).toHaveLength(4);
    expect(store.all().find((n) => n.id === 'x')!.categoria).toBeUndefined();
    expect(store.all().find((n) => n.id === 'x')!.fotos).toBeUndefined();
    expect(store.all().find((n) => n.id === 'b')!.fotos?.v360).toBe(TINY_JPEG);
    store.setFilter(['bache', '']);
    expect(store.visible().map((n) => n.id)).toEqual(['x', 'a', 'c']);
    store.setFilter(null);
    expect(store.visible()).toHaveLength(4);
    store.update('c', { categoria: 'talud' });
    expect(store.all().find((n) => n.id === 'c')!.categoria).toBe('talud');
    store.update('c', { categoria: '' });
    expect(store.all().find((n) => n.id === 'c')!.categoria).toBeUndefined();
  });

  it('si las capturas no caben en el navegador, la copia local se guarda sin ellas', () => {
    const data = new Map<string, string>();
    const storage = {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (v.includes('data:image')) throw new Error('QuotaExceeded');
        data.set(k, v);
      },
    } as unknown as Storage;
    const store = new NotesStore('q', storage);
    store.add(3, 'con foto', undefined, undefined, undefined, { fotos: { v360: TINY_JPEG } });
    expect(store.all()[0].fotos?.v360).toBe(TINY_JPEG);
    expect(JSON.parse(data.get('visor360.notes:q')!).notes[0].text).toBe('con foto');
  });
});

describe('exportar a CSV, Excel y KML', () => {
  it('CSV con BOM, cabecera, PK, UTM y comillas escapadas', () => {
    const csv = notesToCsv(NOTES, CTX);
    expect(csv.startsWith('﻿N°,Tiempo,Segundo,PK,Categoría,Nota,Latitud,Longitud,Zona UTM,Este (m),Norte (m)')).toBe(true);
    const lines = csv.split('\r\n');
    expect(lines[1]).toContain('1,0:12,12,1+234,Bache,"Bache, ""grande""\nen carril derecho",14.0723456,-87.1921123,16N,');
    expect(lines.length).toBeGreaterThan(3);
  });

  it('Excel: libro con hoja de notas (números como números) y resumen', async () => {
    const blob = notesToXlsx(NOTES, CTX);
    const files = unzipNames(new Uint8Array(await blob.arrayBuffer()));
    expect(Object.keys(files)).toContain('xl/worksheets/sheet1.xml');
    const s1 = new TextDecoder().decode(files['xl/worksheets/sheet1.xml']);
    expect(s1).toContain('<c r="G2" s="3"><v>14.0723456</v></c>');
    expect(s1).toContain('Bache, &quot;grande&quot;');
    expect(s1).toContain('<autoFilter ref="A1:M4"/>');
    const s2 = new TextDecoder().decode(files['xl/worksheets/sheet2.xml']);
    expect(s2).toContain('Drenaje');
    expect(new TextDecoder().decode(files['xl/workbook.xml'])).toContain('name="Resumen"');
  });

  it('Excel en formato de informe: portada, plano, notas y fichas con imágenes', async () => {
    const blob = notesToXlsx(NOTES, CTX, { titulo: 'Inspección CA-5', autor: 'Ing. Prueba', plan: TINY_JPEG });
    const files = unzipNames(new Uint8Array(await blob.arrayBuffer()));
    const wb = new TextDecoder().decode(files['xl/workbook.xml']);
    expect(wb).toContain('<sheet name="Portada" sheetId="1" r:id="rId1"/><sheet name="Plano" sheetId="2" r:id="rId2"/><sheet name="Notas" sheetId="3" r:id="rId3"/><sheet name="Fichas"');
    expect(wb).toContain('localSheetId="2"');
    expect(new TextDecoder().decode(files['xl/worksheets/sheet1.xml'])).toContain('Inspección CA-5');
    // Plano (1 imagen) y fichas (la captura de la nota b).
    expect(Object.keys(files).filter((f) => f.startsWith('xl/media/'))).toHaveLength(2);
    expect(new TextDecoder().decode(files['xl/worksheets/sheet4.xml'])).toContain('<drawing r:id="rId1"/>');
    expect(new TextDecoder().decode(files['xl/drawings/_rels/drawing2.xml.rels'])).toContain('../media/image2.jpg');
    expect(new TextDecoder().decode(files['[Content_Types].xml'])).toContain('/xl/drawings/drawing2.xml');
  });

  it('KML con puntos coloreados (aabbggrr), PK y ruta; solo notas con coordenadas', async () => {
    const { data, ext } = notesToKml(NOTES, CTX, true);
    expect(ext).toBe('kml'); // la nota con foto no tiene coordenadas: no hay imágenes que empaquetar
    const kml = await data.text();
    expect(kml).toContain('<name>1 · PK 1+234 · Bache</name>');
    expect(kml).toContain('<color>ff4b53e5</color>');
    expect(kml).toContain('-87.1921123,14.0723456,0');
    expect(kml).toContain('Ruta del recorrido (GPX)');
    expect(kml.match(/<Point>/g)).toHaveLength(1);
  });

  it('KMZ con las capturas cuando las notas ubicadas tienen fotos', async () => {
    const withShot = [{ ...NOTES[0], fotos: { v360: TINY_JPEG } }];
    const { data, ext } = notesToKml(withShot, { ...CTX, numberOf: () => 1 }, true);
    expect(ext).toBe('kmz');
    const files = unzipNames(new Uint8Array(await data.arrayBuffer()));
    expect(Object.keys(files)).toEqual(['doc.kml', 'files/nota-1-v360.jpg']);
    expect(new TextDecoder().decode(files['doc.kml'])).toContain('<img src="files/nota-1-v360.jpg"');
  });
});

describe('PDF', () => {
  it('lee el tamaño de un JPEG', () => {
    expect(jpegSize(dataUrlBytes(TINY_JPEG))).toEqual({ width: 32, height: 16 });
  });

  it('parte el texto en líneas que caben', () => {
    const lines = wrapText('uno dos tres cuatro cinco seis siete', 60, 10);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join(' ')).toBe('uno dos tres cuatro cinco seis siete');
  });

  it('genera un PDF con tabla xref coherente, imágenes y texto con tildes', () => {
    const pdf = new PdfDoc();
    pdf.addPage();
    pdf.text('Señal dañada', 40, 40);
    pdf.image(dataUrlBytes(TINY_JPEG), 40, 60, 64, 32);
    pdf.addPage();
    pdf.circle(100, 100, 5, { fill: '#e5534b' });
    const bytes = pdf.toBytes({ title: 'Prueba' });
    const txt = new TextDecoder('latin1').decode(bytes);
    expect(txt.startsWith('%PDF-1.4')).toBe(true);
    expect(txt).toContain('/Count 2');
    expect(txt).toContain('/Filter /DCTDecode');
    expect(txt).toContain('<5365f1616c206461f1616461>');
    const startxref = Number(txt.match(/startxref\n(\d+)/)![1]);
    expect(txt.slice(startxref, startxref + 4)).toBe('xref');
    // Cada entrada de la tabla apunta al inicio de su objeto.
    const entries = [...txt.slice(startxref).matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]));
    entries.forEach((off, i) => expect(txt.slice(off, off + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
  });

  it('el informe tiene portada, índice y fichas (sin plano en jsdom)', async () => {
    const bytes = await buildReport(NOTES, CTX, { titulo: 'Inspección CA-5', autor: 'Ing. Prueba', satelite: false });
    const txt = new TextDecoder('latin1').decode(bytes);
    expect(txt.startsWith('%PDF-1.4')).toBe(true);
    expect(Number(txt.match(/\/Count (\d+)/)![1])).toBeGreaterThanOrEqual(3);
    expect(txt).toContain('/Filter /DCTDecode'); // la captura de la nota b
  });
});
