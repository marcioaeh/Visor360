import type { NotesStore } from './NotesStore';
import type { FileStatus, NotesFileLink } from './NotesFile';
import type { Note, NotesHost, ViewDirection } from './types';
import { firstLine, formatTime, parseTime, toMarkdown } from './format';
import { notesToDocx } from './docx';
import { formatDecimal, formatUtm } from './geo';
import { colorPicker, lastColor, noteColor, rememberColor } from './colors';

type Tab = 'timeline' | 'summary';

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}

function download(name: string, content: string | Blob, type: string): void {
  const url = URL.createObjectURL(content instanceof Blob ? content : new Blob([content], { type }));
  const a = h('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Panel de notas: botón para anotar en el momento actual, y dos vistas de lectura:
 * "Línea de tiempo" (todas las notas en orden, la actual resaltada y siguiendo la reproducción)
 * y "Resumen" (una línea por nota, con exportar/importar).
 */
export class NotesPanel {
  readonly el: HTMLElement;
  private tab: Tab = 'timeline';
  private body: HTMLElement;
  private composer: HTMLFormElement;
  private addBtn: HTMLButtonElement;
  private draft: { time: number; view?: ViewDirection; resume: boolean } | null = null;
  private editing: string | null = null;
  private lastActive: string | undefined;
  private unsub: () => void;
  private unsubFile?: () => void;

  constructor(
    private store: NotesStore,
    private host: NotesHost,
    private jump: (note: Note) => void,
    private file?: NotesFileLink,
  ) {
    this.el = h('section', 'notes-panel');
    this.el.setAttribute('aria-label', 'Notas del recorrido');

    const header = h('header', 'notes-panel__header');
    const tabs = h('div', 'notes-tabs');
    tabs.setAttribute('role', 'tablist');
    for (const [id, label] of [
      ['timeline', 'Línea de tiempo'],
      ['summary', 'Resumen'],
    ] as const) {
      const b = h('button', 'notes-tab', label);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.dataset.tab = id;
      b.addEventListener('click', () => this.setTab(id));
      tabs.appendChild(b);
    }
    this.addBtn = h('button', 'notes-add');
    this.addBtn.type = 'button';
    this.addBtn.title = 'Añadir nota en este momento (tecla N)';
    this.addBtn.addEventListener('click', () => this.openComposer());
    header.append(tabs, this.addBtn);

    const fileBar = h('div', 'notes-file');
    this.composer = h('form', 'notes-composer');
    this.composer.hidden = true;
    this.body = h('div', 'notes-panel__body');
    this.el.append(header, this.composer, this.body);
    if (file) {
      this.el.insertBefore(fileBar, this.composer);
      this.unsubFile = file.subscribe((st) => this.renderFile(fileBar, st));
    }

    this.unsub = store.subscribe(() => {
      this.render();
      if (file) this.renderFile(fileBar, file.getStatus());
    });
    host.media.addEventListener('timeupdate', this.onTime);
    host.media.addEventListener('seeked', this.onTime);
    document.addEventListener('keydown', this.onKey);
    this.setTab('timeline');
    this.onTime();
  }

  setTab(tab: Tab): void {
    this.tab = tab;
    for (const b of this.el.querySelectorAll<HTMLElement>('.notes-tab')) {
      const on = b.dataset.tab === tab;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', String(on));
    }
    this.render();
  }

  /** Abre el editor anclado al tiempo (y vista) actual; pausa mientras se escribe. */
  openComposer(): void {
    const m = this.host.media;
    this.draft = { time: m.currentTime, view: this.host.getView?.(), resume: !m.paused };
    if (!m.paused) m.pause();
    this.composer.replaceChildren();
    const label = h('label', 'notes-composer__label', `Nota en ${formatTime(this.draft.time)}`);
    if (this.draft.view) label.textContent += ' · vista guardada';
    let color = lastColor();
    const colors = colorPicker(color, (c) => {
      color = c;
      rememberColor(c);
      ta.focus();
    });
    const ta = h('textarea', 'notes-composer__text');
    ta.rows = 3;
    ta.placeholder = 'Escribe la nota… (Enter guarda, Mayús+Enter salto de línea, Esc cancela)';
    const actions = h('div', 'notes-composer__actions');
    const cancel = h('button', 'notes-btn', 'Cancelar');
    cancel.type = 'button';
    cancel.addEventListener('click', () => this.closeComposer());
    const save = h('button', 'notes-btn notes-btn--primary', 'Guardar');
    save.type = 'submit';
    actions.append(cancel, save);
    this.composer.append(label, colors, ta, actions);
    this.composer.onsubmit = (e) => {
      e.preventDefault();
      const text = ta.value.trim();
      if (text && this.draft) this.store.add(this.draft.time, text, this.draft.view, color, this.host.coordsAt?.(this.draft.time));
      this.closeComposer();
    };
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        this.composer.requestSubmit();
      } else if (e.key === 'Escape') {
        this.closeComposer();
      }
    });
    this.composer.hidden = false;
    ta.focus();
  }

  private closeComposer(): void {
    const resume = this.draft?.resume;
    this.draft = null;
    this.composer.hidden = true;
    this.composer.replaceChildren();
    if (resume) void this.host.media.play().catch(() => {});
  }

  private onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'n' && e.key !== 'N') return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    e.preventDefault();
    this.openComposer();
  };

  private onTime = (): void => {
    this.addBtn.textContent = `＋ Nota ${formatTime(this.host.media.currentTime)}`;
    const active = this.store.activeAt(this.host.media.currentTime)?.id;
    if (active === this.lastActive) return;
    this.lastActive = active;
    for (const li of this.body.querySelectorAll<HTMLElement>('[data-id]')) {
      const on = li.dataset.id === active;
      li.classList.toggle('is-active', on);
      if (on && this.tab === 'timeline' && !this.host.media.paused) li.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    }
  };

  private render(): void {
    this.lastActive = undefined;
    if (this.tab === 'timeline') this.renderTimeline();
    else this.renderSummary();
    this.onTime();
  }

  /** Vuelve a pintar la lista (p. ej. al cambiar el eje de kilometraje). */
  refresh(): void {
    this.render();
  }

  private empty(): HTMLElement {
    return h('p', 'notes-empty', 'Todavía no hay notas. Pulsa «＋ Nota» o la tecla N durante el recorrido para dejar una.');
  }

  private timeButton(n: Note): HTMLButtonElement {
    const b = h('button', 'notes-time', formatTime(n.time));
    b.type = 'button';
    b.title = n.view ? 'Ir a este momento y a esta vista' : 'Ir a este momento';
    b.addEventListener('click', () => this.jump(n));
    return b;
  }

  private renderTimeline(): void {
    const notes = this.store.all();
    this.body.replaceChildren();
    if (!notes.length) return void this.body.appendChild(this.empty());
    const ol = h('ol', 'notes-timeline');
    for (const n of notes) {
      const li = h('li', 'notes-item');
      li.dataset.id = n.id;
      li.style.setProperty('--note-color', noteColor(n));
      const meta = h('div', 'notes-item__meta');
      meta.appendChild(this.timeButton(n));
      const detail = this.host.noteDetail?.(n);
      if (detail) meta.appendChild(h('span', 'notes-detail', detail));
      if (n.view) meta.appendChild(h('span', 'notes-view', `◎ ${Math.round(n.view.yaw)}°`));
      const tools = h('span', 'notes-item__tools');
      const edit = h('button', 'notes-icon', '✎');
      edit.type = 'button';
      edit.title = 'Editar';
      edit.addEventListener('click', () => {
        this.editing = n.id;
        this.render();
      });
      const del = h('button', 'notes-icon', '🗑');
      del.type = 'button';
      del.title = 'Borrar';
      del.addEventListener('click', () => {
        if (confirm(`¿Borrar la nota de ${formatTime(n.time)}?`)) this.store.remove(n.id);
      });
      tools.append(edit, del);
      meta.appendChild(tools);
      li.appendChild(meta);
      li.appendChild(this.editing === n.id ? this.editor(n) : h('p', 'notes-item__text', n.text));
      if (n.coords && this.editing !== n.id) li.appendChild(this.coordsLine(n));
      ol.appendChild(li);
    }
    this.body.appendChild(ol);
  }

  /** Línea con las coordenadas de la nota (grados decimales y UTM). */
  private coordsLine(n: Note): HTMLElement {
    const p = h('p', 'notes-coords');
    p.textContent = `${formatDecimal(n.coords!)}${n.utm ? ` · UTM ${formatUtm(n.utm)}` : ''}`;
    p.title = 'Posición GPS de la nota (WGS84): grados decimales y UTM';
    return p;
  }

  private editor(n: Note): HTMLElement {
    const f = h('form', 'notes-edit');
    const time = h('input', 'notes-edit__time');
    time.value = formatTime(n.time);
    time.title = 'Tiempo (m:ss)';
    time.size = 7;
    let color = noteColor(n);
    const colors = colorPicker(color, (c) => {
      color = c;
      rememberColor(c);
    });
    const ta = h('textarea', 'notes-composer__text');
    ta.value = n.text;
    ta.rows = Math.max(2, n.text.split('\n').length);
    const actions = h('div', 'notes-composer__actions');
    const cancel = h('button', 'notes-btn', 'Cancelar');
    cancel.type = 'button';
    cancel.addEventListener('click', () => {
      this.editing = null;
      this.render();
    });
    const save = h('button', 'notes-btn notes-btn--primary', 'Guardar');
    save.type = 'submit';
    actions.append(cancel, save);
    f.append(time, colors, ta, actions);
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      const t = parseTime(time.value);
      this.editing = null;
      // Si cambia el tiempo, la posición GPS de la nota se recalcula para el nuevo momento.
      const coords = t !== null && t !== n.time ? this.host.coordsAt?.(t) : undefined;
      this.store.update(n.id, { text: ta.value || n.text, color, ...(t !== null ? { time: t } : {}), ...(coords ? { coords } : {}) });
    });
    setTimeout(() => ta.focus());
    return f;
  }

  private renderSummary(): void {
    const notes = this.store.all();
    this.body.replaceChildren();

    const stats = h('p', 'notes-stats');
    if (notes.length) {
      const span = `entre ${formatTime(notes[0].time)} y ${formatTime(notes[notes.length - 1].time)}`;
      const d = this.host.media.duration;
      stats.textContent = `${notes.length} nota${notes.length === 1 ? '' : 's'} ${span}` + (Number.isFinite(d) ? ` · recorrido de ${formatTime(d)}` : '');
      this.body.appendChild(stats);
      const ul = h('ul', 'notes-summary');
      for (const n of notes) {
        const li = h('li', 'notes-summary__row');
        li.dataset.id = n.id;
        li.style.setProperty('--note-color', noteColor(n));
      const sumText = h('span', 'notes-summary__text', firstLine(n.text));
      const det = this.host.noteDetail?.(n);
      const extra = [det, n.utm ? `UTM ${formatUtm(n.utm)}` : '', n.coords ? formatDecimal(n.coords) : ''].filter(Boolean).join(' · ');
      if (extra) sumText.append(h('small', 'notes-coords', extra));
      li.append(this.timeButton(n), sumText);
        ul.appendChild(li);
      }
      this.body.appendChild(ul);
    } else {
      this.body.appendChild(this.empty());
    }

    const io = h('div', 'notes-io');
    const btn = (label: string, fn: () => void, disabled = false) => {
      const b = h('button', 'notes-btn', label);
      b.type = 'button';
      b.disabled = disabled;
      b.addEventListener('click', fn);
      io.appendChild(b);
    };
    const none = notes.length === 0;
    btn('Copiar texto', () => void navigator.clipboard?.writeText(toMarkdown([...notes])), none);
    btn('Exportar a Word', () => this.exportWord(), none);
    btn('Descargar .md', () => download(`notas-${this.store.getKey()}.md`, toMarkdown([...notes]), 'text/markdown'), none);
    this.body.appendChild(io);
  }

  /** Descarga las notas como documento de Word (.docx). */
  exportWord(): void {
    const notes = this.store.all();
    const details = this.host.exportDetails?.() ?? [];
    details.push(`Exportado el ${new Date().toLocaleString('es')}`);
    const base = this.file?.getStatus().kind !== 'none' ? (this.file!.getStatus() as { name: string }).name.replace(/\.json$/i, '') : `notas-${this.store.getKey()}`;
    download(`${base.replace(/[\\/:*?"<>|]+/g, '-')}.docx`, notesToDocx(notes, {
      title: 'Notas del recorrido',
      details,
      noteDetail: this.host.noteDetail,
      noteDetailLabel: this.host.noteDetailLabel,
    }), '');
  }

  private renderFile(bar: HTMLElement, st: FileStatus): void {
    const f = this.file!;
    bar.replaceChildren();
    bar.dataset.state = st.kind === 'linked' ? st.state : st.kind === 'manual' && st.dirty ? 'dirty' : st.kind;
    const label = h('span', 'notes-file__label');
    // Avisos que necesitan al usuario: se muestran en una franja destacada debajo.
    let warning = '';
    const time = (d?: Date) => (d ? ` ${d.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}` : '');
    if (st.kind === 'none') {
      label.textContent = 'Sin archivo: las notas solo están en este navegador';
      warning = f.notice ?? (this.store.all().length ? 'Las notas no se están guardando en ningún archivo .json.' : '');
    } else if (st.kind === 'linked') {
      const state = {
        saved: `guardado${time(st.savedAt)}`,
        saving: 'guardando…',
        error: 'error al guardar',
        permission: 'sin permiso para guardar',
      }[st.state];
      label.textContent = `📄 ${st.name} · ${state}`;
      if (st.state === 'permission') warning = `El navegador no deja guardar en «${st.name}». Pulsa «Permitir guardar» y acepta el aviso del navegador.`;
      if (st.state === 'error') warning = `No se pudo guardar en «${st.name}»${st.error ? `: ${st.error}` : ''}. Pulsa «Reintentar».`;
    } else {
      label.textContent = `📄 ${st.name} · ${st.dirty ? 'cambios sin guardar' : 'guardado'}`;
      if (st.dirty) warning = 'Este navegador no puede guardar solo en el archivo. Pulsa «Guardar» para descargar el .json actualizado (en Chrome o Edge se guarda automáticamente).';
    }
    label.title = label.textContent;
    const actions = h('span', 'notes-file__actions');
    const b = (text: string, title: string, fn: () => Promise<unknown>, primary = false) => {
      const el = h('button', primary ? 'notes-btn notes-btn--primary' : 'notes-btn', text);
      el.type = 'button';
      el.title = title;
      el.addEventListener('click', () => {
        fn().catch((err: Error) => alert(err.message || 'No se pudo leer el archivo.'));
      });
      actions.appendChild(el);
    };
    if (st.kind === 'linked' && st.state === 'permission') b('Permitir guardar', 'Dar permiso al navegador para escribir en el archivo de notas', () => f.retry(), true);
    if (st.kind === 'linked' && st.state === 'error') b('Reintentar', 'Volver a guardar en el archivo de notas', () => f.retry(), true);
    b('Abrir…', 'Abrir el archivo de notas de este recorrido', () => f.open());
    if (st.kind === 'manual') b('Guardar', 'Descargar el archivo de notas actualizado', () => f.saveAs(), st.dirty);
    else if (st.kind === 'none') b(f.canAutosave ? 'Crear archivo…' : 'Guardar archivo', 'Guardar las notas en un archivo .json junto a los videos', () => f.saveAs(), !!warning);
    const word = h('button', 'notes-btn', 'Word');
    word.type = 'button';
    word.title = 'Exportar las notas a un documento de Word (.docx)';
    word.disabled = this.store.all().length === 0;
    word.addEventListener('click', () => this.exportWord());
    actions.appendChild(word);
    bar.append(label, actions);
    if (warning) {
      const w = h('div', 'notes-file__warning', `⚠ ${warning}`);
      w.setAttribute('role', 'alert');
      bar.appendChild(w);
    }
  }

  destroy(): void {
    this.unsubFile?.();
    this.unsub();
    this.host.media.removeEventListener('timeupdate', this.onTime);
    this.host.media.removeEventListener('seeked', this.onTime);
    document.removeEventListener('keydown', this.onKey);
    this.el.remove();
  }
}
