import './source-panel.css';
import {
  checkVideoUrl,
  clampOffset,
  conversionHint,
  describeMediaError,
  isVideoFile,
  resolutionWarning,
  VIDEO_ACCEPT,
  formatOffset,
  parseOffset,
  readShareParams,
  buildShareSearch,
} from './sources';

/** Lo que el panel necesita del controlador de sincronización (src/sync). */
export interface OffsetTarget {
  setOffset(seconds: number): void;
  getOffset?(): number;
}

export interface SourcePanelOptions {
  /** Donde se monta el panel. */
  container: HTMLElement;
  /** Video que alimenta la VideoTexture del visor 360. */
  video360: HTMLVideoElement;
  /** Video convencional. */
  videoFlat: HTMLVideoElement;
  /** Controlador de sincronización; si falta se usa window.visor?.sync. */
  sync?: OffsetTarget;
  /** Leer ?v360=…&video=…&offset=… al arrancar. Por defecto true. */
  readUrlParams?: boolean;
  /** Al pulsar «Quitar video» del convencional (la app oculta su panel). */
  onRemoveFlat?: () => void;
  /** Tamaño máximo de textura de la GPU, para avisar si el video principal no cabe. */
  maxTextureSize?: number;
}

type SlotKind = '360' | 'flat';

interface Slot {
  kind: SlotKind;
  video: HTMLVideoElement;
  objectUrl: string | null;
  remoteUrl: string | null;
  /** Aviso de la validación de la URL, para repetirlo si falla la carga. */
  warning?: string;
  status: HTMLElement;
  urlInput: HTMLInputElement;
  fileInput: HTMLInputElement;
  root: HTMLElement;
}

/** Controlador de sincronía publicado en window.visor.sync por src/sync, si existe. */
function globalSync(): OffsetTarget | undefined {
  const visor = (window as unknown as { visor?: { sync?: OffsetTarget } }).visor;
  return visor?.sync;
}

const LABELS: Record<SlotKind, string> = {
  '360': 'Video principal (360° o normal)',
  flat: 'Video convencional',
};

/**
 * Panel para elegir los dos videos (archivo local o URL) y ajustar el
 * desfase inicial entre ellos.
 *
 * Convención del desfase (compartida con src/sync):
 *   convencional.currentTime = video360.currentTime + offset
 * Un offset positivo significa que el convencional empezó a grabar antes.
 */
export class SourcePanel {
  private readonly slots: Record<SlotKind, Slot>;
  private offset = 0;
  private readonly offsetInput: HTMLInputElement;
  private readonly offsetSlider: HTMLInputElement;
  private readonly offsetLabel: HTMLElement;
  private readonly summaryOffset: HTMLElement;
  private readonly root: HTMLDetailsElement;

