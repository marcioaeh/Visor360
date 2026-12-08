import { jpegSize } from './shots';

/**
 * Escritor de PDF mínimo, sin dependencias: páginas A4, texto en Helvetica (normal y negrita,
 * codificación WinAnsi: tildes y ñ incluidas), rectángulos, líneas, círculos e imágenes JPEG.
 * Coordenadas en puntos (1/72"), con el origen arriba a la izquierda.
 */

export const A4 = { w: 595.28, h: 841.89 };

type RGB = [number, number, number];

export function hexToRgb(hex: string): RGB {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255];
}

const WIN_ANSI: Record<string, number> = {
  '€': 0x80, '‚': 0x82, '„': 0x84, '…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '™': 0x99,
};

/** Texto → bytes WinAnsi en hexadecimal; lo que no existe en WinAnsi pasa a «?». */
function winAnsiHex(s: string): string {
  let out = '';
  for (const ch of s) {
    let c = ch.codePointAt(0)!;
    if (WIN_ANSI[ch] !== undefined) c = WIN_ANSI[ch];
    else if (c > 255 || (c >= 0x80 && c < 0xa0) || c < 32) c = c === 9 ? 32 : 63;
    out += c.toString(16).padStart(2, '0');
  }
  return out;
}

let measureCtx: CanvasRenderingContext2D | null | undefined;
/** Ancho de un texto en puntos. Arial tiene las mismas métricas que Helvetica. */
export function textWidth(s: string, size: number, bold = false): number {
  if (measureCtx === undefined) {
    try {
      measureCtx = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
    } catch {
      measureCtx = null;
    }
  }
  if (measureCtx) {
    measureCtx.font = `${bold ? 'bold ' : ''}100px Helvetica, Arial, sans-serif`;
    const w = measureCtx.measureText(s).width;
    if (w > 0 || !s) return (w / 100) * size;
  }
  return s.length * size * (bold ? 0.58 : 0.52);
}

/** Parte un texto en líneas de como mucho `maxW` puntos (respeta los saltos de línea). */
export function wrapText(s: string, maxW: number, size: number, bold = false): string[] {
  const out: string[] = [];
  for (const para of s.split('\n')) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) {
      out.push('');
      continue;
    }
    let line = '';
    for (const w of words) {
      const cand = line ? `${line} ${w}` : w;
      if (textWidth(cand, size, bold) <= maxW || !line) {
        // Palabra sola más larga que la línea: se corta a la fuerza.
        if (!line && textWidth(w, size, bold) > maxW) {
          let part = '';
          for (const ch of w) {
            if (textWidth(part + ch, size, bold) > maxW && part) {
              out.push(part);
              part = '';
            }
            part += ch;
          }
          line = part;
        } else line = cand;
      } else {
        out.push(line);
        line = w;
      }
    }
    out.push(line);
  }
  return out;
}

export interface TextOpts {
  size?: number;
  bold?: boolean;
  color?: string;
  align?: 'left' | 'center' | 'right';
}

interface PdfImage {
  name: string;
  bytes: Uint8Array;
  width: number;
  height: number;
}

export class PdfDoc {
  readonly w = A4.w;
  readonly h = A4.h;
  private pages: string[][] = [];
  private cur = -1;
  private images: PdfImage[] = [];
  private imageByData = new Map<Uint8Array, PdfImage>();

  get pageCount(): number {
    return this.pages.length;
  }

  addPage(): void {
    this.pages.push([]);
    this.cur = this.pages.length - 1;
  }

  /** Vuelve a una página ya creada (p. ej. para el pie con «página n de m»). */
  goToPage(i: number): void {
    this.cur = Math.max(0, Math.min(this.pages.length - 1, i));
  }

  private get ops(): string[] {
    if (!this.pages.length) this.addPage();
    return this.pages[this.cur];
  }

  private y(y: number): number {
    return this.h - y;
  }

  /** Texto con la línea base en (x, y). */
  text(s: string, x: number, y: number, o: TextOpts = {}): void {
    const size = o.size ?? 10;
    const [r, g, b] = hexToRgb(o.color ?? '#1f2328');
    let tx = x;
    if (o.align === 'center') tx = x - textWidth(s, size, o.bold) / 2;
    else if (o.align === 'right') tx = x - textWidth(s, size, o.bold);
    this.ops.push(`BT /${o.bold ? 'F2' : 'F1'} ${size} Tf ${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg ${tx.toFixed(2)} ${this.y(y).toFixed(2)} Td <${winAnsiHex(s)}> Tj ET`);
  }

  /** Texto en párrafo; devuelve la y de la línea siguiente. */
  paragraph(s: string, x: number, y: number, maxW: number, o: TextOpts & { lineHeight?: number; maxLines?: number } = {}): number {
    const size = o.size ?? 10;
    const lh = o.lineHeight ?? size * 1.3;
    let lines = wrapText(s, maxW, size, o.bold);
    if (o.maxLines && lines.length > o.maxLines) {
      lines = lines.slice(0, o.maxLines);
      lines[lines.length - 1] = lines[lines.length - 1].replace(/\s*\S*$/, '') + '…';
    }
    for (const l of lines) {
      this.text(l, x, y, o);
      y += lh;
    }
    return y;
  }

  rect(x: number, y: number, w: number, h: number, o: { fill?: string; stroke?: string; lineWidth?: number } = {}): void {
    const parts: string[] = ['q'];
    if (o.fill) parts.push(`${hexToRgb(o.fill).map((v) => v.toFixed(3)).join(' ')} rg`);
    if (o.stroke) parts.push(`${hexToRgb(o.stroke).map((v) => v.toFixed(3)).join(' ')} RG ${(o.lineWidth ?? 0.5).toFixed(2)} w`);
    parts.push(`${x.toFixed(2)} ${(this.y(y) - h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re`);
    parts.push(o.fill && o.stroke ? 'B' : o.fill ? 'f' : 'S', 'Q');
    this.ops.push(parts.join(' '));
  }

