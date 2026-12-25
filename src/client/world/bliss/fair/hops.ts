import * as THREE from 'three';
import type { Host } from '../../concert/act';
import type { Owner } from '../../concert/owner';
import { pad, sprung, type Pad } from '../../concert/rides';
import type { Solid } from '../../concert/venue';
import { clamp01, pop } from '../../whitepill/stage/kit';
import { ramp, type Cue } from '../score';
import { buildClouds, SINKS } from '../toys/cloud';
import { BACK, buildDuck, CROWN, HEAD } from '../toys/duck';
import type { Bloom } from '../toys/flowers';
import { GRAVITY } from '../../../player';
import type { Rise } from './rise';
import { land, PERCH, springs, T } from './way';

/** Clouds that came down to be stood on: where each is, how high its top is over the grass, and the way it lies. The first is a jump up. The low ones stay clear of the crowd, which passes people along right behind them. */
const CLOUDS: readonly (readonly [x: number, z: number, high: number, yaw: number])[] = [
  [-9.6, 75.4, 0.75, 0.2],
  [-17.7, 71.2, 3.3, 0.7],
  [-26.5, 66, 5.6, 1],
  [-33, 57, 7.6, 1.3],
  [-37.5, 47.5, 9.4, 1.5],
];
/** The duck floats at the top of them, and looks back over the meadow. Turned any further to the slide, its head is in the way of whoever it throws there. */
const DUCK = { x: -36, z: 35.5, high: 8.3, yaw: -0.35 } as const;
/** Metres somebody is thrown from one to another, and up from one they do not want to leave. */
const FURTHEST = 17;
const UPWARDS = 5;
/** How quickly the air puts right whoever drifts off the way there, a second. */
const HOMING = 7;
const DROPS = 70;
const SHOWERS = 4;
/** Seconds rain takes to reach the grass, and a shower lasts. */
const FALLS = 0.5;
const SHOWER = 1.5;

