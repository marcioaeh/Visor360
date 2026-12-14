import { describe, expect, it } from 'vitest';
import { looksEquirectangular } from './Viewer360';

describe('looksEquirectangular', () => {
  it('reconoce los 360 equirectangulares (2:1)', () => {
    expect(looksEquirectangular(3840, 1920)).toBe(true);
    expect(looksEquirectangular(5760, 2880)).toBe(true);
    expect(looksEquirectangular(4096, 2048)).toBe(true);
  });
  it('trata como normales los videos 16:9, 4:3 y verticales', () => {
    expect(looksEquirectangular(1920, 1080)).toBe(false);
    expect(looksEquirectangular(1440, 1080)).toBe(false);
    expect(looksEquirectangular(1080, 1920)).toBe(false);
  });
  it('sin dimensiones todavía, supone 360', () => {
    expect(looksEquirectangular(0, 0)).toBe(true);
  });
});
