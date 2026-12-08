import type { Viewer360 } from './Viewer360';
import {
  groundPoint,
  directionOf,
  pathLength,
  perimeter,
  polygonArea,
  rangeError,
  vecToDirection,
  unlevel,
  fmtM,
  fmtM2,
  type Direction,
  type GroundParams,
  type GroundPoint,
} from './ground';
import './measure.css';

type Mode = 'distancia' | 'area';

const STORE_KEY = 'visor360.medicion';
const DEFAULTS: Required<GroundParams> = { altura: 2, cabeceo: 0, alabeo: 0 };
/** Error angular típico al marcar un punto con el ratón sobre un video 360 (grados). */
const PICK_ERR_DEG = 0.3;

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}

function num(v: unknown, min: number, max: number): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : undefined;
}

export interface MeasureToolOptions {
  /** Panel del 360 (posición relativa); aquí van el botón, la barra y el lienzo. */
  pane: HTMLElement;
  viewer: Viewer360;
  /** Video 360: se pausa al medir y la medida se borra si cambia el fotograma. */
  media: HTMLMediaElement;
  /** Abre una nota nueva con este texto (y las capturas, que incluyen el dibujo). */
  addNote?: (text: string) => void;
  /** Avisa de que cambió la altura/inclinación (para guardarlas en el .json del recorrido). */
  onParamsChange?: () => void;
}

/**
 * Medir sobre la imagen 360: distancias y áreas sobre el pavimento, suponiendo suelo plano
 * y la cámara a una altura conocida. Es una medida aproximada (ver ground.ts).
 */
export class MeasureTool {
  readonly button: HTMLButtonElement;
  private readonly bar: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly resultEl: HTMLElement;
  private readonly msgEl: HTMLElement;
  private readonly inputs: Record<keyof GroundParams, HTMLInputElement>;
  private readonly modeBtns: Record<Mode, HTMLButtonElement>;
  private readonly noteBtn: HTMLButtonElement;
  private readonly calInput: HTMLInputElement;
  private params: Required<GroundParams>;
  private points: Direction[] = [];
  private mode: Mode = 'distancia';
  private active = false;
  private down: { x: number; y: number; id: number } | null = null;
  private frameTime = 0;
  private readonly offRender: () => void;

