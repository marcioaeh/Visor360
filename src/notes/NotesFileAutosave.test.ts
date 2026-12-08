// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { NotesStore } from './NotesStore';
import { NotesFileLink } from './NotesFile';

/** Handle con el modelo de permisos de Chrome: 'prompt' hasta que se pide con un clic. */
function handle(name: string, initial: string, perm: PermissionState = 'prompt') {
  const h = {
    name,
    content: initial,
    perm,
    writes: 0,
    failNext: false,
    getFile: async () => new File([h.content], name),
    queryPermission: async () => h.perm,
    requestPermission: async () => (h.perm = 'granted' as PermissionState),
    createWritable: async () => {
      if (h.perm !== 'granted') throw new DOMException('not allowed', 'NotAllowedError');
      if (h.failNext) {
        h.failNext = false;
        throw new Error('disco lleno');
      }
      let buf = '';
      return { write: async (d: string) => void (buf = d), close: async () => void ((h.content = buf), h.writes++) };
    },
  };
  return h;
}

const FILE = JSON.stringify({ app: 'visor360', version: 1, notes: [{ time: 1, text: 'a' }] });

describe('autoguardado del .json de notas', () => {
  it('sin permiso de escritura no se pierde: avisa y guarda al pulsar «Permitir guardar»', async () => {
    const store = new NotesStore('k', null);
    const file = new NotesFileLink(store, {} as Window);
    const h = handle('n.json', FILE);
    await file.attach({ handle: h, file: await h.getFile() });
    expect(file.getStatus()).toMatchObject({ kind: 'linked', state: 'permission' });

    store.add(5, 'nueva');
    await file.flush();
    expect(h.writes).toBe(0);
    expect(file.hasPending).toBe(true);

    expect(await file.retry()).toBe(true);
    expect(h.writes).toBe(1);
    expect(JSON.parse(h.content).notes.map((n: { text: string }) => n.text)).toEqual(['a', 'nueva']);
    expect(file.getStatus()).toMatchObject({ state: 'saved' });
    expect((file.getStatus() as { savedAt?: Date }).savedAt).toBeInstanceOf(Date);
  });

  it('con permiso pedido al empezar, cada nota nueva se escribe en el archivo', async () => {
    const store = new NotesStore('k', null);
    const file = new NotesFileLink(store, {} as Window);
    const h = handle('n.json', FILE);
    const picked = { handle: h, file: await h.getFile() };
    expect(await file.prepare(picked)).toBe(true);
    await file.attach(picked);
    for (const t of [2, 3, 4]) {
      store.add(t, `nota ${t}`);
      await file.flush();
    }
    expect(h.writes).toBe(3);
    expect(JSON.parse(h.content).notes).toHaveLength(4);
    expect(file.hasPending).toBe(false);
  });

  it('un error al escribir se muestra y «Reintentar» lo guarda', async () => {
    const store = new NotesStore('k', null);
    const file = new NotesFileLink(store, {} as Window);
    const h = handle('n.json', FILE, 'granted');
    await file.attach({ handle: h, file: await h.getFile() });
    h.failNext = true;
    store.add(5, 'x');
    await file.flush();
    expect(file.getStatus()).toMatchObject({ state: 'error', error: 'disco lleno' });
    expect(await file.retry()).toBe(true);
    expect(JSON.parse(h.content).notes).toHaveLength(2);
  });

  it('si cambian los videos, deja un aviso en vez de desvincular en silencio', async () => {
    const store = new NotesStore('k', null);
    const file = new NotesFileLink(store, {} as Window);
    const h = handle('n.json', FILE, 'granted');
    await file.attach({ handle: h, file: await h.getFile() });
    store.setKey('otro|video');
    expect(file.getStatus()).toEqual({ kind: 'none' });
    expect(file.notice).toContain('n.json');
  });
});