  constructor(private readonly opts: SourcePanelOptions) {
    // Desplegable: el panel vive en la cabecera y solo ocupa sitio al abrirlo.
    this.root = el('details', 'vs-wrap');
    const summary = el('summary', 'vs-summary');
    summary.textContent = 'Cargar videos';
    this.summaryOffset = el('span', 'vs-summary-offset');
    summary.append(' ', this.summaryOffset);
    const panel = el('section', 'vs-panel');
    panel.setAttribute('aria-label', 'Cargar videos');
    this.root.append(summary, panel);

    this.slots = {
      '360': this.buildSlot('360', opts.video360),
      flat: this.buildSlot('flat', opts.videoFlat),
    };

    const offsetBox = el('div', 'vs-offset');
    const title = el('div', 'vs-offset-title');
    title.textContent = 'Desfase inicial';
    this.offsetLabel = el('span', 'vs-offset-value');
    title.append(' ', this.offsetLabel);

    this.offsetSlider = document.createElement('input');
    this.offsetSlider.type = 'range';
    this.offsetSlider.min = '-30';
    this.offsetSlider.max = '30';
    this.offsetSlider.step = '0.01';
    this.offsetSlider.className = 'vs-offset-slider';
    this.offsetSlider.setAttribute('aria-label', 'Desfase en segundos');
    this.offsetSlider.addEventListener('input', () => this.setOffset(Number(this.offsetSlider.value)));

    this.offsetInput = document.createElement('input');
    this.offsetInput.type = 'text';
    this.offsetInput.inputMode = 'decimal';
    this.offsetInput.className = 'vs-offset-input';
    this.offsetInput.placeholder = '0.000 o 1:02.5';
    this.offsetInput.setAttribute('aria-label', 'Desfase en segundos (admite mm:ss)');
    this.offsetInput.addEventListener('change', () => {
      const parsed = parseOffset(this.offsetInput.value);
      if (parsed === null) {
        this.offsetInput.classList.add('vs-invalid');
        return;
      }
      this.offsetInput.classList.remove('vs-invalid');
      this.setOffset(parsed);
    });

    const nudges = el('div', 'vs-nudges');
    for (const step of [-1, -0.1, -1 / 30, 1 / 30, 0.1, 1]) {
      const b = button(
        Math.abs(step) < 0.05 ? (step < 0 ? '−1 fotograma' : '+1 fotograma') : `${step > 0 ? '+' : '−'}${Math.abs(step)} s`,
        () => this.setOffset(this.offset + step),
      );
      b.title = 'Mover el video convencional respecto al 360';
      nudges.append(b);
    }

    const fromNow = button('Usar posición actual', () => {
      // Pausa ambos en un mismo instante (p. ej. una palmada) y pulsa aquí.
      this.setOffset(opts.videoFlat.currentTime - opts.video360.currentTime);
    });
    fromNow.title =
      'Pon cada video en el mismo instante (por ejemplo una palmada) y pulsa: el desfase será convencional − 360.';
    const reset = button('Poner a 0', () => this.setOffset(0));
    const share = button('Copiar enlace', () => void this.copyShareLink(share));
    share.title = 'Enlace con las URLs y el desfase (los archivos locales no se pueden compartir)';

    const help = el('p', 'vs-help');
    help.textContent =
      'Positivo: el convencional empezó a grabar antes que el 360. Negativo: empezó después.';

    const actions = el('div', 'vs-nudges');
    actions.append(fromNow, reset, share);

    offsetBox.append(title, this.offsetSlider, this.offsetInput, nudges, actions, help);

    const slotsRow = el('div', 'vs-slots');
    slotsRow.append(this.slots['360'].root, this.slots.flat.root);
    panel.append(slotsRow, offsetBox);
    opts.container.append(this.root);

    // Leer los parámetros antes de que renderOffset reescriba la barra de direcciones.
    const params = opts.readUrlParams !== false ? readShareParams(window.location.search) : {};
    const initial = opts.sync?.getOffset?.() ?? globalSync()?.getOffset?.() ?? 0;
    this.renderOffset(clampOffset(initial));

    if (params.url360) this.loadUrl('360', params.url360);
    if (params.urlFlat) this.loadUrl('flat', params.urlFlat);
    if (params.offset !== undefined) this.setOffset(params.offset);
  }

  /** Abre o cierra el desplegable. */
  setOpen(open: boolean): void {
    this.root.open = open;
  }

  getOffset(): number {
    return this.offset;
  }

  /** Fija el desfase, lo muestra y lo comunica al controlador de sincronía. */
  setOffset(seconds: number): void {
    const value = clampOffset(seconds);
    this.renderOffset(value);
    const target = this.opts.sync ?? globalSync();
    target?.setOffset(value);
    window.dispatchEvent(new CustomEvent('visor:offset', { detail: { seconds: value } }));
  }

  /** Carga un archivo local en uno de los dos videos. */
  loadFile(kind: SlotKind, file: File): void {
    const slot = this.slots[kind];
    if (!isVideoFile(file)) {
      this.setStatus(slot, `“${file.name}” no es un archivo de video.`, 'error');
      return;
    }
    this.releaseObjectUrl(slot);
    slot.objectUrl = URL.createObjectURL(file);
    slot.remoteUrl = null;
    slot.urlInput.value = '';
    // Los blob: son del mismo origen; no hace falta CORS.
    slot.video.removeAttribute('crossorigin');
    // Otros módulos (notas) identifican el video por su nombre; un blob: no lo tiene.
    slot.video.dataset.name = file.name;
    this.assign(slot, slot.objectUrl, file.name, false);
  }

