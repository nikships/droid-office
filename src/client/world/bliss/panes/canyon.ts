import * as THREE from 'three';
import { seeded } from '../../whitepill/stage/kit';
import { PALETTE } from '../act';
import { type Cue, ramp, timeOfBeat } from '../score';
import { AIR, type Baked, buildPanes, CARD, EVERY_WAY, type Panes, type PaneLight, type PaneSpec, ROOMS, roomLight, type Way } from './index';

/** The windows that close in front of the camera, one a beat, and which side of the road each hangs on. */
const HEROES: readonly { room: Baked; way: Way; x: number; y: number; turn: number; width: number; height: number; seed: number }[] = [
  { room: 'meeting', way: 'slam', x: -1.4, y: 0.4, turn: 0.2, width: 9.4, height: 6.8, seed: 0.1 },
  { room: 'charts', way: 'shatter', x: 2.6, y: -0.3, turn: -0.3, width: 8, height: 6.2, seed: 0.3 },
  { room: 'calendar', way: 'tear', x: -2.8, y: 0.8, turn: 0.32, width: 7.6, height: 6.4, seed: 0.1 },
  { room: 'inbox', way: 'flush', x: 1.8, y: 0.2, turn: -0.18, width: 8.8, height: 6.4, seed: 0.1 },
  { room: 'video', way: 'roll', x: -2.2, y: -0.2, turn: 0.26, width: 8.8, height: 6.4, seed: 0.5 },
  { room: 'nested', way: 'fold', x: 2.8, y: 0.6, turn: -0.3, width: 8, height: 6.4, seed: 0.5 },
  { room: 'mine', way: 'gulp', x: 0, y: 0.2, turn: 0, width: 13, height: 9, seed: 0.5 },
];
const STEP = 15;
const AHEAD = 12.5;
const LAST = HEROES.length - 1;
const LENGTH = 165;
/** The walls are drawn a stretch at a time, nearest first, and a stretch that is behind the camera or has gone isn't drawn. */
const STRETCH = 20;
const WALL_TAKES = 0.55;
/** Seconds a close takes, and how long before the beat its button starts to go in. */
const TAKES = 0.44;
const PRESS = 0.2;

const road = (z: number, into: THREE.Vector3) => into.set(5 * Math.sin(z * 0.034), 2.4 * Math.sin(z * 0.023), z);

export type Canyon = {
  group: THREE.Group;
  update(cue: Cue): void;
  camera(cue: Cue, camera: THREE.PerspectiveCamera): void;
  dispose(): void;
};

