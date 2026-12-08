import type { NotesStore } from './NotesStore';

/* File System Access API (Chrome, Edge, Opera de escritorio). Tipos mínimos. */
export interface FileHandle {
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{ write(data: string): Promise<void>; close(): Promise<void> }>;
}
type PickerWindow = Window & {
  showOpenFilePicker?: (o?: unknown) => Promise<FileHandle[]>;
  showSaveFilePicker?: (o?: unknown) => Promise<FileHandle>;
};

const PICKER_TYPES = [{ description: 'Notas de Visor 360', accept: { 'application/json': ['.json'] } }];

export type FileStatus =
  | { kind: 'none' }
  | { kind: 'linked'; name: string; state: 'saved' | 'saving' | 'error'; error?: string }
  /** Navegador sin acceso directo a archivos: hay que descargar para guardar. */
  | { kind: 'manual'; name: string; dirty: boolean };

/**
 * Vincula las notas de un recorrido a un archivo .json que el usuario guarda junto a los videos.
 * Con acceso a archivos (Chrome/Edge) cada cambio se escribe solo en el archivo; en otros
 * navegadores se abre con un selector y se guarda descargando el .json actualizado.
 * localStorage sigue funcionando como copia de seguridad.
 */
export class NotesFileLink {
  private handle: FileHandle | null = null;
  private status: FileStatus = { kind: 'none' };
  private listeners = new Set<(s: FileStatus) => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private writing: Promise<void> = Promise.resolve();
  private key: string;
  private suppress = false;
  private extras?: { get(): Record<string, unknown>; apply(data: Record<string, unknown>): void };

  readonly canAutosave: boolean;

  constructor(private store: NotesStore, private win: PickerWindow = window as PickerWindow) {
    this.canAutosave = typeof this.win.showSaveFilePicker === 'function';
    this.key = store.getKey();
    store.subscribe(() => this.onStoreChange());
  }

  getStatus(): FileStatus {
    return this.status;
  }

  subscribe(fn: (s: FileStatus) => void): () => void {
    this.listeners.add(fn);
    fn(this.status);
    return () => this.listeners.delete(fn);
  }

  /**
   * Datos extra que viajan en el .json junto a las notas (p. ej. el desfase entre videos):
   * get() se añade al guardar y apply() recibe el archivo al abrirlo.
   */
  setExtras(extras: { get(): Record<string, unknown>; apply(data: Record<string, unknown>): void }): void {
    this.extras = extras;
  }

  /** Guarda ya (si hay archivo vinculado), p. ej. tras cambiar un dato extra. */
  touch(): void {
    if (this.handle) this.onStoreChange();
    else if (this.status.kind === 'manual' && !this.status.dirty) this.set({ ...this.status, dirty: true });
  }

  /** Selector de un .json existente sin cargarlo aún (para la pantalla inicial). */
  async pick(): Promise<{ handle?: FileHandle; file: File } | null> {
    if (this.win.showOpenFilePicker) {
      try {
        const [h] = await this.win.showOpenFilePicker({ types: PICKER_TYPES, multiple: false });
        return { handle: h, file: await h.getFile() };
      } catch {
        return null;
      }
    }
    const file = await pickFile();
    return file ? { file } : null;
  }

  /** Vincula y carga un archivo elegido con pick(). */
  async attach(picked: { handle?: FileHandle; file: File }): Promise<void> {
    await this.load(picked.handle ? await picked.handle.getFile() : picked.file);
    this.key = this.store.getKey();
    if (picked.handle) {
      this.handle = picked.handle;
      this.set({ kind: 'linked', name: picked.handle.name, state: 'saved' });
    } else {
      this.handle = null;
      this.set({ kind: 'manual', name: picked.file.name, dirty: false });
    }
  }

  /** Nombre sugerido para un archivo nuevo. */
  suggestedName(): string {
    return this.status.kind !== 'none' ? this.status.name : `notas-${slug(this.store.getKey())}.json`;
  }

