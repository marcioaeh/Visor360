import './start.css';
import type { FileHandle } from '../notes/NotesFile';
import { VIDEO_ACCEPT } from '../loader/sources';

/** Lo que la pantalla inicial necesita del resto de la app. */
export interface StartScreenDeps {
  /** Carga un video local (SourcePanel.loadFile). */
  loadVideo(kind: '360' | 'flat', file: File): void;
  /** Con o sin video convencional (sin él, solo el 360). */
  setFlat?(present: boolean): void;
  /** Recalcula a qué recorrido pertenecen las notas tras cambiar los videos. */
  rekeyNotes(): void;
  /** Archivo de notas (NotesFileLink). */
  notesFile: {
    readonly canAutosave: boolean;
    pick(): Promise<{ handle?: FileHandle; file: File } | null>;
    attach(p: { handle?: FileHandle; file: File }): Promise<void>;
    saveAs(): Promise<boolean>;
    /** Pide el permiso de escritura del .json elegido (durante el clic en «Empezar»). */
    prepare?(p: { handle?: FileHandle; file: File }): Promise<boolean>;
    /** Vuelve a guardar el .json (tras cargar GPX/eje, que también van dentro). */
    touch?(): void;
  };
  /** Carga una ruta .gpx (opcional); null la quita. Sin esta función no se ofrece la fila del GPX. */
  loadGpx?(file: File | null): Promise<void>;
  /** Carga el eje de kilometraje (.kml/.kmz, opcional); null lo quita. */
  loadAxis?(file: File | null): Promise<void>;
  /** Texto del botón para cerrar sin elegir (p. ej. "Ver ejemplo"); sin él solo se cierra con ×. */
  dismissLabel?: string;
}

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}

function pickVideo(accept = VIDEO_ACCEPT): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.addEventListener('change', () => resolve(input.files?.[0] ?? null));
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}

/**
 * Pantalla inicial: elegir el video 360, el convencional y, si existe, el .json de notas.
 * Sin .json, al empezar se crea uno nuevo (en Chrome/Edge se elige dónde guardarlo).
 */
export class StartScreen {
  readonly el: HTMLDivElement;
  private v360: File | null = null;
  private flat: File | null = null;
  private notes: { handle?: FileHandle; file: File } | null = null;
  private gpx: File | null = null;
  private axis: File | null = null;
  private startBtn: HTMLButtonElement;
  private rows: Record<'v360' | 'flat' | 'notes' | 'gpx' | 'axis', HTMLElement>;
  private msg: HTMLElement;

