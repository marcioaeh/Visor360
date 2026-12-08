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
}