/** Thousands of windows on two walls with the abyss below, and a road between them that opens a beat at a time from the song's beat `first`. The last beat of the two bars is empty. */
export async function buildCanyon(first: number, soft: boolean): Promise<Canyon> {
  const random = seeded(2001);
  const step = soft ? 2.2 : STEP;
  const light: PaneLight = {
    sun: new THREE.Vector3(0.12, 0.34, -1).normalize(),
    sunColor: new THREE.Color('#ffe9bd').multiplyScalar(1.2),
    zenith: new THREE.Color(PALETTE.sky).multiplyScalar(0.55),
    horizon: new THREE.Color(PALETTE.haze).multiplyScalar(0.42),
    ground: new THREE.Color(PALETTE.deep).multiplyScalar(0.16),
    haze: new THREE.Color('#5c9cf0'),
    fog: 0.0075,
    glow: 1.1,
    hazeSun: 0.9,
  };

  type Placed = { spec: PaneSpec; at: THREE.Vector3; turn: THREE.Euler; goes: number };
  const wall: Placed[] = [];
  const centre = new THREE.Vector3();
  for (const side of [-1, 1])
    for (const layer of [0, 1])
      for (let y = -34; y < 38; ) {
        const tall = 2.6 + random() * 3.2;
        for (let z = 16 - random() * 6; z > -LENGTH; ) {
          const big = random() < 0.1 ? 1.7 : 1;
          const height = tall * big * (0.8 + 0.25 * random());
          const width = height * (1.2 + 0.45 * random());
          road(z, centre);
          // The walls lean apart towards the sky.
          const out = 12.5 + layer * 5 + Math.abs(y) * 0.12 + random() * 3.4 - (big > 1 ? 1.5 : 0);
          wall.push({
            spec: { width, height, room: ROOMS[Math.floor(random() * ROOMS.length)], way: EVERY_WAY[Math.floor(random() * EVERY_WAY.length)], seed: random(), glow: 0.3 + 1.05 * random() ** 0.7 },
            at: new THREE.Vector3(centre.x + side * out, y + tall / 2 + (random() - 0.5) * 0.8, z),
            turn: new THREE.Euler((random() - 0.5) * 0.08, -side * (0.92 + 0.3 * random()), (random() - 0.5) * 0.05, 'YXZ'),
            goes: 0,
          });
          z -= width * (0.62 + 0.14 * random());
        }
        y += tall * 0.92;
      }

  const heroes = HEROES.map((hero, k) => {
    const z = -k * step - AHEAD - (soft ? k * 0.4 : 0);
    const at = road(z, new THREE.Vector3());
    at.x += hero.x;
    at.y += hero.y;
    return { ...hero, at, beat: timeOfBeat(first + k) };
  });
  // Each beat takes twice as many of the rest with it as the beat before, outwards from the gap it left.
  for (const pane of wall) {
    const k = Math.min(LAST, Math.max(0, Math.floor(LAST + 1 + Math.log2(Math.max(random(), 0.004)) * 1.15)));
    pane.goes = heroes[k].beat + 0.05 + heroes[k].at.distanceTo(pane.at) / (k === LAST ? 420 : 90);
  }
  wall.sort((a, b) => b.at.z - a.at.z);
  const near = wall.filter((pane) => pane.at.z > -70 && Math.abs(pane.at.y) < 9 && Math.abs(pane.at.x - road(pane.at.z, centre).x) < 17);
  const far = wall.filter((pane) => !near.includes(pane));

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const one = new THREE.Vector3(1, 1, 1);
  const tone = new THREE.Color();
  const sum = new THREE.Color();
  // The big ones have to come much closer before anybody can tell, so they don't hold the others back.
  const stretches = Array.from({ length: Math.ceil((LENGTH + 20) / STRETCH) }, (_, i) =>
    ([['mid', near] as const, ['far', far] as const] as const).flatMap(([detail, all]) => [false, true].map((big) => ({ detail, placed: all.filter((pane) => Math.floor((16 - pane.at.z) / STRETCH) === i && pane.spec.height > 5 === big) }))),
  )
    .flat()
    .filter(({ placed }) => placed.length);
  const groups = await Promise.all(
    stretches.map(async ({ detail, placed }) => {
      const panes = await buildPanes(
        placed.map((pane) => pane.spec),
        detail,
      );
      placed.forEach((pane, i) => {
        panes.place(i, m.compose(pane.at, q.setFromEuler(pane.turn), one));
        sum.setScalar(0);
        for (const other of wall) {
          if (other === pane || Math.abs(other.at.z - pane.at.z) > 7 || Math.abs(other.at.y - pane.at.y) > 7) continue;
          const d = other.at.distanceTo(pane.at);
          if (d < 8) sum.add(tone.set(roomLight(other.spec.room)).multiplyScalar(0.9 / (2 + d)));
        }
        panes.spill(i, sum.add(tone.set(roomLight(pane.spec.room)).multiplyScalar(0.4)));
      });
      panes.schedule(
        placed.map((pane) => pane.goes),
        WALL_TAKES,
      );
      return {
        panes,
        cards: panes.asCards(),
        flat: CARD.far * Math.max(...placed.map((pane) => pane.spec.height)),
        front: Math.max(...placed.map((pane) => pane.at.z)) + 6,
        back: Math.min(...placed.map((pane) => pane.at.z)) - 6,
        gone: Math.max(...placed.map((pane) => pane.goes)) + WALL_TAKES,
      };
    }),
  );
  // Clear glass has to be drawn after what is behind it, so the one that breaks is on its own.
  const fronts: Panes[] = await Promise.all(
    [true, false].map((breaks) =>
      buildPanes(
        heroes.filter((hero) => (hero.way === 'shatter') === breaks).map(({ width, height, room, way, seed }) => ({ width, height, room, way, seed, glow: 1.05 })),
        'hero',
      ),
    ),
  );
  const slots = heroes.map((hero) => {
    const breaks = hero.way === 'shatter';
    return { panes: fronts[breaks ? 0 : 1], i: heroes.filter((other) => (other.way === 'shatter') === breaks).indexOf(hero) };
  });
  heroes.forEach((hero, k) => slots[k].panes.place(slots[k].i, m.compose(hero.at, q.setFromEuler(new THREE.Euler(0, hero.turn, 0)), one)));

  const uniforms = { ...Object.fromEntries(Object.entries(light).map(([key, value]) => [key, { value }])) };
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(900, 32, 20),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms,
      vertexShader: 'varying vec3 v; void main() { vec4 w = modelMatrix * vec4(position, 1.0); v = w.xyz - cameraPosition; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: `varying vec3 v; uniform vec3 sun, sunColor, zenith, ground, haze; uniform float hazeSun; ${AIR} void main() { gl_FragColor = vec4(air(normalize(v)), 1.0); }`,
    }),
  );
  dome.renderOrder = 1;

  const sheets = soft ? 160 : 320;
  const paper = new THREE.PlaneGeometry(0.42, 0.56, 3, 4);
  const seeds = new Float32Array(sheets * 4).map(() => random());
  paper.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds, 4));
  const loose = new THREE.InstancedMesh(
    paper,
    new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: { ...uniforms, time: { value: 0 }, here: { value: 0 }, gusts: { value: Array.from({ length: 4 }, () => new THREE.Vector4(0, 0, 0, -1)) } },
      vertexShader: /* glsl */ `
attribute vec4 seed;
uniform float time, here;
uniform vec4 gusts[4];
varying vec3 vWorld, vN;
varying vec2 vUv;
void main() {
  vUv = uv;
  float t = time * (0.5 + seed.w);
  // The same few hundred sheets are always the ones round the camera.
  float z = here + 4.0 - mod(seed.x * 64.0 + here * 1.0, 64.0);
  vec3 c = vec3(5.0 * sin(z * 0.034) + (seed.y - 0.5) * 24.0, (fract(seed.z - time * 0.012) - 0.5) * 26.0, z);
  c += vec3(sin(t * 0.9 + seed.x * 30.0), 0.5 * sin(t * 1.3 + seed.y * 30.0), 0.0) * 0.9;
  float spin = t * 1.6 + seed.z * 40.0;
  for (int i = 0; i < 4; i++) {
    if (gusts[i].w < 0.0) continue;
    vec3 to = gusts[i].xyz - c;
    float d = length(to), late = max(gusts[i].w - d / 42.0, 0.0);
    float pull = exp(-d / 12.0) * (1.0 - exp(-late * 5.0)) * exp(-late * 1.1);
    c += to * pull * 0.8;
    spin += pull * 9.0;
  }
  float a = spin, b = spin * 0.7 + seed.y * 9.0;
  mat3 X = mat3(1, 0, 0, 0, cos(a), sin(a), 0, -sin(a), cos(a)), Y = mat3(cos(b), 0, -sin(b), 0, 1, 0, sin(b), 0, cos(b));
  vec3 p = position;
  p.z += 0.12 * sin(p.y * 6.0 + spin * 2.0);
  mat3 T = Y * X;
  vN = T * vec3(0.0, -0.6 * cos(p.y * 6.0 + spin * 2.0), 1.0);
  vec4 w = vec4(c + T * p, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`,
      fragmentShader: /* glsl */ `
varying vec3 vWorld, vN;
varying vec2 vUv;
uniform vec3 sun, sunColor, zenith, ground, haze;
uniform float hazeSun, fog;
${AIR}
void main() {
  vec3 to = vWorld - cameraPosition;
  vec3 n = normalize(vN);
  // Paper glows when the light is behind it.
  float lit = abs(dot(n, sun));
  float line = step(0.5, fract(vUv.y * 11.0)) * step(0.14, vUv.x) * step(vUv.x, 0.84) * step(0.12, vUv.y) * step(vUv.y, 0.88);
  vec3 c = mix(vec3(0.95, 0.96, 1.0), vec3(0.45, 0.55, 0.78), line * 0.5) * (0.42 + 0.6 * lit * sunColor);
  gl_FragColor = vec4(mix(c, air(normalize(to)), 1.0 - exp(-fog * length(to))), 1.0);
}`,
    }),
    sheets,
  );
  loose.frustumCulled = false;

  const group = new THREE.Group();
  group.add(...fronts.map((panes) => panes.mesh), ...groups.flatMap(({ panes, cards }) => [panes.mesh, cards]), loose, dome);
  const every = [...fronts, ...groups.map(({ panes }) => panes)];
  for (const panes of every) panes.light(light);

  /** Metres along the road. Each close sucks the camera towards the gap, and it coasts until the next. */
  function travel(beat: number) {
    const b = beat - first;
    if (b <= 0) return b * step * 0.25;
    const k = Math.floor(b);
    // It waits for the window to go, and only then is it pulled through.
    const x = THREE.MathUtils.clamp((b - k - 0.42) / 0.58, 0, 1);
    const surge = k + 1 - (1 - x * x * (3 - 2 * x)) ** 1.6;
    return step * (soft ? b : 0.12 * b + 0.88 * surge);
  }
  const at = new THREE.Vector3();
  const ahead = new THREE.Vector3();

  return {
    group,
    update(cue) {
      const { time } = cue;
      heroes.forEach((hero, i) => {
        const press = ramp(time, hero.beat - PRESS, hero.beat - 0.02);
        slots[i].panes.close(slots[i].i, (time - hero.beat) / TAKES, press);
      });
      const recent = heroes
        .map((hero) => ({ at: hero.at, age: time - hero.beat - 0.12 }))
        .filter((gust) => gust.age >= 0 && !cue.soft)
        .slice(-4);
      for (const panes of every) {
        panes.gusts(recent);
        panes.update(cue);
      }
      fronts[0].mesh.visible = time < heroes.find((hero) => hero.way === 'shatter')!.beat + TAKES;
      const here = -travel(cue.beat);
      for (const { panes, cards, flat, front, back, gone } of groups) {
        const drawn = time < gone && back < here + 4;
        cards.visible = drawn && here - front > flat;
        panes.mesh.visible = drawn && !cards.visible;
      }
      const u = loose.material.uniforms;
      u.time.value = time;
      u.here.value = here;
      for (let i = 0; i < 4; i++) {
        const gust = recent[i];
        if (gust) u.gusts.value[i].set(gust.at.x, gust.at.y, gust.at.z, gust.age);
        else u.gusts.value[i].w = -1;
      }
      dome.position.z = u.here.value;
    },
    camera(cue, camera) {
      const z = -travel(cue.beat);
      road(z, at);
      road(z - 20, ahead);
      camera.position.copy(at);
      // Bank into the bends, like something being pulled along.
      const bank = cue.soft ? 0 : (ahead.x - at.x) * 0.022;
      camera.up.set(bank, 1, 0).normalize();
      camera.lookAt(ahead.x, ahead.y + 0.6, ahead.z);
    },
    dispose() {
      for (const panes of every) panes.dispose();
      for (const mesh of [dome, loose]) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      loose.dispose();
      group.clear();
    },
  };
}