  constructor(private deps: StartScreenDeps) {
    this.el = h('div', 'start-overlay');
    this.el.hidden = true;
    const card = h('div', 'start-card');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-labelledby', 'start-title');

    const close = h('button', 'start-close', '×');
    close.type = 'button';
    close.title = 'Cerrar';
    close.setAttribute('aria-label', 'Cerrar');
    close.addEventListener('click', () => this.hide());

    const title = h('h2', 'start-title', 'Abrir recorrido');
    title.id = 'start-title';
    const intro = h('p', 'start-intro', 'Elige el video principal (360° o normal) y, si quieres, el video convencional, las notas (.json), la ruta GPS (.gpx) y el eje (.kml/.kmz).');

    this.rows = {
      v360: this.row('1', 'Video principal (360° o normal)', 'Elegir video…', async () => {
        const f = await pickVideo();
        if (f) this.v360 = f;
        this.refresh();
      }),
      flat: this.row('2', 'Video convencional · opcional', 'Elegir video…', async () => {
        const f = await pickVideo();
        if (f) this.flat = f;
        this.refresh();
      }, () => {
        this.flat = null;
        this.refresh();
      }),
      notes: this.row('3', 'Notas (.json) · opcional', 'Abrir notas existentes…', async () => {
        const p = await this.deps.notesFile.pick();
        if (p) this.notes = p;
        this.refresh();
      }),
      gpx: this.row('4', 'Ruta GPS (.gpx) · opcional', 'Elegir .gpx…', async () => {
        const f = await pickVideo('.gpx,application/gpx+xml');
        if (f) this.gpx = f;
        this.refresh();
      }),
      axis: this.row('5', 'Eje para kilometraje (.kml / .kmz) · opcional', 'Elegir eje…', async () => {
        const f = await pickVideo('.kml,.kmz,application/vnd.google-earth.kml+xml,application/vnd.google-earth.kmz');
        if (f) this.axis = f;
        this.refresh();
      }),
    };
    if (!deps.loadGpx) this.rows.gpx.hidden = true;
    if (!deps.loadAxis) this.rows.axis.hidden = true;

    this.msg = h('p', 'start-msg');
    const actions = h('div', 'start-actions');
    if (deps.dismissLabel) {
      const dismiss = h('button', 'start-btn', deps.dismissLabel);
      dismiss.type = 'button';
      dismiss.addEventListener('click', () => this.hide());
      actions.appendChild(dismiss);
    }
    this.startBtn = h('button', 'start-btn start-btn--primary', 'Empezar');
    this.startBtn.type = 'button';
    this.startBtn.addEventListener('click', () => void this.start());
    actions.appendChild(this.startBtn);

    const tip = h('p', 'start-tip', 'Consejo: guarda este archivo .html, los videos, el .gpx y el .json de notas en la misma carpeta.');
    card.append(close, title, intro, this.rows.v360, this.rows.flat, this.rows.notes, this.rows.gpx, this.rows.axis, this.msg, actions, tip);
    this.el.appendChild(card);
    this.el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.hide();
    });
    this.refresh();
  }

  show(): void {
    this.el.hidden = false;
    this.startBtn.focus();
  }

  hide(): void {
    this.el.hidden = true;
  }

  get isOpen(): boolean {
    return !this.el.hidden;
  }

  private row(num: string, label: string, button: string, onPick: () => Promise<void>, onRemove?: () => void): HTMLElement {
    const r = h('div', 'start-row');
    const n = h('span', 'start-num', num);
    const text = h('div', 'start-row__text');
    text.append(h('div', 'start-row__label', label), h('div', 'start-row__file'));
    const b = h('button', 'start-btn', button);
    b.type = 'button';
    b.addEventListener('click', () => void onPick());
    r.append(n, text, b);
    if (onRemove) {
      // «Quitar»: solo visible con un archivo elegido (ver refresh).
      const x = h('button', 'start-btn start-remove', 'Quitar');
      x.type = 'button';
      x.title = 'No usar este archivo';
      x.addEventListener('click', onRemove);
      r.appendChild(x);
    }
    return r;
  }

  private refresh(): void {
    const setFile = (row: HTMLElement, text: string, ok: boolean) => {
      const f = row.querySelector<HTMLElement>('.start-row__file')!;
      f.textContent = text;
      row.classList.toggle('is-done', ok);
      const x = row.querySelector<HTMLElement>('.start-remove');
      if (x) x.hidden = !ok;
    };
    setFile(this.rows.v360, this.v360 ? this.v360.name : 'Sin elegir', !!this.v360);
    setFile(this.rows.flat, this.flat ? this.flat.name : 'Ninguno: solo el 360', !!this.flat);
    setFile(
      this.rows.notes,
      this.notes
        ? this.notes.file.name
        : this.deps.notesFile.canAutosave
          ? 'Ninguno: al empezar se creará un archivo nuevo'
          : 'Ninguno: podrás guardar las notas con «Guardar archivo»',
      !!this.notes,
    );
    setFile(this.rows.gpx, this.gpx ? this.gpx.name : 'Ninguna: sin mapa', !!this.gpx);
    setFile(this.rows.axis, this.axis ? this.axis.name : 'Ninguno: sin kilometraje', !!this.axis);
    this.startBtn.disabled = !this.v360;
    this.msg.textContent = '';
  }

  private async start(): Promise<void> {
    if (!this.v360) return;
    this.deps.loadVideo('360', this.v360);
    if (this.flat) this.deps.loadVideo('flat', this.flat);
    this.deps.setFlat?.(!!this.flat);
    this.deps.rekeyNotes();
    // Primero lo que necesita el clic del usuario (el navegador solo lo permite durante unos
    // segundos): permiso de escritura del .json elegido, o el diálogo para crear uno nuevo.
    // Si se hace después de cargar un GPX/KMZ grande, el navegador lo rechaza en silencio.
    let created = false;
    if (this.notes) await this.deps.notesFile.prepare?.(this.notes);
    else if (this.deps.notesFile.canAutosave) created = await this.deps.notesFile.saveAs();
    try {
      // El GPX va antes de leer las notas: el .json guarda el desfase de la ruta.
      if (this.deps.loadGpx) await this.deps.loadGpx(this.gpx);
    } catch (err) {
      this.gpx = null;
      this.refresh();
      this.msg.textContent = `No se pudo leer el GPX: ${(err as Error).message}`;
      return;
    }
    try {
      if (this.deps.loadAxis) await this.deps.loadAxis(this.axis);
    } catch (err) {
      this.axis = null;
      this.refresh();
      this.msg.textContent = `No se pudo leer el eje: ${(err as Error).message}`;
      return;
    }
    try {
      if (this.notes) await this.deps.notesFile.attach(this.notes);
      // Archivo nuevo: se reescribe con el desfase del GPX y el eje ya cargados.
      else if (created) this.deps.notesFile.touch?.();
    } catch (err) {
      this.notes = null;
      this.refresh();
      this.msg.textContent = (err as Error).message || 'No se pudo abrir el archivo de notas.';
      return;
    }
    this.hide();
  }
}
