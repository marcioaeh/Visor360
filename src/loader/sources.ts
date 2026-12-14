/**
 * Utilidades puras para la carga de videos y el desfase.
 * Sin dependencias del DOM para que sean fáciles de probar.
 */

/** Rango permitido para el desfase, en segundos. */
export const MAX_OFFSET = 600;

/**
 * Convierte texto a segundos. Acepta "1.5", "-2", "1,25" (coma decimal),
 * "1:02.5" (mm:ss) y "-0:01:02" (hh:mm:ss). Devuelve null si no es válido.
 */
export function parseOffset(input: string): number | null {
  const text = input.trim().replace(',', '.');
  if (text === '') return null;
  const negative = text.startsWith('-');
  const body = negative || text.startsWith('+') ? text.slice(1) : text;
  const parts = body.split(':');
  if (parts.length > 3) return null;
  let total = 0;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const isLast = i === parts.length - 1;
    const pattern = isLast ? /^\d+(\.\d+)?$|^\.\d+$/ : /^\d+$/;
    if (!pattern.test(part)) return null;
    const value = Number(part);
    if (!isLast && parts.length > 1 && i > 0 && value >= 60) return null;
    total = total * 60 + value;
  }
  if (parts.length > 1 && Number(parts[parts.length - 1]) >= 60) return null;
  const result = negative ? -total : total;
  return clampOffset(result);
}

export function clampOffset(seconds: number): number {
  if (!Number.isFinite(seconds)) return 0;
  const clamped = Math.min(MAX_OFFSET, Math.max(-MAX_OFFSET, seconds));
  // Redondeo a milisegundos para evitar 0.30000000000000004.
  return Math.round(clamped * 1000) / 1000;
}

/** Muestra un desfase como "+1.250 s" o "-0.500 s". */
export function formatOffset(seconds: number): string {
  const sign = seconds > 0 ? '+' : seconds < 0 ? '−' : '±';
  return `${sign}${Math.abs(seconds).toFixed(3)} s`;
}

export type UrlCheck =
  | { ok: true; url: string; warning?: string }
  | { ok: false; error: string };

const PAGE_HOSTS: Record<string, string> = {
  'youtube.com': 'YouTube',
  'youtu.be': 'YouTube',
  'vimeo.com': 'Vimeo',
  'drive.google.com': 'Google Drive',
  'dropbox.com': 'Dropbox',
};

/**
 * Valida una URL de video. Solo se admiten http(s) y blob:. Avisa cuando
 * la URL parece una página (YouTube, Drive...) y no un archivo de video.
 */
export function checkVideoUrl(input: string): UrlCheck {
  const text = input.trim();
  if (text === '') return { ok: false, error: 'Escribe una URL.' };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, error: 'La URL no es válida (debe empezar por http:// o https://).' };
  }
  if (!['http:', 'https:', 'blob:'].includes(url.protocol)) {
    return { ok: false, error: 'Solo se admiten URLs http:// o https://.' };
  }
  const host = url.hostname.replace(/^www\./, '');
  for (const [domain, name] of Object.entries(PAGE_HOSTS)) {
    if (host === domain || host.endsWith('.' + domain)) {
      if (domain === 'dropbox.com' && url.searchParams.get('raw') === '1') break;
      return {
        ok: true,
        url: url.href,
        warning: `Parece un enlace de ${name}: el navegador necesita el enlace directo al archivo de video (.mp4, .webm).`,
      };
    }
  }
  return { ok: true, url: url.href };
}

/** Extensiones de video que se ofrecen al elegir archivo. El navegador decide al final si puede reproducirlo. */
export const VIDEO_EXTENSIONS = [
  'mp4', 'm4v', 'mov', 'qt', 'webm', 'mkv', 'ogv', 'ogg', 'avi', 'wmv', 'asf', 'flv', 'f4v',
  'mpg', 'mpeg', 'm2v', 'ts', 'mts', 'm2ts', '3gp', '3g2', 'mxf', 'hevc', 'h265', 'h264', 'insv', 'lrv',
] as const;

/** Valor de `accept` de los <input type="file"> de video. */
export const VIDEO_ACCEPT = ['video/*', ...VIDEO_EXTENSIONS.map((e) => `.${e}`)].join(',');

function extOf(name: string): string {
  const m = /\.([a-z0-9]+)$/i.exec(name.trim());
  return m ? m[1].toLowerCase() : '';
}

