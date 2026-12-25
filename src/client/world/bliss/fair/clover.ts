import * as THREE from 'three';
import { GRAVITY } from '../../../player';
import type { Host } from '../../concert/act';
import { AIR } from '../../concert/body';
import type { Owner } from '../../concert/owner';
import { pad, sprung, type Pad } from '../../concert/rides';
import { patch } from '../../whitepill/stage/kit';
import type { Cue } from '../score';
import { GROWS } from './planting';
import type { Rise } from './rise';
import { CLOVER, land, T } from './way';

const LEAF = 2.25;
const TOP = 0.52;
/** Metres a throw goes over the second hill at most, and those of one that goes straight up as nothing else is clear of it. */
const HIGHEST = 16;
const UPWARDS = 8;
const CHECKS = 20;
const FRAME = 1 / 60;

/** How far its edge is from its middle, `a` radians round from the notch: a heart in polar form. */
const edge = (a: number) => {
  const notch = Math.exp(-((a / 0.42) ** 2));
  const point = Math.exp(-(((Math.PI - Math.abs(a)) / 0.55) ** 2));
  return LEAF * (0.96 - 0.3 * notch + 0.2 * point);
};
/** How thick it is, 0 in the middle to 1 on the edge: a cushion that legs can walk up the side of. */
const swell = (k: number) => (k < 1 ? TOP * (1 - k ** 4) ** 0.8 : 0);

/** One heart-shaped leaf, its point at the origin and its notch towards +z, with a soft swollen top. */
function leaf(): THREE.BufferGeometry {
  const [rings, spokes] = [16, 72];
  const at: number[] = [];
  const index: number[] = [];
  for (let j = 0; j <= rings; j++)
    for (let i = 0; i <= spokes; i++) {
      const a = (i / spokes) * Math.PI * 2 - Math.PI;
      const k = j / rings;
      const r = edge(a) * k;
      const crease = 0.09 * Math.exp(-((Math.sin(a) * r) ** 2) * 22) * (1 - k);
      at.push(Math.sin(a) * r, swell(k) - crease, Math.cos(a) * r);
    }
  for (let j = 0; j < rings; j++)
    for (let i = 0; i < spokes; i++) {
      const n = j * (spokes + 1) + i;
      index.push(n, n + spokes + 1, n + 1, n + 1, n + spokes + 1, n + spokes + 2);
    }
  const made = new THREE.BufferGeometry();
  made.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  made.setIndex(index);
  made.computeVertexNormals();
  return made;
}

/** How high over the higher end a throw has to go, so that no ground on the way there comes up into it. Null if it cannot. */
function over(from: THREE.Vector3, to: THREE.Vector3, least: number, ground: (x: number, z: number) => number): number | null {
  const { lerp } = THREE.MathUtils;
  for (let high = least; high <= HIGHEST; high++) {
    const top = Math.max(from.y, to.y) + high;
    const up = Math.sqrt(2 * GRAVITY * (top - from.y));
    const lasts = up / GRAVITY + Math.sqrt((2 * (top - to.y)) / GRAVITY);
    const passes = (time: number) => {
      // A body goes along before it goes up, so it meets the ground of this frame at the height it had in the last one.
      const was = Math.max(0, time - FRAME);
      const share = (1 - Math.exp(-AIR * time)) / (1 - Math.exp(-AIR * lasts));
      return from.y + up * was - (GRAVITY * was * was) / 2 + 0.3 > ground(lerp(from.x, to.x, share), lerp(from.z, to.z, share));
    };
    let clear = true;
    for (let n = 1; n <= CHECKS && clear; n++) clear = passes(n * FRAME) && passes((n / CHECKS) * lasts);
    if (clear) return high;
  }
  return null;
}