  /** Carga una URL en uno de los dos videos. */
  loadUrl(kind: SlotKind, input: string): void {
    const slot = this.slots[kind];
    const check = checkVideoUrl(input);
    if (!check.ok) {
      this.setStatus(slot, check.error, 'error');
      return;
    }
    this.releaseObjectUrl(slot);
    slot.remoteUrl = check.url;
    slot.urlInput.value = check.url;
    delete slot.video.dataset.name;
    // El 360 se dibuja en WebGL: el navegador exige CORS para usarlo como textura.
    if (kind === '360') slot.video.crossOrigin = 'anonymous';
    else slot.video.removeAttribute('crossorigin');
    this.assign(slot, check.url, shortName(check.url), true, check.warning);
  }

  /** Quita el video de una casilla (p. ej. recorrido sin video convencional). */
  clear(kind: SlotKind): void {
    const slot = this.slots[kind];
    this.releaseObjectUrl(slot);
    slot.remoteUrl = null;
    slot.urlInput.value = '';
    delete slot.video.dataset.name;
    delete slot.status.dataset.name;
    slot.video.pause();
    slot.video.removeAttribute('src');
    slot.video.load();
    this.setStatus(slot, 'Sin video', 'ok');
    this.updateAddressBar();
  }

  destroy(): void {
    for (const slot of Object.values(this.slots)) this.releaseObjectUrl(slot);
    this.root.remove();
  }

  // --- internos ---

