/** Utilidades para las capturas de las notas (data URL JPEG). */

export const SHOT_QUALITY = 0.78;

/** Bytes de una data URL base64. */
export function dataUrlBytes(url: string): Uint8Array {
  const b64 = url.slice(url.indexOf(',') + 1);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Ancho y alto de un JPEG (marcador SOF). null si no es un JPEG válido. */
export function jpegSize(b: Uint8Array): { width: number; height: number } | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) {
      i++;
      continue;
    }
    const m = b[i + 1];
    if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01 || m === 0xff) {
      i += m === 0xff ? 1 : 2;
      continue;
    }
    const len = (b[i + 2] << 8) | b[i + 3];
    // SOF0..SOF15 salvo DHT (C4), JPG (C8) y DAC (CC).
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      return { height: (b[i + 5] << 8) | b[i + 6], width: (b[i + 7] << 8) | b[i + 8] };
    }
    i += 2 + len;
  }
  return null;
}

/**
 * Copia un canvas (o imagen/video) a un JPEG de como mucho `maxW`×`maxH`, manteniendo la proporción.
 * `decorate` puede dibujar encima (p. ej. el punto de la posición), con la escala aplicada.
 */
export function toJpeg(
  src: CanvasImageSource & { width: number; height: number },
  maxW: number,
  maxH: number,
  decorate?: (ctx: CanvasRenderingContext2D, scale: number) => void,
): string | undefined {
  const w0 = src.width;
  const h0 = src.height;
  if (!w0 || !h0) return undefined;
  const scale = Math.min(1, maxW / w0, maxH / h0);
  const c = document.createElement('canvas');
  c.width = Math.round(w0 * scale);
  c.height = Math.round(h0 * scale);
  const ctx = c.getContext('2d');
  if (!ctx) return undefined;
  ctx.drawImage(src, 0, 0, c.width, c.height);
  decorate?.(ctx, scale);
  try {
    const url = c.toDataURL('image/jpeg', SHOT_QUALITY);
    return url.startsWith('data:image/jpeg') ? url : undefined;
  } catch {
    return undefined; // canvas "contaminado" por imágenes de otro dominio
  }
}

/** Muestra una imagen a pantalla completa; clic o Esc la cierra. */
export function showLightbox(src: string, caption = ''): void {
  const box = document.createElement('div');
  box.className = 'notes-lightbox';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', caption || 'Captura');
  const img = document.createElement('img');
  img.src = src;
  img.alt = caption;
  box.appendChild(img);
  if (caption) {
    const p = document.createElement('p');
    p.textContent = caption;
    box.appendChild(p);
  }
  const close = () => {
    box.remove();
    document.removeEventListener('keydown', onKey, true);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
  };
  box.addEventListener('click', close);
  document.addEventListener('keydown', onKey, true);
  document.body.appendChild(box);
}
