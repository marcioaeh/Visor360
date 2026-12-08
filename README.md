# Visor 360

App web que reproduce un video 360 y un video convencional a la vez, uno al lado del otro.

## Uso

```bash
npm install
npm run dev       # servidor de desarrollo en http://localhost:5173
npm run build     # comprobación de tipos + build de producción en dist/
npm run preview   # sirve dist/
```

En el visor 360 se mira alrededor arrastrando con el ratón o el dedo; la rueda o el pellizco hacen zoom.

## Estructura

| Ruta | Qué hace |
| --- | --- |
| `src/stage.ts` | Crea la página (dos paneles + huecos para otros módulos) y expone `getStage()` con los dos `<video>` y los contenedores. |
| `src/viewer360/Viewer360.ts` | Visor Three.js: video equirectangular en el interior de una esfera, cámara con arrastre, rueda y pellizco. `getView()` / `setView({ yaw, pitch, fov })`. |
| `src/main.ts` | Arranque. Incluye un botón provisional "Reproducir ambos" (sin sincronizar). |
| `public/media/` | Videos de ejemplo generados con ffmpeg (12 s, con contador de tiempo en ambos). |

### Contrato para otros módulos

```ts
import { getStage } from './stage';
const { video360, videoFlat, controlsSlot, sourcesSlot, notesSlot } = getStage();
```

- Los dos videos se crean **sin** `controls` ni `autoplay`, con `muted` y `playsinline`.
- El `<video>` del 360 se reutiliza siempre: cambiar su `src` actualiza la textura sola.
- `sourcesSlot` (cabecera), `controlsSlot` (pie) y `notesSlot` (lateral, se oculta si está vacío).