  private buildSlot(kind: SlotKind, video: HTMLVideoElement): Slot {
    const root = el('div', 'vs-slot');
    root.dataset.kind = kind;
    const title = el('div', 'vs-slot-title');
    title.textContent = LABELS[kind];

    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = VIDEO_ACCEPT;
    fileInput.hidden = true;
    const pick = button('Abrir archivo…', () => fileInput.click());

    const form = document.createElement('form');
    form.className = 'vs-url';
    const urlInput = document.createElement('input');
    urlInput.type = 'url';
    urlInput.placeholder = 'https://…/video.mp4';
    urlInput.setAttribute('aria-label', `URL del ${LABELS[kind].toLowerCase()}`);
    const go = document.createElement('button');
    go.type = 'submit';
    go.textContent = 'Cargar URL';
    form.append(urlInput, go);

    const status = el('div', 'vs-status');
    status.setAttribute('role', 'status');
    status.textContent = 'Suelta un archivo aquí, ábrelo o pega una URL.';

    root.append(title, pick, fileInput, form, status);
    if (kind === 'flat') {
      const removeBtn = button('Quitar video', () => {
        this.clear('flat');
        this.opts.onRemoveFlat?.();
      });
      removeBtn.classList.add('vs-remove');
      removeBtn.title = 'Quitar el video convencional: la columna derecha queda para las notas y el mapa';
      pick.after(removeBtn);
      const sync = () => (removeBtn.disabled = !video.getAttribute('src'));
      video.addEventListener('loadstart', sync);
      video.addEventListener('emptied', sync);
      sync();
    }

    const slot: Slot = { kind, video, objectUrl: null, remoteUrl: null, status, urlInput, fileInput, root };

    fileInput.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      if (file) this.loadFile(kind, file);
      fileInput.value = '';
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      this.loadUrl(kind, urlInput.value);
    });

    root.addEventListener('dragover', (e) => {
      e.preventDefault();
      root.classList.add('vs-drop');
    });
    root.addEventListener('dragleave', () => root.classList.remove('vs-drop'));
    root.addEventListener('drop', (e) => {
      e.preventDefault();
      root.classList.remove('vs-drop');
      const file = e.dataTransfer?.files?.[0];
      if (file) {
        this.loadFile(kind, file);
        return;
      }
      const text = e.dataTransfer?.getData('text/uri-list') || e.dataTransfer?.getData('text/plain');
      if (text) this.loadUrl(kind, text.split('\n')[0]);
    });

    video.addEventListener('loadedmetadata', () => {
      if (!slot.objectUrl && !slot.remoteUrl) return;
      const name = slot.remoteUrl ? shortName(slot.remoteUrl) : slot.status.dataset.name ?? '';
      const dims = video.videoWidth ? ` · ${video.videoWidth}×${video.videoHeight}` : '';
      if (!video.videoWidth) {
        // Se abre (y quizá suena) pero no hay imagen: el códec de video no es compatible.
        this.setStatus(slot, `${name}: el navegador no puede decodificar la imagen de este video. ${conversionHint(name)}`, 'error');
        return;
      }
      const warn = resolutionWarning(video.videoWidth, video.videoHeight, kind === '360' ? this.opts.maxTextureSize : undefined, kind === '360');
      this.setStatus(slot, `${name} · ${formatDuration(video.duration)}${dims}${warn ? ` · ${warn}` : ''}`, warn ? 'warn' : 'ok');
    });
    video.addEventListener('error', () => {
      if (!slot.objectUrl && !slot.remoteUrl) return;
      this.setStatus(
        slot,
        slot.warning ?? describeMediaError(video.error?.code, !!slot.remoteUrl, kind === '360', slot.status.dataset.name),
        'error',
      );
    });

    return slot;
  }

  private assign(slot: Slot, src: string, name: string, isUrl: boolean, warning?: string): void {
    slot.status.dataset.name = name;
    slot.warning = warning;
    this.setStatus(slot, warning ? `Cargando ${name}… ${warning}` : `Cargando ${name}…`, warning ? 'warn' : 'loading');
    slot.video.pause();
    slot.video.src = src;
    slot.video.load();
    if (isUrl) this.updateAddressBar();
  }

  private setStatus(slot: Slot, text: string, state: 'ok' | 'error' | 'warn' | 'loading'): void {
    slot.status.textContent = text;
    slot.status.dataset.state = state;
  }

  private releaseObjectUrl(slot: Slot): void {
    if (slot.objectUrl) {
      URL.revokeObjectURL(slot.objectUrl);
      slot.objectUrl = null;
    }
  }

  private renderOffset(value: number): void {
    this.offset = value;
    this.offsetLabel.textContent = formatOffset(value);
    this.summaryOffset.textContent = value ? `· desfase ${formatOffset(value)}` : '';
    this.offsetInput.value = value.toFixed(3);
    this.offsetInput.classList.remove('vs-invalid');
    const min = Number(this.offsetSlider.min);
    const max = Number(this.offsetSlider.max);
    if (value < min || value > max) {
      // Amplía el deslizador si el desfase escrito se sale del rango.
      const span = Math.ceil(Math.abs(value) / 30) * 30;
      this.offsetSlider.min = String(-span);
      this.offsetSlider.max = String(span);
    }
    this.offsetSlider.value = String(value);
    this.updateAddressBar();
  }

  private shareSearch(): string {
    return buildShareSearch({
      url360: this.slots?.['360']?.remoteUrl ?? undefined,
      urlFlat: this.slots?.flat?.remoteUrl ?? undefined,
      offset: this.offset,
    });
  }

  /** Mantiene la barra de direcciones al día sin recargar (solo URLs remotas). */
  private updateAddressBar(): void {
    if (!this.slots || this.opts.readUrlParams === false) return;
    const url = window.location.pathname + this.shareSearch() + window.location.hash;
    window.history.replaceState(null, '', url);
  }

  private async copyShareLink(btn: HTMLButtonElement): Promise<void> {
    const link = window.location.origin + window.location.pathname + this.shareSearch();
    const original = btn.textContent;
    try {
      await navigator.clipboard.writeText(link);
      btn.textContent = 'Enlace copiado';
    } catch {
      btn.textContent = 'No se pudo copiar';
    }
    setTimeout(() => (btn.textContent = original), 1500);
  }
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  return node;
}

function button(text: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = text;
  b.addEventListener('click', onClick);
  return b;
}

function shortName(url: string): string {
  try {
    const u = new URL(url);
    const last = u.pathname.split('/').filter(Boolean).pop();
    return decodeURIComponent(last ?? u.hostname);
  } catch {
    return url;
  }
}

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds)) return 'duración desconocida';
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}
