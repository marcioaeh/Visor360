import { isColor } from './colors';
import { toUtm, type NoteCoords } from './geo';

function validCoords(c: unknown): c is NoteCoords {
  const o = c as NoteCoords | null;
  return !!o && Number.isFinite(o.lat) && Number.isFinite(o.lon) && Math.abs(o.lat) <= 90 && Math.abs(o.lon) <= 180;
}

/** Guarda la posición en grados decimales y en UTM. */
function setCoords(n: Note, c?: NoteCoords): void {
  if (!validCoords(c)) return;
  n.coords = { lat: Math.round(c.lat * 1e7) / 1e7, lon: Math.round(c.lon * 1e7) / 1e7 };
  n.utm = toUtm(c.lat, c.lon);
}
import type { Note, NoteShots, ViewDirection } from './types';
import { isCategory, NO_CATEGORY } from './categories';
import { validShapes, type Shape } from '../draw/shapes';

const PREFIX = 'visor360.notes:';

export interface NotesFile {
  app: 'visor360';
  version: 1;
  notes: Note[];
}

function isShot(v: unknown): v is string {
  return typeof v === 'string' && /^data:image\/(jpeg|png|webp);base64,/.test(v);
}

function validShots(f: unknown): NoteShots | undefined {
  const o = f as NoteShots | null;
  if (!o || typeof o !== 'object') return undefined;
  const out: NoteShots = {};
  if (isShot(o.v360)) out.v360 = o.v360;
  if (isShot(o.mapa)) out.mapa = o.mapa;
  return out.v360 || out.mapa ? out : undefined;
}

export interface NoteExtras {
  categoria?: string;
  fotos?: NoteShots;
  dibujos?: Shape[];
}

function newId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);
}

/**
 * Notas de un recorrido, ordenadas por tiempo. Se guardan en localStorage bajo una clave
 * por recorrido (p. ej. los nombres de los dos videos), así cada par de videos tiene sus notas.
 */
export class NotesStore {
  private notes: Note[] = [];
  private listeners = new Set<(notes: readonly Note[]) => void>();
  private key: string;
  /** Categorías visibles (filtro); null = todas. NO_CATEGORY = notas sin categoría. */
  private filter: Set<string> | null = null;

  constructor(key = 'default', private storage: Storage | null = globalThis.localStorage ?? null) {
    this.key = key;
    this.load();
  }

  /** Cambia de recorrido (por ejemplo al cargar otros videos) y carga sus notas. */
  setKey(key: string): void {
    if (key === this.key) return;
    this.key = key;
    this.load();
    this.emit();
  }

  getKey(): string {
    return this.key;
  }

  all(): readonly Note[] {
    return this.notes;
  }

  /** Notas que pasan el filtro de categorías (todas si no hay filtro). */
  visible(): readonly Note[] {
    const f = this.filter;
    if (!f) return this.notes;
    return this.notes.filter((n) => f.has(isCategory(n.categoria) ? n.categoria : NO_CATEGORY));
  }

  getFilter(): ReadonlySet<string> | null {
    return this.filter;
  }

  /** Filtra por categorías (null o vacío = todas). No cambia las notas guardadas. */
  setFilter(ids: Iterable<string> | null): void {
    const s = ids ? new Set(ids) : null;
    this.filter = s && s.size ? s : null;
    this.emit();
  }

  add(time: number, text: string, view?: ViewDirection, color?: string, coords?: NoteCoords, extras: NoteExtras = {}): Note {
    const now = new Date().toISOString();
    const note: Note = { id: newId(), time: Math.max(0, time), text: text.trim(), createdAt: now, updatedAt: now };
    if (view) note.view = { yaw: view.yaw, pitch: view.pitch };
    if (isColor(color)) note.color = color;
    setCoords(note, coords);
    if (isCategory(extras.categoria)) note.categoria = extras.categoria;
    const shots = validShots(extras.fotos);
    if (shots) note.fotos = shots;
    const shapes = validShapes(extras.dibujos);
    if (shapes) note.dibujos = shapes;
    this.notes.push(note);
    this.commit();
    return note;
  }

