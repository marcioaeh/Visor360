import type { NotesStore } from './NotesStore';
import type { FileStatus, NotesFileLink } from './NotesFile';
import type { Note, NotesHost, ViewDirection } from './types';
import { firstLine, formatTime, parseTime, toMarkdown } from './format';
import { notesToDocx } from './docx';
import { formatDecimal, formatUtm } from './geo';
import { colorPicker, lastColor, noteColor, rememberColor } from './colors';
import { categoryById, categorySelect, countByCategory, lastCategory, rememberCategory, NO_CATEGORY } from './categories';
import { notesToCsv, notesToKml, notesToXlsx, type ExportContext } from './exporters';
import { buildReport, renderPlan, type ReportMeta } from './report';
import { showLightbox } from './shots';
import type { NoteShots } from './types';
import type { Shape } from '../draw/shapes';

const SHOTS_KEY = 'visor360.noteShots';
const REPORT_KEY = 'visor360.report';
function shotsEnabled(): boolean {
  try {
    return localStorage.getItem(SHOTS_KEY) !== '0';
  } catch {
    return true;
  }
}
function setShotsEnabled(on: boolean): void {
  try {
    localStorage.setItem(SHOTS_KEY, on ? '1' : '0');
  } catch {
    /* sin almacenamiento */
  }
}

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
  private draft: {
    time: number;
    view?: ViewDirection;
    resume: boolean;
    shots: Promise<NoteShots | undefined>;
    dibujos?: Shape[];
  } | null = null;
  private filterBar: HTMLElement;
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
    this.filterBar = h('div', 'notes-filter');
    this.filterBar.setAttribute('aria-label', 'Filtrar por tipo');
    this.body = h('div', 'notes-panel__body');
    this.el.append(header, this.composer, this.filterBar, this.body);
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

  /**
   * Abre el editor anclado al tiempo (y vista) actual; pausa mientras se escribe.
   * Con `draw`, abre además las herramientas de dibujo (botón «✏️ Dibujar» del visor).
   * Si ya hay una nota a medio escribir, `draw` dibuja sobre ella.
   */
  openComposer(opts: { draw?: boolean } = {}): void {
    if (opts.draw && this.draft && this.drawDraft) {
      void this.drawDraft(false);
      return;
    }
    const m = this.host.media;
    // En reversa los videos están en pausa y avanzan a saltos: detener la reversa.
    const sync = (window as unknown as { visor?: { sync?: { isReversing?: boolean; pause(): void } } }).visor?.sync;
    if (sync?.isReversing) sync.pause();
    const resume = !m.paused;
    if (!m.paused) m.pause();
    // Capturas en el instante de pulsar: el 360 se lee ya; el mapa, en su siguiente fotograma.
    const shots = this.takeShots();
    this.draft = { time: m.currentTime, view: this.host.getView?.(), resume, shots };
    this.composer.replaceChildren();
    const label = h('label', 'notes-composer__label', `Nota en ${formatTime(this.draft.time)}`);
    if (this.draft.view) label.textContent += ' · vista guardada';
    let color = lastColor();
    let category = lastCategory();
    const cat0 = categoryById(category);
    if (cat0) color = cat0.color;
    const colors = colorPicker(color, (c) => {
      color = c;
      rememberColor(c);
      ta.focus();
    });
    const catSel = categorySelect(category, (id) => {
      category = id;
      rememberCategory(id);
      const c = categoryById(id);
      if (c) {
        color = c.color;
        colors.querySelector<HTMLButtonElement>(`[data-color="${c.color}"]`)?.click();
      }
      ta.focus();
    });
    const shotRow = h('div', 'notes-shots notes-shots--draft');
    let keepShots = shotsEnabled();
    const shotToggle = h('label', 'notes-shots__toggle');
    const shotCheck = h('input');
    shotCheck.type = 'checkbox';
    shotCheck.checked = keepShots;
    shotCheck.addEventListener('change', () => {
      keepShots = shotCheck.checked;
      setShotsEnabled(keepShots);
      shotRow.classList.toggle('is-off', !keepShots);
    });
    shotToggle.append(shotCheck, document.createTextNode(' Guardar capturas'));
    shotRow.appendChild(shotToggle);
    shotRow.classList.toggle('is-off', !keepShots);
    const paintDraftShots = (p: Promise<NoteShots | undefined>) => {
      void p.then((f) => {
        if (this.draft?.shots !== p) return;
        for (const t of shotRow.querySelectorAll('.notes-thumb')) t.remove();
        if (!f) {
          shotToggle.title = 'No se pudo capturar la imagen';
          return;
        }
        for (const [k, url] of Object.entries(f)) if (url) shotRow.appendChild(this.thumb(url, k === 'v360' ? 'Vista 360' : 'Mapa'));
      });
    };
    paintDraftShots(shots);
    // Dibujo sobre el video: se guarda con la nota y queda quemado en su captura del 360.
    const drawBtn = h('button', 'notes-btn notes-btn--small notes-draw-btn');
    drawBtn.type = 'button';
    const paintDrawBtn = () => {
      const n = this.draft?.dibujos?.length ?? 0;
      drawBtn.textContent = n ? `✏️ Dibujo (${n})` : '✏️ Dibujar';
      drawBtn.title = n ? 'Cambiar el dibujo sobre el video' : 'Dibujar sobre el video (flechas, círculos, texto…)';
    };
    paintDrawBtn();
    this.drawDraft = async (fromButton: boolean) => {
      const d = this.draft;
      if (!d || !this.host.editDrawings) return;
      const res = await this.host.editDrawings(d.dibujos, undefined);
      if (this.draft !== d) return;
      if (res === null) {
        // Cancelado desde el botón del visor sin nada escrito ni dibujado: no queda nota.
        if (fromButton && !d.dibujos && !ta.value.trim()) this.closeComposer();
        else ta.focus();
        return;
      }
      d.dibujos = res.length ? res : undefined;
      // Nueva captura con el dibujo encima.
      d.shots = this.takeShots();
      paintDraftShots(d.shots);
      paintDrawBtn();
      ta.focus();
    };
    drawBtn.addEventListener('click', () => void this.drawDraft?.(false));
    if (this.host.editDrawings) shotRow.appendChild(drawBtn);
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
    const pickRow = h('div', 'notes-composer__row');
    pickRow.append(catSel, colors);
    this.composer.append(label, pickRow, shotRow, ta, actions);
    this.composer.onsubmit = async (e) => {
      e.preventDefault();
      const text = ta.value.trim();
      const d = this.draft;
      this.closeComposer();
      if (!text || !d) return;
      const fotos = keepShots ? await d.shots : undefined;
      this.store.add(d.time, text, d.view, color, this.host.coordsAt?.(d.time), { categoria: category || undefined, fotos, dibujos: d.dibujos });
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
    if (opts.draw) void this.drawDraft(true);
  }

  /** Abre el dibujo de la nota a medio escribir (lo fija openComposer). */
  private drawDraft: ((fromButton: boolean) => Promise<void>) | null = null;

  /** Captura del 360 y del mapa (lo que esté disponible). */
  private async takeShots(): Promise<NoteShots | undefined> {
    const out: NoteShots = {};
    try {
      const v = this.host.snapshot360?.();
      if (v) out.v360 = v;
    } catch {
      /* sin captura del 360 */
    }
    try {
      const m = await this.host.snapshotMap?.();
      if (m) out.mapa = m;
    } catch {
      /* sin captura del mapa */
    }
    return out.v360 || out.mapa ? out : undefined;
  }

  private thumb(url: string, caption: string): HTMLButtonElement {
    const b = h('button', 'notes-thumb');
    b.type = 'button';
    b.title = `${caption} (clic para ampliar)`;
    const img = h('img');
    img.src = url;
    img.alt = caption;
    b.appendChild(img);
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      showLightbox(url, caption);
    });
    return b;
  }

  private closeComposer(): void {
    const resume = this.draft?.resume;
    this.draft = null;
    this.drawDraft = null;
    this.host.clearDrawings?.();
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
    this.renderFilter();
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
    const notes = this.store.visible();
    this.body.replaceChildren();
    if (!notes.length) return void this.body.appendChild(this.store.all().length ? this.emptyFilter() : this.empty());
    const ol = h('ol', 'notes-timeline');
    for (const n of notes) {
      const li = h('li', 'notes-item');
      li.dataset.id = n.id;
      li.style.setProperty('--note-color', noteColor(n));
      const meta = h('div', 'notes-item__meta');
      meta.appendChild(h('span', 'notes-num', String(this.numberOf(n))));
      meta.appendChild(this.timeButton(n));
      const detail = this.host.noteDetail?.(n);
      if (detail) meta.appendChild(h('span', 'notes-detail', detail));
      if (n.view) meta.appendChild(h('span', 'notes-view', `◎ ${Math.round(n.view.yaw)}°`));
      if (n.dibujos?.length) {
        const dr = h('span', 'notes-view', `✏️ ${n.dibujos.length}`);
        dr.title = `${n.dibujos.length} dibujo${n.dibujos.length === 1 ? '' : 's'} sobre el video`;
        meta.appendChild(dr);
      }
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
      const cat = categoryById(n.categoria);
      if (cat && this.editing !== n.id) li.appendChild(h('span', 'notes-cat', cat.name));
      li.appendChild(this.editing === n.id ? this.editor(n) : h('p', 'notes-item__text', n.text));
      if (n.fotos && this.editing !== n.id) {
        const row = h('div', 'notes-shots');
        if (n.fotos.v360) row.appendChild(this.thumb(n.fotos.v360, `Nota ${this.numberOf(n)} · vista 360`));
        if (n.fotos.mapa) row.appendChild(this.thumb(n.fotos.mapa, `Nota ${this.numberOf(n)} · mapa`));
        li.appendChild(row);
      }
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
    let category = n.categoria ?? NO_CATEGORY;
    const catSel = categorySelect(category, (id) => {
      category = id;
      const c = categoryById(id);
      if (c) {
        color = c.color;
        colors.querySelector<HTMLButtonElement>(`[data-color="${c.color}"]`)?.click();
      }
    });
    // Capturas: se pueden volver a tomar con lo que se ve ahora (p. ej. tras saltar a la nota) o quitar.
    let fotos: NoteShots | undefined = n.fotos;
    let dibujos: Shape[] | undefined = n.dibujos;
    const shotRow = h('div', 'notes-shots');
    const paintShots = () => {
      shotRow.replaceChildren();
      if (fotos?.v360) shotRow.appendChild(this.thumb(fotos.v360, 'Vista 360'));
      if (fotos?.mapa) shotRow.appendChild(this.thumb(fotos.mapa, 'Mapa'));
      const retake = h('button', 'notes-btn notes-btn--small', fotos ? '📷 Capturar de nuevo' : '📷 Capturar ahora');
      retake.type = 'button';
      retake.title = 'Guardar lo que se ve ahora en el 360 y en el mapa como capturas de esta nota';
      retake.addEventListener('click', async () => {
        retake.disabled = true;
        fotos = (await this.takeShots()) ?? fotos;
        paintShots();
      });
      shotRow.appendChild(retake);
      if (this.host.editDrawings) {
        const n0 = dibujos?.length ?? 0;
        const draw = h('button', 'notes-btn notes-btn--small notes-draw-btn', n0 ? `✏️ Dibujo (${n0})` : '✏️ Dibujar');
        draw.type = 'button';
        draw.title = 'Ir al momento de la nota y dibujar sobre el video; la captura del 360 se vuelve a tomar con el dibujo';
        draw.addEventListener('click', async () => {
          draw.disabled = true;
          this.jump(n);
          // Dar tiempo al salto (y al fotograma nuevo) antes de dibujar.
          await new Promise((r) => setTimeout(r, 350));
          const res = await this.host.editDrawings!(dibujos, n.id);
          if (res !== null) {
            dibujos = res.length ? res : undefined;
            if (fotos || shotsEnabled()) fotos = (await this.takeShots()) ?? fotos;
          }
          paintShots();
        });
        shotRow.appendChild(draw);
      }
      if (fotos) {
        const drop = h('button', 'notes-btn notes-btn--small', 'Quitar');
        drop.type = 'button';
        drop.title = 'Quitar las capturas de esta nota';
        drop.addEventListener('click', () => {
          fotos = undefined;
          paintShots();
        });
        shotRow.appendChild(drop);
      }
    };
    paintShots();
    const ta = h('textarea', 'notes-composer__text');
    ta.value = n.text;
    ta.rows = Math.max(2, n.text.split('\n').length);
    const actions = h('div', 'notes-composer__actions');
    const cancel = h('button', 'notes-btn', 'Cancelar');
    cancel.type = 'button';
    cancel.addEventListener('click', () => {
      this.editing = null;
      this.host.clearDrawings?.();
      this.render();
    });
    const save = h('button', 'notes-btn notes-btn--primary', 'Guardar');
    save.type = 'submit';
    actions.append(cancel, save);
    const pickRow = h('div', 'notes-composer__row');
    pickRow.append(time, catSel, colors);
    f.append(pickRow, shotRow, ta, actions);
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      const t = parseTime(time.value);
      this.editing = null;
      this.host.clearDrawings?.();
      // Si cambia el tiempo, la posición GPS de la nota se recalcula para el nuevo momento.
      const coords = t !== null && t !== n.time ? this.host.coordsAt?.(t) : undefined;
      this.store.update(n.id, {
        text: ta.value || n.text,
        color,
        categoria: category,
        fotos: fotos ?? {},
        dibujos: dibujos ?? [],
        ...(t !== null ? { time: t } : {}),
        ...(coords ? { coords } : {}),
      });
    });
    setTimeout(() => ta.focus());
    return f;
  }

  private renderSummary(): void {
    const notes = this.store.visible();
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
      li.append(h('span', 'notes-num', String(this.numberOf(n))), this.timeButton(n), sumText);
        ul.appendChild(li);
      }
      this.body.appendChild(ul);
    } else {
      this.body.appendChild(this.store.all().length ? this.emptyFilter() : this.empty());
    }

    const io = h('div', 'notes-io');
    if (this.store.getFilter()) io.appendChild(h('p', 'notes-io__hint', `Se exportan las ${notes.length} notas del filtro.`));
    const btn = (label: string, fn: () => void, disabled = false) => {
      const b = h('button', 'notes-btn', label);
      b.type = 'button';
      b.disabled = disabled;
      b.addEventListener('click', fn);
      io.appendChild(b);
    };
    const none = notes.length === 0;
    btn('Informe PDF', () => this.openReportDialog('pdf'), none);
    btn('Word', () => this.openReportDialog('docx'), none);
    btn('Excel', () => this.openReportDialog('xlsx'), none);
    btn('CSV', () => this.exportAs('csv'), none);
    btn('Google Earth (KML)', () => this.exportAs('kml'), none);
    btn('Copiar texto', () => void navigator.clipboard?.writeText(toMarkdown([...notes])), none);
    btn('.md', () => download(`${this.baseName()}.md`, toMarkdown([...notes]), 'text/markdown'), none);
    this.body.appendChild(io);
  }

  /** Descarga las notas como documento de Word (.docx). */
  exportWord(): void {
    const notes = this.store.visible();
    const details = this.host.exportDetails?.() ?? [];
    const filter = this.filterText();
    if (filter) details.push(`Filtro: ${filter} (${notes.length} de ${this.store.all().length} notas)`);
    details.push(`Exportado el ${new Date().toLocaleString('es')}`);
    download(`${this.baseName()}.docx`, notesToDocx(notes, {
      title: 'Notas del recorrido',
      details,
      noteDetail: this.host.noteDetail,
      noteDetailLabel: this.host.noteDetailLabel,
      numberOf: (n) => this.numberOf(n),
    }), '');
  }

  /** Nombre base de los archivos exportados: el del .json de notas, o el del recorrido. */
  private baseName(): string {
    const st = this.file?.getStatus();
    const base = st && st.kind !== 'none' ? st.name.replace(/\.json$/i, '') : `notas-${this.store.getKey()}`;
    return base.replace(/[\\/:*?"<>|]+/g, '-');
  }

  /** Número de la nota: su posición en todas las notas (no cambia al filtrar). */
  numberOf(n: Note): number {
    return this.store.all().indexOf(n) + 1;
  }

  private exportContext(): ExportContext {
    return {
      numberOf: (n) => this.numberOf(n),
      pk: this.host.noteDetail,
      routeLines: this.host.routeLines?.(),
      title: this.baseName(),
    };
  }

  /** Exporta las notas visibles (filtro) a Excel, CSV o Google Earth. */
  exportAs(kind: 'xlsx' | 'csv' | 'kml'): void {
    const notes = this.store.visible();
    const ctx = this.exportContext();
    const base = this.baseName();
    if (kind === 'csv') download(`${base}.csv`, notesToCsv(notes, ctx), 'text/csv;charset=utf-8');
    else if (kind === 'xlsx') download(`${base}.xlsx`, notesToXlsx(notes, ctx), '');
    else {
      if (!notes.some((n) => n.coords)) {
        alert('Las notas no tienen coordenadas: carga la ruta .gpx del recorrido para ubicarlas.');
        return;
      }
      const { data, ext } = notesToKml(notes, ctx, true);
      download(`${base}.${ext}`, data, '');
    }
  }

  private filterText(): string {
    const f = this.store.getFilter();
    if (!f) return '';
    return [...f].map((id) => categoryById(id)?.name ?? 'Sin categoría').join(', ');
  }

  /** Pide título, proyecto y autor y genera el informe PDF. */
  openReportDialog(kind: 'pdf' | 'docx' | 'xlsx' = 'pdf'): void {
    let saved: Partial<ReportMeta> = {};
    try {
      saved = JSON.parse(localStorage.getItem(REPORT_KEY) ?? '{}');
    } catch {
      /* nada guardado */
    }
    const dlg = h('dialog', 'notes-dialog');
    const form = h('form');
    form.method = 'dialog';
    const label = { pdf: 'Informe PDF', docx: 'Informe en Word', xlsx: 'Informe en Excel' }[kind];
    form.appendChild(h('h3', '', label));
    const field = (label: string, value: string, placeholder = '') => {
      const l = h('label', 'notes-dialog__field', label);
      const i = h('input');
      i.value = value;
      i.placeholder = placeholder;
      l.appendChild(i);
      form.appendChild(l);
      return i;
    };
    const titulo = field('Título', saved.titulo || this.baseName(), 'p. ej. Inspección CA-5, tramo norte');
    const proyecto = field('Proyecto / tramo', saved.proyecto ?? '', 'opcional');
    const autor = field('Elaborado por', saved.autor ?? '', 'opcional');
    const satL = h('label', 'notes-dialog__check');
    const sat = h('input');
    sat.type = 'checkbox';
    sat.checked = saved.satelite !== false;
    satL.append(sat, document.createTextNode(' Fondo satelital en el plano (necesita internet)'));
    form.appendChild(satL);
    const n = this.store.visible().length;
    const parts = kind === 'xlsx' ? 'Hojas de portada, plano de la ruta, tabla de notas y fichas con capturas' : 'Portada, plano de la ruta, índice y una ficha por nota';
    form.appendChild(h('p', 'notes-dialog__hint', `${parts} (${n} nota${n === 1 ? '' : 's'}${this.store.getFilter() ? ', según el filtro' : ''}).`));
    const status = h('p', 'notes-dialog__status');
    form.appendChild(status);
    const actions = h('div', 'notes-composer__actions');
    const cancel = h('button', 'notes-btn', 'Cancelar');
    cancel.type = 'button';
    cancel.addEventListener('click', () => dlg.close());
    const go = h('button', 'notes-btn notes-btn--primary', { pdf: 'Crear PDF', docx: 'Crear Word', xlsx: 'Crear Excel' }[kind]);
    go.type = 'submit';
    actions.append(cancel, go);
    form.appendChild(actions);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const meta: ReportMeta = { titulo: titulo.value.trim(), proyecto: proyecto.value.trim(), autor: autor.value.trim(), satelite: sat.checked };
      try {
        localStorage.setItem(REPORT_KEY, JSON.stringify(meta));
      } catch {
        /* sin almacenamiento */
      }
      go.disabled = true;
      status.textContent = 'Preparando el informe…';
      try {
        const notes = this.store.visible();
        const ctx = this.exportContext();
        const full = { ...meta, archivos: this.host.reportFiles?.() ?? this.host.exportDetails?.() ?? [], filtro: this.filterText() || undefined };
        if (kind === 'pdf') {
          const bytes = await buildReport(notes, ctx, full);
          download(`${this.baseName()}.pdf`, new Blob([bytes as BlobPart], { type: 'application/pdf' }), '');
        } else {
          const plan = await renderPlan({ ...(ctx.routeLines ?? {}), notes, numberOf: ctx.numberOf }, 1545, 1800, meta.satelite !== false);
          const report = { ...full, plan };
          if (kind === 'docx') {
            download(`${this.baseName()}.docx`, notesToDocx(notes, {
              noteDetail: this.host.noteDetail,
              noteDetailLabel: this.host.noteDetailLabel,
              numberOf: ctx.numberOf,
              report,
            }), '');
          } else download(`${this.baseName()}.xlsx`, notesToXlsx(notes, ctx, report), '');
        }
        dlg.close();
      } catch (err) {
        status.textContent = `No se pudo crear el informe: ${(err as Error).message}`;
        go.disabled = false;
      }
    });
    dlg.appendChild(form);
    dlg.addEventListener('close', () => dlg.remove());
    document.body.appendChild(dlg);
    if (typeof dlg.showModal === 'function') dlg.showModal();
    else dlg.setAttribute('open', '');
    titulo.select();
  }

  /** Conteo por tipo, que sirve también de filtro (clic para ver solo ese tipo); aparece si hay más de un tipo. */
  private renderFilter(): void {
    const all = this.store.all();
    const counts = countByCategory(all);
    const f = this.store.getFilter();
    this.filterBar.replaceChildren();
    this.filterBar.hidden = counts.length < 2 && !f;
    if (this.filterBar.hidden) return;
    const chip = (label: string, on: boolean, fn: () => void, color?: string, count?: number) => {
      const b = h('button', 'notes-chip');
      b.type = 'button';
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', String(on));
      if (color) {
        b.style.setProperty('--note-color', color);
        b.appendChild(h('span', 'notes-count__dot'));
      }
      b.appendChild(document.createTextNode(label));
      if (count !== undefined) b.appendChild(h('small', '', ` ${count}`));
      b.addEventListener('click', fn);
      this.filterBar.appendChild(b);
    };
    chip('Todas', !f, () => this.store.setFilter(null), undefined, all.length);
    for (const c of counts) {
      chip(c.name, !!f?.has(c.id), () => {
        const next = new Set(f ?? []);
        if (next.has(c.id)) next.delete(c.id);
        else next.add(c.id);
        this.store.setFilter(next);
      }, c.color, c.count);
    }
  }

  private emptyFilter(): HTMLElement {
    const p = h('p', 'notes-empty', 'Ninguna nota de este tipo. ');
    const b = h('button', 'notes-btn notes-btn--small', 'Ver todas');
    b.type = 'button';
    b.addEventListener('click', () => this.store.setFilter(null));
    p.appendChild(b);
    return p;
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
    actions.appendChild(this.exportMenu());
    bar.append(label, actions);
    if (warning) {
      const w = h('div', 'notes-file__warning', `⚠ ${warning}`);
      w.setAttribute('role', 'alert');
      bar.appendChild(w);
    }
  }

  /** Botón «Exportar ▾» con Word, PDF, Excel, CSV y Google Earth. */
  private exportMenu(): HTMLElement {
    const wrap = h('span', 'notes-menu');
    const b = h('button', 'notes-btn', 'Exportar ▾');
    b.type = 'button';
    b.title = 'Exportar las notas (las del filtro, si hay uno)';
    b.disabled = this.store.visible().length === 0;
    b.setAttribute('aria-haspopup', 'menu');
    const menu = h('div', 'notes-menu__list');
    menu.setAttribute('role', 'menu');
    menu.hidden = true;
    const close = () => {
      menu.hidden = true;
      document.removeEventListener('pointerdown', outside, true);
    };
    const outside = (e: Event) => {
      if (!wrap.contains(e.target as Node)) close();
    };
    const item = (label: string, hint: string, fn: () => void) => {
      const it = h('button', 'notes-menu__item');
      it.type = 'button';
      it.setAttribute('role', 'menuitem');
      it.append(h('span', '', label), h('small', '', hint));
      it.addEventListener('click', () => {
        close();
        fn();
      });
      menu.appendChild(it);
    };
    item('Informe PDF', 'portada, plano y fichas', () => this.openReportDialog('pdf'));
    item('Word (.docx)', 'informe editable: portada, plano y fichas', () => this.openReportDialog('docx'));
    item('Excel (.xlsx)', 'portada, plano, tabla y fichas', () => this.openReportDialog('xlsx'));
    item('CSV', 'para Civil 3D u hojas de cálculo', () => this.exportAs('csv'));
    item('Google Earth (.kmz)', 'puntos, ruta y capturas', () => this.exportAs('kml'));
    b.addEventListener('click', () => {
      menu.hidden = !menu.hidden;
      if (!menu.hidden) document.addEventListener('pointerdown', outside, true);
    });
    wrap.append(b, menu);
    return wrap;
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
