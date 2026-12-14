import './draw.css';
import { dirToUv, Projector, uvToDir, type V3 } from './geometry';
import { DRAW_COLORS, DRAW_WIDTHS, roundPt, type Shape, type ShapeKind } from './shapes';

/** Lo que la capa necesita del visor (Viewer360). */
export interface DrawViewer {
  readonly isFlat: boolean;
  readonly size: { w: number; h: number };
  getView(): { yaw: number; pitch: number; fov: number };
  videoRect(): { x: number; y: number; w: number; h: number };
  onRender(fn: () => void): () => void;
  wheel(e: WheelEvent): void;
}

/** Nota con dibujos, tal como la ve la capa. */
export interface DrawnNote {
  id: string;
  /** Tiempo del video principal. */
  time: number;
  dibujos?: Shape[];
}

export interface DrawLayerOptions {
  pane: HTMLElement;
  viewer: DrawViewer;
  /** Video principal: su currentTime decide qué dibujos se ven. */
  video: HTMLVideoElement;
  /** Notas visibles (filtro por tipo aplicado). */
  notes: () => readonly DrawnNote[];
  /** Pausa la reproducción al empezar a dibujar. */
  pause: () => void;
  /** Botón «✏️ Dibujar» del panel: crear una nota nueva con dibujo. */
  onDrawButton: () => void;
}

type Tool = ShapeKind | 'mover';

const TOOLS: { id: Tool; icon: string; name: string }[] = [
  { id: 'mover', icon: '✋', name: 'Mover la vista' },
  { id: 'flecha', icon: '➚', name: 'Flecha' },
  { id: 'rect', icon: '▭', name: 'Rectángulo' },
  { id: 'elipse', icon: '◯', name: 'Círculo / elipse' },
  { id: 'trazo', icon: '✎', name: 'Trazo libre' },
  { id: 'polilinea', icon: '⌇', name: 'Polígono abierto (línea por vértices): clic en cada vértice, doble clic o Enter para terminar' },
  { id: 'poligono', icon: '⬠', name: 'Polígono cerrado: clic en cada vértice, clic en el primero, doble clic o Enter para cerrar' },
  { id: 'texto', icon: 'T', name: 'Texto' },
];
const COLOR_NAMES: Record<string, string> = {
  '#ff3b30': 'Rojo',
  '#ffcc00': 'Amarillo',
  '#34c759': 'Verde',
  '#39c5cf': 'Cian',
  '#ffffff': 'Blanco',
  '#111111': 'Negro',
};
const WIDTH_NAMES = ['Fino', 'Medio', 'Grueso'];
/** Alto de la letra (px de pantalla) según el grosor elegido. */
const FONT_PX: Record<number, number> = { 2: 16, 4: 22, 7: 32 };
const WINDOWS = [1, 2, 3, 5, 10];
const LS = 'visor360.draw:';

function readLS(k: string): string | null {
  try {
    return localStorage.getItem(LS + k);
  } catch {
    return null;
  }
}
function writeLS(k: string, v: string): void {
  try {
    localStorage.setItem(LS + k, v);
  } catch {
    /* sin almacenamiento */
  }
}

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}

type Pt = [number, number];

/** Pasa puntos del fotograma a la pantalla con la vista actual (360 o plano). */
interface Mapper {
  /** Tramos visibles entre puntos consecutivos (en 360, recortados a lo que queda delante). */
  segments(pts: Pt[], closed: boolean): [Pt, Pt][];
  /** Un punto, o null si queda detrás de la cámara. */
  point(p: Pt): Pt | null;
  /** Píxeles de pantalla por «alto de video». */
  unitPx: number;
  /** Punto de pantalla a punto del fotograma. */
  toUv(x: number, y: number): Pt;
}

