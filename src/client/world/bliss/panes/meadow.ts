import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { seeded } from '../../whitepill/stage/kit';
import { cheer, type Pose, type Troupe } from '../../whitepill/monuments/troupe';
import { type Cue, timeOfBeat } from '../score';
import { Fitout, furniture } from './fitout';
import { SHUT } from './last';
import { stride } from './stride';

type Height = (x: number, z: number) => number;

/** The people who were in the meeting, still at their table, and everybody else, who comes over the brow. */
const CREW = 9;
const TABLE = { x: 0.6, z: -32.6, apart: 0.92 } as const;
const MIDDLE = 4;
const T = {
  /** The one in the middle sees somebody, gets up, and lets go. A beat later so does everybody. */
  sees: timeOfBeat(101),
  stands: timeOfBeat(101.6),
  drops: timeOfBeat(104),
  all: timeOfBeat(105),
  over: timeOfBeat(100.8),
} as const;
const GRAVITY = 18;
const STEP = 1.15;

const { lerp, clamp, smoothstep } = THREE.MathUtils;
const STAND: Pose = { neck: [-0.1, 0, 0], armL: [0, 0, -0.12], armR: [0.1, 0, 0.16], forearmL: [-0.2, 0, 0], forearmR: [-0.9, 0, 0] };
const SEATED: Pose = { lift: -0.436, thighL: [-1.45, 0, 0], thighR: [-1.45, 0, 0], shinL: [1.45, 0, 0], shinR: [1.45, 0, 0], armL: [-0.72, 0, 0], armR: [-0.72, 0, 0], forearmL: [-0.8, 0, 0.3], forearmR: [-0.8, 0, -0.3] };
/** Arms out, chin up: ready to go over backwards. */
const OPEN: Pose = { neck: [-0.34, 0, 0.08], armL: [-0.25, 0, -1.45], armR: [-0.25, 0, 1.45], forearmL: [-0.15, 0, -0.1], forearmR: [-0.15, 0, 0.1] };
const LYING: Pose = { neck: [0.3, 0.25, 0], armL: [-0.1, 0, -1.9], armR: [-0.1, 0, 1.7], forearmL: [-0.3, 0, -0.5], forearmR: [-0.2, 0, 0.3], thighL: [-0.75, 0, 0], shinL: [1.15, 0, 0], thighR: [-0.12, 0, 0.12], shinR: [0.1, 0, 0] };
const ROLLING: Pose = { armL: [-3, 0, -0.1], armR: [-3, 0, 0.1], thighL: [0.05, 0, 0], thighR: [0.05, 0, 0] };
const PARTS = ['body', 'neck', 'armL', 'armR', 'forearmL', 'forearmR', 'thighL', 'thighR', 'shinL', 'shinR', 'footL', 'footR'] as const;
function between(a: Pose, b: Pose, k: number): Pose {
  if (k <= 0) return a;
  if (k >= 1) return b;
  const pose: Pose = { lift: lerp(a.lift ?? 0, b.lift ?? 0, k), eyes: lerp(a.eyes ?? 1, b.eyes ?? 1, k) };
  for (const part of PARTS) {
    const from = a[part] ?? [0, 0, 0];
    const to = b[part] ?? [0, 0, 0];
    pose[part] = [lerp(from[0], to[0], k), lerp(from[1], to[1], k), lerp(from[2], to[2], k)];
  }
  return pose;
}

type End = 'lie' | 'cheer' | 'open' | 'roll' | 'run';
type Runner = {
  crew: boolean;
  /** Where they sit or come up from, where they stop, and where they end up. */
  from: readonly [number, number];
  stop: readonly [number, number];
  to: readonly [number, number];
  size: number;
  color: THREE.Color;
  dice: number;
  /** When they let go of the laptop, how hard it goes up, and when they set off again. */
  drops: number;
  up: number;
  goes: number;
  pace: number;
  end: End;
};

