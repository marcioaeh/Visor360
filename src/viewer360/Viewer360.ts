import * as THREE from 'three';

export interface ViewState {
  /** Grados a izquierda/derecha, en [-180, 180). 0 mira al centro del video equirectangular. */
  yaw: number;
  /** Grados arriba (+) / abajo (-), en [-85, 85]. */
  pitch: number;
  /** Campo de visión vertical en grados. */
  fov: number;
}

/** Cómo se muestra el video: '360' (equirectangular, se mira alrededor) o 'flat' (plano, normal). */
export type ViewMode = '360' | 'flat';

/** Un video es 360 (equirectangular) si su proporción es 2:1 (con un pequeño margen). */
export function looksEquirectangular(width: number, height: number): boolean {
  if (!width || !height) return true;
  return Math.abs(width / height - 2) < 0.04;
}

export interface Viewer360Options {
  /** Campo de visión inicial en grados. */
  fov?: number;
  minFov?: number;
  maxFov?: number;
  /** Grados que gira la cámara por cada píxel arrastrado (antes de ajustar por zoom). */
  dragSpeed?: number;
  /** Se llama cuando cambia el modo (360 o plano). */
  onModeChange?: (mode: ViewMode, manual: boolean) => void;
}

/**
 * Visor 360: proyecta un video equirectangular en el interior de una esfera
 * y deja mirar alrededor arrastrando con ratón o dedo. Zoom con rueda o pellizco.
 *
 * El elemento <video> se reutiliza siempre: si cambia su `src`, la textura
 * se actualiza sola.
 *
 * También muestra videos normales (planos): con cada video nuevo detecta el modo
 * por su proporción (2:1 = 360) y `setMode` lo fija a mano. En modo plano el video
 * se ve entero (con bandas si hace falta); rueda o pellizco hacen zoom y arrastrar lo desplaza.
 */
export class Viewer360 {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;

  private readonly texture: THREE.VideoTexture;
  private readonly sphere: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  private readonly resizeObserver: ResizeObserver;
  private readonly opts: Required<Omit<Viewer360Options, 'onModeChange'>> & Pick<Viewer360Options, 'onModeChange'>;