function mapper(viewer: DrawViewer, w: number, h: number): Mapper {
  if (viewer.isFlat) {
    const r = viewer.videoRect();
    const point = (p: Pt): Pt => [r.x + p[0] * r.w, r.y + p[1] * r.h];
    return {
      segments(pts, closed) {
        const out: [Pt, Pt][] = [];
        const n = pts.length;
        for (let i = 0; i < (closed ? n : n - 1); i++) out.push([point(pts[i]), point(pts[(i + 1) % n])]);
        return out;
      },
      point,
      unitPx: r.h,
      toUv: (x, y) => [(x - r.x) / r.w, (y - r.y) / r.h],
    };
  }
  const v = viewer.getView();
  const pr = new Projector({ yaw: v.yaw, pitch: v.pitch, fov: v.fov, w, h });
  return {
    segments(pts, closed) {
      const dirs: V3[] = pts.map((p) => uvToDir(p[0], p[1]));
      const out: [Pt, Pt][] = [];
      const n = dirs.length;
      for (let i = 0; i < (closed ? n : n - 1); i++) {
        const s = pr.segment(dirs[i], dirs[(i + 1) % n]);
        if (s) out.push(s);
      }
      return out;
    },
    point(p) {
      const d = uvToDir(p[0], p[1]);
      return pr.depth(d) > 0.05 ? pr.toScreen(d) : null;
    },
    unitPx: pr.videoUnitPx(),
    toUv: (x, y) => dirToUv(pr.fromScreen(x, y)),
  };
}

