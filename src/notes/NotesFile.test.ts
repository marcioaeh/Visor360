// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { NotesStore } from './NotesStore';
import { NotesFileLink } from './NotesFile';

function fakeHandle(name: string, initial: string) {
  const h = {
    name,
    content: initial,
    writes: 0,
    async getFile() {
      return new File([h.content], name, { type: 'application/json' });
    },
    async createWritable() {
      let buf = '';
      return {
        write: async (d: string) => void (buf += d),
        close: async () => {
          h.content = buf;
          h.writes++;
        },
      };
    },
  };
  return h;
}

describe('NotesFileLink', () => {
  it('abre un archivo, sustituye las notas y guarda cada cambio en él', async () => {
    const store = new NotesStore('rec', null);
    store.add(99, 'nota local que se sustituye');
    const handle = fakeHandle('notas.json', JSON.stringify({ app: 'visor360', version: 1, notes: [{ id: 'a', time: 3, text: 'del archivo' }] }));
    const link = new NotesFileLink(store, { showOpenFilePicker: async () => [handle], showSaveFilePicker: async () => handle } as never);

    expect(link.canAutosave).toBe(true);
    await link.open();
    expect(store.all().map((n) => n.text)).toEqual(['del archivo']);
    expect(link.getStatus()).toMatchObject({ kind: 'linked', name: 'notas.json', state: 'saved' });
    expect(handle.writes).toBe(0);

    store.add(7, 'nueva');
    expect(link.getStatus()).toMatchObject({ state: 'saving' });
    await link.flush();
    expect(link.getStatus()).toMatchObject({ state: 'saved' });
    const saved = JSON.parse(handle.content);
    expect(saved.notes.map((n: { text: string }) => n.text)).toEqual(['del archivo', 'nueva']);
    expect(saved.recorrido).toBe('rec');
  });

  it('crea un archivo nuevo con las notas actuales', async () => {
    const store = new NotesStore('a.mp4|b.mp4', null);
    store.add(1, 'uno');
    const handle = fakeHandle('x.json', '');
    let suggested = '';
    const link = new NotesFileLink(store, {
      showSaveFilePicker: async (o: { suggestedName: string }) => ((suggested = o.suggestedName), handle),
    } as never);
    await link.saveAs();
    await link.flush();
    expect(suggested).toBe('notas-a-b.json');
    expect(JSON.parse(handle.content).notes).toHaveLength(1);
  });

  it('se desvincula al cambiar de recorrido', async () => {
    const store = new NotesStore('rec', null);
    const handle = fakeHandle('n.json', '[]');
    const link = new NotesFileLink(store, { showOpenFilePicker: async () => [handle] } as never);
    await link.open();
    store.setKey('otro');
    expect(link.getStatus().kind).toBe('none');
    store.add(1, 'x');
    await link.flush();
    expect(handle.writes).toBe(0);
  });
});
