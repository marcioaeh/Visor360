import { describe, expect, it } from 'vitest';
import { notesToDocx, zipStore } from './docx';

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
  it('genera un zip con las tres partes de un .docx', async () => {
    const blob = notesToDocx(
      [{ id: 'a', time: 75, text: 'Fachada <norte> & "sur"\nsegunda línea', view: { yaw: 30.4, pitch: -5 }, createdAt: '', updatedAt: '' }],
      { details: ['Video 360: a.mp4'] },
    );
    expect(blob.type).toContain('wordprocessingml');
    const files = unzip(new Uint8Array(await blob.arrayBuffer()));
    expect(Object.keys(files)).toEqual(['[Content_Types].xml', '_rels/.rels', 'word/document.xml']);
    const doc = files['word/document.xml'];
    expect(doc).toContain('1:15');
    expect(doc).toContain('Fachada &lt;norte&gt; &amp; &quot;sur&quot;</w:t><w:br/><w:t xml:space="preserve">segunda línea');
    expect(doc).toContain('30°, -5°');
    expect(doc).toContain('Video 360: a.mp4');
  });

  it('calcula el CRC32 estándar', () => {
    const zip = zipStore([['a.txt', new TextEncoder().encode('123456789')]]);
    expect(new DataView(zip.buffer).getUint32(14, true)).toBe(0xcbf43926);
  });
});