/** One laptop, in two pieces: the half with the keys, and the lid, hinged at the origin. */
function laptop() {
  const tinted = (geometry: THREE.BufferGeometry, color: string) => {
    const c = new THREE.Color(color);
    const { count } = geometry.getAttribute('position');
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: count }, () => [c.r, c.g, c.b]).flat(), 3));
    return geometry;
  };
  const base = mergeGeometries([
    tinted(new RoundedBoxGeometry(0.46, 0.026, 0.32, 3, 0.012), '#ccd5e2'),
    tinted(new RoundedBoxGeometry(0.4, 0.006, 0.14, 2, 0.002).translate(0, 0.012, -0.045), '#1a2438'),
    tinted(new RoundedBoxGeometry(0.15, 0.004, 0.09, 2, 0.0015).translate(0, 0.012, 0.09), '#aab6c8'),
  ])!;
  const lid = mergeGeometries([tinted(new RoundedBoxGeometry(0.46, 0.32, 0.018, 3, 0.008).translate(0, 0.16, 0), '#ccd5e2'), tinted(new RoundedBoxGeometry(0.43, 0.285, 0.004, 2, 0.0015).translate(0, 0.162, 0.009), '#8fd0ff')])!;
  return { base, lid };
}

/** What was behind the last window: a hill, a meeting that has only just noticed it is on one, and everybody else on their way. */
export async function buildMeadow(foot: THREE.Vector3, heightAt: Height, troupe: Troupe, colors: readonly string[], sky: THREE.Texture) {
  await furniture(['conference-table', 'task-chair']);
  const random = seeded(1999);
  const group = new THREE.Group();
  const table = { x: foot.x + TABLE.x, z: foot.z + TABLE.z, y: 0 };
  table.y = heightAt(table.x, table.z) - 0.05;
  const seat = (i: number) => [table.x + (i - MIDDLE) * TABLE.apart, table.z - 0.95] as const;

  const fit = new Fitout();
  for (const side of [-1, 1]) fit.prop('conference-table', [side * 2.12, 0, 0], 0, 1.2, 0.8);
  for (let i = 0; i < CREW; i++) fit.prop('task-chair', [(i - MIDDLE) * TABLE.apart, heightAt(...seat(i)) - table.y - 0.04, -1.08], Math.PI + 0.12 * Math.sin(i * 2.3), 1.12);
  const wood = fit.merge();
  wood.setAttribute('color', wood.getAttribute('paint'));
  const stuff = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, envMap: sky, envMapIntensity: 0.4 });
  const meeting = new THREE.Mesh(wood, stuff);
  meeting.position.set(table.x, table.y, table.z);
  meeting.castShadow = meeting.receiveShadow = true;

  const paint = colors.map((color) => new THREE.Color(color));
  const runners: Runner[] = Array.from({ length: troupe.count }, (_, i) => {
    const crew = i < CREW;
    const dice = (i * 0.618034 + 0.31) % 1;
    const color = paint[i % paint.length];
    const size = 1.12 + 0.12 * random();
    if (crew) {
      const at = seat(i);
      const a = lerp(-1.25, 1.25, i / (CREW - 1)) + (random() - 0.5) * 0.2;
      const near = 5 + 5 * dice;
      const end = (['cheer', 'lie', 'open', 'cheer', 'lie', 'cheer', 'open', 'lie', 'cheer'] as const)[i];
      return {
        crew,
        from: at,
        stop: at,
        to: [foot.x + Math.sin(a) * near * 1.25, foot.z - Math.cos(a) * near],
        size,
        color,
        dice,
        drops: i === MIDDLE ? T.drops : T.all + 0.22 * dice,
        up: i === MIDDLE ? 0 : 1 + 4 * dice,
        goes: T.all + 0.1 + 0.3 * dice,
        pace: 9.5 + 1.6 * random(),
        end,
      };
    }
    const n = i - CREW;
    const wide = n / (troupe.count - CREW - 1) - 0.5;
    const x = 2 + wide * 74 + (random() - 0.5) * 1.6;
    const stop = 1.5 + 5.5 * random();
    const roll = i % 7 === 3;
    const end: End = roll ? 'roll' : (['run', 'cheer', 'run', 'lie', 'open'] as const)[i % 5];
    return {
      crew,
      from: [x * 0.94, stop - 13 - 3 * random()],
      stop: [x, stop],
      to: [x * 0.8 + (random() - 0.5) * 5, stop + 25 + 9 * random()],
      size,
      color,
      dice,
      drops: T.all + 0.06 + 0.4 * dice,
      up: 3 + 6.5 * random(),
      goes: T.all + 0.35 + 0.5 * dice,
      pace: 8.4 + 3 * random(),
      end,
    };
  });

  const { base, lid } = laptop();
  const shell = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.45, envMap: sky, envMapIntensity: 0.9 });
  const bases = new THREE.InstancedMesh(base, shell, troupe.count);
  const lids = new THREE.InstancedMesh(lid, shell, troupe.count);
  for (const mesh of [bases, lids]) {
    mesh.frustumCulled = false;
    mesh.castShadow = true;
  }
  group.add(meeting, bases, lids);

  const m = new THREE.Matrix4();
  const hinge = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const other = new THREE.Quaternion();
  const e = new THREE.Euler();
  const at = new THREE.Vector3();
  const goal = new THREE.Vector3();
  const one = new THREE.Vector3(1.25, 1.25, 1.25);

  /** Under the right arm of somebody standing at x, z, on its edge and shut. */
  function carried(x: number, y: number, z: number, turn: number, size: number, out: THREE.Vector3, spin: THREE.Quaternion) {
    out.set(x - Math.cos(turn) * 0.36 * size, y + 0.66 * size, z + Math.sin(turn) * 0.36 * size);
    spin.setFromEuler(e.set(0.1, turn, 1.45, 'YXZ'));
  }

  return {
    group,
    /** Where the table is, for whoever wants to run round it. */
    table: { x: table.x, z: table.z, half: [4.3, 0.75] as const, top: table.y + 0.95 },
    /** Everybody's laptop is on the ground by then. */
    dropped: T.drops + Math.sqrt((2 * 0.8) / GRAVITY),
    all: T.all + 0.5,
    update(cue: Cue, owner: { at: THREE.Vector3; eye: THREE.Vector3 }) {
      const { time } = cue;
      group.visible = time > SHUT;
      if (!group.visible) return;
      runners.forEach((runner, i) => {
        const { crew, from, stop, to, size, color, dice, drops, up, goes, pace, end } = runner;
        // Up to where they stop, and then on to where they end up.
        const first = Math.hypot(stop[0] - from[0], stop[1] - from[1]);
        const second = Math.hypot(to[0] - stop[0], to[1] - stop[1]);
        const arrives = T.over + 0.55 * dice + first / 7.4;
        const near = crew ? first : clamp(first - 7.4 * (arrives - time), 0, first);
        const brake = 0.5;
        const ends = goes + second / pace + brake / 2;
        const left = ends - time;
        const gone = time < goes ? 0 : left > brake ? pace * (time - goes) : second - (pace * Math.max(0, left) ** 2) / (2 * brake);
        const settled = smoothstep(time, ends - 0.25, ends + 0.15);
        const k = gone / second;
        const j = first > 0 ? near / first : 1;
        let x = gone > 0 ? lerp(stop[0], to[0], k) : lerp(from[0], stop[0], j);
        let z = gone > 0 ? lerp(stop[1], to[1], k) : lerp(from[1], stop[1], j);
        // Nobody runs into the owner: everybody bends round them, a little even from far off.
        const [dx, dz] = [x - owner.at.x, z - owner.at.z];
        const d = Math.hypot(dx, dz) || 1e-3;
        const clear = Math.sqrt(d * d + 2.2) / d;
        x = owner.at.x + dx * clear;
        z = owner.at.z + dz * clear;
        const heading = gone > 0 ? Math.atan2(to[0] - stop[0], to[1] - stop[1]) : Math.atan2(stop[0] - from[0], stop[1] - from[1]);
        const toward = Math.atan2(owner.eye.x - x, owner.eye.z - z);
        const running = gone > 0 ? 1 - settled : crew ? 0 : smoothstep(arrives - time, -0.1, 0.12);
        const facing = crew && gone <= 0 ? 0 : heading + Math.atan2(Math.sin(toward - heading), Math.cos(toward - heading)) * (1 - running) * (end === 'run' && gone > 0 ? 0 : 1);
        const ground = heightAt(x, z);
        const [sx, sz] = [Math.sin(heading) * 0.5, Math.cos(heading) * 0.5];
        const slope = heightAt(x + sx, z + sz) - heightAt(x - sx, z - sz);
        const steps = (gone > 0 ? first + gone : near) / STEP;

        let pose: Pose;
        let y = ground;
        let tilt = 0;
        let roll = 0;
        if (crew && gone <= 0) {
          const stands = i === MIDDLE ? T.stands : T.drops - 0.25 + 0.3 * dice;
          const rise = smoothstep(time, stands, stands + 0.32);
          // Blinking in the light: left, right, up, and then at whoever is standing in the grass.
          const lost = 1 - smoothstep(time, T.sees + (i === MIDDLE ? 0 : 0.5 + 0.3 * dice), T.sees + 0.25 + (i === MIDDLE ? 0 : 0.5 + 0.3 * dice));
          const looks = Math.sin((time - SHUT) * 3.4 + dice * 6) * lost;
          const gaze = Math.atan2(Math.sin(toward), Math.cos(toward)) * (1 - lost);
          const sit: Pose = { ...SEATED, neck: [-0.35 * lost * smoothstep(time, SHUT + 0.3, SHUT + 0.8), clamp(looks * 0.8 + gaze, -1.2, 1.2), 0], eyes: Math.abs(((time * 1.6 + dice) % 1) - 0.5) < 0.07 ? 0.1 : 1 };
          pose = between(sit, { ...STAND, neck: [-0.08, clamp(gaze, -1.2, 1.2), 0] }, rise);
          y += lerp(0.06, 0, rise);
        } else {
          pose = between(end === 'roll' && gone > 1.5 ? ROLLING : stride(steps, STEP / size, slope), STAND, 1 - running);
          if (time > drops - 0.05) {
            // Hands in the air from the moment they are empty.
            const free = smoothstep(time, drops - 0.05, drops + 0.25) * (end === 'roll' && gone > 1.5 ? 0 : 1);
            const wave = Math.sin(cue.beat * Math.PI * 2 + dice * 6) * 0.25;
            pose = {
              ...pose,
              armL: [lerp(pose.armL?.[0] ?? 0, -2.6, free), 0, lerp(pose.armL?.[2] ?? 0, -0.45 + wave, free)],
              armR: [lerp(pose.armR?.[0] ?? 0, -2.6, free), 0, lerp(pose.armR?.[2] ?? 0, 0.45 + wave, free)],
              neck: [-0.25 * free, 0, 0],
            };
          }
          if (end === 'roll' && gone > 0) {
            const over = smoothstep(gone, 0.6, 2.4);
            roll = (Math.PI / 2) * over;
            tilt = (gone / 0.42) * over;
            y += 0.34 * over + 0.12 * Math.abs(Math.sin(gone * 1.3)) * over * (1 - settled);
          }
          if (settled > 0) {
            if (end === 'cheer') pose = between(pose, cheer(cue.beat + dice, 1), settled);
            else if (end === 'open') pose = between(pose, OPEN, settled);
            else if (end === 'lie') {
              const down = clamp((time - ends) / 0.36, 0, 1) ** 2;
              pose = between(between(pose, OPEN, settled), LYING, smoothstep(time, ends + 0.25, ends + 0.6));
              tilt = -1.42 * down;
              y += 0.14 * down;
            }
          }
        }
        if (crew && gone > 0) {
          // Over the table, not round it.
          const off = (z - table.z) / 1.35;
          const over = Math.max(0, 1 - off * off);
          y += 1.25 * over;
          const tuck = smoothstep(over, 0, 0.6);
          pose = {
            ...pose,
            thighL: [lerp(pose.thighL?.[0] ?? 0, -1.5, tuck), 0, 0],
            shinL: [lerp(pose.shinL?.[0] ?? 0, 1.3, tuck), 0, 0],
            thighR: [lerp(pose.thighR?.[0] ?? 0, -0.4, tuck), 0, 0],
            shinR: [lerp(pose.shinR?.[0] ?? 0, 1.7, tuck), 0, 0],
          };
        }
        troupe.set(i, { x, y, z, turn: facing, tilt, roll, size, color }, pose);

        // The laptop: on the table, under an arm, in the air, in the grass.
        let open = 0;
        if (time < drops) {
          const bob = running * 0.05 * Math.sin(steps * Math.PI * 2);
          carried(x, y + bob, z, facing, size, at, q);
          if (crew) {
            const stands = i === MIDDLE ? T.stands : T.drops - 0.25 + 0.3 * dice;
            const take = smoothstep(time, stands, stands + 0.3);
            goal.set(from[0] + 0.02, table.y + 0.93, table.z - 0.32);
            at.lerpVectors(goal, at, take);
            q.slerpQuaternions(other.setFromEuler(e.set(0, Math.PI, 0)), q.clone(), take);
            open = 1.9 * (1 - take);
          }
        } else {
          const stands = heightAt(stop[0], stop[1]);
          carried(stop[0], stands, stop[1], crew ? 0 : Math.atan2(owner.eye.x - stop[0], owner.eye.z - stop[1]), size, at, q);
          const age = time - drops;
          const drift = 0.6 + 1.6 * dice;
          const way = dice * 40;
          const flight = (up + Math.sqrt(up * up + 2 * GRAVITY * (at.y - stands))) / GRAVITY;
          const t = Math.min(age, flight);
          const land = clamp(age / flight, 0, 1);
          at.x += Math.sin(way) * drift * t;
          at.z += Math.abs(Math.cos(way)) * drift * t;
          at.y += up * t - (GRAVITY / 2) * t * t;
          at.y = Math.max(at.y, heightAt(at.x, at.z) + 0.05);
          other.setFromEuler(e.set(up * 1.6 * (1 - land) + 0.1, way * (0.3 + 0.7 * land), up * (1 - land), 'YXZ'));
          q.slerp(other, smoothstep(land, 0, 0.35));
          open = 2.1 * Math.sin(land * Math.PI) + 0.5 * Math.exp(-Math.max(0, age - flight) * 9) * Math.sin(Math.max(0, age - flight) * 26);
        }
        m.compose(at, q, one);
        bases.setMatrixAt(i, m);
        hinge.makeRotationX(Math.PI / 2 - Math.max(0, open)).setPosition(0, 0.016, -0.15);
        lids.setMatrixAt(i, m.multiply(hinge));
      });
      troupe.commit();
      troupe.mesh.visible = true;
      troupe.mesh.renderOrder = 0;
      group.add(troupe.mesh);
      bases.instanceMatrix.needsUpdate = lids.instanceMatrix.needsUpdate = true;
    },
    /** Where and when somebody lands on their back in the grass. */
    flops: runners.flatMap(({ end, to, goes, pace, stop }, i) => (end === 'lie' ? [{ id: i, at: new THREE.Vector3(to[0], heightAt(...to), to[1]), time: goes + Math.hypot(to[0] - stop[0], to[1] - stop[1]) / pace + 0.6 }] : [])),
    dispose() {
      troupe.mesh.removeFromParent();
      for (const thing of [wood, stuff, base, lid, shell, bases, lids]) thing.dispose();
      group.clear();
    },
  };
}
