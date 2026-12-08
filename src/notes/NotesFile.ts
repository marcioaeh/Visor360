import type { NotesStore } from './NotesStore';

/* File System Access API (Chrome, Edge, Opera de escritorio). Tipos mínimos. */
export interface FileHandle {
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{ write(data: string): Promise<void>; close(): Promise<void> }>;
  /** Chrome/Edge: estado del permiso de escritura (puede faltar en navegadores antiguos). */
  queryPermission?(o: { mode: 'readwrite' }): Promise<PermissionState>;
  /** Pide el permiso de escritura; solo funciona durante un clic o una tecla del usuario. */
  requestPermission?(o: { mode: 'readwrite' }): Promise<PermissionState>;
}

const RW = { mode: 'readwrite' } as const;

async function hasWrite(h: FileHandle): Promise<boolean> {
  if (!h.queryPermission) return true;
  try {
    return (await h.queryPermission(RW)) === 'granted';
  } catch {
    return false;
  }
}

/** Pide permiso de escritura si hace falta. Llamar dentro de un clic del usuario. */
async function askWrite(h: FileHandle): Promise<boolean> {
  if (await hasWrite(h)) return true;
  if (!h.requestPermission) return false;
  try {
    return (await h.requestPermission(RW)) === 'granted';
  } catch {
    return false;
  }
}
type PickerWindow = Window & {
  showOpenFilePicker?: (o?: unknown) => Promise<FileHandle[]>;
  showSaveFilePicker?: (o?: unknown) => Promise<FileHandle>;
};

const PICKER_TYPES = [{ description: 'Notas de Visor 360', accept: { 'application/json': ['.json'] } }];

export type FileStatus =
  | { kind: 'none' }
  | {
      kind: 'linked';
      name: string;
      /** permission: el navegador no deja escribir hasta que el usuario lo permita (botón). */
      state: 'saved' | 'saving' | 'error' | 'permission';
      error?: string;
      /** Hora del último guardado correcto. */
      savedAt?: Date;
    }
  /** Navegador sin acceso directo a archivos: hay que descargar para guardar. */
  | { kind: 'manual'; name: string; dirty: boolean };

/** Estado sin archivo, con un aviso opcional (p. ej. se cambiaron los videos). */
export type FileNotice = string | undefined;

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
  private savedAt?: Date;
  /** Aviso cuando el archivo dejó de estar vinculado sin que el usuario lo pidiera. */
  notice: FileNotice;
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
        // mode readwrite: el permiso para guardar se pide ya, durante el clic.
        const [h] = await this.win.showOpenFilePicker({ types: PICKER_TYPES, multiple: false, mode: 'readwrite' });
        return { handle: h, file: await h.getFile() };
      } catch {
        return null;
      }
    }
    const file = await pickFile();
    return file ? { file } : null;
  }

  /**
   * Pide el permiso de escritura de un archivo elegido con pick(). Llamar al principio de
   * un clic (p. ej. «Empezar»), antes de cualquier espera larga, para que el navegador lo permita.
   */
  async prepare(picked: { handle?: FileHandle; file: File }): Promise<boolean> {
    return picked.handle ? askWrite(picked.handle) : false;
  }

  /** Vincula y carga un archivo elegido con pick(). */
  async attach(picked: { handle?: FileHandle; file: File }): Promise<void> {
    await this.load(picked.handle ? await picked.handle.getFile() : picked.file);
    this.key = this.store.getKey();
    this.notice = undefined;
    if (picked.handle) {
      this.handle = picked.handle;
      const ok = await hasWrite(picked.handle);
      this.set({ kind: 'linked', name: picked.handle.name, state: ok ? 'saved' : 'permission' });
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
        handles = await this.win.showOpenFilePicker({ types: PICKER_TYPES, multiple: false, mode: 'readwrite' });
      } catch {
        return false; // cancelado
      }
      const h = handles[0];
      const ok = await askWrite(h);
      await this.load(await h.getFile());
      this.key = this.store.getKey();
      this.notice = undefined;
      this.handle = h;
      this.set({ kind: 'linked', name: h.name, state: ok ? 'saved' : 'permission' });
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
      this.key = this.store.getKey();
      this.notice = undefined;
      this.set({ kind: 'linked', name: h.name, state: 'saving' });
      await this.write();
      return true;
    }
    this.notice = undefined;
    downloadJson(suggestedName, this.serialize());
    this.set({ kind: 'manual', name: suggestedName, dirty: false });
    return true;
  }

  /** Deja de usar el archivo (las notas siguen en el navegador). */
  unlink(notice?: string): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.handle = null;
    this.notice = notice;
    this.set({ kind: 'none' });
  }

  /**
   * Botón «Permitir guardar» / «Reintentar»: pide permiso (necesita el clic) y guarda ya.
   * Devuelve true si quedó guardado.
   */
  async retry(): Promise<boolean> {
    const h = this.handle;
    if (!h) return false;
    if (!(await askWrite(h))) {
      this.set({ kind: 'linked', name: h.name, state: 'permission' });
      return false;
    }
    clearTimeout(this.timer);
    this.timer = undefined;
    this.set({ kind: 'linked', name: h.name, state: 'saving' });
    await this.write();
    return this.status.kind === 'linked' && this.status.state === 'saved';
  }

  /** Hay cambios que todavía no están en el archivo. */
  get hasPending(): boolean {
    const s = this.status;
    return (s.kind === 'linked' && s.state !== 'saved') || (s.kind === 'manual' && s.dirty);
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
      if (this.status.kind !== 'none') {
        this.unlink(`Se cambiaron los videos: «${this.status.name}» ya no está vinculado. Abre o crea el archivo de notas de este recorrido.`);
      }
      return;
    }
    if (this.suppress) return;
    if (this.status.kind === 'manual' && !this.status.dirty) this.set({ ...this.status, dirty: true });
    if (this.handle) {
      clearTimeout(this.timer);
      // Sin permiso no se intenta escribir (el navegador lo rechazaría o dejaría un aviso
      // pendiente que bloquea los guardados siguientes): se espera al botón «Permitir guardar».
      if (this.status.kind === 'linked' && this.status.state === 'permission') return;
      this.set({ kind: 'linked', name: this.handle.name, state: 'saving', savedAt: this.savedAt });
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
        if (!(await hasWrite(h))) {
          if (this.handle === h) this.set({ kind: 'linked', name: h.name, state: 'permission', savedAt: this.savedAt });
          return;
        }
        const w = await h.createWritable();
        await w.write(content);
        await w.close();
        this.savedAt = new Date();
        if (this.handle === h && !this.timer) this.set({ kind: 'linked', name: h.name, state: 'saved', savedAt: this.savedAt });
      } catch (err) {
        if (this.handle !== h) return;
        const e = err as DOMException;
        const denied = e?.name === 'NotAllowedError' || e?.name === 'SecurityError';
        this.set({ kind: 'linked', name: h.name, state: denied ? 'permission' : 'error', error: e?.message, savedAt: this.savedAt });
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
