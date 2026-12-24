import * as THREE from 'three';
import { look, release, type Act, type Host, type MakeAct } from '../../src/client/world/concert/act';
import type { Crowd } from '../../src/client/world/concert/crowd/crowd';
import { direct, type Production, type ShowOptions, type Slot } from '../../src/client/world/concert/director';
import type { Solid, Venue } from '../../src/client/world/concert/venue';
import { buildThrown } from '../../src/client/world/bliss/throw';
import { beatAt, cueAt, timeOfBar, timeOfBeat } from '../../src/client/world/bliss/score';
import { buildCrowd, type Gathering } from '../../src/client/world/whitepill/crowd';

export { DURATION, timeOfBar } from '../../src/client/world/bliss/score';

/**
 * A place no show has: one of everything the engine gives a place builder, on plain ground, to try it and to see that
 * it still works. `--show yard`, with the acts `yard`, `tiny`, `giant` and `crush`.
 */
type Kit = { host: Host; soft: boolean; crowd: Crowd<Gathering> };

/** Where each bar of a yard puts somebody down, so `--times` picks what to look at. In sizes. */
const STATIONS = { open: [0, 3], bar: [-6, -3.6], rail: [-3, -3.55], wheel: [3, -3.5], crate: [6, -3.35], tower: [0, -12] } as const;
type Station = keyof typeof STATIONS;
const ORDER: readonly Station[] = ['open', 'bar', 'rail', 'wheel', 'crate', 'tower'];

const checked = () =>
  new THREE.ShaderMaterial({
    uniforms: { uSize: { value: 1 } },
    vertexShader: 'varying vec3 vAt; void main() { vec4 at = modelMatrix * vec4(position, 1.0); vAt = at.xyz; gl_Position = projectionMatrix * viewMatrix * at; }',
    fragmentShader: /* glsl */ `varying vec3 vAt; uniform float uSize;
void main() {
  vec2 p = vAt.xz / uSize;
  vec2 cell = abs(fract(p - 0.5) - 0.5) / fwidth(p);
  float line = 1.0 - min(min(cell.x, cell.y), 1.0);
  float check = mod(floor(p.x / 5.0) + floor(p.y / 5.0), 2.0);
  gl_FragColor = vec4(mix(vec3(0.36, 0.4, 0.47), vec3(0.42, 0.46, 0.53), check) + line * 0.12, 1.0);
}`,
  });

const yard =
  (size: number): MakeAct<Kit> =>
  () => {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#9fb6d4');
    const root = new THREE.Group();
    root.scale.setScalar(size);
    const ground = checked();
    ground.uniforms.uSize.value = size;
    const floor = new THREE.Mesh(new THREE.CircleGeometry(400 * Math.max(1, size), 64).rotateX(-Math.PI / 2), ground);
    const paint = (color: string) => new THREE.MeshLambertMaterial({ color });
    const [steel, orange, white] = [paint('#c9ced8'), paint('#ee6018'), paint('#f2f2f2')];
    const part = (shape: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number) => {
      const mesh = new THREE.Mesh(shape, material);
      mesh.position.set(x, y, z);
      root.add(mesh);
      return mesh;
    };
    const rod = (length: number) => new THREE.CylinderGeometry(0.022, 0.022, length, 16).rotateZ(Math.PI / 2);
    part(rod(1.4), orange, -6, 2.0, -4);
    for (const x of [-6.7, -5.3]) part(new THREE.BoxGeometry(0.07, 2, 0.07), steel, x, 1, -4);
    part(rod(1.4), orange, -3, 1.05, -4);
    for (const x of [-3.7, -2.3]) part(new THREE.BoxGeometry(0.07, 1.05, 0.07), steel, x, 0.52, -4);
    const wheel = part(new THREE.TorusGeometry(0.19, 0.018, 12, 40), orange, 3, 1.12, -4);
    part(new THREE.BoxGeometry(0.3, 1, 0.2), steel, 3, 0.5, -4.2);
    part(new THREE.BoxGeometry(1.6, 1.6, 1.6), white, 6, 0.8, -4.7);
    part(new THREE.BoxGeometry(4, 12, 4), steel, 0, 6, -12);
    part(new THREE.BoxGeometry(4, 0.05, 4), orange, 0, 12.01, -12);
    const sun = new THREE.DirectionalLight('#fff3dd', 2.4);
    sun.position.set(3, 6, 4).multiplyScalar(size);
    scene.add(floor, root, sun, new THREE.HemisphereLight('#dfeaff', '#6b7280', 1.6));

    const solids: Solid[] = [
      { x: 6 * size, z: -4.7 * size, half: [0.8 * size, 0.8 * size], top: 1.6 * size },
      { x: 3 * size, z: -4.2 * size, half: [0.15 * size, 0.1 * size], top: size },
      { x: 0, z: -12 * size, half: [2 * size, 2 * size], top: 12 * size },
    ];
    const venue: Venue = { ground: () => 0, solids, size, edge: 'fall' };
    const at = new THREE.Vector3();
    const reach = (x: number, y: number, z: number, from: THREE.Vector3) => (from.distanceTo(at.set(x, y, z).multiplyScalar(size)) < 0.85 * size ? at : null);
    const act: Act = {
      id: 'yard',
      scene,
      look: look({ bloom: 0.2, vignette: 0.1 }),
      spawn(cue) {
        const station = ORDER[Math.max(0, Math.floor(cue.bar - 1)) % ORDER.length];
        const [x, z] = STATIONS[station];
        return { at: new THREE.Vector3(x, station === 'tower' ? 12 : 0, z).multiplyScalar(size), yaw: 0 };
      },
      venue: () => venue,
      focus: (_, out) => out.set(0, 1.4, -4).multiplyScalar(size),
      grip(cue, { eye }) {
        const turn = 0.8 * Math.sin(cue.beat * 0.4);
        if (reach(-6, 2, -4, eye)) return { grip: 'hang', at, yaw: 0 };
        if (reach(-3, 1.05, -4, eye)) return { grip: 'hold', at, yaw: 0, apart: 0.5 };
        if (reach(3, 1.12, -4, eye)) return { grip: 'steer', at, yaw: 0, apart: 0.38, roll: turn };
        if (reach(6, 1.25, -3.9, eye)) return { grip: 'push', at, yaw: 0, apart: 0.4 };
        return null;
      },
      update(cue) {
        wheel.rotation.z = -0.8 * Math.sin(cue.beat * 0.4);
      },
      dispose: () => release(scene),
    };
    return act;
  };

