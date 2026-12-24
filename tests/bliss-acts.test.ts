import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import type { Host } from '../src/client/world/concert/act.js';
import { loadModelsFromDisk } from './helpers/models.js';

loadModelsFromDisk();
const { RUNNING_ORDER } = await import('../src/client/world/bliss/show.js');
const { cueAt, timeOfBar } = await import('../src/client/world/bliss/score.js');
const { buildCrowd } = await import('../src/client/world/bliss/crowd.js');
const { buildEx } = await import('../src/client/world/bliss/ex.js');
const { buildHill } = await import('../src/client/world/bliss/hill.js');
const { buildPerformer } = await import('../src/client/world/bliss/performer.js');

/** Acts paint their skies and ask the window's size while building. Nothing here looks at a pixel. */
function idleRenderer() {
  let target: THREE.WebGLRenderTarget | null = null;
  const nothing = () => {};
  return {
    autoClear: true,
    coordinateSystem: THREE.WebGLCoordinateSystem,
    xr: { enabled: false },
    outputColorSpace: THREE.LinearSRGBColorSpace,
    toneMapping: THREE.NoToneMapping,
    shadowMap: { enabled: true },
    capabilities: { getMaxAnisotropy: () => 8 },
    getRenderTarget: () => target,
    setRenderTarget: (next: THREE.WebGLRenderTarget | null) => {
      target = next;
    },
    getClearColor: (color: THREE.Color) => color.set(0),
    getClearAlpha: () => 1,
    setClearColor: nothing,
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    clear: nothing,
    compile: nothing,
    render: nothing,
    initTexture: nothing,
  };
}
const workers = ['#e35bd8', '#f2c230', '#4aa8e8', '#7fd05a'].map((color, i) => ({ name: `Worker ${i + 1}`, color }));
const host = {
  renderer: idleRenderer(),
  remaster: { sizes: () => ({ render: { width: 1600, height: 1000 } }), settings: { msaa: 4 } },
  office: null,
  camera: new THREE.PerspectiveCamera(40, 1.6),
  workers,
} as unknown as Host;

async function buildKit(soft: boolean) {
  const hill = buildHill(soft);
  const [performer, double, ex] = await Promise.all([buildPerformer(soft), buildPerformer(soft), buildEx(soft)]);
  return { host, soft, hill, performer, double, ex, crowd: buildCrowd(workers, hill.heightAt, soft) };
}
type Kit = Awaited<ReturnType<typeof buildKit>>;
/** What the director does between acts. */
function reset({ performer, double, ex, hill, crowd }: Kit) {
  for (const { group } of [performer, double, ex, hill, crowd]) {
    group.removeFromParent();
    group.visible = true;
    group.position.set(0, 0, 0);
    group.rotation.set(0, 0, 0);
    group.scale.setScalar(1);
  }
}
type Act = Awaited<ReturnType<(typeof RUNNING_ORDER)[number]['make']>>;

/** Everything about a frame that a seek could get wrong without a picture: where things are, and what is shown. */
function frame(act: Act, kit: Kit, time: number) {
  const camera = new THREE.PerspectiveCamera(40, 1.6, 0.05, 4000);
  const cue = cueAt(time, kit.soft);
  reset(kit);
  act.update(cue);
  act.camera(cue, camera);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  act.scene.updateMatrixWorld();
  const numbers = [...camera.matrixWorld.elements, camera.fov];
  const shown: string[] = [];
  act.scene.traverseVisible((node) => {
    if (node instanceof THREE.Light && !node.intensity) return;
    shown.push(`${node.type} ${node.name}`);
    numbers.push(...node.matrixWorld.elements);
    if (node instanceof THREE.InstancedMesh) numbers.push(node.count);
  });
  act.drawn?.();
  return { numbers, shown };
}

// The other acts draw words on a canvas or stand in the live office, so they need a browser.
const HEADLESS = ['help', 'saver', 'glow', 'happy', 'city', 'yellowstone', 'render', 'bliss'];

for (const soft of [false, true]) {
  const built = buildKit(soft);
  for (const id of HEADLESS)
    test(`BLISS ${id}${soft ? ' in reduced motion' : ''}: a seek lands on the same picture as playing to it`, async () => {
      const kit = await built;
      const i = RUNNING_ORDER.findIndex((slot) => slot.id === id);
      const act = await RUNNING_ORDER[i].make(kit);
      const until = RUNNING_ORDER[i + 1]?.from ?? 99;
      const times: number[] = [];
      for (let bar = RUNNING_ORDER[i].from; bar < until; bar += 0.375) times.push(timeOfBar(bar));
      const played = times.map((time) => frame(act, kit, time));
      // Back and forth in long steps, so nothing is right only because of the frame before it.
      for (let n = 0; n < times.length; n++) {
        const at = (n * 7 + 3) % times.length;
        const { numbers, shown } = frame(act, kit, times[at]);
        const what = `at ${times[at].toFixed(2)}`;
        assert.ok(numbers.every(Number.isFinite), `${what} something is nowhere`);
        assert.deepEqual(shown, played[at].shown, `${what} a seek shows different things`);
        const off = numbers.findIndex((value, k) => Math.abs(value - played[at].numbers[k]) > 1e-4 * Math.max(1, Math.abs(value)));
        assert.equal(off, -1, `${what} a seek moves ${off < 17 ? 'the camera' : 'something'}: ${numbers[off]} was ${played[at].numbers[off]}`);
      }
      act.dispose();
    });
}