  /** Abre un archivo de notas existente y sustituye las notas actuales por las suyas. */
  async open(): Promise<boolean> {
    if (this.win.showOpenFilePicker) {
      let handles: FileHandle[];
      try {
        handles = await this.win.showOpenFilePicker({ types: PICKER_TYPES, multiple: false });
      } catch {
        return false; // cancelado
      }
      const h = handles[0];
      await this.load(await h.getFile());
      this.handle = h;
      this.set({ kind: 'linked', name: h.name, state: 'saved' });
      return true;
    }
    const file = await pickFile();
    if (!file) return false;
    await this.load(file);
    this.set({ kind: 'manual', name: file.name, dirty: false });
    return true;
  }

  /** Crea un archivo nuevo con las notas actuales (o descarga en navegadores sin acceso). */
  async saveAs(): Promise<boolean> {
    const suggestedName = this.suggestedName();
    if (this.win.showSaveFilePicker) {
      let h: FileHandle;
      try {
        h = await this.win.showSaveFilePicker({ suggestedName, types: PICKER_TYPES });
      } catch {
        return false;
      }
      this.handle = h;
      this.set({ kind: 'linked', name: h.name, state: 'saving' });
      await this.write();
      return true;
    }
    downloadJson(suggestedName, this.serialize());
    this.set({ kind: 'manual', name: suggestedName, dirty: false });
    return true;
  }

  /** Deja de usar el archivo (las notas siguen en el navegador). */
  unlink(): void {
    clearTimeout(this.timer);
    this.handle = null;
    this.set({ kind: 'none' });
  }

  /** Espera a que termine cualquier escritura pendiente (útil en pruebas). */
  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
      await this.write();
    }
    await this.writing;
  }

  private async load(file: File): Promise<void> {
    let data: unknown;
    try {
      data = JSON.parse(await file.text());
    } catch {
      throw new Error(`“${file.name}” no es un archivo de notas válido.`);
    }
    this.suppress = true;
    try {
      this.store.importFile(data, false);
      if (this.extras && data && typeof data === 'object' && !Array.isArray(data)) this.extras.apply(data as Record<string, unknown>);
    } finally {
      this.suppress = false;
    }
  }

  private onStoreChange(): void {
    if (this.store.getKey() !== this.key) {
      // Se cargaron otros videos: el archivo era del recorrido anterior.
      this.key = this.store.getKey();
      if (this.status.kind !== 'none') this.unlink();
      return;
    }
    if (this.suppress) return;
    if (this.status.kind === 'manual' && !this.status.dirty) this.set({ ...this.status, dirty: true });
    if (this.handle) {
      clearTimeout(this.timer);
      this.set({ kind: 'linked', name: this.handle.name, state: 'saving' });
      this.timer = setTimeout(() => {
        this.timer = undefined;
        void this.write();
      }, 400);
    }
  }

  private write(): Promise<void> {
    const h = this.handle;
    if (!h) return this.writing;
    const content = this.serialize();
    this.writing = this.writing.then(async () => {
      try {
        const w = await h.createWritable();
        await w.write(content);
        await w.close();
        if (this.handle === h && !this.timer) this.set({ kind: 'linked', name: h.name, state: 'saved' });
      } catch (err) {
        if (this.handle === h) this.set({ kind: 'linked', name: h.name, state: 'error', error: (err as Error).message });
      }
    });
    return this.writing;
  }

  private serialize(): string {
    return JSON.stringify({ ...this.store.toFile(), recorrido: this.store.getKey(), ...(this.extras?.get() ?? {}) }, null, 2);
  }

  private set(s: FileStatus): void {
    this.status = s;
    for (const fn of this.listeners) fn(s);
  }
}

function slug(s: string): string {
  return s.replace(/\.[a-z0-9]+(?=\||$)/gi, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 60) || 'recorrido';
}

function pickFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json,.json';
    input.addEventListener('change', () => resolve(input.files?.[0] ?? null));
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}

function downloadJson(name: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
