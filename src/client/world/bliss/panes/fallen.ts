import * as THREE from 'three';
import type { Solid } from '../../concert/venue';
import { seeded } from '../../whitepill/stage/kit';
import { RADIUS } from '../../../player';
import { type Cue, timeOfBar } from '../score';
import { LAND } from './fall';
import { type Baked, buildPanes, type PaneLight, type PaneSpec, type Way } from './index';
import { LAST, SHUT } from './last';

/** What was left of the canyon: the last windows come down all round whoever has landed, and stand where they stuck. */
const NEAR = 12;
const COUNT = 58;
const SIXTEENTH = (timeOfBar(2) - timeOfBar(1)) / 16;
const SPEED = 46;
const TAKES = 0.42;
const DEEP = 0.7;
/** Half as thick as one is to walk into. */
const THICK = 0.55;
/** As high as somebody's eyes get on a jump. The lean of one is in their way up to there. */
const EYES = 3.2;
const WAYS: readonly Way[] = ['gulp', 'burst', 'fold', 'slam', 'flush', 'roll', 'shatter', 'deflate', 'tear'];
const ROOMS: readonly Baked[] = ['meeting', 'charts', 'chat', 'files', 'video', 'inbox', 'calendar', 'cubicles', 'nested', 'updates', 'hourglass'];

type Slab = {
  x: number;
  y: number;
  z: number;
  width: number;
  height: number;
  yaw: number;
  pitch: number;
  roll: number;
  /** When it hits the ground, and when it closes if nobody has closed it sooner. */
  hits: number;
  goes: number;
  way: Way;
  room: Baked;
};
export type Fallen = Awaited<ReturnType<typeof buildFallen>>;

const { clamp, lerp } = THREE.MathUtils;

function scatter(foot: THREE.Vector3, heightAt: (x: number, z: number) => number): Slab[] {
  const random = seeded(31);
  const front = foot.z - LAST.away;
  const slabs: Slab[] = [];
  for (let i = 0; slabs.length < COUNT; i++) {
    // Further out the more there are, and further still when there is no room left at that distance.
    const far = slabs.length / COUNT + 0.0016 * (i - slabs.length);
    const angle = i * 2.399963 + random();
    const away = 14 + 42 * far + 5 * random();
    const [dx, dz] = [Math.sin(angle) * away, Math.cos(angle) * away];
    const width = 4.4 + away * 0.14 + 4 * random();
    // The way to the last window stays open, and so does everything in front of it.
    if (foot.z + dz < front + 7 || (dz < 0 && Math.abs(dx) < 15 + 0.9 * Math.abs(dz))) continue;
    const [x, z] = [foot.x + dx, foot.z + dz];
    if (slabs.some((other) => Math.hypot(other.x - x, other.z - z) < (other.width + width) * 0.4)) continue;
    slabs.push({
      x,
      z,
      y: heightAt(x, z),
      width,
      height: width * (0.64 + 0.2 * random()),
      yaw: Math.atan2(-dx, -dz) + (random() - 0.5) * 0.9,
      pitch: -(0.06 + 0.42 * random() ** 1.6),
      roll: (random() - 0.5) * 0.5,
      hits: 0,
      goes: 0,
      way: WAYS[Math.floor(random() * WAYS.length)],
      room: ROOMS[Math.floor(random() * ROOMS.length)],
    });
  }
  // The furthest come down first and the crashes walk in; then they go, from behind the owner round both sides to the front.
  const off = ({ x, z }: Slab) => Math.abs(Math.atan2(x - foot.x, foot.z - z));
  const away = ({ x, z }: Slab) => Math.hypot(x - foot.x, z - foot.z);
  const steps = Math.floor((SHUT - 0.3 - timeOfBar(25)) / SIXTEENTH);
  [...slabs].sort((a, b) => away(b) - away(a)).forEach((slab, i) => (slab.hits = LAND + SIXTEENTH * (Math.floor((i / COUNT) * 9.99) - 1)));
  [...slabs].sort((a, b) => off(b) - off(a)).forEach((slab, i) => (slab.goes = timeOfBar(25) + SIXTEENTH * Math.floor((i / COUNT) * (steps + 0.99))));
  return slabs;
}