  update(id: string, patch: Partial<Pick<Note, 'text' | 'time' | 'view' | 'color' | 'coords' | 'categoria' | 'fotos' | 'dibujos'>>): void {
    const n = this.notes.find((x) => x.id === id);
    if (!n) return;
    if (patch.text !== undefined) n.text = patch.text.trim();
    if (patch.time !== undefined) n.time = Math.max(0, patch.time);
    if (patch.view !== undefined) n.view = patch.view;
    if (isColor(patch.color)) n.color = patch.color;
    if (patch.coords) setCoords(n, patch.coords);
    if (patch.categoria !== undefined) {
      if (isCategory(patch.categoria)) n.categoria = patch.categoria;
      else delete n.categoria;
    }
    if (patch.fotos !== undefined) {
      const shots = validShots(patch.fotos);
      if (shots) n.fotos = shots;
      else delete n.fotos;
    }
    if (patch.dibujos !== undefined) {
      const shapes = validShapes(patch.dibujos);
      if (shapes) n.dibujos = shapes;
      else delete n.dibujos;
    }
    n.updatedAt = new Date().toISOString();
    this.commit();
  }

  remove(id: string): void {
    const before = this.notes.length;
    this.notes = this.notes.filter((n) => n.id !== id);
    if (this.notes.length !== before) this.commit();
  }

  /** La última nota cuyo tiempo ya pasó: la "actual" en la línea de tiempo. */
  activeAt(t: number): Note | undefined {
    let found: Note | undefined;
    for (const n of this.notes) {
      if (n.time <= t + 0.05) found = n;
      else break;
    }
    return found;
  }

  subscribe(fn: (notes: readonly Note[]) => void): () => void {
    this.listeners.add(fn);
    fn(this.notes);
    return () => this.listeners.delete(fn);
  }

  toFile(): NotesFile {
    return { app: 'visor360', version: 1, notes: this.notes.map((n) => ({ ...n })) };
  }

  /** Importa un archivo exportado. `merge` añade a las existentes (sin duplicar ids); si no, reemplaza. */
  importFile(data: unknown, merge = true): number {
    const raw = Array.isArray(data) ? data : (data as NotesFile | null)?.notes;
    if (!Array.isArray(raw)) throw new Error('El archivo no contiene notas de Visor 360.');
    const valid: Note[] = [];
    for (const r of raw) {
      if (!r || typeof r.time !== 'number' || typeof r.text !== 'string') continue;
      const now = new Date().toISOString();
      valid.push({
        id: typeof r.id === 'string' ? r.id : newId(),
        time: Math.max(0, r.time),
        text: r.text,
        view: r.view && typeof r.view.yaw === 'number' && typeof r.view.pitch === 'number' ? { yaw: r.view.yaw, pitch: r.view.pitch } : undefined,
        ...(isColor(r.color) ? { color: r.color } : {}),
        ...(validCoords(r.coords) ? { coords: { lat: r.coords.lat, lon: r.coords.lon }, utm: toUtm(r.coords.lat, r.coords.lon) } : {}),
        ...(isCategory(r.categoria) ? { categoria: r.categoria } : {}),
        ...(validShots(r.fotos) ? { fotos: validShots(r.fotos) } : {}),
        ...(validShapes(r.dibujos) ? { dibujos: validShapes(r.dibujos) } : {}),
        createdAt: typeof r.createdAt === 'string' ? r.createdAt : now,
        updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : now,
      });
    }
    if (merge) {
      const ids = new Set(this.notes.map((n) => n.id));
      this.notes.push(...valid.filter((n) => !ids.has(n.id)));
    } else {
      this.notes = valid;
    }
    this.commit();
    return valid.length;
  }

  clear(): void {
    this.notes = [];
    this.commit();
  }

  private load(): void {
    this.notes = [];
    try {
      const raw = this.storage?.getItem(PREFIX + this.key);
      if (raw) this.notes = (JSON.parse(raw) as NotesFile).notes ?? [];
    } catch {
      this.notes = [];
    }
    this.sort();
  }

  private sort(): void {
    this.notes.sort((a, b) => a.time - b.time || a.createdAt.localeCompare(b.createdAt));
  }

  private commit(): void {
    this.sort();
    try {
      this.storage?.setItem(PREFIX + this.key, JSON.stringify(this.toFile()));
    } catch {
      // Las capturas pueden no caber en el almacenamiento del navegador (≈5 MB): la copia
      // local se guarda sin ellas; el .json del recorrido sí las lleva.
      try {
        const file = this.toFile();
        for (const n of file.notes) delete n.fotos;
        this.storage?.setItem(PREFIX + this.key, JSON.stringify(file));
      } catch {
        /* almacenamiento lleno o bloqueado: las notas siguen en memoria */
      }
    }
    this.emit();
  }

  private emit(): void {
    for (const fn of this.listeners) fn(this.notes);
  }
}
