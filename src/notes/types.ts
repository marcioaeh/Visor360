import type { NoteCoords, Utm } from './geo';

/** Dirección de vista del visor 360, en grados. */
export interface ViewDirection {
  yaw: number;
  pitch: number;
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
  createdAt: string;
  updatedAt: string;
}

/** Lo que el módulo de notas necesita del resto de la app. Todo salvo `media` es opcional. */
export interface NotesHost {
  /** Video maestro: de aquí salen currentTime, duration y los eventos de reproducción. */
  media: HTMLMediaElement;
  /** Salto sincronizado (p. ej. SyncController.seek). Si falta, se usa media.currentTime = t. */
  seek?: (t: number) => void;
  /** Dirección de vista actual del 360. */
  getView?: () => ViewDirection;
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
}