/** In the middle of a crowd that knows the owner, with a stage to look at. A click throws them up, to come down hard. */
const crush: MakeAct<Kit> = ({ crowd }) => {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#2a2338');
  const ground = checked();
  scene.add(new THREE.Mesh(new THREE.CircleGeometry(400, 64).rotateX(-Math.PI / 2), ground));
  const block = new THREE.Mesh(new THREE.BoxGeometry(8, 1.2, 5), new THREE.MeshLambertMaterial({ color: '#ee6018' }));
  block.position.set(0, 0.6, 0);
  const sun = new THREE.DirectionalLight('#fff3dd', 2.4);
  sun.position.set(-3, 6, 4);
  scene.add(block, sun, new THREE.HemisphereLight('#dfeaff', '#6b7280', 1.6));
  const venue: Venue = { ground: () => 0, solids: [{ x: 0, z: 0, half: [4, 2.5], top: 1.2 }], bounds: { x: 0, z: 0, radius: 40 } };
  return {
    id: 'crush',
    scene,
    look: look({ bloom: 0.2, vignette: 0.1 }),
    spawn: () => ({ at: new THREE.Vector3(1, 0, 16), yaw: 0 }),
    venue: () => venue,
    focus: (_, out) => out.set(0, 2, 0),
    press(_, { body, velocity }) {
      body.launch(velocity.x, 17, velocity.z);
      return true;
    },
    update(cue, owner) {
      crowd.update(cue, { shape: 'ring', present: 1, hype: 0.35 + 0.4 * cue.kick, clear: 8, land: false, glow: 0.4, owner });
      scene.add(crowd.group);
    },
    dispose() {
      crowd.group.removeFromParent();
      release(scene);
    },
  };
};

export const RUNNING_ORDER: readonly Slot<Kit>[] = [
  { id: 'yard', title: 'The yard', from: 1, make: yard(1), seam: 'cut', lead: 0, tail: 0 },
  { id: 'tiny', title: 'The yard, two centimetres tall', from: 25, make: yard(0.02), seam: 'mix', lead: 1, tail: 1 },
  { id: 'giant', title: 'The yard, as big as a hill', from: 49, make: yard(50), seam: 'mix', lead: 1, tail: 1 },
  { id: 'crush', title: 'In the crowd', from: 73, make: crush, seam: 'mix', lead: 1, tail: 1 },
];
const PRODUCTION: Production<Kit> = {
  order: RUNNING_ORDER,
  score: { beatAt, cueAt, timeOfBar, timeOfBeat },
  end: 98,
  throwable: buildThrown,
  async kit(host, soft) {
    const crowd = buildCrowd(host.workers, soft);
    return { host, soft, crowd, dispose: () => crowd.dispose() };
  },
};
export const prepareShow = (host: Host, clock: { currentTime: number }, options: ShowOptions) => direct(PRODUCTION, host, clock, options);
