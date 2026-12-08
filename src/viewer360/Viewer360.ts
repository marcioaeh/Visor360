import * as THREE from 'three';

export interface ViewState {
  /** Grados a izquierda/derecha, en [-180, 180). 0 mira al centro del video equirectangular. */
  yaw: number;
  /** Grados arriba (+) / abajo (-), en [-85, 85]. */
  pitch: number;
  /** Campo de visión vertical en grados. */
  fov: number;
}

export interface Viewer360Options {
  /** Campo de visión inicial en grados. */
  fov?: number;
  minFov?: number;
  maxFov?: number;
  /** Grados que gira la cámara por cada píxel arrastrado (antes de ajustar por zoom). */
  dragSpeed?: number;
}

/**
 * Visor 360: proyecta un video equirectangular en el interior de una esfera
 * y deja mirar alrededor arrastrando con ratón o dedo. Zoom con rueda o pellizco.
 *
 * El elemento <video> se reutiliza siempre: si cambia su `src`, la textura
 * se actualiza sola.
 */
export class Viewer360 {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;

  private readonly texture: THREE.VideoTexture;
  private readonly sphere: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  private readonly resizeObserver: ResizeObserver;
  private readonly opts: Required<Viewer360Options>;

  /** Longitud (yaw) y latitud (pitch) de la mirada, en grados. */
  private lon = 0;
  private lat = 0;

  private readonly pointers = new Map<number, { x: number; y: number }>();
  private pinchStartDist = 0;
  private pinchStartFov = 0;
  private disposed = false;
  private readonly renderHooks = new Set<() => void>();
  /** Lienzos que se dibujan encima del 360 y que deben salir en las capturas (p. ej. medidas). */
  readonly overlays = new Set<HTMLCanvasElement>();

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

    this.bindInput(canvas);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();

    this.renderer.setAnimationLoop(() => this.render());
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

  /** Llama a `fn` tras dibujar cada fotograma (también el de las capturas). Devuelve cómo quitarlo. */
  onRender(fn: () => void): () => void {
    this.renderHooks.add(fn);
    return () => this.renderHooks.delete(fn);
  }

  /** Dirección (yaw/pitch en grados, como getView) del punto de la imagen bajo (clientX, clientY). */
  pick(clientX: number, clientY: number): { yaw: number; pitch: number } {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector3(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
      0.5,
    );
    this.camera.updateMatrixWorld();
    const v = ndc.unproject(this.camera).sub(this.camera.position).normalize();
    // Inverso de render(): yaw 0 = -X, yaw + = -Z, arriba = +Y.
    return {
      yaw: THREE.MathUtils.radToDeg(Math.atan2(-v.z, -v.x)),
      pitch: THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(v.y, -1, 1))),
    };
  }

  /** Posición en pantalla (px CSS dentro del lienzo) de una dirección, o null si queda detrás. */
  project(yaw: number, pitch: number): { x: number; y: number } | null {
    const y = THREE.MathUtils.degToRad(yaw);
    const p = THREE.MathUtils.degToRad(pitch);
    const v = this.tmp.set(-Math.cos(p) * Math.cos(y), Math.sin(p), -Math.cos(p) * Math.sin(y));
    v.applyMatrix4(this.camera.matrixWorldInverse);
    if (v.z > -1e-3) return null;
    v.applyMatrix4(this.camera.projectionMatrix);
    const el = this.renderer.domElement;
    return { x: ((v.x + 1) / 2) * el.clientWidth, y: ((1 - v.y) / 2) * el.clientHeight };
  }
  private readonly tmp = new THREE.Vector3();

  /**
   * Captura de lo que se ve ahora en el visor, como JPEG (data URL) de como mucho maxW×maxH.
   * Se dibuja un fotograma y se lee en el acto (el búfer de WebGL no se conserva entre fotogramas).
   */
  snapshot(maxW = 960, maxH = 600, quality = 0.78): string | undefined {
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
      for (const o of this.overlays) if (o.width && o.height && !o.hidden) ctx.drawImage(o, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', quality);
    } catch {
      return undefined;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.renderer.setAnimationLoop(null);
    this.resizeObserver.disconnect();
    this.texture.dispose();
    this.sphere.geometry.dispose();
    this.sphere.material.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  private resize(): void {
    const { clientWidth: w, clientHeight: h } = this.container;
    if (w === 0 || h === 0) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private render(): void {
    if (this.disposed) return;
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

      if (this.pointers.size === 1) {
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
    el.addEventListener('pointercancel', end);

    el.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.fov = this.camera.fov + e.deltaY * 0.05;
      },
      { passive: false },
    );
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