/** Up the side of the meadow on clouds, one to the next by looking at it, to the back of a rubber duck the size of a house. It rains flowers under every hop. */
export async function buildHops(rise: Rise, sun: THREE.DirectionalLight) {
  const clouds = await buildClouds(CLOUDS.length, sun);
  const duck = await buildDuck();
  const group = new THREE.Group();
  group.add(clouds.group, duck.group);
  const last = CLOUDS.length;
  const pads = [...CLOUDS.map(([x, z]) => [x, z] as const), [DUCK.x, DUCK.z] as const].map(
    ([x, z], i): Pad => ({ kind: i === last ? 'duck' : `cloud-${i}`, at: new THREE.Vector3(x, 0, z), radius: i === last ? 4.1 : 3.1, to: new THREE.Vector3(), high: UPWARDS }),
  );
  const up = (i: number, time: number) => clamp01((time - springs(pads[i].at.x, pads[i].at.z) - 0.1) / 0.7);
  /** Once the kites are shut the clouds go back up where they belong. The duck stays. */
  const left = (time: number) => ramp(time, T.shut, T.home + 0.4);
  const here = (i: number, time: number) => up(i, time) >= 1 && (i === last || time < T.shut);
  /** The first one comes up under the feet of whoever stands there. The others are over everybody's head from the start. */
  const risen = (i: number, time: number) => (i ? 1 : up(0, time) ** 2 * (3 - 2 * up(0, time)));
  /** The second hill is steep: anything lifted only by the ground under its middle would have its upper edge in the slope, and whoever stands there. */
  const lift = (i: number) => {
    const { x, z } = pads[i].at;
    let most = rise.at(x, z);
    for (const a of [0, 1, 2, 3]) most = Math.max(most, rise.at(x + (a < 2 ? 3 : -3), z + (a % 2 ? 3 : -3)));
    return most;
  };
  const top = (i: number, time: number) => {
    const { x, z } = pads[i].at;
    const over = i === last ? DUCK.high + BACK + 0.3 * Math.sin(time * 1.1) : CLOUDS[i][2] * risen(i, time) + (i ? 0.12 * Math.sin(time * 1.3 + i * 2) : 0);
    return land(x, z) + lift(i) + over;
  };
  const way = new THREE.Vector3();
  const look = new THREE.Vector3();
  /** Where whoever stands on one is thrown: to whatever they look at, or straight up. */
  const aim = (i: number, cue: Cue, owner: Owner) => {
    const { at, to } = pads[i];
    look
      .copy(owner.body.wish.way.lengthSq() > 0.1 ? owner.body.wish.way : owner.ahead)
      .setY(0)
      .normalize();
    let best = 0.6;
    to.copy(at);
    pads[i].high = i === last ? 8 : UPWARDS;
    const consider = (x: number, y: number, z: number, high: number, reach: number) => {
      const away = way.set(x - at.x, 0, z - at.z).length();
      const wanted = way.divideScalar(Math.max(1e-6, away)).dot(look);
      if (away < 1 || away > reach || wanted <= best) return;
      best = wanted;
      to.set(x, y, z);
      pads[i].high = high;
    };
    for (let j = 0; j <= last; j++) if (j !== i && here(j, cue.time)) consider(pads[j].at.x, top(j, cue.time), pads[j].at.z, 2.4, FURTHEST);
    if (i === last) consider(PERCH.x + 0.3, PERCH.y + rise.at(PERCH.x, PERCH.z), PERCH.z, 4, 60);
  };
  const solids = [...CLOUDS.map(([x, z, , yaw]): Solid => ({ x, z, yaw, top: 0, half: [2.55, 1.75], footing: 'soft' })), { x: DUCK.x, z: DUCK.z, yaw: DUCK.yaw, top: 0, half: [3.4, 2.2], footing: 'soft' } as Solid];
  const head: Solid = { x: DUCK.x + Math.cos(DUCK.yaw) * HEAD, z: DUCK.z - Math.sin(DUCK.yaw) * HEAD, radius: 1.75, top: 0, footing: 'soft' };
  const standing: Solid[] = [];
  /** The throw they are on now, and where it goes. */
  const bound = { from: -1, time: 0, to: new THREE.Vector3() };

  // A few hundred drops, each falling as long as its shower lasts.
  const showers = Array.from({ length: SHOWERS }, () => new THREE.Vector4(0, 0, 0, 99));
  const floors = Array.from({ length: SHOWERS }, () => 0);
  const seeds = new Float32Array(DROPS * SHOWERS * 4);
  for (let i = 0; i < DROPS * SHOWERS; i++) {
    const a = i * 2.39996;
    const r = Math.sqrt(((i % DROPS) + 0.5) / DROPS);
    seeds.set([Math.cos(a) * r * 2.5, Math.sin(a) * r * 1.8, (i * 0.618034) % 1, Math.floor(i / DROPS)], i * 4);
  }
  const drop = new THREE.InstancedBufferGeometry();
  drop.setAttribute('position', new THREE.PlaneGeometry(0.014, 0.42).attributes.position);
  drop.setIndex([0, 2, 1, 2, 3, 1]);
  drop.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds, 4));
  drop.instanceCount = DROPS * SHOWERS;
  const rain = new THREE.Mesh(
    drop,
    new THREE.ShaderMaterial({
      uniforms: { showers: { value: showers }, floors: { value: floors } },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        attribute vec4 seed;
        uniform vec4 showers[${SHOWERS}];
        uniform float floors[${SHOWERS}];
        varying float vShown;
        void main() {
          vec4 from = showers[int(seed.w)];
          float age = from.w - seed.z * ${(SHOWER - FALLS).toFixed(2)};
          float k = age / ${FALLS.toFixed(2)};
          vec3 at = vec3(from.x + seed.x, mix(from.y, floors[int(seed.w)], clamp(k, 0.0, 1.0) * clamp(k, 0.0, 1.0)), from.z + seed.y);
          vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), cameraPosition - at));
          vShown = step(0.0, k) * step(k, 1.0);
          gl_Position = projectionMatrix * viewMatrix * vec4(at + side * position.x + vec3(0.0, position.y, 0.0), 1.0);
          if (vShown < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        }`,
      fragmentShader: 'void main() { gl_FragColor = vec4(0.86, 0.95, 1.0, 0.62); }',
    }),
  );
  rain.frustumCulled = false;
  const ropes = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.035, 0.035, 1, 8).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ color: '#f6f1e2', roughness: 0.8 }), 3);
  ropes.castShadow = true;
  ropes.frustumCulled = false;
  group.add(rain, ropes);

  /** The last hops off a cloud, newest first. */
  const hops = ({ deeds: { log } }: Owner, time: number, within: number) => {
    const found: { id: number; cloud: number; time: number }[] = [];
    for (let n = log.length - 1; n >= 0 && found.length < SHOWERS; n--) {
      const { id, kind, time: when } = log[n];
      if (when <= time && when > time - within && kind.startsWith('cloud-')) found.push({ id, cloud: Number(kind.slice(6)), time: when });
    }
    return found;
  };
  const [matrix, turn, spot, size, tied, along] = [new THREE.Matrix4(), new THREE.Quaternion(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];

  return {
    group,
    floor(time: number): readonly Solid[] {
      standing.length = 0;
      pads.forEach((_, i) => {
        if (!(here(i, time) || (i === 0 && up(0, time) > 0 && time < T.shut))) return;
        const y = top(i, time);
        standing.push(Object.assign(solids[i], { top: y, bottom: y - (i === last ? 4.6 : 1.4) }));
        if (i === last) standing.push(Object.assign(head, { top: y - BACK + CROWN - 0.15, bottom: y - 1.2 }));
      });
      return standing;
    },
    play(cue: Cue, owner: Owner, host: Host, dt: number) {
      // Held keys bend a throw, so it is bent back, unless they mean to go somewhere else.
      const { at, velocity } = owner;
      if (bound.from >= 0 && (owner.body.riding || (owner.grounded && cue.time > bound.time + 0.1) || owner.deeds.last(pads[bound.from].kind)?.time !== bound.time)) bound.from = -1;
      if (bound.from >= 0) {
        const fall = velocity.y + Math.sqrt(Math.max(0, velocity.y ** 2 + 2 * GRAVITY * (at.y - bound.to.y)));
        const left = Math.max(0.12, fall / GRAVITY);
        way.subVectors(bound.to, at).setY(0);
        const back = owner.body.wish.way.dot(way) < -0.3 * way.length();
        way.divideScalar(left).sub(look.copy(velocity).setY(0)).clampLength(0, 9);
        if (!back) owner.body.shove(way.x * Math.min(1, HOMING * dt), way.z * Math.min(1, HOMING * dt));
      }
      pads.forEach((spring, i) => {
        if (!here(i, cue.time)) return;
        spring.at.y = top(i, cue.time);
        aim(i, cue, owner);
        // Whoever runs on would be over the edge before the next kick, so it throws them as they get there.
        const { way } = owner.body.wish;
        const leaving = (owner.at.x - spring.at.x) * way.x + (owner.at.z - spring.at.z) * way.z > 0.9;
        if (!pad(spring, leaving && spring.to.distanceTo(spring.at) > 1 ? { ...cue, driving: false } : cue, owner)) return;
        Object.assign(bound, { from: spring.to.distanceTo(spring.at) > 1 ? i : -1, time: cue.time });
        bound.to.copy(spring.to);
        host.sound(i === last ? 'squeak' : 'bounce', i === last ? 1 : 0.6);
        if (i !== last) host.sound('rustle', 0.5);
      });
    },
    prompt(cue: Cue, owner: Owner): string | null {
      const { at } = pads[0];
      return here(0, cue.time) && cue.time < T.plant && owner.grounded && owner.at.y < top(0, cue.time) - 0.4 && Math.hypot(owner.at.x - at.x, owner.at.z - at.z) < 4.2 ? 'Space to jump on the cloud' : null;
    },
    /** Flowers under every cloud somebody has hopped off, once its rain is down. */
    blooms: (owner: Owner, time: number): Bloom[] =>
      hops(owner, time, 30).map(({ id, cloud, time: when }) => {
        const { x, z } = pads[cloud].at;
        return { id, at: spot.clone().set(x, land(x, z), z), born: when + FALLS + 0.15, radius: 2.4 };
      }),
    update(cue: Cue, owner: Owner) {
      const { time } = cue;
      CLOUDS.forEach(([x, z, , yaw], i) => {
        const pressed = sprung(pads[i], cue, owner);
        const grown = pop(up(i, time));
        const gone = left(time);
        spot.set(x, top(i, time) + SINKS + 0.5 * pressed + 60 * gone * gone, z);
        matrix.compose(spot, turn.setFromAxisAngle(UP, yaw), size.set(1 - 0.12 * pressed, 1 + 0.3 * pressed, 1 - 0.12 * pressed).multiplyScalar(Math.max(1e-4, grown * (1 - gone ** 4))));
        clouds.set(i, matrix);
      });
      clouds.update(time);
      const pressed = sprung(pads[last], cue, owner);
      const grown = pop(up(last, time));
      duck.group.visible = ropes.visible = grown > 0.01;
      duck.group.position.set(DUCK.x, top(last, time) - BACK + 0.35 * pressed, DUCK.z);
      duck.group.rotation.set(0.03 * Math.sin(time * 0.8), DUCK.yaw + 0.05 * Math.sin(time * 0.5), 0.05 * Math.sin(time * 0.9 + 1) + 0.03 * pressed);
      duck.group.scale.set(1 - 0.05 * pressed, 1 + 0.1 * pressed, 1 - 0.05 * pressed).multiplyScalar(Math.max(1e-4, grown));
      for (let i = 0; i < 3; i++) {
        const a = i * 2.1 + 0.6;
        spot.set(DUCK.x + Math.cos(a) * 7.5, 0, DUCK.z + Math.sin(a) * 7.5);
        spot.y = land(spot.x, spot.z) + rise.at(spot.x, spot.z) - 0.1;
        tied.set(Math.cos(a) * 1.6, -2.2, Math.sin(a) * 1.4).add(duck.group.position);
        along.subVectors(tied, spot);
        const long = along.length();
        ropes.setMatrixAt(i, matrix.compose(spot, turn.setFromUnitVectors(UP, along.divideScalar(long)), size.set(1, long, 1)));
      }
      ropes.instanceMatrix.needsUpdate = true;
      const falling = hops(owner, time, SHOWER);
      rain.visible = falling.length > 0;
      showers.forEach((shower, n) => {
        const hop = falling[n];
        if (!hop) return void shower.set(0, 0, 0, 99);
        const { x, z } = pads[hop.cloud].at;
        shower.set(x, top(hop.cloud, time) - 1.4, z, time - hop.time);
        floors[n] = land(x, z) + rise.at(x, z);
      });
    },
    dispose() {
      clouds.dispose();
      duck.dispose();
      for (const mesh of [rain, ropes]) {
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
      }
      ropes.dispose();
    },
  };
}
const UP = new THREE.Vector3(0, 1, 0);
