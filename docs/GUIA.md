# Guía de uso del Visor 360

Versión de la aplicación: **v1.0.22**

El Visor 360 reproduce un video 360° de un recorrido (por ejemplo, una inspección de carretera) junto con la ruta GPS en un mapa satelital, y permite dejar notas ancladas a cada momento del video. Las notas guardan el tiempo, la dirección en la que se miraba, el tipo de problema, las coordenadas, el kilometraje (PK) y capturas de pantalla (con dibujos encima si se quiere), y se pueden exportar a Word, Excel, PDF, CSV y Google Earth.

Toda la aplicación es un solo archivo, `visor360.html`. No se instala nada y los videos no se suben a ningún sitio: se reproducen desde tu equipo.

## Contenido

1. [Antes de empezar](#1-antes-de-empezar)
2. [Abrir un recorrido](#2-abrir-un-recorrido)
3. [La pantalla principal](#3-la-pantalla-principal)
4. [Reproducción y desfase](#4-reproducción-y-desfase)
5. [Notas](#5-notas)
6. [El mapa](#6-el-mapa)
7. [Kilometraje (PK) con un eje KML](#7-kilometraje-pk-con-un-eje-kml)
8. [Exportar](#8-exportar)
9. [Atajos de teclado y ratón](#9-atajos-de-teclado-y-ratón)
10. [Problemas frecuentes](#10-problemas-frecuentes)

---

## 1. Antes de empezar

### 1.1 Descargar la aplicación

1. Entra en la [última versión](https://github.com/marcioaeh/Visor360/releases/latest) del repositorio.
2. En *Assets*, descarga **`visor360.html`**.
3. Guárdalo en la carpeta del recorrido, junto a los videos, el `.gpx` y el `.kml`/`.kmz`. Así todo queda a mano cuando el navegador pida elegir archivos.

### 1.2 Navegador recomendado

Usa **Google Chrome** o **Microsoft Edge** (versiones actuales). Son los únicos que permiten que la aplicación **guarde las notas solas** en el archivo `.json` cada vez que cambias algo.

En Firefox y Safari todo funciona salvo ese guardado automático: allí las notas se guardan descargando el `.json` con el botón *Guardar archivo* / *Guardar* (ver [Problemas frecuentes](#10-problemas-frecuentes)).

### 1.3 Abrir la aplicación

Haz doble clic en `visor360.html`. Se abre en el navegador predeterminado; si no es Chrome o Edge, haz clic derecho › *Abrir con* › Chrome (o Edge).

### 1.4 Qué archivos usa

| Archivo | ¿Obligatorio? | Para qué sirve |
| --- | --- | --- |
| Video principal (`.mp4`, `.webm`, `.mov`…): 360° equirectangular **o normal** | Sí | Marca el tiempo y lleva el sonido. Si es 360° se mira alrededor; si es normal, se ve como un video corriente. |
| Video convencional (plano) | No | Un segundo video sincronizado con el 360 (por ejemplo, una cámara frontal). |
| Notas (`.json`) | No | El archivo donde se guardan las notas. Si no lo eliges, se crea uno nuevo. |
| Ruta GPS (`.gpx`) | No | Activa el mapa satelital, las coordenadas de cada nota y el kilometraje. |
| Eje (`.kml` o `.kmz`) | No | Línea del eje de la vía para calcular el PK. Se dibuja todo su contenido. |

**Formatos y resolución de los videos.** Se pueden elegir `.mp4`, `.m4v`, `.mov`, `.webm`, `.mkv`, `.ogv`, `.ts`/`.mts`/`.m2ts`, `.3gp`, `.avi`, `.wmv`, `.flv`, `.mpg` y otros, hasta **8K** (7680×3840 en 360° o 7680×4320 en normal). Que se vea depende del códec y del navegador:

| Códec | Hasta | Notas |
| --- | --- | --- |
| H.264 (AVC) | 4K | El más compatible. |
| H.265 (HEVC) | 8K | Chrome y Edge en Windows/Mac recientes con aceleración por hardware. |
| VP9 / AV1 (en `.webm` o `.mkv`) | 8K | Chrome, Edge y Firefox. |
| AVI, WMV, FLV, MPEG-2, MXF | — | Los navegadores casi nunca los reproducen: conviértelos a MP4. |

Si el navegador no puede abrir un archivo, *Cargar videos* lo dice y propone convertirlo (por ejemplo con HandBrake o el programa de la cámara; los `.insv` de Insta360 se exportan antes a MP4 con Insta360 Studio). Con videos de más de 4K se avisa de que conviene la aceleración por hardware, y si la tarjeta gráfica no admite el tamaño del video 360 (la mayoría admite 8K o más) también se indica.

---

## 2. Abrir un recorrido

Al abrir la aplicación aparece la ventana **Abrir recorrido**. Más tarde puedes volver a ella con el botón *Abrir recorrido…* de la cabecera.

![Ventana Abrir recorrido con los archivos elegidos](img/01-abrir-recorrido.jpg)

1. **Video principal (360° o normal)**: pulsa *Elegir video…* y selecciona el video. Puede ser un 360° o un video normal (ver 3.1). Es el único obligatorio; hasta que lo elijas, *Empezar* está desactivado.
2. **Video convencional** (opcional): *Elegir video…*. Si no eliges ninguno, la pantalla queda solo con el 360, las notas y el mapa.
3. **Notas (.json)** (opcional): *Abrir notas existentes…* para continuar un trabajo anterior. Si no eliges ninguno, al pulsar *Empezar* el navegador te pedirá dónde **crear** un archivo nuevo: guárdalo en la carpeta del recorrido.
4. **Ruta GPS (.gpx)** (opcional): *Elegir .gpx…*.
5. **Eje para kilometraje (.kml / .kmz)** (opcional): *Elegir eje…*.

Cada fila elegida se marca en verde con el nombre del archivo. Pulsa **Empezar**.

> **Permiso de guardado.** Al pulsar *Empezar* con un `.json` existente, Chrome o Edge preguntan si la página puede **modificar** ese archivo. Acepta (*Editar archivo* / *Permitir*): sin ese permiso las notas no se guardan en el archivo. Si lo rechazaste, pulsa luego *Permitir guardar* en el panel de notas.

El `.json` guarda, además de las notas, el modo del video principal si lo cambiaste a mano, el desfase entre videos, el desfase del GPX y los ajustes del eje (inicio, sentido, intervalo y línea elegida). Al abrirlo otra vez, todo vuelve como estaba. El `.gpx` y el `.kml` hay que volver a elegirlos en cada sesión.

---

## 3. La pantalla principal

![Pantalla principal: video 360 a la izquierda, notas arriba a la derecha y mapa abajo a la derecha](img/02-pantalla-principal.jpg)

- **Cabecera**: *Abrir recorrido…*, *Cargar videos* (cambiar videos y desfase) y *Mapa* (vuelve a mostrar el mapa si lo ocultaste).
- **Izquierda, video principal**: si es 360°, arrastra con el ratón (o el dedo) para mirar alrededor; la rueda (o el pellizco) acerca y aleja. Si es un video normal, se ve entero (ver 3.1). Arriba se ve el PK actual si hay eje cargado.
- **Derecha arriba, notas**: lista de notas, archivo `.json`, filtros y exportación.
- **Derecha abajo, mapa**: la ruta GPX con la posición del momento actual.
- **Pie, barra de reproducción**: un único control para todo, con las marcas de color de las notas.

### 3.1 Video 360° o video normal

El panel de la izquierda reproduce tanto videos 360° como videos normales (planos). Al cargar un video, el visor lo reconoce solo por su forma: los 360° equirectangulares son el doble de anchos que de altos (2:1, por ejemplo 3840×1920); cualquier otro (16:9, 4:3, vertical…) se muestra como video normal.

La etiqueta de la esquina superior izquierda del panel indica el modo: **360°** o **▭ Normal**. Si la detección se equivoca, **haz clic en la etiqueta** para cambiar de modo. El cambio dura hasta que cargues otro video y se guarda en el `.json`.

Con un video normal:

- se ve entero, con bandas negras si no ocupa todo el panel;
- la rueda (o el pellizco) acerca y aleja hacia el puntero, arrastrar mueve la imagen ampliada y el **doble clic** vuelve a verlo entero;
- la sincronización, las notas, las capturas, el mapa y el PK funcionan igual; las notas no guardan dirección de vista (no hay hacia dónde mirar).

![Video normal en el panel principal, con la etiqueta «▭ Normal» arriba a la izquierda](img/04-video-normal.jpg)

### 3.2 Con video convencional

Si eliges también un video convencional, la columna derecha pasa a tres filas: notas arriba, video convencional en el medio y mapa abajo.

![Distribución con video convencional: notas, video plano y mapa en la columna derecha](img/03-distribucion-con-convencional.jpg)

**Quitar el video convencional.** Si no lo necesitas, pasa el ratón sobre él y pulsa **✕ Quitar** (arriba a la derecha del video), o pulsa *Quitar video* en *Cargar videos*. La columna derecha vuelve a quedar para las notas y el mapa, y el video principal pasa a marcar el tiempo y llevar el sonido. Las notas no se pierden. En *Abrir recorrido*, el botón **Quitar** de la fila 2 descarta el convencional elegido antes de empezar.

### 3.3 Cambiar el tamaño de los paneles

Los bordes entre paneles se **arrastran**: el vertical cambia el ancho del 360 frente a la columna derecha y los horizontales el alto de notas, video y mapa. Los tamaños se recuerdan en el navegador.

- **Doble clic** en un borde lo devuelve a su tamaño por defecto.
- Con el teclado: haz clic en un borde (o llega con Tab) y usa las flechas (Mayús + flecha mueve más). *Inicio* o *Enter* lo restablecen.

---

## 4. Reproducción y desfase

### 4.1 Control único

La barra inferior controla todos los videos y el mapa a la vez:

![Barra de control: saltos, cuadro a cuadro, reversa, reproducir, bucle A-B y velocidad](img/15-barra-control.jpg)

- **▶ / ❚❚**: reproducir o pausar (también la **barra espaciadora**).
- **◀**: reproducir **hacia atrás** (tecla **R**). Mientras va en reversa el botón muestra ❚❚; púlsalo para parar, o pulsa ▶ para seguir hacia delante.
- **❘◀ / ▶❘**: retrocede o avanza **un cuadro** y deja el video en pausa (teclas **,** y **.**). Sirve para detenerse justo en un detalle.
- **⟲10 / 10⟳**: retrocede o avanza 10 segundos. Con el teclado, **← / →** saltan 5 s y **Mayús + ← / →**, 30 s.
- **Velocidad** (selector a la derecha): de 0,1× a 8×. Las teclas **<** y **>** (o **-** y **+**) bajan o suben un paso y **0** vuelve a 1×. Si no es 1×, el selector se ve en amarillo. La velocidad vale también para la reversa.
- **A-B** (bucle): pulsa en el inicio del tramo (marca A), luego en el final (marca B) y el tramo se repite una y otra vez, hacia delante o hacia atrás. Se ve sombreado sobre la barra de tiempo. Otro clic (**A-B ✕**) lo quita. Tecla **B**.
- **Barra de tiempo**: arrastra para ir a cualquier momento. Las **marcas de color** son las notas: un clic lleva a esa nota.
- A la derecha, el tiempo actual y la duración.

Sobre la reversa: los navegadores no saben reproducir un video hacia atrás, así que el visor lo hace a saltos (unas cuantas imágenes por segundo, según el equipo y el video), manteniendo el 360, el video convencional y el mapa en el mismo instante. Con videos 360 muy grandes (5,7K u 8K) puede verse a tirones; para revisar un punto con detalle, el cuadro a cuadro es más fino. Al crear una nota la reversa se detiene.

Sin video convencional, el 360 marca el tiempo y lleva el sonido. Con él, el convencional es el reloj y el sonido, y el 360 se corrige solo para seguirlo. Si uno de los dos se queda cargando, se pausan ambos.

### 4.2 Cargar videos y ajustar el desfase

Pulsa **Cargar videos** en la cabecera.

![Panel Cargar videos con el desfase inicial](img/14-cargar-videos.jpg)

- **Abrir archivo…** o arrastra el archivo sobre la casilla del video principal o del convencional.
- **Quitar video** (casilla del convencional): lo quita y oculta su panel.
- **URL**: pega el enlace directo a un `.mp4` o `.webm` y pulsa *Cargar URL*. Los enlaces de YouTube, Vimeo o Google Drive no sirven (son páginas, no archivos). Para el 360, el servidor debe permitir CORS.
- **Desfase inicial** (segundos; admite `1:02.5`): `convencional = 360 + desfase`. Es positivo si el convencional empezó a grabar antes que el 360.
  - Ajusta con el deslizador, escribiendo el valor o con los botones **−1 s, −0.1 s, −1 fotograma, +1 fotograma, +0.1 s, +1 s**.
  - **Usar posición actual**: pon los dos videos en el mismo instante reconocible (por ejemplo, una palmada) y pulsa; el desfase se calcula solo.
  - **Poner a 0** borra el desfase.
  - **Copiar enlace** copia una dirección con las URLs y el desfase (solo para videos por URL; los archivos locales no se pueden compartir).

El desfase se guarda en el `.json` de notas.

---

## 5. Notas

### 5.1 Crear una nota

1. Ve al momento que quieres anotar y orienta la vista 360 hacia lo que quieres mostrar.
2. Pulsa **＋ Nota** (el botón muestra el tiempo actual) o la tecla **N**. El video se pausa.
3. Elige el **tipo** en la lista desplegable y, si quieres, otro **color**.
4. Deja marcada **Guardar capturas** para guardar una imagen del 360 y otra del mapa en ese instante.
5. Escribe el texto y pulsa **Enter** o *Guardar*. *Mayús + Enter* hace un salto de línea; *Esc* cancela.

Al guardar, el video continúa si estaba reproduciéndose.

![Editor de nota nueva: tipo, color, capturas y texto](img/05-nueva-nota.jpg)

Cada nota guarda:

- el **tiempo** del video 360 y la **dirección de vista** (◎ grados): al ir a la nota, el 360 vuelve a mirar hacia allí;
- el **tipo** y el **color**;
- las **coordenadas** en grados decimales (WGS84) y en **UTM** (zona automática, por ejemplo 16N en Honduras), si hay un `.gpx` cargado;
- el **PK**, si hay un eje cargado;
- las **capturas** del 360 y del mapa;
- los **dibujos** sobre el video, si los hay (ver [5.7](#57-dibujar-sobre-el-video)).

### 5.2 Tipos y colores

| Tipo | Color |
| --- | --- |
| Bache | rojo |
| Fisura / grieta | naranja |
| Señalización / defensas | amarillo |
| Drenaje | azul |
| Talud / deslizamiento | violeta |
| Puente / estructura | rosa |
| Vegetación / limpieza | verde |
| Afectación | marrón |
| Punto de interés | cian |
| Otro | blanco |

El tipo fija el color de la marca en la barra, en la lista, en el mapa y en los informes. Puedes cambiar el color a mano con las muestras de color. Las notas nuevas usan el último tipo y color elegidos.

### 5.3 Línea de tiempo

La pestaña **Línea de tiempo** muestra todas las notas en orden. La nota del momento actual se resalta mientras el video avanza.

![Pestaña Línea de tiempo con número, tiempo, PK, tipo, texto, capturas y coordenadas](img/06-linea-de-tiempo.jpg)

En cada nota:

- **N°** (círculo de color): número de la nota, el mismo que en los informes.
- **Tiempo** (p. ej. `0:02`): clic para ir a ese momento y a esa vista.
- **PK** y **◎ dirección** de la vista.
- **✎ Editar**: cambia el tiempo (`m:ss`), el tipo, el color y el texto; con *📷 Capturar de nuevo* reemplaza las capturas por lo que se ve ahora, y con *Quitar* las borra.
- **🗑 Borrar** (pide confirmación).
- **Capturas**: clic para verlas en grande (*Esc* o clic para cerrar).
- **Coordenadas**: grados decimales y UTM.

### 5.4 Resumen

La pestaña **Resumen** muestra una línea por nota (número, tiempo, primera línea del texto, PK, UTM y coordenadas) con el total de notas y el tramo de tiempo que cubren. Debajo hay botones rápidos de exportación, además de **Copiar texto** y **.md** (texto en formato Markdown).

![Pestaña Resumen](img/07-resumen.jpg)

### 5.5 Filtrar por tipo

Cuando hay notas de más de un tipo, bajo el archivo aparecen **chips** con el número de notas de cada tipo. Un clic en un chip muestra solo ese tipo; puedes activar varios. *Todas* quita el filtro.

El filtro se aplica a la lista, a las marcas de la barra, a los puntos del mapa y a **lo que se exporta**.

![Filtro por tipo: solo baches](img/08-filtro.jpg)

### 5.6 El archivo de notas (.json)

La franja bajo las pestañas indica dónde se guardan las notas:

| Mensaje | Qué significa | Qué hacer |
| --- | --- | --- |
| `📄 archivo.json · guardado 21:13:08` | Guardado automático correcto (hora del último guardado). | Nada. |
| `guardando…` | Se está escribiendo el archivo. | Nada. |
| `sin permiso para guardar` | El navegador no dejó escribir. | Pulsa **Permitir guardar** y acepta el aviso. |
| `error al guardar` | Falló la escritura (archivo movido, disco lleno…). | Pulsa **Reintentar**. |
| `cambios sin guardar` (Firefox/Safari) | No hay guardado automático. | Pulsa **Guardar** para descargar el `.json`. |
| `Sin archivo: las notas solo están en este navegador` | No hay `.json` enlazado. | Pulsa **Crear archivo…** (o *Guardar archivo*). |

- **Abrir…** carga otro `.json` de notas para este recorrido.
- Si intentas cerrar la pestaña con cambios sin guardar, el navegador avisa.
- Como copia de seguridad, las notas también se guardan en el navegador, asociadas a los nombres de los videos.

### 5.7 Dibujar sobre el video

Puedes marcar sobre el video lo que quieres señalar: flechas, círculos, rectángulos, polígonos, trazos a mano y textos. El dibujo se guarda **en la nota** (dentro del `.json`), queda **en la captura** del 360 (y por tanto en los informes Word, Excel y PDF) y **se ve al reproducir** el video cuando pasa por la nota.

1. Ve al momento y orienta la vista.
2. Pulsa **✏️ Dibujar** (arriba a la derecha del video principal) o la tecla **D**. El video se pausa, se abre una nota nueva y aparece la barra de dibujo.
3. Elige la herramienta, el color y el grosor, y dibuja arrastrando sobre el video. Para un texto, elige **T**, haz clic donde va y escribe (*Enter* para terminar).
4. Pulsa **✓ Listo**. La captura de la nota se vuelve a tomar con el dibujo encima.
5. Escribe el texto de la nota y guárdala como siempre.

![Barra de dibujo con flecha, círculo, rectángulo, trazo libre y texto](img/16-dibujo.jpg)

| Botón | Para qué sirve |
| --- | --- |
| ✋ | Mover la vista sin dibujar (girar el 360 o desplazar un video normal). La rueda hace zoom con cualquier herramienta. |
| ➚ | Flecha (la punta queda donde sueltas). |
| ▭ / ◯ | Rectángulo / círculo o elipse. |
| ✎ | Trazo libre. |
| ⌇ | Polígono abierto (línea quebrada): clic en cada vértice; **doble clic** o **Enter** para terminar. |
| ⬠ | Polígono cerrado: clic en cada vértice; **clic en el primer vértice** (el punto grande), **doble clic** o **Enter** para cerrarlo. |
| T | Texto. |
| Colores | Rojo, amarillo, verde, cian, blanco y negro. |
| Tres rayas | Grosor fino, medio o grueso (también cambia el tamaño del texto). |
| ↶ | Deshacer el último trazo (también *Ctrl + Z*). Con un polígono a medias, quita su último vértice (también *Retroceso*); *Esc* descarta el polígono a medias. |
| 🗑 | Borrar todo el dibujo. |
| *Ver ±3 s* | Cuántos segundos antes y después de la nota se ve su dibujo al reproducir. |
| *Cancelar* / *✓ Listo* | Descartar los cambios (*Esc*) / terminar. |

**Al reproducir**, el dibujo de cada nota aparece unos segundos antes y desaparece unos segundos después de su momento, con un fundido. Está **anclado al video**: en un video 360 sigue al punto de la esfera donde se dibujó aunque gires la vista; en un video normal sigue al zoom y al desplazamiento. El botón **👁** junto a *✏️ Dibujar* muestra u oculta los dibujos de todas las notas. Solo se ven los de las notas que pasan el filtro por tipo.

![Al reproducir, el dibujo sigue al mismo punto del video aunque se gire la vista](img/17-dibujo-reproduccion.jpg)

**Cambiar el dibujo de una nota**: pulsa **✎ Editar** en la nota y luego **✏️ Dibujo (n)**. El video salta al momento de la nota, se abre la barra con el dibujo guardado y, al pulsar *✓ Listo*, la captura se rehace con el dibujo nuevo. Pulsa *Guardar* para conservar los cambios. En la lista, **✏️ n** indica cuántos dibujos tiene la nota.

Lo que se ve es lo que se captura: si en ese momento también se ven dibujos de otras notas cercanas, quedan en la captura. Para evitarlo, ocúltalos con 👁 antes de dibujar.

---

## 6. El mapa

El mapa aparece al cargar un `.gpx`. Muestra la ruta sobre imagen satelital, el **punto amarillo** de la posición en el momento actual del video 360 y, en amarillo, el tramo ya recorrido. Las notas aparecen como puntos de su color: clic en uno para ir a esa nota.

> Las capturas de esta guía se tomaron **sin conexión**, por eso el mapa se ve sobre fondo liso y con el aviso *Sin conexión*. Con internet se ve la imagen satelital.

### 6.1 Barra del mapa

| Control | Qué hace |
| --- | --- |
| Nombre de la ruta | Nombre del `.gpx` cargado. |
| **Desfase** (s) | Segundo del video 360 en el que cae el primer punto del GPX. Ajústalo si el punto va adelantado o atrasado. |
| **Fijar aquí** | Alinea a mano: pausa en un momento reconocible, pulsa *Fijar aquí* y haz clic en el punto de la ruta donde estaba la cámara. |
| **Vista: Dron / Cenital / Libre** | Cambia el tipo de cámara (ver abajo). |
| **Etiquetas** | Muestra u oculta nombres de calles, lugares de interés, barrios, ríos y cerros (OpenStreetMap). Las calles salen desde el zoom 13 y los lugares desde el 14. |
| **Relieve** | Terreno en 3D (experimental, apagado por defecto). |
| **Medir** | Mide distancias y áreas en el mapa (ver 6.4). |
| **Eje KML…** | Carga el eje para el kilometraje (ver sección 7). |
| **×** | Oculta el mapa. El botón *Mapa* de la cabecera lo vuelve a mostrar. |

### 6.2 Vistas Dron, Cenital y Libre

- **Dron**: cámara inclinada detrás de la posición, que gira con el rumbo de la marcha.
- **Cenital**: vista desde arriba con el norte hacia arriba, siguiendo la posición.
- **Libre**: el mapa no sigue al video; puedes moverlo a tu gusto. Arrastrar el mapa pasa a *Libre* automáticamente.

Cada clic en el botón *Vista* pasa a la siguiente. El zoom y la inclinación se recuerdan. Los botones **+ / −** y la brújula de la esquina también funcionan.

![Mapa en vista de dron con el eje, las marcas de PK y el contenido del KML](img/09-mapa-dron.jpg)

![Mapa en vista cenital](img/10-mapa-cenital.jpg)

### 6.3 Moverse por la ruta

- **Clic en la ruta**: el video salta al momento en que se pasó por ese punto.
- **Clic en un punto de nota**: va a esa nota.

**Cómo se alinean los tiempos**: si los puntos del GPX traen hora, el primero corresponde al segundo 0 del video 360 (más el *Desfase*); si no traen hora, los puntos se reparten por igual a lo largo del video. Al corregir el desfase, las coordenadas de las notas se recalculan.

### 6.4 Medir en el mapa

1. Pulsa **Medir**.
2. Haz clic en el mapa para poner puntos.
3. El cuadro muestra la **distancia**, el **perímetro** y el **área** (m² y ha). Con un eje cargado, también el **PK de inicio**, el **PK de fin** y el **ΔPK**.
4. **Deshacer** quita el último punto, **Borrar** empieza otra medida y **Terminar** (o *Esc*) sale.

![Medición en el mapa: distancia, perímetro, área y PK](img/11-mapa-medir.jpg)

---

## 7. Kilometraje (PK) con un eje KML

Carga el eje en *Abrir recorrido* (fila 5) o con **Eje KML…** en el mapa. Se dibuja todo el contenido del `.kml`/`.kmz` (líneas, polígonos y puntos con nombre, con sus colores) y una de sus líneas se usa como eje.

Aparece una segunda barra en el mapa:

| Control | Qué hace |
| --- | --- |
| **PK** | Enciende o apaga el kilometraje en pantalla (marcas en el mapa y PK actual en el mapa y en el 360). Las notas y los informes conservan el PK aunque esté apagado. |
| **Ir a PK** | Escribe un PK (p. ej. `2+350`) y pulsa *Enter*: el video va al momento en que la ruta GPX pasa por ahí. |
| **Eje** | Elige qué línea del KML es el eje (por defecto, la más larga). |
| **Inicio** | PK del primer punto del eje (p. ej. `12+350`). |
| **Marcas cada** | Separación de las marcas de PK en el mapa (de 10 m a 1 km). |
| **⇄ Sentido** | Cuenta el kilometraje desde el otro extremo del eje. |
| **Ver KML** | Muestra u oculta el resto del contenido del KML. |
| **Quitar KML** | Quita el eje y todo el KML. |

Abajo a la izquierda del mapa se ve el **PK actual** y la distancia lateral al eje (o *sobre el eje*). El mismo PK aparece arriba del visor 360 y en cada nota. Los ajustes del eje se guardan en el `.json`.

---

## 8. Exportar

Pulsa **Exportar ▾** en el panel de notas (o los botones de la pestaña *Resumen*). Se exportan las notas visibles: si hay un filtro activo, solo las del filtro.

| Formato | Contenido |
| --- | --- |
| **Informe PDF** | Portada con resumen por tipo, plano de la ruta con las notas numeradas, índice y una ficha por nota con capturas. |
| **Word (.docx)** | El mismo informe, editable: portada, plano, índice y fichas con capturas. |
| **Excel (.xlsx)** | Hojas *Portada*, *Plano*, *Notas* (tabla con filtro) y *Fichas* (con capturas). |
| **CSV** | Tabla en texto (UTF-8), para Civil 3D u hojas de cálculo. |
| **Google Earth (.kmz)** | Puntos de color por nota con sus capturas, la ruta y el eje. |

Todos incluyen N°, tiempo, PK, tipo, coordenadas y UTM.

### 8.1 Informe PDF, Word o Excel

Al elegir PDF, Word o Excel se abre un cuadro:

![Cuadro del informe en Word: título, proyecto, autor y fondo satelital](img/13-dialogo-informe.jpg)

1. **Título** (por defecto, el nombre del archivo), **Proyecto / tramo** y **Elaborado por**. Se recuerdan para la próxima vez.
2. **Fondo satelital en el plano**: necesita internet; desmárcalo si trabajas sin conexión.
3. Pulsa **Crear PDF**, **Crear Word** o **Crear Excel**. El archivo se descarga en la carpeta de descargas del navegador.

---

## 9. Atajos de teclado y ratón

| Tecla o gesto | Acción |
| --- | --- |
| **Espacio** | Reproducir / pausar |
| **← / →** | Retroceder / avanzar 5 s |
| **Mayús + ← / →** | Retroceder / avanzar 30 s |
| **R** | Reproducir hacia atrás / parar |
| **,** / **.** | Cuadro anterior / siguiente (en pausa) |
| **<** / **>** (o **-** / **+**) | Más lenta / más rápida |
| **0** | Velocidad normal (1×) |
| **B** | Bucle A-B: marcar A, marcar B, quitar |
| **N** | Nueva nota en el momento actual |
| **D** | Dibujar sobre el video (nota nueva con dibujo) |
| **Ctrl + Z** (dibujando) | Deshacer el último trazo |
| **Enter** (en el editor de nota) | Guardar la nota |
| **Mayús + Enter** | Salto de línea en la nota |
| **Esc** | Cancelar la nota o el dibujo, cerrar una captura ampliada, terminar de medir o cerrar *Abrir recorrido* |
| Arrastrar en el 360 | Mirar alrededor (en un video normal ampliado: mover la imagen) |
| Rueda o pellizco en el 360 | Acercar / alejar |
| Clic en la etiqueta *360°* / *▭ Normal* del video principal | Cambiar entre video 360° y video normal |
| Doble clic en un video normal | Volver a verlo entero |
| Clic en una marca de la barra o en el tiempo de una nota | Ir a esa nota (momento y vista) |
| Clic en la ruta del mapa | Ir a ese momento del video |
| Doble clic en un borde de panel | Restablecer su tamaño |
| Flechas sobre un borde de panel | Cambiar el tamaño (Mayús para pasos grandes) |

Los atajos no actúan mientras escribes en un campo de texto.

---

## 10. Problemas frecuentes

**El mapa se ve sobre fondo liso y dice «Sin conexión».**
La imagen satelital (Esri World Imagery), las etiquetas (OpenStreetMap vía OpenFreeMap) y el relieve se descargan de internet. Sin conexión, la ruta, las notas, el eje y el PK se siguen viendo y funcionando; solo falta el fondo. En los informes, desmarca *Fondo satelital en el plano* si no tienes internet.

**El panel de notas dice «sin permiso para guardar».**
El navegador necesita tu permiso para escribir en el `.json`. Pulsa **Permitir guardar** y elige *Editar archivo* / *Permitir* en el aviso. Si lo rechazaste varias veces, revisa el icono del candado de la barra de direcciones › *Configuración del sitio* › *Edición de archivos*.

**Las notas no se actualizan en el .json.**
Comprueba que la franja muestre `guardado` con una hora reciente. Si muestra `error al guardar`, pulsa *Reintentar*; puede que el archivo se haya movido o esté abierto en otro programa. Como último recurso, *Crear archivo…* guarda las notas en un archivo nuevo.

**Uso Firefox o Safari.**
Todo funciona menos el guardado automático. Al terminar (o de vez en cuando), pulsa **Guardar archivo** (o **Guardar**, si abriste un `.json`) en el panel de notas: se descarga el `.json` actualizado. Muévelo a la carpeta del recorrido y reemplaza el anterior. Para trabajar sin preocuparte, usa Chrome o Edge.

**Un video normal se ve como una esfera deformada (o un 360 se ve plano).**
Haz clic en la etiqueta de la esquina del video principal para cambiar entre *360°* y *▭ Normal* (ver 3.1).

**El video 360 no se ve o se ve negro.**
El navegador debe poder reproducir el formato (MP4 H.264 es el más seguro hasta 4K; para 8K usa H.265/HEVC, VP9 o AV1 y activa la aceleración por hardware del navegador). Mira el mensaje de la casilla en *Cargar videos* (ver 1.4). Si cargas por URL, el servidor debe permitir CORS y el enlace debe ser directo al archivo.

**El punto del mapa va adelantado o atrasado respecto al video.**
Ajusta el *Desfase* del mapa o usa *Fijar aquí* (ver 6.1). Las coordenadas y el PK de las notas se recalculan solos.

**El PK sale como «PK —».**
La posición está fuera del alcance del eje (antes del inicio o después del final de la línea). Revisa que el eje elegido sea el correcto en *Eje* y el sentido con *⇄ Sentido*.

**Al abrir de nuevo el .json no aparece el mapa.**
El `.json` guarda el desfase del GPX y los ajustes del eje, pero no los archivos. Elige también el `.gpx` y el `.kml`/`.kmz` en *Abrir recorrido*.

**Perdí las notas al cerrar el navegador.**
Si no había `.json` enlazado, las notas quedan guardadas en el navegador: abre los mismos videos y deberían aparecer. Después pulsa *Crear archivo…* para guardarlas en un `.json`.
