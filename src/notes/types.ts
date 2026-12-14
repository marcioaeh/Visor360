import type { NoteCoords, Utm } from './geo';
import type { Shape } from '../draw/shapes';

/** Dirección de vista del visor 360, en grados. */
export interface ViewDirection {
  yaw: number;
  pitch: number;
}

/** Imágenes guardadas con la nota (data:image/jpeg;base64,…). */
export interface NoteShots {
  /** Lo que se veía en el visor 360. */
  v360?: string;
  /** El mapa con la posición. */
  mapa?: string;
}

export interface Note {
  id: string;
  /** Segundo del recorrido (tiempo del video maestro) al que se ancla la nota. */
  time: number;
  text: string;
  /** Hacia dónde miraba la cámara 360 al crear la nota, si el visor lo expone. */
  view?: ViewDirection;
  /** Color de la marca (#rrggbb); sin él, el amarillo por defecto. */
  color?: string;
  /** Posición GPS (del .gpx) en el momento de la nota, en grados decimales WGS84. */
  coords?: NoteCoords;
  /** La misma posición en UTM (WGS84, zona automática). */
  utm?: Utm;
  /** Tipo de nota (bache, drenaje…), id de CATEGORIES; sin él, «Sin categoría». */
  categoria?: string;
  /** Capturas del momento de la nota, como data URL JPEG. */
  fotos?: NoteShots;
  /**
   * Dibujos sobre el video (flechas, círculos, texto…), con sus puntos en fracción del fotograma.
   * Se ven al reproducir cerca del momento de la nota y quedan quemados en fotos.v360.
   */
  dibujos?: Shape[];
  createdAt: string;
  updatedAt: string;
}

/** Lo que el módulo de notas necesita del resto de la app. Todo salvo `media` es opcional. */
export interface NotesHost {
  /** Video maestro: de aquí salen currentTime, duration y los eventos de reproducción. */
  media: HTMLMediaElement;
  /** Salto sincronizado (p. ej. SyncController.seek). Si falta, se usa media.currentTime = t. */
  seek?: (t: number) => void;
  /** Dirección de vista actual del 360 (undefined si el video principal es plano). */
  getView?: () => ViewDirection | undefined;
  /** Orienta el 360 hacia una dirección guardada. */
  setView?: (v: ViewDirection) => void;
  /** Capa sobre la barra de progreso de los controles, para poner marcadores encima. */
  markersEl?: HTMLElement | null;
  /** Líneas de contexto para la cabecera del documento exportado (videos, desfase…). */
  exportDetails?: () => string[];
  /** Dato extra de cada nota para la lista y el Word (p. ej. el kilometraje "PK 1+234"). */
  noteDetail?: (note: Note) => string | undefined;
  /** Título de la columna de noteDetail en el Word. */
  noteDetailLabel?: string;
  /** Posición GPS en un instante (del video 360), para guardarla en la nota. */
  coordsAt?: (t: number) => NoteCoords | undefined;
  /** Captura de lo que se ve en el 360 (JPEG data URL). */
  snapshot360?: () => string | undefined;
  /** Abre las herramientas de dibujo sobre el video; devuelve las formas o null si se cancela. */
  editDrawings?: (initial: Shape[] | undefined, hideNoteId?: string) => Promise<Shape[] | null>;
  /** Olvida el dibujo pendiente (la nota se guardó o se canceló). */
  clearDrawings?: () => void;
  /** Captura del mapa con la posición actual (JPEG data URL); undefined sin mapa. */
  snapshotMap?: () => Promise<string | undefined>;
  /** Líneas de la ruta (GPX) y del eje para el plano del informe y el KML, en [lon, lat]. */
  routeLines?: () => { ruta?: [number, number][]; eje?: [number, number][] };
  /** Datos del recorrido para la portada del informe (archivos, etc.). */
  reportFiles?: () => string[];
}