  /** Modo plano: escena con un rectángulo y cámara ortográfica en píxeles del panel. */
  private readonly flatScene = new THREE.Scene();
  private readonly flatCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, -10, 10);
  private readonly plane: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private _mode: ViewMode = '360';
  private _manual = false;
  /** Zoom (1 = video entero) y desplazamiento del centro, en píxeles, del modo plano. */
  private flatZoom = 1;
  private panX = 0;
  private panY = 0;

  /** Longitud (yaw) y latitud (pitch) de la mirada, en grados. */
  private lon = 0;
  private lat = 0;

  private readonly pointers = new Map<number, { x: number; y: number }>();
  private pinchStartDist = 0;
  private pinchStartFov = 0;
  private disposed = false;
  /** Se llaman tras dibujar cada fotograma (p. ej. la capa de dibujos). */
  private readonly renderHooks = new Set<() => void>();

  constructor(
    private readonly container: HTMLElement,
    readonly video: HTMLVideoElement,
    options: Viewer360Options = {},
  ) {
    this.opts = { fov: 75, minFov: 30, maxFov: 100, dragSpeed: 0.15, ...options };

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    const canvas = this.renderer.domElement;
    canvas.classList.add('viewer360-canvas');
    canvas.style.touchAction = 'none';
    container.appendChild(canvas);

    this.camera = new THREE.PerspectiveCamera(this.opts.fov, 1, 0.1, 1100);

    this.texture = new THREE.VideoTexture(video);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.generateMipmaps = false;

    const geometry = new THREE.SphereGeometry(500, 64, 32);
    // Invertimos la esfera para ver la textura desde dentro sin que quede en espejo.
    geometry.scale(-1, 1, 1);
    this.sphere = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map: this.texture }));
    this.scene.add(this.sphere);

    this.plane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: this.texture }));
    this.flatScene.add(this.plane);

    // Con cada video nuevo se vuelve a detectar el modo por su proporción.
    video.addEventListener('loadedmetadata', () => {
      this._manual = false;
      this.applyMode(looksEquirectangular(video.videoWidth, video.videoHeight) ? '360' : 'flat', false);
    });

    this.bindInput(canvas);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();

    this.renderer.setAnimationLoop(() => this.render());
  }

  /** Modo actual: '360' o 'flat' (plano). */
  get mode(): ViewMode {
    return this._mode;
  }

  /** true en modo plano (video normal). */
  get isFlat(): boolean {
    return this._mode === 'flat';
  }

  /** true si el modo lo eligió la persona (no la detección automática). */
  get manualMode(): boolean {
    return this._manual;
  }

  /** Fija el modo a mano; queda así hasta que se cargue otro video. `null` vuelve a la detección automática. */
  setMode(mode: ViewMode | null): void {
    if (mode === null) {
      this._manual = false;
      this.applyMode(looksEquirectangular(this.video.videoWidth, this.video.videoHeight) ? '360' : 'flat', false);
      return;
    }
    this._manual = true;
    this.applyMode(mode, true);
  }

  private applyMode(mode: ViewMode, manual: boolean): void {
    const changed = mode !== this._mode;
    this._mode = mode;
    this.flatZoom = 1;
    this.panX = this.panY = 0;
    this.container.classList.toggle('is-flat', mode === 'flat');
    if (changed || manual) this.opts.onModeChange?.(mode, this._manual);
  }

  /** Dirección de la vista: `yaw` a izquierda/derecha, `pitch` arriba/abajo, `fov` zoom (grados). */
  getView(): ViewState {
    return { yaw: this.lon, pitch: this.lat, fov: this.camera.fov };
  }

  /** Fija la dirección de la vista. Los campos que falten se mantienen. */
  setView(view: Partial<ViewState>): void {
    this.lookAt(view.yaw ?? this.lon, view.pitch ?? this.lat);
    if (view.fov !== undefined) this.fov = view.fov;
  }

  /** Orienta la cámara. `lon` gira a izquierda/derecha, `lat` arriba/abajo (grados). */
  lookAt(lon: number, lat: number): void {
    this.lon = ((lon % 360) + 540) % 360 - 180;
    this.lat = THREE.MathUtils.clamp(lat, -85, 85);
  }

  get fov(): number {
    return this.camera.fov;
  }

  set fov(value: number) {
    this.camera.fov = THREE.MathUtils.clamp(value, this.opts.minFov, this.opts.maxFov);
    this.camera.updateProjectionMatrix();
  }

  /**
   * Captura de lo que se ve ahora en el visor, como JPEG (data URL) de como mucho maxW×maxH.
   * Se dibuja un fotograma y se lee en el acto (el búfer de WebGL no se conserva entre fotogramas).
   */
  snapshot(
    maxW = 960,
    maxH = 600,
    quality = 0.78,
    /** Dibuja encima (p. ej. los dibujos de las notas); `scale` = píxeles de la captura por píxel CSS del panel. */
    decorate?: (ctx: CanvasRenderingContext2D, scale: number) => void,
  ): string | undefined {
    if (this.disposed) return undefined;
    try {
      this.render();
      const src = this.renderer.domElement;
      if (!src.width || !src.height) return undefined;
      const scale = Math.min(1, maxW / src.width, maxH / src.height);
      const c = document.createElement('canvas');
      c.width = Math.round(src.width * scale);
      c.height = Math.round(src.height * scale);
      const ctx = c.getContext('2d');
      if (!ctx) return undefined;
      ctx.drawImage(src, 0, 0, c.width, c.height);
      if (decorate) decorate(ctx, c.width / (this.container.clientWidth || c.width));
      return c.toDataURL('image/jpeg', quality);
    } catch {
      return undefined;
    }
  }

  /** Avisa tras dibujar cada fotograma. Devuelve la función para dejar de escuchar. */
  onRender(fn: () => void): () => void {
    this.renderHooks.add(fn);
    return () => this.renderHooks.delete(fn);
  }

  /** Tamaño del panel en píxeles CSS. */
  get size(): { w: number; h: number } {
    return { w: this.container.clientWidth, h: this.container.clientHeight };
  }

  /** Modo plano: rectángulo (píxeles CSS del panel, origen arriba a la izquierda) que ocupa el video. */
  videoRect(): { x: number; y: number; w: number; h: number } {
    const { w, h, cw, ch } = this.fitSize();
    const W = w * this.flatZoom;
    const H = h * this.flatZoom;
    return { x: cw / 2 + this.panX - W / 2, y: ch / 2 - this.panY - H / 2, w: W, h: H };
  }

  /** Reenvía la rueda (zoom) al visor, p. ej. desde la capa de dibujo. */
  wheel(e: WheelEvent): void {
    this.onWheel(e);
  }

  dispose(): void {
    this.disposed = true;
    this.renderer.setAnimationLoop(null);
    this.resizeObserver.disconnect();
    this.texture.dispose();
    this.sphere.geometry.dispose();
    this.sphere.material.dispose();
    this.plane.geometry.dispose();
    this.plane.material.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  private resize(): void {
    const { clientWidth: w, clientHeight: h } = this.container;
    if (w === 0 || h === 0) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.flatCamera.left = -w / 2;
    this.flatCamera.right = w / 2;
    this.flatCamera.top = h / 2;
    this.flatCamera.bottom = -h / 2;
    this.flatCamera.updateProjectionMatrix();
  }

  /** Tamaño en píxeles del video entero dentro del panel (sin zoom). */
  private fitSize(): { w: number; h: number; cw: number; ch: number } {
    const { clientWidth: cw, clientHeight: ch } = this.container;
    const vw = this.video.videoWidth || 16;
    const vh = this.video.videoHeight || 9;
    const s = Math.min(cw / vw, ch / vh);
    return { w: vw * s, h: vh * s, cw, ch };
  }

  /** Mantiene el video dentro del panel al desplazarlo. */
  private clampPan(): void {
    const { w, h, cw, ch } = this.fitSize();
    const mx = Math.max(0, (w * this.flatZoom - cw) / 2);
    const my = Math.max(0, (h * this.flatZoom - ch) / 2);
    this.panX = THREE.MathUtils.clamp(this.panX, -mx, mx);
    this.panY = THREE.MathUtils.clamp(this.panY, -my, my);
  }

  /** Zoom del modo plano hacia un punto del panel (coordenadas relativas al centro, y hacia arriba). */
  private zoomFlat(factor: number, cx = 0, cy = 0): void {
    const z = THREE.MathUtils.clamp(this.flatZoom * factor, 1, 8);
    const k = z / this.flatZoom;
    this.panX = cx - (cx - this.panX) * k;
    this.panY = cy - (cy - this.panY) * k;
    this.flatZoom = z;
    this.clampPan();
  }

  /** Punto del evento relativo al centro del panel (y hacia arriba), en píxeles. */
  private centerOffset(e: { clientX: number; clientY: number }): [number, number] {
    const r = this.renderer.domElement.getBoundingClientRect();
    return [e.clientX - r.left - r.width / 2, -(e.clientY - r.top - r.height / 2)];
  }

  private render(): void {
    if (this.disposed) return;
    if (this.isFlat) {
      const { w, h } = this.fitSize();
      this.plane.scale.set(w * this.flatZoom, h * this.flatZoom, 1);
      this.plane.position.set(this.panX, this.panY, 0);
      this.renderer.render(this.flatScene, this.flatCamera);
      for (const fn of this.renderHooks) fn();
      return;
    }
    const phi = THREE.MathUtils.degToRad(90 - this.lat);
    const theta = THREE.MathUtils.degToRad(this.lon);
    // yaw 0 mira al centro del video (-X); yaw positivo gira a la derecha (-Z).
    this.camera.lookAt(
      -Math.sin(phi) * Math.cos(theta),
      Math.cos(phi),
      -Math.sin(phi) * Math.sin(theta),
    );
    this.renderer.render(this.scene, this.camera);
    for (const fn of this.renderHooks) fn();
  }

  private bindInput(el: HTMLElement): void {
    el.addEventListener('pointerdown', (e) => {
      el.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size === 2) this.startPinch();
      el.classList.add('dragging');
    });

    el.addEventListener('pointermove', (e) => {
      const prev = this.pointers.get(e.pointerId);
      if (!prev) return;
      const cur = { x: e.clientX, y: e.clientY };
      this.pointers.set(e.pointerId, cur);

      if (this.isFlat) {
        if (this.pointers.size === 1) {
          this.panX += cur.x - prev.x;
          this.panY -= cur.y - prev.y;
          this.clampPan();
        } else if (this.pointers.size === 2 && this.pinchStartDist > 0) {
          const d = this.pinchDistance();
          this.zoomFlat(d / this.pinchStartDist);
          this.pinchStartDist = d;
        }
      } else if (this.pointers.size === 1) {
        // Más zoom = giro más lento, para que la imagen siga al dedo.
        const speed = this.opts.dragSpeed * (this.camera.fov / this.opts.fov);
        this.lookAt(this.lon - (cur.x - prev.x) * speed, this.lat + (cur.y - prev.y) * speed);
      } else if (this.pointers.size === 2 && this.pinchStartDist > 0) {
        this.fov = this.pinchStartFov * (this.pinchStartDist / this.pinchDistance());
      }
    });

    const end = (e: PointerEvent) => {
      this.pointers.delete(e.pointerId);
      if (this.pointers.size < 2) this.pinchStartDist = 0;
      if (this.pointers.size === 0) el.classList.remove('dragging');
    };
    el.addEventListener('pointerup', end);
    // Doble clic en plano: volver a ver el video entero.
    el.addEventListener('dblclick', () => {
      if (!this.isFlat) return;
      this.flatZoom = 1;
      this.panX = this.panY = 0;
    });
    el.addEventListener('pointercancel', end);

    el.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    if (this.isFlat) {
      const [cx, cy] = this.centerOffset(e);
      this.zoomFlat(Math.exp(-e.deltaY * 0.002), cx, cy);
      return;
    }
    this.fov = this.camera.fov + e.deltaY * 0.05;
  }

  private startPinch(): void {
    this.pinchStartDist = this.pinchDistance();
    this.pinchStartFov = this.camera.fov;
  }

  private pinchDistance(): number {
    const [a, b] = [...this.pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  }
}