  line(x1: number, y1: number, x2: number, y2: number, color = '#bfc4cc', width = 0.5): void {
    this.ops.push(`q ${hexToRgb(color).map((v) => v.toFixed(3)).join(' ')} RG ${width} w ${x1.toFixed(2)} ${this.y(y1).toFixed(2)} m ${x2.toFixed(2)} ${this.y(y2).toFixed(2)} l S Q`);
  }

  circle(cx: number, cy: number, r: number, o: { fill?: string; stroke?: string; lineWidth?: number } = {}): void {
    const k = 0.5523 * r;
    const y = this.y(cy);
    const f = (n: number) => n.toFixed(2);
    const path =
      `${f(cx + r)} ${f(y)} m ` +
      `${f(cx + r)} ${f(y + k)} ${f(cx + k)} ${f(y + r)} ${f(cx)} ${f(y + r)} c ` +
      `${f(cx - k)} ${f(y + r)} ${f(cx - r)} ${f(y + k)} ${f(cx - r)} ${f(y)} c ` +
      `${f(cx - r)} ${f(y - k)} ${f(cx - k)} ${f(y - r)} ${f(cx)} ${f(y - r)} c ` +
      `${f(cx + k)} ${f(y - r)} ${f(cx + r)} ${f(y - k)} ${f(cx + r)} ${f(y)} c`;
    const parts = ['q'];
    if (o.fill) parts.push(`${hexToRgb(o.fill).map((v) => v.toFixed(3)).join(' ')} rg`);
    if (o.stroke) parts.push(`${hexToRgb(o.stroke).map((v) => v.toFixed(3)).join(' ')} RG ${(o.lineWidth ?? 0.5).toFixed(2)} w`);
    parts.push(path, o.fill && o.stroke ? 'B' : o.fill ? 'f' : 'S', 'Q');
    this.ops.push(parts.join(' '));
  }

  /** Tamaño en píxeles de un JPEG, o null si no lo es. */
  static imageSize(bytes: Uint8Array): { width: number; height: number } | null {
    return jpegSize(bytes);
  }

  /** Dibuja un JPEG en el rectángulo dado. Devuelve false si los bytes no son un JPEG. */
  image(bytes: Uint8Array, x: number, y: number, w: number, h: number): boolean {
    let im = this.imageByData.get(bytes);
    if (!im) {
      const size = jpegSize(bytes);
      if (!size) return false;
      im = { name: `Im${this.images.length + 1}`, bytes, ...size };
      this.images.push(im);
      this.imageByData.set(bytes, im);
    }
    this.ops.push(`q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${x.toFixed(2)} ${(this.y(y) - h).toFixed(2)} cm /${im.name} Do Q`);
    return true;
  }

  /** El documento como bytes PDF. */
  toBytes(info: { title?: string } = {}): Uint8Array {
    if (!this.pages.length) this.addPage();
    const enc = new TextEncoder();
    const chunks: Uint8Array[] = [];
    const offsets: number[] = [];
    let pos = 0;
    const push = (b: Uint8Array | string) => {
      const u = typeof b === 'string' ? enc.encode(b) : b;
      chunks.push(u);
      pos += u.length;
    };
    const obj = (id: number, body: (Uint8Array | string)[]) => {
      offsets[id] = pos;
      push(`${id} 0 obj\n`);
      for (const b of body) push(b);
      push('\nendobj\n');
    };
    // Ids: 1 catálogo, 2 páginas, 3-4 fuentes, 5 info, luego imágenes y páginas (página + contenido).
    const imgBase = 6;
    const pageBase = imgBase + this.images.length;
    const pageIds = this.pages.map((_, i) => pageBase + i * 2);
    push('%PDF-1.4\n%âãÏÓ\n');
    obj(1, ['<< /Type /Catalog /Pages 2 0 R >>']);
    obj(2, [`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`]);
    obj(3, ['<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>']);
    obj(4, ['<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>']);
    obj(5, [`<< /Producer (Visor 360) /Title <FEFF${utf16Hex(info.title ?? 'Informe')}> >>`]);
    this.images.forEach((im, i) => {
      obj(imgBase + i, [
        `<< /Type /XObject /Subtype /Image /Width ${im.width} /Height ${im.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.bytes.length} >>\nstream\n`,
        im.bytes,
        '\nendstream',
      ]);
    });
    const xobjects = this.images.map((im, i) => `/${im.name} ${imgBase + i} 0 R`).join(' ');
    this.pages.forEach((ops, i) => {
      const content = enc.encode(ops.join('\n'));
      obj(pageIds[i], [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${this.w} ${this.h}] /Contents ${pageIds[i] + 1} 0 R ` +
          `/Resources << /Font << /F1 3 0 R /F2 4 0 R >>${xobjects ? ` /XObject << ${xobjects} >>` : ''} >> >>`,
      ]);
      obj(pageIds[i] + 1, [`<< /Length ${content.length} >>\nstream\n`, content, '\nendstream']);
    });
    const count = pageBase + this.pages.length * 2;
    const xref = pos;
    let table = `xref\n0 ${count}\n0000000000 65535 f \n`;
    for (let i = 1; i < count; i++) table += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    push(table);
    push(`trailer\n<< /Size ${count} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    const out = new Uint8Array(pos);
    let p = 0;
    for (const c of chunks) {
      out.set(c, p);
      p += c.length;
    }
    return out;
  }
}

function utf16Hex(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) out += s.charCodeAt(i).toString(16).padStart(4, '0');
  return out.toUpperCase();
}