/** ¿Parece un archivo de video? Por su tipo MIME o, si el sistema no lo da, por la extensión. */
export function isVideoFile(file: { name: string; type: string }): boolean {
  if (file.type.startsWith('video/')) return true;
  return (VIDEO_EXTENSIONS as readonly string[]).includes(extOf(file.name));
}

/** Formatos (contenedores) que los navegadores casi nunca reproducen. */
const UNPLAYABLE: Record<string, string> = {
  avi: 'AVI', wmv: 'WMV', asf: 'ASF', flv: 'FLV', f4v: 'F4V', mpg: 'MPEG-1/2', mpeg: 'MPEG-1/2', m2v: 'MPEG-2',
  mxf: 'MXF', '3g2': '3G2', insv: 'Insta360 (.insv, sin unir)',
};

/** Consejo para convertir un archivo que el navegador no puede abrir; vacío si no hay nada que añadir. */
export function conversionHint(name: string): string {
  const ext = extOf(name);
  const fmt = UNPLAYABLE[ext];
  const how = 'Conviértelo a MP4 (H.264 hasta 4K; H.265/HEVC, VP9 o AV1 para 5.7K u 8K), por ejemplo con HandBrake o con el programa de la cámara.';
  if (ext === 'insv') return `Los .insv de Insta360 hay que exportarlos antes a MP4 equirectangular con Insta360 Studio.`;
  return fmt ? `Los navegadores no suelen reproducir ${fmt}. ${how}` : how;
}

/** Aviso según la resolución del video; vacío si no hay nada que decir. */
export function resolutionWarning(width: number, height: number, maxTextureSize: number | undefined, needsTexture: boolean): string {
  const big = Math.max(width, height);
  if (needsTexture && maxTextureSize && big > maxTextureSize) {
    return `La tarjeta gráfica de este equipo admite imágenes de hasta ${maxTextureSize} px y este video mide ${width}×${height}: puede verse negro. Prueba en otro equipo o usa una versión de menor resolución.`;
  }
  if (big > 4096) return 'Video de más de 4K: si va a saltos, usa Chrome o Edge con la aceleración por hardware activada.';
  return '';
}

/** Mensaje en español para un MediaError del navegador. */
export function describeMediaError(code: number | undefined, isUrl: boolean, needsCors: boolean, fileName?: string): string {
  if (fileName && !isUrl && (code === 3 || code === 4)) {
    const what = code === 3 ? 'El video está dañado o usa un códec que este navegador no puede decodificar.' : 'Formato no compatible con este navegador.';
    return `${what} ${conversionHint(fileName)}`;
  }
  return describeMediaErrorBase(code, isUrl, needsCors);
}

function describeMediaErrorBase(code: number | undefined, isUrl: boolean, needsCors: boolean): string {
  switch (code) {
    case 1:
      return 'Carga cancelada.';
    case 2:
      return 'Error de red al descargar el video.';
    case 3:
      return 'El video está dañado o usa un códec que este navegador no puede decodificar.';
    case 4:
      if (isUrl && needsCors) {
        return 'No se pudo abrir la URL. Comprueba que apunta a un archivo de video y que el servidor permite CORS (necesario para el visor 360).';
      }
      return isUrl
        ? 'No se pudo abrir la URL o el formato no es compatible con este navegador.'
        : 'Formato no compatible con este navegador (prueba MP4 H.264 o WebM).';
    default:
      return 'No se pudo cargar el video.';
  }
}

export interface ShareParams {
  url360?: string;
  urlFlat?: string;
  offset?: number;
}

/** Lee ?v360=…&video=…&offset=… de una cadena de búsqueda. */
export function readShareParams(search: string): ShareParams {
  const params = new URLSearchParams(search);
  const result: ShareParams = {};
  const a = params.get('v360');
  const b = params.get('video');
  const o = params.get('offset');
  if (a && checkVideoUrl(a).ok) result.url360 = a;
  if (b && checkVideoUrl(b).ok) result.urlFlat = b;
  if (o !== null) {
    const parsed = parseOffset(o);
    if (parsed !== null) result.offset = parsed;
  }
  return result;
}

/** Construye la cadena de búsqueda para compartir (solo URLs, no archivos locales). */
export function buildShareSearch(p: ShareParams): string {
  const params = new URLSearchParams();
  if (p.url360) params.set('v360', p.url360);
  if (p.urlFlat) params.set('video', p.urlFlat);
  if (p.offset) params.set('offset', String(p.offset));
  const s = params.toString();
  return s ? `?${s}` : '';
}
