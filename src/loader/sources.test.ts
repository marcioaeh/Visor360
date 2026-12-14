import { describe, expect, it } from 'vitest';
import {
  buildShareSearch,
  checkVideoUrl,
  clampOffset,
  describeMediaError,
  formatOffset,
  isVideoFile,
  resolutionWarning,
  VIDEO_ACCEPT,
  parseOffset,
  readShareParams,
} from './sources';

describe('parseOffset', () => {
  it('lee segundos con punto o coma', () => {
    expect(parseOffset('1.5')).toBe(1.5);
    expect(parseOffset('1,25')).toBe(1.25);
    expect(parseOffset('-2')).toBe(-2);
    expect(parseOffset('+0.5')).toBe(0.5);
    expect(parseOffset('.5')).toBe(0.5);
  });
  it('lee mm:ss y hh:mm:ss', () => {
    expect(parseOffset('1:02.5')).toBe(62.5);
    expect(parseOffset('-0:01:02')).toBe(-62);
  });
  it('rechaza texto inválido', () => {
    expect(parseOffset('')).toBeNull();
    expect(parseOffset('abc')).toBeNull();
    expect(parseOffset('1:75')).toBeNull();
    expect(parseOffset('1:2:3:4')).toBeNull();
    expect(parseOffset('--1')).toBeNull();
  });
  it('limita a ±600 s', () => {
    expect(parseOffset('9999')).toBe(600);
  });
});

describe('clampOffset / formatOffset', () => {
  it('redondea a milisegundos y trata NaN como 0', () => {
    expect(clampOffset(0.1 + 0.2)).toBe(0.3);
    expect(clampOffset(Number.NaN)).toBe(0);
  });
  it('formatea con signo', () => {
    expect(formatOffset(1.25)).toBe('+1.250 s');
    expect(formatOffset(-0.5)).toBe('−0.500 s');
    expect(formatOffset(0)).toBe('±0.000 s');
  });
});

describe('checkVideoUrl', () => {
  it('acepta http(s)', () => {
    expect(checkVideoUrl(' https://ejemplo.com/a.mp4 ')).toEqual({ ok: true, url: 'https://ejemplo.com/a.mp4' });
  });
  it('rechaza vacío, texto y otros protocolos', () => {
    expect(checkVideoUrl('').ok).toBe(false);
    expect(checkVideoUrl('hola').ok).toBe(false);
    expect(checkVideoUrl('ftp://x/a.mp4').ok).toBe(false);
  });
  it('avisa con enlaces de páginas', () => {
    const r = checkVideoUrl('https://www.youtube.com/watch?v=abc');
    expect(r.ok && r.warning).toMatch(/YouTube/);
    const d = checkVideoUrl('https://www.dropbox.com/s/x/v.mp4?raw=1');
    expect(d.ok && d.warning).toBeFalsy();
  });
});

describe('describeMediaError', () => {
  it('menciona CORS para URLs del 360', () => {
    expect(describeMediaError(4, true, true)).toMatch(/CORS/);
    expect(describeMediaError(4, false, false)).toMatch(/MP4/);
  });
});

describe('formatos y resolución', () => {
  it('acepta videos por MIME o por extensión', () => {
    expect(isVideoFile({ name: 'a.mkv', type: '' })).toBe(true);
    expect(isVideoFile({ name: 'B.MOV', type: 'application/octet-stream' })).toBe(true);
    expect(isVideoFile({ name: 'x.bin', type: 'video/x-foo' })).toBe(true);
    expect(isVideoFile({ name: 'notas.json', type: 'application/json' })).toBe(false);
    expect(VIDEO_ACCEPT).toContain('.mkv');
    expect(VIDEO_ACCEPT).toContain('.avi');
  });
  it('sugiere convertir formatos que el navegador no abre', () => {
    expect(describeMediaError(4, false, false, 'ruta.avi')).toMatch(/AVI.*MP4/);
    expect(describeMediaError(3, false, false, 'ruta.mp4')).toMatch(/HandBrake/);
  });
  it('avisa del 8K solo si supera la GPU o 4K', () => {
    expect(resolutionWarning(3840, 1920, 16384, true)).toBe('');
    expect(resolutionWarning(7680, 3840, 16384, true)).toMatch(/4K/);
    expect(resolutionWarning(7680, 3840, 4096, true)).toMatch(/4096/);
    expect(resolutionWarning(7680, 4320, 4096, false)).toMatch(/4K/);
  });
});

describe('parámetros para compartir', () => {
  it('ida y vuelta', () => {
    const search = buildShareSearch({ url360: 'https://a.com/360.mp4', urlFlat: 'https://a.com/v.mp4', offset: -1.5 });
    expect(readShareParams(search)).toEqual({ url360: 'https://a.com/360.mp4', urlFlat: 'https://a.com/v.mp4', offset: -1.5 });
  });
  it('omite offset 0 e ignora valores inválidos', () => {
    expect(buildShareSearch({ offset: 0 })).toBe('');
    expect(readShareParams('?v360=nourl&offset=x')).toEqual({});
  });
});
