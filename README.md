# Visor 360

App web que reproduce un video 360 y un video convencional a la vez, sincronizados, con notas del recorrido.

📘 **[Guía de uso paso a paso](docs/GUIA.md)**: todas las funciones, con capturas, atajos y problemas frecuentes.

## Usarla sin instalar nada

1. Descarga **`visor360.html`** de la [última versión](https://github.com/marcioaeh/Visor360/releases/latest).
2. Guárdalo en la carpeta de tus videos y ábrelo con doble clic (mejor en **Chrome o Edge**).
3. En *Abrir recorrido* elige el video 360 y, si quieres, el video convencional y el `.json` de notas.
   Sin video convencional, el 360 marca el tiempo y lleva el sonido, y a la derecha quedan las notas (arriba) y el mapa (abajo).
   Si no eliges ninguno, al pulsar *Empezar* se crea uno nuevo y las notas se guardan solas en él.
   El panel de notas muestra la hora del último guardado; si el navegador pide permiso para modificar el archivo, acéptalo (o pulsa *Permitir guardar*).
4. Ajusta el desfase en *Cargar videos* (se guarda también en el `.json`).
5. Opcional: elige también un **`.gpx`** de la ruta del video 360 y verás un mapa satelital en vista de dron sincronizado (ver *Mapa de la ruta*).
6. Para exportar: botón **Exportar ▾** en el panel de notas: Word (`.docx` con capturas), informe PDF, Excel, CSV o Google Earth (`.kmz`).

En Firefox y Safari funciona todo salvo el guardado automático: las notas se guardan con *Guardar archivo*, que descarga el `.json`.

## Desarrollo

```bash
npm install
npm run dev       # servidor de desarrollo en http://localhost:5173
npm run build     # comprobación de tipos + build de producción en dist/
npm run preview   # sirve dist/
npm run build:html  # un único dist-html/visor360.html autocontenido (sin videos de ejemplo)
npm test
```

En el visor 360 se mira alrededor arrastrando con el ratón o el dedo; la rueda o el pellizco hacen zoom.
El panel principal también reproduce videos normales (planos): se detectan solos por su proporción (2:1 = 360) y la etiqueta *360°* / *▭ Normal* de la esquina cambia de modo a mano. Admite `.mp4`, `.mov`, `.webm`, `.mkv` y más, hasta 8K (según el códec y el navegador). El video convencional se quita con *✕ Quitar* o *Quitar video*.

## Estructura

| Ruta | Qué hace |
| --- | --- |
| `src/stage.ts` | Crea la página (dos paneles + huecos para otros módulos) y expone `getStage()` con los dos `<video>` y los contenedores. |
| `src/viewer360/Viewer360.ts` | Visor Three.js: video equirectangular en el interior de una esfera, cámara con arrastre, rueda y pellizco. `getView()` / `setView({ yaw, pitch, fov })`. |
| `src/main.ts` | Arranque: sincronización, carga de videos, notas y pantalla inicial. |
| `src/sync/` | Control único y reloj maestro (convencional); el 360 se corrige contra él. |
| `src/loader/` | Cargar videos locales o por URL y ajustar el desfase. |
| `src/notes/` | Notas: línea de tiempo, resumen, archivo `.json`, categorías, capturas y exportación a Word (`docx.ts`), Excel/CSV/KML (`exporters.ts`) e informe PDF (`report.ts`, `pdf.ts`). |
| `src/start/` | Pantalla inicial *Abrir recorrido*. |
| `src/map/` | Mapa de la ruta `.gpx` (MapLibre): lectura del GPX, posición, rumbo y cámara de dron sincronizados con el 360. |
| `public/media/` | Videos de ejemplo generados con ffmpeg (12 s, con contador de tiempo en ambos). |

### Contrato para otros módulos

```ts
import { getStage } from './stage';
const { video360, videoFlat, controlsSlot, sourcesSlot, notesSlot } = getStage();
```

- Los dos videos se crean **sin** `controls` ni `autoplay`, con `muted` y `playsinline`.
- El `<video>` del 360 se reutiliza siempre: cambiar su `src` actualiza la textura sola.
- `sourcesSlot` (cabecera), `controlsSlot` (pie) y `notesSlot` (arriba a la derecha, sobre el video convencional; se oculta si está vacío).

## Cargar tus videos y ajustar el desfase

Pulsa **Cargar videos** en la cabecera:

- **Archivo local**: botón *Abrir archivo…* o arrastra el archivo sobre la casilla del 360 o del convencional. No se sube a ningún sitio: se reproduce desde tu equipo.
- **URL**: pega el enlace directo al archivo (`.mp4`, `.webm`). Los enlaces de YouTube, Vimeo o Google Drive son páginas, no archivos, y no funcionan. Para el 360 el servidor debe permitir CORS, porque el video se dibuja con WebGL.
- **Desfase inicial** (segundos, admite `1:02.5`): `convencional = 360 + desfase`. Positivo si el convencional empezó a grabar antes. Ajusta con el deslizador, los botones (±1 s, ±0.1 s, ±1 fotograma) o con *Usar posición actual*: pon los dos videos en el mismo instante (por ejemplo una palmada) y pulsa.
- **Compartir**: la barra de direcciones guarda `?v360=…&video=…&offset=…` (solo URLs, no archivos locales). *Copiar enlace* la copia.

## Mapa de la ruta (.gpx)

En *Abrir recorrido* elige un `.gpx` (opcional). El mapa aparece abajo a la derecha: la columna derecha queda con las notas arriba, el video convencional en el medio y el mapa abajo, con bordes que se arrastran. Con × se oculta y el botón *Mapa* de la cabecera lo vuelve a mostrar.

- **Vista de dron**: cámara inclinada detrás de la posición, girando con el rumbo de la marcha, sobre imagen satelital con calles y nombres. El botón *Relieve* añade el terreno en 3D (experimental, apagado por defecto). *Vista* cambia entre Dron, Cenital (norte arriba) y Libre; arrastrar el mapa pasa a Libre. Rueda e inclinación se recuerdan.
- El **punto** amarillo sigue el tiempo del video 360. En amarillo, el tramo ya recorrido.
- **Clic en la ruta** salta a ese momento. Las **notas** aparecen como puntos amarillos: clic para ir a la nota.
- **Alinear tiempos**: si los puntos traen hora, el primero es el segundo 0 del video 360; si no, se reparten por igual a lo largo del video. Corrige con **Desfase** (s) o con **Fijar aquí**: pausa en un momento reconocible, pulsa y haz clic en el punto de la ruta donde estaba la cámara. El desfase se guarda en el `.json` de notas.
- **Medir**: botón *Medir* y clics en el mapa: distancia, perímetro y área (m² y ha); con eje, PK de inicio y fin y ΔPK. *Deshacer*, *Borrar* y *Terminar* (o Esc).
- **Ir a PK**: en la barra del eje escribe un PK (p. ej. `2+350`) y Enter: el video va al momento en que la ruta GPX pasa por ahí.
- **Etiquetas**: nombres de calles, lugares de interés (comercios, escuelas, iglesias…), barrios y poblados, ríos y cerros, de OpenStreetMap (vía OpenFreeMap, sin clave). El botón *Etiquetas* las muestra u oculta. Las calles salen desde el zoom 13 y los lugares de interés desde el 14.
- Satélite (Esri World Imagery) y relieve (Terrain Tiles de Mapzen/AWS) necesitan **internet** y no piden clave. Sin conexión se ve la ruta sobre fondo liso.

## Notas: color, coordenadas y kilometraje

- **Color**: al crear o editar una nota, elige el color de su marca (barra de tiempo, lista y mapa). Las nuevas usan el último color elegido.
- **Coordenadas**: con un `.gpx` cargado, cada nota guarda dónde se hizo, en grados decimales (WGS84) y en **UTM** (zona automática, p. ej. 16N en Honduras). Se ven en la lista y en el Word, y van en el `.json`. Si corriges el desfase del GPX se recalculan.
- **Kilometraje (PK)**: en *Abrir recorrido* o con *Eje KML…* en el mapa, carga el `.kml` o `.kmz`: se dibuja todo su contenido (líneas, polígonos y puntos con nombre y sus colores; *Ver KML* lo muestra u oculta) y una de sus líneas es el eje (por defecto la más larga; se cambia en *Eje*). El mapa dibuja el eje con marcas de PK (cada 10 m … 1 km), muestra el PK actual y la distancia lateral al eje, y el PK aparece sobre el 360, en cada nota y en el Word. El botón *PK* enciende o apaga el kilometraje en pantalla (marcas y PK actual; las notas y el Word lo conservan). *Inicio* fija el PK del primer punto (p. ej. `12+350`) y *⇄ Sentido* cuenta desde el otro extremo. Se guarda en el `.json`.
- **Tipo de nota**: al crearla se elige el tipo (bache, fisura, señalización, drenaje, talud, puente, vegetación, afectación, punto de interés, otro), que fija su color. Los chips bajo las pestañas cuentan las notas por tipo y filtran la lista, la barra, el mapa y lo que se exporta.
- **Capturas**: cada nota guarda una imagen de lo que se veía en el 360 y del mapa con la posición (casilla *Guardar capturas*). Se amplían con un clic, se pueden volver a tomar al editar, van en el `.json`, en el Word, en el PDF y en el `.kmz`.
- **Exportar**: Word y Excel con el mismo formato de informe que el PDF (Word: portada, plano, índice y fichas con capturas; Excel: hojas Portada, Plano, Notas con filtro y Fichas con capturas), CSV (UTF-8), Google Earth (`.kmz` con puntos por color, ruta, eje y capturas) e **informe PDF** (portada con resumen por tipo, plano de la ruta con las notas numeradas, índice y una ficha por nota). Todos llevan N°, tiempo, PK, tipo, coordenadas y UTM.