  constructor(private readonly opts: MeasureToolOptions) {
    this.params = { ...DEFAULTS, ...this.loadParams() };
    const { pane, viewer } = opts;

    this.canvas = h('canvas', 'measure-canvas');
    this.canvas.hidden = true;
    pane.appendChild(this.canvas);
    viewer.overlays.add(this.canvas);

    this.button = h('button', 'measure-toggle', 'Medir');
    this.button.type = 'button';
    this.button.title = 'Medir distancias y áreas sobre el pavimento (aproximado)';
    this.button.addEventListener('click', () => this.setActive(!this.active));
    pane.appendChild(this.button);

    this.bar = h('div', 'measure-bar');
    this.bar.hidden = true;
    // Que los clics en la barra no muevan la vista ni pongan puntos.
    this.bar.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.bar.addEventListener('wheel', (e) => e.stopPropagation());

    const modes = h('div', 'measure-modes');
    this.modeBtns = {
      distancia: h('button', 'measure-btn', 'Distancia'),
      area: h('button', 'measure-btn', 'Área'),
    };
    for (const [m, b] of Object.entries(this.modeBtns) as [Mode, HTMLButtonElement][]) {
      b.type = 'button';
      b.addEventListener('click', () => {
        this.mode = m;
        this.update();
      });
      modes.appendChild(b);
    }

    const field = (label: string, key: keyof GroundParams, step: number, min: number, max: number, unit: string, title: string) => {
      const l = h('label', 'measure-field');
      l.title = title;
      const i = h('input');
      i.type = 'number';
      i.step = String(step);
      i.min = String(min);
      i.max = String(max);
      i.value = String(this.params[key]);
      i.addEventListener('input', () => {
        const v = num(i.valueAsNumber, min, max);
        if (v === undefined) return;
        this.params = { ...this.params, [key]: v };
        this.saveParams();
        this.update();
      });
      l.append(document.createTextNode(label + ' '), i, document.createTextNode(' ' + unit));
      return { l, i };
    };
    const alt = field('Altura cámara', 'altura', 0.05, 0.3, 10, 'm', 'Altura de la lente sobre el pavimento');
    const cab = field('Cabeceo', 'cabeceo', 0.1, -15, 15, '°', 'Súbelo si el horizonte real queda por encima de la línea discontinua al mirar al frente');
    const ala = field('Alabeo', 'alabeo', 0.1, -15, 15, '°', 'Súbelo si el horizonte real queda por encima de la línea discontinua a la derecha');
    this.inputs = { altura: alt.i, cabeceo: cab.i, alabeo: ala.i };

    const level = h('details', 'measure-level');
    const sum = h('summary', undefined, 'Nivelar horizonte');
    const levelHelp = h(
      'p',
      'measure-help',
      'La línea discontinua es el horizonte que supone el cálculo. Ajusta cabeceo y alabeo hasta que coincida con el horizonte real (o con el punto de fuga de la vía).',
    );
    level.append(sum, cab.l, ala.l, levelHelp);

    const cal = h('div', 'measure-cal');
    cal.title = 'Mide algo de longitud conocida (ancho de carril, marca vial) y escribe su medida real: se corrige la altura de la cámara';
    this.calInput = h('input');
    this.calInput.type = 'number';
    this.calInput.step = '0.01';
    this.calInput.min = '0.05';
    this.calInput.placeholder = 'm';
    const calBtn = h('button', 'measure-btn', 'Calibrar');
    calBtn.type = 'button';
    calBtn.addEventListener('click', () => this.calibrate());
    cal.append(document.createTextNode('Medida real '), this.calInput, calBtn);

    this.resultEl = h('div', 'measure-result');
    this.msgEl = h('p', 'measure-help');

    const actions = h('div', 'measure-actions');
    const undo = h('button', 'measure-btn', 'Deshacer');
    undo.type = 'button';
    undo.addEventListener('click', () => {
      this.points.pop();
      this.update();
    });
    const clear = h('button', 'measure-btn', 'Borrar');
    clear.type = 'button';
    clear.addEventListener('click', () => this.clear());
    this.noteBtn = h('button', 'measure-btn measure-btn--primary', 'Añadir a nota');
    this.noteBtn.type = 'button';
    this.noteBtn.hidden = !opts.addNote;
    this.noteBtn.addEventListener('click', () => {
      const t = this.summaryText();
      if (t) opts.addNote?.(t);
    });
    actions.append(undo, clear, this.noteBtn);

    this.bar.append(modes, alt.l, level, this.resultEl, cal, actions, this.msgEl);
    pane.appendChild(this.bar);

    // Clic corto = punto; arrastrar sigue moviendo la vista.
    const el = viewer.renderer.domElement;
    el.addEventListener('pointerdown', (e) => {
      if (!this.active) return;
      this.down = e.isPrimary ? { x: e.clientX, y: e.clientY, id: e.pointerId } : null;
    });
    el.addEventListener('pointerup', (e) => {
      const d = this.down;
      this.down = null;
      if (!this.active || !d || d.id !== e.pointerId) return;
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) return;
      this.addPoint(viewer.pick(e.clientX, e.clientY));
    });

    // La medida es de un fotograma: si el video avanza o salta, deja de valer.
    opts.media.addEventListener('seeking', () => this.onFrameChange());
    opts.media.addEventListener('play', () => this.onFrameChange());

    document.addEventListener('keydown', (e) => {
      if (!this.active) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (e.key === 'Escape') this.setActive(false);
      else if ((e.key === 'z' || e.key === 'Z') && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        this.points.pop();
        this.update();
      }
    });

