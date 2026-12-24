import * as THREE from 'three';
import { look, release, type Act, type Host, type MakeAct } from '../../src/client/world/concert/act';
import type { Crowd } from '../../src/client/world/concert/crowd/crowd';
import { direct, type Production, type ShowOptions, type Slot } from '../../src/client/world/concert/director';
import { clinging, holding, Line, pad, ride, riding, sprung, swing, swinging, trough, type Pad, type Rail, type Rope } from '../../src/client/world/concert/rides';
import type { Solid, Venue } from '../../src/client/world/concert/venue';
import { buildThrown } from '../../src/client/world/bliss/throw';
import { beatAt, cueAt, timeOfBar, timeOfBeat } from '../../src/client/world/bliss/score';
import { buildCrowd, type Gathering } from '../../src/client/world/whitepill/crowd';

export { DURATION, timeOfBar } from '../../src/client/world/bliss/score';

/**
 * A place no show has: one of everything the engine gives a place builder, on plain ground, to try it and to see that
 * it still works. `--show yard`, with the acts `yard`, `rides`, `tiny`, `giant` and `crush`.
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

/** Where each bar of the rides puts somebody down. */
const STOPS = [
  [0, 0, 4.5],
  [8, 0, 6],
  [-8, 6, 5],
  [-16, 0, 0.5],
  [18, 12, 1],
] as const;

const stop = ({ bar }: { bar: number }) => STOPS[Math.max(0, Math.floor(bar - 13)) % STOPS.length];

/** One of each ride, side by side: a pad, a rail, a zip, a rope and a slide. Jump to get on and to get off. */
const rides: MakeAct<Kit> = ({ host }) => {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#9fb6d4');
  const ground = checked();
  const paint = (color: string, side: THREE.Side = THREE.FrontSide) => new THREE.MeshLambertMaterial({ color, side });
  const [steel, orange, blue] = [paint('#c9ced8'), paint('#ee6018'), paint('#3f7fd9', THREE.DoubleSide)];
  const part = (shape: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0) => {
    const mesh = new THREE.Mesh(shape, material);
    mesh.position.set(x, y, z);
    scene.add(mesh);
    return mesh;
  };
  part(new THREE.CircleGeometry(400, 64).rotateX(-Math.PI / 2), ground);
  const sun = new THREE.DirectionalLight('#fff3dd', 2.4);
  sun.position.set(3, 6, 4);
  scene.add(sun, new THREE.HemisphereLight('#dfeaff', '#6b7280', 1.6));
  const line = (...points: [number, number, number][]) => new Line(points.map((at) => new THREE.Vector3(...at)));

  const spring: Pad = { kind: 'pad', at: new THREE.Vector3(0, 0.12, 0), radius: 1.2, to: new THREE.Vector3(0, 6, -14), high: 3.5 };
  const plate = part(new THREE.CylinderGeometry(1.2, 1.25, 0.12, 40), orange, 0, 0.06, 0);
  part(new THREE.BoxGeometry(5, 6, 5), steel, 0, 3, -14);

  const rail: Rail = { kind: 'rail', how: 'grind', speed: 13, line: line([8, 0.9, 2], [8, 1, -10], [13, 2.4, -24], [6, 4.6, -40], [6, 3, -56]) };
  const zip: Rail = { kind: 'zip', how: 'zip', way: 1, speed: 15, line: line([-8, 8.7, 4], [-8, 7, -22], [-8, 4.4, -52]) };
  part(new THREE.TubeGeometry(rail.line.curve, 200, 0.05, 12), orange, 0, -0.05, 0);
  part(new THREE.TubeGeometry(zip.line.curve, 80, 0.018, 8), steel);
  part(new THREE.BoxGeometry(3, 6, 3), steel, -8, 3, 5);
  const trolley = part(new THREE.CylinderGeometry(0.02, 0.02, 0.62, 12).rotateZ(Math.PI / 2), orange);

  const rope: Rope = { kind: 'rope', top: new THREE.Vector3(-16, 9, -3), length: 8 };
  const strand = part(new THREE.CylinderGeometry(0.018, 0.018, 1, 10).translate(0, -0.5, 0), orange);
  part(new THREE.BoxGeometry(6, 0.2, 0.2), steel, -16, 9.1, -3);

  const slide = line([18, 12, 0], [18, 9.6, -12], [22, 6.4, -25], [18, 3.4, -38], [17, 1.2, -52], [17, 1.8, -58]);
  const [wide, deep] = [4.4, 2.2];
  const sheet = new THREE.PlaneGeometry(1, 1, 24, 240);
  const spots = sheet.getAttribute('position');
  const [at, way, side] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let i = 0; i < spots.count; i++) {
    const [across, along] = [spots.getX(i) * 2, (0.5 - spots.getY(i)) * slide.length];
    side
      .crossVectors(slide.way(along, way), new THREE.Vector3(0, 1, 0))
      .setY(0)
      .normalize();
    slide.at(along, at).addScaledVector(side, (across * wide) / 2);
    spots.setXYZ(i, at.x, at.y + deep * Math.abs(across) ** 3 - 0.02, at.z);
  }
  sheet.computeVertexNormals();
  part(sheet, blue);

  const chute = trough(slide, wide, deep, () => 0);
  const on = { slide: false };
  const venue: Venue = {
    ground: (x, z, y) => chute(x, z, y),
    solids: [
      { x: 0, z: -14, half: [2.5, 2.5], top: 6 },
      { x: -8, z: 5, half: [1.5, 1.5], top: 6 },
      { x: 0, z: 0, radius: 1.2, top: 0.12 },
    ],
    edge: 'fall',
  };
  return {
    id: 'rides',
    scene,
    look: look({ bloom: 0.2, vignette: 0.1 }),
    spawn: (cue) => ({ at: new THREE.Vector3(...stop(cue)), yaw: 0 }),
    venue(_, owner) {
      on.slide = owner.at.y > 0.3 && Math.abs(owner.at.x - slide.at(slide.nearest(owner.at, true), at).x) < wide / 2 && owner.at.z < 0.5;
      venue.slick = on.slide ? 1 : 0;
      return venue;
    },
    focus: (cue, out) => out.set(stop(cue)[0], 4, -60),
    play(cue, owner) {
      if (pad(spring, cue, owner)) host.sound('bounce', 1);
      for (const track of [rail, zip]) if (ride(track, cue, owner) === 'on') host.sound(track === rail ? 'spark' : 'click', 1);
      if (swing(rope, cue, owner) === 'pull') host.sound('rustle', 0.6);
    },
    prompt(cue, owner) {
      if (riding(rail, owner, cue.time) || riding(zip, owner, cue.time)) return 'Space to hop off';
      return swinging(rope, owner, cue.time) ? 'W to pull, Space to let go' : null;
    },
    grip: (cue, owner) => holding(rail, owner, cue) ?? holding(zip, owner, cue) ?? clinging(rope, owner, cue),
    update(cue, owner) {
      plate.position.y = 0.06 + 0.1 * sprung(spring, cue, owner);
      const bar = holding(zip, owner, cue);
      if (bar && bar !== 'fly') trolley.position.copy(bar.at);
      else zip.line.at(1, trolley.position);
      const held = swinging(rope, owner, cue.time);
      strand.position.copy(rope.top);
      strand.scale.y = rope.length;
      strand.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), held?.up ?? new THREE.Vector3(0, 1, 0));
    },
    dispose: () => release(scene),
  };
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
  { id: 'rides', title: 'Things to get on', from: 13, make: rides, seam: 'cut', lead: 0, tail: 0 },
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
