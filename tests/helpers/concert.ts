import * as THREE from 'three';
import type { Host, MakeAct } from '../../src/client/world/concert/act.js';
import { Body, STILL, type Input } from '../../src/client/world/concert/body.js';
import { bearing, newOwner, watch, type Owner } from '../../src/client/world/concert/owner.js';
import type { Cue } from '../../src/client/world/concert/score.js';

const nothing = () => {};

/** Acts paint their skies and ask the window's size while building. Nothing here looks at a pixel. */
export function idleRenderer() {
  let target: THREE.WebGLRenderTarget | null = null;
  return {
    autoClear: true,
    coordinateSystem: THREE.WebGLCoordinateSystem,
    xr: { enabled: false },
    outputColorSpace: THREE.LinearSRGBColorSpace,
    toneMapping: THREE.NoToneMapping,
    shadowMap: { enabled: true },
    capabilities: { getMaxAnisotropy: () => 8, maxTextureSize: 8192 },
    domElement: { width: 1600, height: 1000 },
    properties: { get: () => ({}) },
    state: { bindFramebuffer: nothing },
    getContext: () => ({ fenceSync: () => null, getParameter: nothing, blitFramebuffer: nothing }),
    getDrawingBufferSize: (size: THREE.Vector2) => size.set(1600, 1000),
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
    compileAsync: async () => {},
    render: nothing,
    renderBufferDirect: nothing,
    initTexture: nothing,
    copyTextureToTexture: nothing,
  };
}
export const workers = ['#e35bd8', '#f2c230', '#4aa8e8', '#7fd05a'].map((color, i) => ({ name: `Worker ${i + 1}`, color }));
const SIZE = { width: 1600, height: 1000 };
export const host = {
  renderer: idleRenderer(),
  remaster: {
    sizes: () => ({ render: SIZE, output: SIZE }),
    settings: { msaa: 4, exposure: 1 },
    gi: { paused: false },
    resolution: 1,
    composite: (vertexShader: string, fragmentShader: string, uniforms: Record<string, THREE.IUniform>) => new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms }),
    renderInto: nothing,
    finish: nothing,
    concertForeground: nothing,
  },
  office: null,
  camera: new THREE.PerspectiveCamera(40, 1.6),
  workers,
  sound: nothing,
  warm: async () => {},
  picture: async (run: () => void) => run(),
} as unknown as Host;

/** Somebody standing in a place with nothing drawn: their body, the place's idea of them, and a frame of living there. */
export async function visit<K>(make: MakeAct<K>, kit: K, soft: boolean) {
  const act = await make(kit);
  const body = new Body(soft);
  const owner: Owner = newOwner(body);
  owner.here = true;
  const spot = new THREE.Vector3();
  const note = ({ time }: Cue) => {
    watch(owner, body);
    owner.trail.note({ time, at: owner.at, yaw: owner.yaw, pitch: owner.pitch, size: owner.size, grounded: owner.grounded, flying: body.flying, stride: body.stride, carried: body.carried });
  };
  return {
    act,
    body,
    owner,
    enter(cue: Cue) {
      const { at, yaw } = act.spawn(cue);
      owner.deeds.clear();
      owner.trail.clear();
      body.place(at, yaw ?? bearing(at, act.focus(cue, spot, owner)), act.venue(cue, owner).size ?? 1);
      note(cue);
    },
    live(cue: Cue, dt: number, input: Input = { ...STILL, yaw: body.yaw, pitch: body.pitch }) {
      act.play?.(cue, owner, dt);
      body.step(dt, input, act.venue(cue, owner));
      note(cue);
      for (const { kind, strength } of body.cues) owner.deeds.note(kind, cue.time, owner.at, owner.ahead, strength);
    },
  };
}