/** Dibuja una forma (ya en coordenadas del fotograma) en un contexto 2D, en píxeles CSS del panel. */
function paintShape(ctx: CanvasRenderingContext2D, m: Mapper, s: Shape): void {
  ctx.strokeStyle = s.color;
  ctx.fillStyle = s.color;
  ctx.lineWidth = s.grosor;
  if (s.tipo === 'texto') {
    const p = m.point(s.pts[0]);
    if (!p || !s.texto) return;
    const px = Math.max(8, Math.min(200, (s.tam ?? 0.03) * m.unitPx));
    ctx.font = `700 ${px}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    ctx.textBaseline = 'middle';
    ctx.lineWidth = Math.max(2, px / 6);
    ctx.strokeStyle = s.color === '#111111' ? 'rgba(255,255,255,0.85)' : 'rgba(0,0,0,0.75)';
    ctx.strokeText(s.texto, p[0], p[1]);
    ctx.fillText(s.texto, p[0], p[1]);
    return;
  }
  const closed = s.tipo === 'rect' || s.tipo === 'elipse' || s.tipo === 'poligono';
  const segs = m.segments(s.pts, closed);
  if (!segs.length) return;
  ctx.beginPath();
  for (const [a, b] of segs) {
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
  }
  ctx.stroke();
  if (s.tipo === 'flecha') {
    // Punta en el extremo final, si se ve (no recortado).
    const end = m.point(s.pts[s.pts.length - 1]);
    const last = segs[segs.length - 1];
    if (!end || Math.hypot(last[1][0] - end[0], last[1][1] - end[1]) > 1) return;
    const [a, b] = last;
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const len = Math.max(12, s.grosor * 4);
    ctx.beginPath();
    ctx.moveTo(b[0], b[1]);
    ctx.lineTo(b[0] - len * Math.cos(ang - 0.45), b[1] - len * Math.sin(ang - 0.45));
    ctx.lineTo(b[0] - len * Math.cos(ang + 0.45), b[1] - len * Math.sin(ang + 0.45));
    ctx.closePath();
    ctx.fill();
  }
}

/**
 * Capa de dibujo sobre el visor principal.
 *
 * - Muestra en tiempo real los dibujos de las notas cerca de su momento (± unos segundos),
 *   anclados al video: en 360 siguen al girar la vista y en plano al zoom.
 * - `edit()` abre la barra de herramientas para dibujar (flecha, rectángulo, elipse, trazo
 *   libre y texto, con color y grosor) y devuelve las formas. Mientras la nota no se guarda,
 *   las formas quedan «pendientes» y se ven siempre, así la captura de la nota las incluye.
 * - `paint()` las dibuja sobre la captura del visor (quemadas en la foto de la nota).
 */
export class DrawLayer {
  readonly canvas = h('canvas', 'draw-layer');
  readonly buttons = h('div', 'draw-btns');
  private readonly bar = h('div', 'draw-bar');
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly showBtn: HTMLButtonElement;
  private readonly unsubRender: () => void;

  private tool: Tool = (readLS('tool') as Tool) || 'flecha';
  private color: string = readLS('color') || DRAW_COLORS[0];
  private width: number = Number(readLS('width')) || DRAW_WIDTHS[1];
  private show = readLS('show') !== '0';
  /** Segundos antes y después de cada nota en los que se ven sus dibujos. */
  private window = Number(readLS('window')) || 3;

  /** Formas que se están editando (barra abierta). */
  private editing: { shapes: Shape[]; prev: Shape[] | null; resolve: (s: Shape[] | null) => void } | null = null;
  /** Formas aún sin guardar en una nota: se ven siempre. */
  private pending: Shape[] | null = null;
  /** Nota cuyos dibujos guardados se ocultan (se están editando). */
  private hideId: string | undefined;
  /** Forma a medio dibujar, en píxeles de pantalla. */
  private drag: { pointer: number; kind: ShapeKind; pts: Pt[] } | null = null;
  /** Polígono por vértices en curso (pantalla), con la posición del puntero para el tramo de muestra. */
  private poly: { kind: 'polilinea' | 'poligono'; pts: Pt[]; hover?: Pt } | null = null;
  private textInput: HTMLInputElement | null = null;
  private dirty = true;
  private lastKey = '';

  constructor(private readonly opts: DrawLayerOptions) {
    this.ctx = this.canvas.getContext('2d');
    this.canvas.setAttribute('aria-hidden', 'true');
    opts.pane.appendChild(this.canvas);

    const drawBtn = h('button', 'draw-btn', '✏️ Dibujar');
    drawBtn.type = 'button';
    drawBtn.title = 'Dibujar sobre el video (D): flechas, círculos, rectángulos, trazo libre y texto. Se guarda en una nota.';
    drawBtn.addEventListener('click', () => {
      if (!this.editing) opts.onDrawButton();
    });
    this.showBtn = h('button', 'draw-btn draw-btn--eye');
    this.showBtn.type = 'button';
    this.showBtn.addEventListener('click', () => this.setShow(!this.show));
    this.buttons.append(drawBtn, this.showBtn);
    opts.pane.append(this.buttons, this.bar);
    this.bar.hidden = true;
    this.bar.setAttribute('role', 'toolbar');
    this.bar.setAttribute('aria-label', 'Herramientas de dibujo');
    this.paintShowBtn();

    this.bindInput();
    this.unsubRender = opts.viewer.onRender(() => this.frame());
    document.addEventListener('keydown', this.onKey);
  }

  get isEditing(): boolean {
    return !!this.editing;
  }

  /** Muestra u oculta los dibujos de las notas al reproducir. */
  setShow(on: boolean): void {
    this.show = on;
    writeLS('show', on ? '1' : '0');
    this.paintShowBtn();
    this.dirty = true;
  }

  /**
   * Abre la barra para dibujar. `initial`: formas de partida (las de la nota o las pendientes).
   * `hideId`: nota cuyos dibujos guardados no se pintan mientras tanto.
   * Devuelve las formas al pulsar «Listo» o null al cancelar.
   */
  edit(initial?: readonly Shape[], hideId?: string): Promise<Shape[] | null> {
    this.finish(null);
    this.opts.pause();
    this.hideId = hideId;
    const start = initial ? initial : this.pending ?? [];
    return new Promise((resolve) => {
      this.editing = { shapes: start.map((s) => ({ ...s, pts: s.pts.map((p) => [...p] as Pt) })), prev: this.pending, resolve };
      this.pending = null;
      this.opts.pane.classList.add('is-drawing');
      this.renderBar();
      this.bar.hidden = false;
      this.applyTool();
      this.dirty = true;
    });
  }

  /** Repinta (p. ej. al cambiar las notas). */
  refresh(): void {
    this.dirty = true;
  }

  /** Olvida las formas pendientes (la nota se guardó o se canceló). */
  clearPending(): void {
    if (this.editing) this.finish(null);
    this.pending = null;
    this.hideId = undefined;
    this.dirty = true;
  }

  /** Pinta lo que se ve ahora (dibujos de notas y pendientes) sobre una captura. */
  paint(ctx: CanvasRenderingContext2D, scale: number): void {
    const { w, h } = this.opts.viewer.size;
    if (!w || !h) return;
    ctx.save();
    ctx.scale(scale, scale);
    this.paintAll(ctx, w, h, false);
    ctx.restore();
  }

  destroy(): void {
    this.finish(null);
    this.unsubRender();
    document.removeEventListener('keydown', this.onKey);
    this.canvas.remove();
    this.buttons.remove();
    this.bar.remove();
  }

  // ---------------------------------------------------------------------------

  private finish(result: Shape[] | null): void {
    if (!this.editing) return;
    // «Listo» con un polígono a medias: se guarda tal cual (si tiene vértices suficientes).
    if (result) this.endPoly();
    const ed = this.editing;
    this.editing = null;
    this.drag = null;
    this.poly = null;
    this.textInput?.remove();
    this.textInput = null;
    this.bar.hidden = true;
    this.opts.pane.classList.remove('is-drawing');
    this.canvas.classList.remove('is-active');
    this.pending = result ? (result.length ? result : null) : ed.prev;
    if (!result && !ed.prev) this.hideId = undefined;
    this.dirty = true;
    ed.resolve(result);
  }

  private paintShowBtn(): void {
    this.showBtn.textContent = this.show ? '👁' : '👁‍🗨';
    this.showBtn.classList.toggle('is-off', !this.show);
    this.showBtn.title = this.show
      ? `Ocultar los dibujos de las notas (ahora se ven ±${this.window} s alrededor de cada nota)`
      : 'Mostrar los dibujos de las notas al reproducir';
    this.showBtn.setAttribute('aria-pressed', String(this.show));
    this.showBtn.setAttribute('aria-label', 'Mostrar dibujos de las notas');
  }

  /** Opacidad de los dibujos de una nota en el instante t (con un fundido de medio segundo). */
  private alphaFor(noteTime: number, t: number): number {
    const left = this.window - Math.abs(t - noteTime);
    return left <= 0 ? 0 : Math.min(1, left / 0.5);
  }

  private frame(): void {
    const { w, h } = this.opts.viewer.size;
    if (!this.ctx || !w || !h) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.round(w * dpr);
    const ch = Math.round(h * dpr);
    if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw;
      this.canvas.height = ch;
      this.dirty = true;
    }
    // Solo se repinta si algo cambió: vista, tiempo, notas o la forma en curso.
    const v = this.opts.viewer.getView();
    const r = this.opts.viewer.isFlat ? this.opts.viewer.videoRect() : null;
    const visible = this.visibleNotes();
    const key = `${v.yaw},${v.pitch},${v.fov},${r ? `${r.x},${r.y},${r.w}` : ''},${visible.map((n) => `${n.id}:${this.alphaFor(n.time, this.opts.video.currentTime).toFixed(2)}:${n.dibujos?.length}`).join(';')}`;
    if (!this.dirty && key === this.lastKey) return;
    this.lastKey = key;
    this.dirty = false;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.ctx.clearRect(0, 0, w, h);
    this.paintAll(this.ctx, w, h, true);
  }

  private visibleNotes(): readonly DrawnNote[] {
    if (!this.show) return [];
    const t = this.opts.video.currentTime;
    return this.opts.notes().filter((n) => n.dibujos?.length && n.id !== this.hideId && this.alphaFor(n.time, t) > 0);
  }

  private paintAll(ctx: CanvasRenderingContext2D, w: number, h: number, live: boolean): void {
    const m = mapper(this.opts.viewer, w, h);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = 3;
    const t = this.opts.video.currentTime;
    for (const n of this.visibleNotes()) {
      ctx.globalAlpha = this.alphaFor(n.time, t);
      for (const s of n.dibujos!) paintShape(ctx, m, s);
    }
    ctx.globalAlpha = 1;
    for (const s of this.editing?.shapes ?? this.pending ?? []) paintShape(ctx, m, s);
    if (live && this.drag) this.paintDrag(ctx);
    if (live && this.poly) this.paintPoly(ctx);
    ctx.shadowBlur = 0;
  }

  /** Forma en curso, directamente en pantalla. */
  private paintDrag(ctx: CanvasRenderingContext2D): void {
    const d = this.drag!;
    const pts = this.dragOutline(d.kind, d.pts);
    if (pts.length < 2) return;
    ctx.strokeStyle = this.color;
    ctx.fillStyle = this.color;
    ctx.lineWidth = this.width;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (const p of pts.slice(1)) ctx.lineTo(p[0], p[1]);
    if (d.kind === 'rect' || d.kind === 'elipse') ctx.closePath();
    ctx.stroke();
  }

  /** Polígono en curso: tramos hechos, tramo hasta el puntero y vértices. */
  private paintPoly(ctx: CanvasRenderingContext2D): void {
    const { pts, hover, kind } = this.poly!;
    ctx.strokeStyle = this.color;
    ctx.fillStyle = this.color;
    ctx.lineWidth = this.width;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (const p of pts.slice(1)) ctx.lineTo(p[0], p[1]);
    ctx.stroke();
    if (hover) {
      ctx.save();
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      const last = pts[pts.length - 1];
      ctx.moveTo(last[0], last[1]);
      ctx.lineTo(hover[0], hover[1]);
      if (kind === 'poligono' && pts.length >= 2) ctx.lineTo(pts[0][0], pts[0][1]);
      ctx.stroke();
      ctx.restore();
    }
    for (const [i, p] of pts.entries()) {
      ctx.beginPath();
      // El primer vértice, más grande en el polígono cerrado: clic ahí lo cierra.
      ctx.arc(p[0], p[1], i === 0 && kind === 'poligono' ? 6 : 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /** Termina el polígono en curso y lo guarda si tiene vértices suficientes. */
  private endPoly(): void {
    const poly = this.poly;
    if (!poly) return;
    this.poly = null;
    this.dirty = true;
    // Sin vértices repetidos (el doble clic añade dos clics en el mismo sitio).
    const pts: Pt[] = [];
    for (const p of poly.pts) {
      const last = pts[pts.length - 1];
      if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) >= 4) pts.push(p);
    }
    if (pts.length < (poly.kind === 'poligono' ? 3 : 2)) return;
    this.commit({ tipo: poly.kind, color: this.color, grosor: this.width, pts });
  }

  /** Contorno en pantalla de la forma arrastrada. */
  private dragOutline(kind: ShapeKind, pts: Pt[]): Pt[] {
    const a = pts[0];
    const b = pts[pts.length - 1];
    if (kind === 'rect') return [a, [b[0], a[1]], b, [a[0], b[1]]];
    if (kind === 'elipse') {
      const cx = (a[0] + b[0]) / 2;
      const cy = (a[1] + b[1]) / 2;
      const rx = Math.abs(b[0] - a[0]) / 2;
      const ry = Math.abs(b[1] - a[1]) / 2;
      const out: Pt[] = [];
      for (let i = 0; i < 48; i++) {
        const t = (i / 48) * Math.PI * 2;
        out.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]);
      }
      return out;
    }
    if (kind === 'flecha') return [a, b];
    return pts;
  }

  private local(e: { clientX: number; clientY: number }): Pt {
    const r = this.canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  private bindInput(): void {
    const c = this.canvas;
    c.style.touchAction = 'none';
    c.addEventListener('pointerdown', (e) => {
      if (!this.editing || this.tool === 'mover' || this.drag) return;
      e.preventDefault();
      const p = this.local(e);
      if (this.tool === 'texto') {
        this.askText(p);
        return;
      }
      if (this.tool === 'polilinea' || this.tool === 'poligono') {
        const poly = this.poly;
        if (!poly || poly.kind !== this.tool) {
          this.endPoly();
          this.poly = { kind: this.tool, pts: [p], hover: p };
        } else if (poly.kind === 'poligono' && poly.pts.length >= 3 && Math.hypot(p[0] - poly.pts[0][0], p[1] - poly.pts[0][1]) < 10) {
          this.endPoly(); // clic en el primer vértice: cerrar
        } else poly.pts.push(p);
        this.dirty = true;
        return;
      }
      c.setPointerCapture(e.pointerId);
      this.drag = { pointer: e.pointerId, kind: this.tool, pts: [p] };
    });
    c.addEventListener('dblclick', (e) => {
      if (!this.poly) return;
      e.preventDefault();
      this.endPoly();
    });
    c.addEventListener('pointermove', (e) => {
      if (this.poly) {
        this.poly.hover = this.local(e);
        this.dirty = true;
      }
      const d = this.drag;
      if (!d || d.pointer !== e.pointerId) return;
      const p = this.local(e);
      if (d.kind === 'trazo') {
        const last = d.pts[d.pts.length - 1];
        if (Math.hypot(p[0] - last[0], p[1] - last[1]) >= 3) d.pts.push(p);
      } else d.pts[1] = p;
      this.dirty = true;
    });
    const end = (e: PointerEvent) => {
      const d = this.drag;
      if (!d || d.pointer !== e.pointerId) return;
      this.drag = null;
      this.dirty = true;
      if (e.type === 'pointercancel') return;
      const a = d.pts[0];
      const b = d.pts[d.pts.length - 1];
      // Ignorar clics sin arrastre.
      if (d.pts.length < 2 || Math.hypot(b[0] - a[0], b[1] - a[1]) < 4) return;
      this.commit({ tipo: d.kind, color: this.color, grosor: this.width, pts: this.dragOutline(d.kind, d.pts) });
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    // La rueda sigue haciendo zoom en el visor aunque la capa esté encima.
    c.addEventListener('wheel', (e) => this.opts.viewer.wheel(e), { passive: false });
  }

  /** Guarda una forma dibujada en pantalla, pasando sus puntos al fotograma del video. */
  private commit(screen: Omit<Shape, 'pts'> & { pts: Pt[] }): void {
    if (!this.editing) return;
    const { w, h } = this.opts.viewer.size;
    const m = mapper(this.opts.viewer, w, h);
    const s: Shape = { ...screen, pts: screen.pts.map((p) => roundPt(m.toUv(p[0], p[1]))) };
    if (s.tipo === 'texto') s.tam = Math.round(((FONT_PX[this.width] ?? 22) / m.unitPx) * 1e5) / 1e5;
    this.editing.shapes.push(s);
    this.dirty = true;
    this.renderBar();
  }

  private askText(p: Pt): void {
    this.textInput?.remove();
    const input = h('input', 'draw-text');
    input.type = 'text';
    input.placeholder = 'Texto… (Enter)';
    input.maxLength = 120;
    input.style.left = `${p[0]}px`;
    input.style.top = `${p[1]}px`;
    input.style.color = this.color;
    input.style.fontSize = `${FONT_PX[this.width] ?? 22}px`;
    const done = (ok: boolean) => {
      if (this.textInput !== input) return;
      this.textInput = null;
      const text = input.value.trim();
      input.remove();
      if (ok && text) this.commit({ tipo: 'texto', color: this.color, grosor: this.width, pts: [p], texto: text });
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') done(true);
      else if (e.key === 'Escape') done(false);
    });
    input.addEventListener('blur', () => done(true));
    this.textInput = input;
    this.opts.pane.appendChild(input);
    input.focus();
    setTimeout(() => input.focus());
  }

  private applyTool(): void {
    this.canvas.classList.toggle('is-active', !!this.editing && this.tool !== 'mover');
    this.canvas.dataset.tool = this.tool;
  }

  private renderBar(): void {
    const ed = this.editing;
    if (!ed) return;
    const bar = this.bar;
    bar.replaceChildren();
    const group = (label: string) => {
      const g = h('div', 'draw-bar__group');
      g.setAttribute('role', 'group');
      g.setAttribute('aria-label', label);
      bar.appendChild(g);
      return g;
    };
    const btn = (g: HTMLElement, text: string, title: string, on: boolean, fn: () => void) => {
      const b = h('button', 'draw-tool', text);
      b.type = 'button';
      b.title = title;
      b.setAttribute('aria-label', title);
      b.setAttribute('aria-pressed', String(on));
      b.classList.toggle('is-on', on);
      b.addEventListener('click', fn);
      g.appendChild(b);
      return b;
    };
    const tools = group('Herramienta');
    for (const t of TOOLS) {
      btn(tools, t.icon, t.name, this.tool === t.id, () => {
        this.endPoly();
        this.tool = t.id;
        writeLS('tool', t.id);
        this.applyTool();
        this.renderBar();
      });
    }
    const colors = group('Color');
    for (const c of DRAW_COLORS) {
      const b = btn(colors, '', COLOR_NAMES[c] ?? c, this.color === c, () => {
        this.color = c;
        writeLS('color', c);
        this.renderBar();
      });
      b.classList.add('draw-swatch');
      b.style.setProperty('--swatch', c);
    }
    const widths = group('Grosor');
    DRAW_WIDTHS.forEach((wd, i) => {
      const b = btn(widths, '', `Grosor: ${WIDTH_NAMES[i]}`, this.width === wd, () => {
        this.width = wd;
        writeLS('width', String(wd));
        this.renderBar();
      });
      b.classList.add('draw-width');
      b.style.setProperty('--w', `${wd + 1}px`);
    });
    const edits = group('Edición');
    const undo = btn(edits, '↶', 'Deshacer (Ctrl+Z)', false, () => this.undo());
    undo.disabled = !ed.shapes.length;
    const clear = btn(edits, '🗑', 'Borrar todo el dibujo', false, () => {
      ed.shapes = [];
      this.dirty = true;
      this.renderBar();
    });
    clear.disabled = !ed.shapes.length;

    const win = h('select', 'draw-window');
    win.title = 'Durante cuántos segundos antes y después de la nota se ven sus dibujos al reproducir';
    win.setAttribute('aria-label', 'Tiempo visible de los dibujos');
    for (const s of WINDOWS) {
      const o = h('option', undefined, `Ver ±${s} s`);
      o.value = String(s);
      o.selected = s === this.window;
      win.appendChild(o);
    }
    win.addEventListener('change', () => {
      this.window = Number(win.value) || 3;
      writeLS('window', String(this.window));
      this.paintShowBtn();
      this.dirty = true;
    });
    group('Visibilidad').appendChild(win);

    const end = group('Terminar');
    const cancel = h('button', 'draw-action', 'Cancelar');
    cancel.type = 'button';
    cancel.title = 'Descartar los cambios del dibujo (Esc)';
    cancel.addEventListener('click', () => this.finish(null));
    const ok = h('button', 'draw-action draw-action--primary', `✓ Listo${ed.shapes.length ? ` (${ed.shapes.length})` : ''}`);
    ok.type = 'button';
    ok.title = 'Terminar el dibujo y guardarlo en la nota';
    ok.addEventListener('click', () => this.finish(this.editing?.shapes ?? null));
    end.append(cancel, ok);
  }

  private undo(): void {
    // Con un polígono a medias, deshacer quita su último vértice.
    if (this.poly) {
      this.poly.pts.pop();
      if (!this.poly.pts.length) this.poly = null;
      this.dirty = true;
      return;
    }
    if (!this.editing?.shapes.length) return;
    this.editing.shapes.pop();
    this.dirty = true;
    this.renderBar();
  }

  private onKey = (e: KeyboardEvent): void => {
    const t = e.target as HTMLElement | null;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (this.editing) {
      if (this.poly && (e.key === 'Enter' || e.key === 'Escape' || e.key === 'Backspace')) {
        e.preventDefault();
        if (e.key === 'Enter') this.endPoly();
        else if (e.key === 'Backspace') this.undo();
        else {
          this.poly = null; // Esc descarta el polígono a medias
          this.dirty = true;
        }
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        this.finish(null);
      } else if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) {
        e.preventDefault();
        this.undo();
      }
      return;
    }
    if ((e.key === 'd' || e.key === 'D') && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      this.opts.onDrawButton();
    }
  };
}