    this.offRender = viewer.onRender(() => this.draw());
    this.update();
  }

  get isActive(): boolean {
    return this.active;
  }

  setActive(on: boolean): void {
    this.active = on;
    this.button.classList.toggle('is-on', on);
    this.button.setAttribute('aria-pressed', String(on));
    this.bar.hidden = !on;
    this.canvas.hidden = !on;
    this.opts.pane.classList.toggle('is-measuring', on);
    if (on) {
      this.opts.media.pause();
      this.frameTime = this.opts.media.currentTime;
    } else this.points = [];
    this.update();
  }

  clear(): void {
    this.points = [];
    this.update();
  }

  /** Altura e inclinación actuales (para guardarlas en el .json del recorrido). */
  getParams(): Required<GroundParams> {
    return { ...this.params };
  }

  /** Recupera altura e inclinación (p. ej. del .json del recorrido). Ignora valores raros. */
  setParams(p: Partial<Record<keyof GroundParams, unknown>>, notify = false): void {
    const next = { ...this.params };
    const a = num(p.altura, 0.3, 10);
    const c = num(p.cabeceo, -15, 15);
    const b = num(p.alabeo, -15, 15);
    if (a !== undefined) next.altura = a;
    if (c !== undefined) next.cabeceo = c;
    if (b !== undefined) next.alabeo = b;
    this.params = next;
    for (const k of Object.keys(this.inputs) as (keyof GroundParams)[]) this.inputs[k].value = String(+next[k].toFixed(3));
    this.saveParams(notify);
    this.update();
  }

  /** Puntos de la medida actual sobre el suelo (null si alguno ya no corta el suelo). */
  groundPoints(): (GroundPoint | null)[] {
    return this.points.map((d) => groundPoint(d, this.params));
  }

  dispose(): void {
    this.offRender();
    this.opts.viewer.overlays.delete(this.canvas);
    this.canvas.remove();
    this.bar.remove();
    this.button.remove();
  }

  // ───────────── interno ─────────────

  private addPoint(d: Direction): void {
    if (!groundPoint(d, this.params)) {
      this.flash('Ese punto no está sobre el suelo o está demasiado lejos (más de 60 m). Marca puntos del pavimento.');
      return;
    }
    // Primer punto de una medida: se fija el fotograma.
    if (!this.points.length) this.frameTime = this.opts.media.currentTime;
    this.points.push(d);
    this.update();
  }

  private onFrameChange(): void {
    if (!this.active) return;
    const moved = Math.abs(this.opts.media.currentTime - this.frameTime) > 0.04 || !this.opts.media.paused;
    if (this.points.length && moved) {
      this.points = [];
      this.update();
      this.flash('El video cambió de fotograma: se borró la medida.');
    }
  }

  private flash(msg: string): void {
    this.msgEl.textContent = msg;
    this.msgEl.classList.add('is-warn');
    window.clearTimeout(this.flashTimer);
    this.flashTimer = window.setTimeout(() => this.update(), 4000);
  }
  private flashTimer = 0;

  private calibrate(): void {
    const real = this.calInput.valueAsNumber;
    const pts = this.groundPoints();
    if (!Number.isFinite(real) || real <= 0) {
      this.flash('Escribe la medida real en metros.');
      return;
    }
    if (pts.length < 2 || pts.some((p) => !p)) {
      this.flash('Primero mide (en Distancia) algo cuya longitud conozcas.');
      return;
    }
    const measured = pathLength(pts as GroundPoint[]);
    if (measured <= 0) return;
    // Todas las distancias sobre el suelo son proporcionales a la altura de la cámara.
    const altura = this.params.altura * (real / measured);
    if (altura < 0.3 || altura > 10) {
      this.flash(`Saldría una altura de ${altura.toFixed(2)} m, fuera de rango: revisa los puntos o la medida.`);
      return;
    }
    this.setParams({ altura: +altura.toFixed(3) }, true);
    this.calInput.value = '';
    this.flash(`Altura de cámara ajustada a ${fmtM(altura)}.`);
  }

  private loadParams(): Partial<GroundParams> {
    try {
      const raw = JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}') as Record<string, unknown>;
      const out: Partial<GroundParams> = {};
      const a = num(raw.altura, 0.3, 10);
      const c = num(raw.cabeceo, -15, 15);
      const b = num(raw.alabeo, -15, 15);
      if (a !== undefined) out.altura = a;
      if (c !== undefined) out.cabeceo = c;
      if (b !== undefined) out.alabeo = b;
      return out;
    } catch {
      return {};
    }
  }

  private saveParams(notify = true): void {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(this.params));
    } catch {
      /* sin almacenamiento */
    }
    if (notify) this.opts.onParamsChange?.();
  }

  /** Resultado de la medida actual, o null si no hay medida completa. */
  private result(): { text: string; err?: number } | null {
    const pts = this.groundPoints();
    if (pts.some((p) => !p)) return null;
    const g = pts as GroundPoint[];
    const maxErr = Math.max(0, ...g.map((p) => rangeError(Math.hypot(p.f, p.r), this.params.altura, PICK_ERR_DEG)));
    if (this.mode === 'distancia') {
      if (g.length < 2) return null;
      return { text: fmtM(pathLength(g)), err: maxErr };
    }
    if (g.length < 3) return null;
    return { text: `${fmtM2(polygonArea(g))} · perímetro ${fmtM(perimeter(g))}` };
  }

  /** Texto para la nota (sin emojis: el PDF usa una fuente básica). */
  private summaryText(): string | null {
    const pts = this.groundPoints();
    if (pts.some((p) => !p)) return null;
    const g = pts as GroundPoint[];
    const alt = `altura de cámara ${fmtM(this.params.altura)}`;
    if (this.mode === 'distancia' && g.length >= 2) {
      const segs = g.slice(1).map((p, i) => fmtM(Math.hypot(p.f - g[i].f, p.r - g[i].r)));
      const tramos = segs.length > 1 ? ` (tramos: ${segs.join(' + ')})` : '';
      return `Medición aprox. sobre el pavimento: distancia ${fmtM(pathLength(g))}${tramos}; ${alt}.`;
    }
    if (this.mode === 'area' && g.length >= 3) {
      return `Medición aprox. sobre el pavimento: área ${fmtM2(polygonArea(g))}, perímetro ${fmtM(perimeter(g))}; ${alt}.`;
    }
    return null;
  }

  private update(): void {
    for (const [m, b] of Object.entries(this.modeBtns) as [Mode, HTMLButtonElement][]) {
      b.classList.toggle('is-on', m === this.mode);
      b.setAttribute('aria-pressed', String(m === this.mode));
    }
    const r = this.result();
    this.resultEl.replaceChildren();
    if (r) {
      this.resultEl.appendChild(h('strong', undefined, r.text));
      if (r.err !== undefined) this.resultEl.appendChild(h('span', 'measure-err', ` ±${r.err.toFixed(2).replace('.', ',')} m`));
    } else {
      const need = this.mode === 'distancia' ? 2 : 3;
      const left = need - this.points.length;
      this.resultEl.textContent =
        left > 0 ? `Haz clic en ${left === need ? need : left} punto${left > 1 ? 's' : ''} del pavimento` : 'Algún punto ya no corta el suelo: ajusta o deshaz';
    }
    this.noteBtn.disabled = !this.summaryText();
    window.clearTimeout(this.flashTimer);
    this.msgEl.classList.remove('is-warn');
    this.msgEl.textContent = 'Aproximado: supone suelo plano y la altura de cámara indicada. El error crece con la distancia.';
  }

  // ───────────── dibujo ─────────────

  private draw(): void {
    if (!this.active) return;
    const c = this.canvas;
    const src = this.opts.viewer.renderer.domElement;
    const w = src.clientWidth;
    const hh = src.clientHeight;
    if (!w || !hh) return;
    if (c.width !== src.width || c.height !== src.height) {
      c.width = src.width;
      c.height = src.height;
    }
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(c.width / w, 0, 0, c.height / hh, 0, 0);
    ctx.clearRect(0, 0, w, hh);
    const v = this.opts.viewer;
    const proj = (d: Direction) => v.project(d.yaw, d.pitch);

    // Horizonte que supone el cálculo (con cabeceo y alabeo).
    const horizon: (Direction | null)[] = [];
    for (let yaw = -180; yaw <= 180; yaw += 2) {
      const a = (yaw * Math.PI) / 180;
      horizon.push(vecToDirection(unlevel([Math.cos(a), Math.sin(a), 0], this.params)));
    }
    ctx.setLineDash([8, 6]);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(120, 200, 255, 0.85)';
    this.polyline(ctx, horizon.map((d) => (d ? proj(d) : null)));
    ctx.setLineDash([]);

    const g = this.groundPoints();
    const closed = this.mode === 'area' && g.length >= 3;
    // Cada lado se dibuja sobre el suelo (en la imagen 360 una recta del suelo es una curva).
    const edge = (a: GroundPoint, b: GroundPoint) => {
      const out: ({ x: number; y: number } | null)[] = [];
      for (let i = 0; i <= 24; i++) {
        const t = i / 24;
        out.push(proj(directionOf({ f: a.f + (b.f - a.f) * t, r: a.r + (b.r - a.r) * t }, this.params)));
      }
      return out;
    };
    const valid = g.every(Boolean);
    if (valid && g.length >= 2) {
      const gp = g as GroundPoint[];
      const segs: [GroundPoint, GroundPoint][] = gp.slice(1).map((p, i) => [gp[i], p]);
      if (closed) segs.push([gp[gp.length - 1], gp[0]]);
      if (closed) {
        const outline = segs.flatMap(([a, b]) => edge(a, b));
        if (outline.every(Boolean)) {
          ctx.fillStyle = 'rgba(242, 183, 5, 0.22)';
          ctx.beginPath();
          outline.forEach((p, i) => (i ? ctx.lineTo(p!.x, p!.y) : ctx.moveTo(p!.x, p!.y)));
          ctx.closePath();
          ctx.fill();
        }
      }
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.6)';
      for (const [a, b] of segs) this.polyline(ctx, edge(a, b));
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#f2b705';
      for (const [a, b] of segs) this.polyline(ctx, edge(a, b));
      // Longitud de cada lado en su punto medio (en Área solo el área, para no tapar el bache).
      ctx.font = '600 12px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (this.mode === 'distancia') for (const [a, b] of segs) {
        const m = proj(directionOf({ f: (a.f + b.f) / 2, r: (a.r + b.r) / 2 }, this.params));
        if (m) this.label(ctx, fmtM(Math.hypot(b.f - a.f, b.r - a.r)), m.x, m.y - 12);
      }
      if (closed) {
        const cf = gp.reduce((s, p) => s + p.f, 0) / gp.length;
        const cr = gp.reduce((s, p) => s + p.r, 0) / gp.length;
        const m = proj(directionOf({ f: cf, r: cr }, this.params));
        if (m) this.label(ctx, fmtM2(polygonArea(gp)), m.x, m.y, '#f2b705', '#0d1117');
      }
    }
    for (const d of this.points) {
      const p = proj(d);
      if (!p) continue;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
      ctx.fillStyle = '#f2b705';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#0d1117';
      ctx.stroke();
    }
  }

  private polyline(ctx: CanvasRenderingContext2D, pts: ({ x: number; y: number } | null)[]): void {
    ctx.beginPath();
    let pen = false;
    let prev: { x: number; y: number } | null = null;
    for (const p of pts) {
      // Corta la línea si un tramo queda detrás o salta de lado a lado de la pantalla.
      if (!p || (prev && Math.hypot(p.x - prev.x, p.y - prev.y) > 2000)) {
        pen = false;
        prev = p;
        if (!p) continue;
      }
      if (pen) ctx.lineTo(p.x, p.y);
      else ctx.moveTo(p.x, p.y);
      pen = true;
      prev = p;
    }
    ctx.stroke();
  }

  private label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, bg = 'rgba(13, 17, 23, 0.85)', fg = '#f2b705'): void {
    const w = ctx.measureText(text).width + 10;
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.roundRect(x - w / 2, y - 9, w, 18, 4);
    ctx.fill();
    ctx.fillStyle = fg;
    ctx.fillText(text, x, y + 0.5);
  }
}