/** A clover as big as a room. Each leaf throws whoever stands on it somewhere else on the next kick. */
export function buildClover(rise: Rise, to: readonly { to: (cue: Cue) => THREE.Vector3; high: number }[]) {
  let up = 0;
  const group = new THREE.Group();
  const y = land(CLOVER.x, CLOVER.z);
  const shape = leaf();
  const leaves = to.map(({ to: aim, high }, i) => {
    const turn = Math.PI / 4 + (i * Math.PI) / 2;
    const [x, z] = [CLOVER.x + Math.sin(turn) * (LEAF + 0.12), CLOVER.z + Math.cos(turn) * (LEAF + 0.12)];
    const pressed = { value: 0 };
    const mesh = new THREE.Mesh(
      shape,
      patch(
        new THREE.MeshPhysicalMaterial({ color: '#0f7a3a', roughness: 0.42, clearcoat: 0.7, clearcoatRoughness: 0.22, sheen: 0.7, sheenColor: new THREE.Color('#7be08a') }),
        'bliss-clover',
        { pressed },
        {
          head: 'uniform float pressed;\nvarying vec2 vLeaf;',
          vertex: { begin_vertex: /* glsl */ `vLeaf = position.xz;\n  { float r = length(position.xz) / ${LEAF.toFixed(2)}; transformed.y += pressed * 0.55 * (1.0 - smoothstep(0.0, 0.95, r)) * step(0.1, position.y); }` },
          fragmentHead: 'varying vec2 vLeaf;',
          fragment: {
            color_fragment: `{
          float r = length(vLeaf) / ${LEAF.toFixed(2)};
          float a = abs(atan(vLeaf.x, vLeaf.y));
          // The pale arrowhead every clover leaf wears, and veins running out to the edge.
          float mark = r + 0.16 * cos(a) - 0.52;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.80, 0.95, 0.72), 0.92 * smoothstep(0.10, 0.045, abs(mark)));
          float vein = abs(fract(a * 5.2 - r * 0.9) - 0.5);
          diffuseColor.rgb *= 1.0 + 0.16 * smoothstep(0.44, 0.5, vein) * smoothstep(0.1, 0.5, r);
          // Between those, for whoever stands on it, finer ones that branch off them and the cells they feed.
          float near = 1.0 - smoothstep(3.0, 9.0, length(vViewPosition));
          float fine = abs(fract(r * 15.0 + 1.6 * abs(fract(a * 5.2 - r * 0.9) - 0.5)) - 0.5);
          float cells = sin(vLeaf.x * 61.0 + 2.0 * sin(vLeaf.y * 23.0)) * sin(vLeaf.y * 57.0 + 2.0 * sin(vLeaf.x * 19.0));
          diffuseColor.rgb *= 1.0 + near * (0.13 * smoothstep(0.4, 0.5, fine) * smoothstep(0.1, 0.4, r) + 0.07 * cells);
          diffuseColor.rgb *= mix(1.0, 0.62, smoothstep(0.06, 0.0, abs(vLeaf.x)) * (1.0 - r));
        }`,
          },
        },
      ),
    );
    mesh.position.set(x, land(x, z), z);
    mesh.rotation.y = turn;
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    const spring: Pad = { kind: `leaf-${i}`, at: new THREE.Vector3(x, 0, z), radius: LEAF * 0.86, to: new THREE.Vector3(), high };
    return { mesh, pressed, spring, aim, high, turn };
  });
  /** Metres of leaf over the grass at x, z. */
  const thick = (x: number, z: number) => {
    let most = 0;
    if (Math.hypot(x - CLOVER.x, z - CLOVER.z) > 3 * LEAF) return most;
    for (const { spring, turn } of leaves) {
      const [dx, dz] = [x - spring.at.x, z - spring.at.z];
      const a = Math.atan2(dx, dz) - turn;
      most = Math.max(most, swell(Math.hypot(dx, dz) / edge(Math.atan2(Math.sin(a), Math.cos(a)))));
    }
    return most * up;
  };
  const underfoot = (x: number, z: number) => land(x, z) + rise.at(x, z) + thick(x, z);
  return {
    group,
    /** Where its middle is. */
    at: new THREE.Vector3(CLOVER.x, y, CLOVER.z),
    thick,
    /** Call before anything stands on it. */
    set: ({ time }: Cue) => void (up = rise.up(CLOVER.x, CLOVER.z, time)),
    play(cue: Cue, owner: Owner, host: Host) {
      // Off ground that is still coming up nobody gets away: it is under their feet again in the next frame.
      if (up < 0.9 || (cue.time > T.plant && cue.time < T.plant + GROWS)) return;
      for (const { spring, aim, high } of leaves) {
        if (Math.hypot(owner.at.x - spring.at.x, owner.at.z - spring.at.z) > spring.radius) continue;
        spring.to.copy(aim(cue));
        const raised = rise.at(spring.at.x, spring.at.z);
        spring.at.y = land(spring.at.x, spring.at.z) + TOP + raised;
        const clear = raised > 0 ? over(owner.at, spring.to, high, underfoot) : high;
        spring.high = clear ?? UPWARDS;
        if (clear === null) spring.to.copy(owner.at);
        if (pad(spring, cue, owner)) host.sound('bounce', 1);
      }
    },
    update(cue: Cue, owner: Owner) {
      for (const { pressed, spring } of leaves) pressed.value = sprung(spring, cue, owner) + 0.05 * cue.kick;
    },
    dispose() {
      shape.dispose();
      for (const { mesh } of leaves) mesh.material.dispose();
    },
  };
}
