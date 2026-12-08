import { describe, it, expect, beforeEach, vi } from 'vitest';
import { SyncController, type MediaLike } from './SyncController';

/** Video falso controlable a mano. */
class FakeMedia extends EventTarget implements MediaLike {
  private _t = 0;
  duration = 100;
  paused = true;
  seeking = false;
  readyState = 4;
  playbackRate = 1;
  ended = false;
  seekCount = 0;
  get currentTime() {
    return this._t;
  }
  set currentTime(v: number) {
    this._t = v;
    this.seekCount++;
  }
  /** Avanza el reloj sin contar como seek. */
  advance(dt: number) {
    if (!this.paused) this._t += dt * this.playbackRate;
  }
  play() {
    this.paused = false;
    this.dispatchEvent(new Event('play'));
    return Promise.resolve();
  }
  pause() {
    this.paused = true;
    this.dispatchEvent(new Event('pause'));
  }
  fire(type: string) {
    this.dispatchEvent(new Event(type));
  }
}

let master: FakeMedia;
let slave: FakeMedia;
let sync: SyncController;
let clock = 0;

const make = (opts = {}) =>
  new SyncController(master, slave, {
    schedule: () => 0, // bucle manual con tick()
    cancel: () => {},
    now: () => clock,
    ...opts,
  });

const run = (seconds: number, step = 0.05) => {
  for (let t = 0; t < seconds; t += step) {
    master.advance(step);
    slave.advance(step);
    clock += step * 1000;
    sync.tick();
  }
};

beforeEach(() => {
  master = new FakeMedia();
  slave = new FakeMedia();
  clock = 0;
  sync = make();
});

describe('SyncController', () => {
  it('con un solo video: él marca el tiempo y el desfase no se aplica', async () => {
    sync = make({ offsetSec: 5 });
    sync.attachSolo(slave);
    expect(sync.isSolo).toBe(true);
    expect(sync.getOffset()).toBe(0);
    sync.play();
    await Promise.resolve();
    expect(slave.paused).toBe(false);
    expect(master.paused).toBe(true);
    run(1);
    expect(sync.currentTime).toBeCloseTo(1, 1);
    sync.seek(30);
    expect(slave.currentTime).toBe(30);
    sync.attach(master, slave);
    expect(sync.isSolo).toBe(false);
    expect(sync.getOffset()).toBe(5);
  });

  it('play y pause actúan sobre ambos videos', () => {
    sync.play();
    expect(sync.state).toBe('playing');
    expect(master.paused).toBe(false);
    expect(slave.paused).toBe(false);
    sync.pause();
    expect(master.paused).toBe(true);
    expect(slave.paused).toBe(true);
    expect(sync.state).toBe('paused');
  });

  it('seek mueve ambos videos a la misma posición', () => {
    sync.seek(42);
    expect(master.currentTime).toBe(42);
    expect(slave.currentTime).toBe(42);
  });

  it('saltar más allá del final deja ambos parados al final', () => {
    sync.play();
    sync.seek(500);
    expect(master.currentTime).toBe(100);
    expect(sync.state).toBe('ended');
    expect(master.paused).toBe(true);
    sync.play(); // volver a reproducir empieza desde 0
    expect(master.currentTime).toBe(0);
    expect(sync.state).toBe('playing');
  });

  it('respeta el desfase: convencional = 360 + offset', () => {
    sync.setOffset(3);
    sync.seek(10);
    expect(master.currentTime).toBe(10);
    expect(slave.currentTime).toBe(7);
    expect(sync.getOffset()).toBe(3);
  });

  it('desfase pequeño: corrige con velocidad, sin saltar', () => {
    sync.play();
    slave.paused = false;
    // el esclavo va 0.2 s por delante
    (slave as any)._t = master.currentTime + 0.2;
    const seeksBefore = slave.seekCount;
    sync.tick();
    expect(slave.seekCount).toBe(seeksBefore);
    expect(slave.playbackRate).toBeLessThan(1);
    // va por detrás → acelera
    (slave as any)._t = master.currentTime - 0.2;
    sync.tick();
    expect(slave.playbackRate).toBeGreaterThan(1);
  });

  it('la corrección suave converge', () => {
    sync.play();
    (slave as any)._t = master.currentTime + 0.3;
    run(10);
    expect(Math.abs(slave.currentTime - master.currentTime)).toBeLessThan(0.05);
    expect(slave.playbackRate).toBe(1);
  });

  it('desfase grande: salta y vuelve a arrancar ambos juntos', () => {
    sync.play();
    run(1);
    (slave as any)._t = master.currentTime + 2;
    const seeksBefore = slave.seekCount;
    sync.tick();
    expect(slave.seekCount).toBe(seeksBefore + 1);
    expect(slave.currentTime).toBeCloseTo(master.currentTime, 5);
    sync.tick(); // ambos listos → reanuda
    expect(sync.state).toBe('playing');
    expect(master.paused).toBe(false);
  });

  it('si uno se queda cargando, el otro se detiene y reanudan juntos', () => {
    sync.play();
    run(1);
    slave.readyState = 2;
    slave.fire('waiting');
    expect(sync.state).toBe('buffering');
    expect(master.paused).toBe(true);
    expect(sync.isPlaying).toBe(true);
    const t = master.currentTime;
    run(1);
    expect(master.currentTime).toBe(t); // el maestro no avanza mientras tanto
    slave.readyState = 4;
    slave.fire('canplay');
    expect(sync.state).toBe('playing');
    expect(master.paused).toBe(false);
    expect(slave.paused).toBe(false);
  });

  it('detecta el buffering aunque el navegador no emita waiting', () => {
    sync.play();
    master.readyState = 2;
    sync.tick();
    expect(sync.state).toBe('buffering');
    expect(slave.paused).toBe(true);
  });

  it('esclavo fuera de rango: se queda en el borde y el maestro sigue', () => {
    sync.setOffset(5); // 360 = convencional - 5 → negativo durante los primeros 5 s
    sync.play();
    run(1);
    expect(master.paused).toBe(false);
    expect(slave.paused).toBe(true);
    expect(slave.currentTime).toBe(0);
    run(5);
    expect(slave.paused).toBe(false);
    expect(Math.abs(slave.currentTime - (master.currentTime - 5))).toBeLessThan(0.1);
  });

  it('al terminar el maestro, se paran ambos', () => {
    sync.play();
    master.fire('ended');
    expect(sync.state).toBe('ended');
    expect(slave.paused).toBe(true);
  });

  it('un seek externo del maestro arrastra al esclavo', () => {
    master.currentTime = 30;
    master.fire('seeking');
    expect(slave.currentTime).toBe(30);
  });

  it('una pausa ajena del maestro pausa ambos; las pausas internas no', () => {
    sync.play();
    slave.readyState = 2;
    slave.fire('waiting'); // pausa interna por buffering
    expect(sync.isPlaying).toBe(true);
    slave.readyState = 4;
    slave.fire('canplay');
    expect(sync.state).toBe('playing');
    master.pause(); // p. ej. tecla multimedia
    expect(sync.state).toBe('paused');
    expect(sync.isPlaying).toBe(false);
    expect(slave.paused).toBe(true);
  });

  it('autoplay bloqueado: vuelve a pausa sin dejar uno solo andando', async () => {
    master.play = vi.fn(() => {
      const err = new Error('blocked');
      err.name = 'NotAllowedError';
      return Promise.reject(err);
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    sync.play();
    await new Promise((r) => setTimeout(r, 0));
    expect(sync.state).toBe('paused');
    expect(slave.paused).toBe(true);
    warn.mockRestore();
  });
});
