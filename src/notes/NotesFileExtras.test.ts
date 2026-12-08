// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { NotesStore } from './NotesStore';
import { NotesFileLink } from './NotesFile';

function handle(name: string, initial: string) {
  const h = {
    name,
    content: initial,
    getFile: async () => new File([h.content], name),
    createWritable: async () => {
      let buf = '';
      return { write: async (d: string) => void (buf = d), close: async () => void (h.content = buf) };
    },
  };
  return h;
}

describe('archivo de notas: desfase y pantalla inicial', () => {
  it('attach carga notas y desfase; los cambios de desfase se guardan con touch()', async () => {
    const store = new NotesStore('a|b', null);
    const win = { showSaveFilePicker: async () => handle('x.json', '') } as unknown as Window;
    const file = new NotesFileLink(store, win);
    let offset = 0;
    file.setExtras({ get: () => ({ desfase: offset }), apply: (d) => void (offset = d.desfase as number) });
    const h = handle('notas.json', JSON.stringify({ app: 'visor360', version: 1, notes: [{ time: 3, text: 'hola' }], desfase: 2.5 }));
    await file.attach({ handle: h, file: await h.getFile() });
    expect(store.all().map((n) => n.text)).toEqual(['hola']);
    expect(offset).toBe(2.5);
    expect(file.getStatus()).toMatchObject({ kind: 'linked', name: 'notas.json' });
    offset = -1;
    file.touch();
    await file.flush();
    expect(JSON.parse(h.content).desfase).toBe(-1);
  });

  it('un .json que no es de notas da un error claro', async () => {
    const file = new NotesFileLink(new NotesStore('k', null), {} as Window);
    await expect(file.attach({ file: new File(['no json'], 'malo.json') })).rejects.toThrow('malo.json');
  });
});
