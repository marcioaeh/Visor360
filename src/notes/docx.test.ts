import { describe, expect, it } from 'vitest';
import { notesToDocx, zipStore } from './docx';
import { TINY_JPEG } from './testJpeg';

/** Lee las entradas de un zip "store" (sin compresión). */
function unzip(bytes: Uint8Array): Record<string, string> {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: Record<string, string> = {};
  let p = 0;
  const dec = new TextDecoder();
  while (dv.getUint32(p, true) === 0x04034b50) {
    const size = dv.getUint32(p + 18, true);
    const nameLen = dv.getUint16(p + 26, true);
    const name = dec.decode(bytes.subarray(p + 30, p + 30 + nameLen));
    out[name] = dec.decode(bytes.subarray(p + 30 + nameLen, p + 30 + nameLen + size));
    p += 30 + nameLen + size;
  }
  return out;
}

describe('exportar a Word', () => {
  it('genera un zip con las partes de un .docx', async () => {
    const blob = notesToDocx(
      [{ id: 'a', time: 75, text: 'Fachada <norte> & "sur"\nsegunda línea', view: { yaw: 30.4, pitch: -5 }, createdAt: '', updatedAt: '' }],
      { details: ['Video 360: a.mp4'] },
    );
    expect(blob.type).toContain('wordprocessingml');
    const files = unzip(new Uint8Array(await blob.arrayBuffer()));
    expect(Object.keys(files)).toEqual(['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/_rels/document.xml.rels']);
    const doc = files['word/document.xml'];
    expect(doc).toContain('1:15');
    expect(doc).toContain('Fachada &lt;norte&gt; &amp; &quot;sur&quot;</w:t><w:br/><w:t xml:space="preserve">segunda línea');
    expect(doc).toContain('30°, -5°');
    expect(doc).toContain('Video 360: a.mp4');
  });

  it('incluye las capturas como imágenes, el número y la categoría de la nota', async () => {
    const blob = notesToDocx(
      [{ id: 'a', time: 5, text: 'Bache profundo', categoria: 'bache', fotos: { v360: TINY_JPEG, mapa: TINY_JPEG }, createdAt: '', updatedAt: '' }],
      { numberOf: () => 7 },
    );
    const files = unzip(new Uint8Array(await blob.arrayBuffer()));
    expect(Object.keys(files).filter((f) => f.startsWith('word/media/'))).toHaveLength(2);
    expect(files['word/_rels/document.xml.rels']).toContain('Target="media/nota-7-v360-1.jpg"');
    expect(files['[Content_Types].xml']).toContain('Extension="jpg"');
    const doc = files['word/document.xml'];
    expect(doc).toContain('r:embed="rIdImg1"');
    expect(doc).toContain('r:embed="rIdImg2"');
    expect(doc).toContain('BACHE');
    expect(doc).toContain('>7</w:t>');
  });

  it('en formato de informe lleva portada, plano, índice y fichas', async () => {
    const blob = notesToDocx(
      [{ id: 'a', time: 5, text: 'Bache profundo', categoria: 'bache', fotos: { v360: TINY_JPEG }, createdAt: '', updatedAt: '' }],
      { report: { titulo: 'Inspección CA-5', autor: 'Ing. Prueba', plan: TINY_JPEG } },
    );
    const files = unzip(new Uint8Array(await blob.arrayBuffer()));
    const doc = files['word/document.xml'];
    for (const t of ['INFORME DE INSPECCIÓN VIAL', 'Inspección CA-5', 'Ing. Prueba', 'Resumen por tipo', 'Plano de la ruta', 'Índice de notas', 'Fichas de notas', 'Nota 1']) expect(doc).toContain(t);
    expect(doc.match(/w:type="page"/g)).toHaveLength(3);
    expect(Object.keys(files).filter((f) => f.startsWith('word/media/'))).toEqual(['word/media/plano-1.jpg', 'word/media/nota-1-v360-2.jpg']);
  });

  it('calcula el CRC32 estándar', () => {
    const zip = zipStore([['a.txt', new TextEncoder().encode('123456789')]]);
    expect(new DataView(zip.buffer).getUint32(14, true)).toBe(0xcbf43926);
  });
});
