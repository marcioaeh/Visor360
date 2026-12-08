import { defineConfig } from 'vite';

export default defineConfig({
  // Rutas relativas para poder servir dist/ desde cualquier subcarpeta (p. ej. GitHub Pages).
  base: './',
  build: {
    // Three.js ocupa ~500 kB minificado; es esperado.
    chunkSizeWarningLimit: 800,
  },
});
