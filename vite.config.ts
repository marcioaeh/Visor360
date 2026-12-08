import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

export default defineConfig(({ mode }) => {
  // `npm run build:html`: todo (JS, CSS y Three.js) dentro de un único visor360.html
  // que se abre con doble clic, sin servidor ni videos de ejemplo.
  if (mode === 'single') {
    return {
      base: './',
      publicDir: false,
      plugins: [viteSingleFile()],
      build: { outDir: 'dist-html', chunkSizeWarningLimit: 2000 },
    };
  }
  return {
    // Rutas relativas para poder servir dist/ desde cualquier subcarpeta (p. ej. GitHub Pages).
    base: './',
    build: {
      // Three.js ocupa ~500 kB minificado; es esperado.
      chunkSizeWarningLimit: 800,
    },
  };
});
