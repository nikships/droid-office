import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import * as THREE from 'three';
import { GpuTimer } from '../src/client/gpu-timer.js';
import { checkIn } from '../src/client/runtime/cloakroom.js';
import { ConcertFrames, saveGraphics } from '../src/client/runtime/concert-frames.js';
import { Body } from '../src/client/world/concert/body.js';
import { idleRenderer } from './helpers/concert.js';

const noop = () => {};
const programme = { id: 'bliss', title: 'BLISS' } as const;
const boom = new Error('lost the beat');

// Exercise the ticket and frame lifecycle without a browser, a recording or a GPU.
const notices: string[] = [];
let hud = false;
let ticket = false;
let menu = false;
let point = '';
const fail = (at: string) => {
  if (at === point) throw boom;
};
const boundary = {
  toast: (text: string) => notices.push(text),
  modalOpen: () => menu,
  doors() {
    ticket = true;
    return { remove: () => void (ticket = false), punch: () => void (ticket = false) };
  },
  handBack: noop,
  stageHud() {
    hud = true;
    return { update: noop, wanted: noop, remove: () => void (hud = false) };
  },
  pauseMenu() {
    menu = true;
    return { close: () => void (menu = false) };
  },
  download: async () => new Blob(),
  RUNNING_ORDER: [{ id: 'desk', title: 'Desk', from: 1 }],
  async prepareShow() {
    fail('build');
    return {
      opens: 0,
      body: new Body(),
      enter: () => fail('enter'),
      step: () => fail('step'),
      here: {
        slot: boundary.RUNNING_ORDER[0],
        act: {
          scene: new THREE.Scene(),
          venue: () => {
            fail('venue');
            return { muffled: 1 };
          },
        },
      },
      cue: { time: 0, beat: 0 },
      doing: {},
      get prompt() {
        fail('prompt');
        return null;
      },
      draw: () => fail('draw'),
      dispose: noop,
    };
  },
};
class Recording extends EventTarget {
  paused = true;
  currentTime = 12;
  playbackRate = 1;
  set src(_: string) {
    this.dispatchEvent(new Event('loadedmetadata'));
  }
  async play() {
    this.paused = false;
  }
  pause() {
    this.paused = true;
  }
  load() {}
  removeAttribute() {}
}
Object.assign(globalThis, { window: new EventTarget(), document: new EventTarget(), Audio: Recording, boundary });
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.endsWith('/runtime/concert.ts') && ['../ui/dom', '../ui/concert', '../ui/concert-ticket', '../world/bliss/show'].includes(specifier)) {
      return { shortCircuit: true, url: `data:text/javascript,export const {${Object.keys(boundary).join()}}=globalThis.boundary` };
    }
    return next(specifier, context);
  },
});
const { createConcert } = await import('../src/client/runtime/concert.js');

for (const at of ['build', 'enter', 'step', 'venue', 'prompt', 'sound', 'draw', 'paused draw']) {
  test(`${at} failure gives the office back and lets the next ticket play`, async (t) => {
    const logged = t.mock.method(console, 'error', noop);
    notices.length = 0;
    const frames = new ConcertFrames();
    let timed = false;
    const gpu = new GpuTimer({
      getExtension: () => ({}),
      getParameter: () => false,
      getQueryParameter: () => false,
      createQuery: () => ({}),
      beginQuery: () => void (timed = true),
      endQuery: () => void (timed = false),
      deleteQuery: noop,
    } as never);
    const renderer = { ...idleRenderer(), domElement: { width: 1280, height: 720 }, getPixelRatio: () => 2, setScissorTest: noop, setViewport: noop };
    let tint = false;
    const camera = new THREE.PerspectiveCamera(55);
    const spot = new THREE.Vector3(8, 0, 10);
    const player = {
      pos: spot.clone(),
      camYaw: 0.3,
      lookPitch: -0.2,
      rig: null,
      onClick: noop,
      onPress: noop,
      holding: () => false,
      locked: true,
      clearKeys: noop,
      setHeight: noop,
      updateCamera: () => camera.position.copy(player.pos),
    };
    let song: Recording | null = null;
    let sounds = false;
    let packed = false;
    const errors: unknown[] = [];
    const concert = createConcert({
      player,
      camera,
      stage: () => ({ workers: [], renderer }),
      stopDoors: noop,
      saveGraphics: () => saveGraphics(renderer as never, { dropConcert: () => void (tint = false) }, gpu),
      checkIn: () => checkIn({ store: { floor: 'home' }, player, sidearm: { holsterGun: noop }, world: { setCarrying: noop }, stopWalking: noop } as never),
      free: () => true,
      waiting: () => [],
      tune: async () => {},
      doorCue: noop,
      behindDoors: noop,
      announce: noop,
      renderWake: noop,
      setAudio: (audio: Recording | null) => void (song = audio),
      wind: () => {
        sounds = true;
        fail('sound');
      },
      hush: () => void (sounds = false),
      muffle: noop,
      changed(id: string | null) {
        packed = !!id;
        if (id) frames.start([80]);
        else frames.finish(false);
      },
      report: (error: unknown, where: unknown) => errors.push({ error, where }),
    } as never);
    const frame = concert.frame(() => {
      concert.step(0.01);
      if (!concert.show) return;
      gpu.begin();
      tint = true;
      renderer.autoClear = false;
      renderer.setRenderTarget(new THREE.WebGLRenderTarget());
      const { percent } = frames.begin(concert.show, 80, false, 8, true);
      concert.draw(percent);
      gpu.end();
    });
    const draw = () => frame(0.01, 1, { at: 1, paced: true });
    point = at;
    await concert.open(programme as never, false);
    if (at !== 'build' && at !== 'enter') {
      assert.ok(concert.live && hud && packed);
      player.camYaw = 2;
      player.lookPitch = 1;
      camera.fov = 91;
      camera.position.set(50, 50, 50);
      if (at === 'paused draw') {
        concert.pause();
        point = 'draw';
      }
      draw();
    }
    assert.equal(concert.live || concert.opening, false);
    assert.equal(hud || ticket || menu, false);
    assert.equal(song, null);
    assert.equal(sounds || packed || timed, false);
    assert.equal(tint, false);
    assert.equal(renderer.getRenderTarget(), null);
    assert.equal(renderer.autoClear, true);
    assert.equal(frames.percent, null);
    assert.equal(player.rig, null);
    assert.equal(player.onPress, noop);
    assert.equal(player.onClick, noop);
    assert.equal(player.locked, true);
    assert.deepEqual(player.pos, spot);
    assert.deepEqual([player.camYaw, player.lookPitch, camera.fov], [0.3, -0.2, 55]);
    assert.equal(notices.length, 1);
    const where = { show: 'bliss', place: at === 'build' ? 'building' : 'desk', time: ['build', 'enter', 'paused draw'].includes(at) ? 0 : 12 };
    assert.deepEqual(errors, [{ error: boom, where }]);
    assert.deepEqual(logged.mock.calls[0].arguments, ['concert', where, boom]);
    draw();
    point = '';
    await concert.open(programme as never, false);
    draw();
    assert.ok(concert.live && packed && hud && song);
    concert.contextLost();
    assert.equal(concert.live, false);
  });
}