export async function buildFallen(foot: THREE.Vector3, heightAt: (x: number, z: number) => number, light: PaneLight, soft: boolean) {
  const slabs = scatter(foot, heightAt);
  const spec = ({ width, height, room, way }: Slab, i: number): PaneSpec => ({ width, height, room, way, glow: 1.2, seed: (i * 0.618034) % 1 });
  const [near, far] = await Promise.all([buildPanes(slabs.slice(0, NEAR).map(spec), 'hero'), buildPanes(slabs.slice(NEAR).map(spec), 'mid')]);
  const group = new THREE.Group();
  for (const panes of [near, far]) {
    panes.light(light);
    group.add(panes.mesh);
  }
  near.mesh.renderOrder = 3;
  const which = (i: number) => (i < NEAR ? ([near, i] as const) : ([far, i - NEAR] as const));

  const at = new THREE.Vector3();
  const up = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const turn = new THREE.Euler();
  const one = new THREE.Vector3(1, 1, 1);
  const m = new THREE.Matrix4();
  const point = new THREE.Vector3();

  function pose(i: number, time: number, out: THREE.Matrix4): THREE.Matrix4 {
    const { x, y, z, height, yaw, pitch, roll, hits } = slabs[i];
    const wait = Math.max(0, hits - time);
    const age = Math.max(0, time - hits);
    // It rings like a dropped tray, and leans back into rest.
    const rings = (soft ? 0.04 : 0.13) * Math.exp(-4.4 * age) * Math.sin(age * 21);
    turn.set(pitch * (1 - Math.exp(-9 * age)) + rings + wait * 0.7, yaw, roll + rings * 0.6 + wait * (i % 2 ? 1.1 : -1.1), 'YXZ');
    q.setFromEuler(turn);
    up.set(0, height / 2 - DEEP, 0).applyQuaternion(q);
    at.set(x, y + wait * SPEED, z).add(up);
    return out.compose(at, q, one);
  }

  const solids: Solid[] = [];
  /** How far along one somebody is from its middle, and how far in front of it. */
  const beside = (i: number, at: THREE.Vector3) => {
    const { x, z, yaw } = slabs[i];
    const [s, c] = [Math.sin(yaw), Math.cos(yaw)];
    return [(at.x - x) * c - (at.z - z) * s, (at.x - x) * s + (at.z - z) * c] as const;
  };
  /** How far behind its foot one hangs over whoever comes at it from the back. */
  const hangs = slabs.map(({ pitch }) => Math.tan(-pitch) * EYES);
  return {
    group,
    count: slabs.length,
    way: (i: number) => slabs[i].way,
    goes: (i: number) => slabs[i].goes,
    /** Where one hits the ground, when, and how wide it is. */
    hit: (i: number) => slabs[i],
    /** Where somebody who was in one is left standing: in front of it, facing the middle of everything. */
    stands: slabs.map(({ x, z }) => {
      const far = Math.hypot(foot.x - x, foot.z - z);
      const [sx, sz] = [x + ((foot.x - x) / far) * 1.1, z + ((foot.z - z) / far) * 1.1];
      return { x: sx, z: sz };
    }),
    middle: (i: number, time: number, out: THREE.Vector3) => out.setFromMatrixPosition(pose(i, time, m)),
    /** The one somebody is looking at. */
    aim(eye: THREE.Vector3, ahead: THREE.Vector3, time: number, shut: readonly number[]): number | null {
      let best = 0;
      let found: number | null = null;
      for (const [i, { width, height, hits }] of slabs.entries()) {
        if (time < hits || shut[i] <= time) continue;
        point.setFromMatrixPosition(pose(i, time, m)).sub(eye);
        const away = point.length();
        const miss = Math.acos(clamp(point.dot(ahead) / away, -1, 1)) / Math.atan2(Math.hypot(width, height) / 2, away);
        const score = 1.05 - miss - away * 0.004;
        if (score > best) [best, found] = [score, i];
      }
      return found;
    },
    /** Which way is out for somebody one has come down on, or null. */
    under(i: number, at: THREE.Vector3): readonly [x: number, z: number] | null {
      const { width, yaw } = slabs[i];
      const [along, before] = beside(i, at);
      const off = before + hangs[i] / 2;
      if (Math.abs(along) > width / 2 + 0.6 || Math.abs(off) > THICK + hangs[i] / 2 + 1.5) return null;
      const side = off < 0 ? -1 : 1;
      return [Math.sin(yaw) * side, Math.cos(yaw) * side];
    },
    /** What stands in the way now. Only the near ones: nobody gets to the rest in time. */
    solids(time: number, shut: readonly number[], at: THREE.Vector3): readonly Solid[] {
      solids.length = 0;
      slabs.forEach(({ x, y, z, width, height, yaw, hits }, i) => {
        if (time <= hits || time >= shut[i] || Math.hypot(x - foot.x, z - foot.z) >= 42) return;
        // Whoever is still inside one walks out of it. As a solid it would put them outside in a single frame.
        const [along, before] = beside(i, at);
        const back = hangs[i] / 2;
        if (Math.abs(along) < width / 2 + RADIUS - 0.05 && Math.abs(before + back) < THICK + back + RADIUS - 0.05) return;
        solids.push({ x: x - Math.sin(yaw) * back, z: z - Math.cos(yaw) * back, half: [width / 2, THICK + back], yaw, top: y + height * 0.9 });
      });
      return solids;
    },
    update(cue: Cue, shut: readonly number[], gusts: readonly { at: THREE.Vector3; age: number }[]) {
      const { time } = cue;
      slabs.forEach(({ hits }, i) => {
        const [panes, slot] = which(i);
        const k = (time - shut[i]) / TAKES;
        // Higher up than anybody looks it isn't drawn.
        if (k >= 1 || time < hits - 2) panes.close(slot, 1);
        else {
          panes.place(slot, pose(i, time, m));
          panes.close(slot, k, THREE.MathUtils.smoothstep(time, shut[i] - 0.14, shut[i] - 0.02));
        }
      });
      for (const panes of [near, far]) {
        panes.gusts(gusts);
        panes.update(cue);
      }
    },
    /** How many of them are still lit, 0 to 1. */
    lit: (time: number, shut: readonly number[]) => lerp(0, 1, shut.filter((at) => at > time).length / slabs.length),
    dispose() {
      near.dispose();
      far.dispose();
      group.clear();
    },
  };
}
