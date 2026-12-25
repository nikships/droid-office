import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { seeded } from '../../whitepill/stage/kit';
import { type Deed, footprint, type Owner } from '../../concert/owner';
import type { Quarry } from '../../whitepill/monuments/materials';
import { cheer, type Pose, Troupe } from '../../whitepill/monuments/troupe';
import { type Cue, timeOfBeat } from '../score';
import { type Bed, DOWN, STOMPS, TOSS } from './bed';
import { Fitout, furniture } from './fitout';
import { LAST, SHUT } from './last';
import { stride } from './stride';

type Height = (x: number, z: number) => number;

/** The people who were in the meeting, still at their table; whoever was in each of the windows round about; and everybody else, who comes over the brow. */
const CREW = 9;
const TABLE = { x: 0.6, away: LAST.away + 2.4, apart: 0.92 } as const;
const MIDDLE = 4;
/** Four rows on the slope, the first two to both sides of the table, and more that never stop to look: they are still coming over the brow when the pipes do. */
const ROWS = [
  { many: 18, z: 33, gap: 6.5, wide: 30 },
  { many: 20, z: 26, gap: 7, wide: 36 },
  { many: 24, z: 16, gap: 0, wide: 38 },
  { many: 24, z: 9.5, gap: 0, wide: 42 },
  { many: 16, z: -5, gap: 0, wide: 34 },
  { many: 14, z: -8, gap: 0, wide: 32 },
  { many: 12, z: -8, gap: 0, wide: 24 },
  { many: 12, z: -8, gap: 0, wide: 20 },
  { many: 10, z: -8, gap: 0, wide: 18 },
] as const;
const LATE = 4;
/** The most laptops the owner has in the air, and how hard they throw one. */
const MINE = 6;
const THROWN = { ahead: 15, up: 6.5 } as const;
const BROW = ROWS.reduce((sum, { many }) => sum + many, 0);
/** The one in the middle sees somebody and gets up. The first landing has the laptop out of their hands. */
const T = {
  sees: timeOfBeat(100.6),
  stands: timeOfBeat(101.2),
  drops: DOWN + 0.1,
} as const;
/** Nobody stands in the hollow where the big one jumps. */
const HOLLOW = 6;
/** How much of a landing the furniture makes. */
const HEAVY = 0.42;
const GRAVITY = 18;
const STEP = 1.15;
/** How hard the table goes up. */
const FLIP = 15;
/** How high up a table or a chair its middle is. */
const HALFWAY = 0.46;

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
  kind: 'crew' | 'ring' | 'brow';
  /** Where they sit, stand or come up from, and where they stop. */
  from: readonly [x: number, z: number];
  stop: readonly [x: number, z: number];
  /** When they get to where they stop. */
  arrives: number;
  size: number;
  color: THREE.Color;
  dice: number;
  spare: number;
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

/**
 * What was behind the last window: a hill, and a meeting that has only just noticed it is on one. Whoever was in the
 * other windows is left standing on the grass at `stands` as each one closes, and everybody else is on their way.
 */
export async function buildMeadow(foot: THREE.Vector3, heightAt: Height, droid: THREE.BufferGeometry, colors: readonly string[], quarry: Quarry, stands: readonly { x: number; z: number }[], bed: Bed) {
  await furniture(['conference-table', 'task-chair']);
  const random = seeded(1999);
  const { sky } = quarry;
  const group = new THREE.Group();
  const troupe = new Troupe(CREW + stands.length + BROW, droid, quarry);
  const table = { x: foot.x + TABLE.x, z: foot.z - TABLE.away, y: 0 };
  table.y = heightAt(table.x, table.z) - 0.05;
  /** The big landing gets to the table, and to anybody else who stands about, and there it all goes. */
  const all = bed.reaches(TOSS, table.x, table.z);
  const thrown = ([x, z]: readonly [number, number]) => bed.reaches(TOSS, x, z);
  const seat = (i: number) => [table.x + (i - MIDDLE) * TABLE.apart, table.z - 0.95] as const;

  const stuff = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, envMap: sky, envMapIntensity: 0.4 });
  const made = (fit: Fitout) => {
    const geometry = fit.merge();
    geometry.setAttribute('color', geometry.getAttribute('paint'));
    return geometry;
  };
  // Both turn over about their own middles once they are in the air.
  const wood = made([-1, 1].reduce((fit, side) => fit.prop('conference-table', [side * 2.12, 0, 0], 0, 1.2, 0.8), new Fitout())).translate(0, -HALFWAY, 0);
  const chair = made(new Fitout().prop('task-chair', [0, 0, 0], Math.PI, 1.12)).translate(0, -HALFWAY, 0);
  const meeting = new THREE.Mesh(wood, stuff);
  const chairs = new THREE.InstancedMesh(chair, stuff, CREW);
  chairs.frustumCulled = false;
  meeting.castShadow = meeting.receiveShadow = chairs.castShadow = chairs.receiveShadow = true;

  const paint = colors.map((color) => new THREE.Color(color));
  const own = (i: number) => ({ color: paint[i % paint.length], size: 1.12 + 0.14 * random(), dice: (i * 0.618034 + 0.31) % 1, spare: random() });
  const runners: Runner[] = [];
  for (let i = 0; i < CREW; i++) {
    const at = seat(i);
    const { dice, ...looks } = own(i);
    const first = i === MIDDLE;
    runners.push({
      kind: 'crew',
      from: at,
      stop: at,
      arrives: 0,
      ...looks,
      dice,
      drops: first ? T.drops : all + 0.05 * dice,
      up: first ? 0 : 6 + 5 * dice,
      goes: all + 0.1 + 0.25 * dice,
      pace: 11 + 1.6 * random(),
      end: (['cheer', 'lie', 'open', 'cheer', 'lie', 'cheer', 'open', 'lie', 'cheer'] as const)[i],
    });
  }
  stands.forEach(({ x, z }, i) => {
    const { dice, ...looks } = own(i + 5);
    // Drawn in a little way, to whoever it is that has come down in the middle.
    const off = Math.hypot(x - foot.x, z - foot.z);
    const in_ = Math.max(8.5 / off, 1 - (5 + 5 * random()) / off);
    const stop = [foot.x + (x - foot.x) * in_, foot.z + (z - foot.z) * in_] as const;
    runners.push({
      kind: 'ring',
      from: [x, z],
      stop,
      arrives: 0,
      ...looks,
      dice,
      drops: thrown(stop) + 0.05 * dice,
      up: 8 + 5.5 * random(),
      goes: thrown(stop) + 0.1 + 0.4 * dice,
      pace: 8.6 + 2.6 * random(),
      end: (['cheer', 'open', 'run', 'cheer', 'lie', 'roll', 'cheer'] as const)[i % 7],
    });
  });
  for (const [row, { many, z, gap, wide }] of ROWS.entries())
    for (let n = 0; n < many; n++) {
      const i = runners.length;
      const { dice, ...looks } = own(i);
      const side = (n % 2) * 2 - 1;
      const x = foot.x + side * (gap + ((wide - gap) * (Math.floor(n / 2) + 0.2 + 0.6 * random())) / (many / 2));
      const stop = z + (random() - 0.5) * 3.4;
      // Half of them throw theirs up with everybody else, and the rest keep hold of it until a beat on the way past.
      const later = (n + row) % 2 === 1;
      const late = row >= LATE;
      runners.push({
        kind: 'brow',
        from: [foot.x + (x - foot.x) * 0.95, stop - 42],
        stop: [x, stop],
        arrives: late ? 0 : SHUT + 1.05 + 0.6 * dice + 0.08 * (3 - row),
        ...looks,
        dice,
        drops: late ? timeOfBeat(108 + (row - LATE) + Math.floor(random() * 4)) : later ? timeOfBeat(106 + Math.floor(random() * 6)) : thrown([x, stop]) + 0.05 * dice,
        up: 7.5 + 5.5 * random(),
        goes: late ? all + 0.42 * (row - LATE) + 0.5 * dice : thrown([x, stop]) + 0.1 + 0.4 * dice,
        pace: late ? 15 + 2 * random() : 13.6 - 0.5 * row + 1.8 * random(),
        end: late ? 'run' : n % 9 === 4 ? 'roll' : (['run', 'cheer', 'run', 'lie', 'cheer', 'run', 'open'] as const)[i % 7],
      });
    }

  const { base, lid } = laptop();
  const shell = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.45, envMap: sky, envMapIntensity: 0.9 });
  const bases = new THREE.InstancedMesh(base, shell, runners.length + MINE);
  const lids = new THREE.InstancedMesh(lid, shell, runners.length + MINE);
  for (const mesh of [bases, lids]) {
    mesh.frustumCulled = false;
    mesh.castShadow = true;
  }
  group.add(meeting, chairs, bases, lids, troupe.mesh);

  const m = new THREE.Matrix4();
  const hinge = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const other = new THREE.Quaternion();
  const e = new THREE.Euler();
  const at = new THREE.Vector3();
  const goal = new THREE.Vector3();
  const axis = new THREE.Vector3();
  const one = new THREE.Vector3(1.25, 1.25, 1.25);
  const whole = new THREE.Vector3(1, 1, 1);
  const none = new THREE.Matrix4().makeScale(0, 0, 0);
  const print = footprint();
  /** Where the owner was when everybody set off. */
  const here = new THREE.Vector3();

  /** Under the right arm of somebody standing at x, z, on its edge and shut. */
  function carried(x: number, y: number, z: number, turn: number, size: number, out: THREE.Vector3, spin: THREE.Quaternion) {
    out.set(x - Math.cos(turn) * 0.36 * size, y + 0.66 * size, z + Math.sin(turn) * 0.36 * size);
    spin.setFromEuler(e.set(0.1, turn, 1.45, 'YXZ'));
  }

  /** Where each of them is off to once they set off, seen from where the owner was then. */
  function bound({ kind, stop, dice, spare, end }: Runner): readonly [number, number] {
    const [dx, dz] = [stop[0] - here.x, stop[1] - here.z];
    const lane = (wide: number) => Math.sign(dx || 1) * (1.7 + 1.4 * spare + Math.min(Math.abs(dx) * 0.34, wide));
    if (kind === 'brow') {
      if (end === 'run') return [here.x + lane(12), here.z + 60];
      // Some go by and some stay, so there is somebody to dance with on every side.
      return [here.x + lane(12), here.z + (dice > 0.45 ? 4 + 20 * (dice - 0.45) : -2.5 - 16 * dice)];
    }
    if (kind === 'crew') {
      const round = Math.atan2(dx, dz) + ((stop[0] - table.x) / TABLE.apart) * -0.27;
      const near = 3.6 + 2.6 * spare;
      return [here.x + Math.sin(round) * near, here.z + Math.cos(round) * near];
    }
    // Whoever was behind the owner goes by on both sides towards the hill. The rest come and jump about round them.
    if (kind === 'ring' && dz > 5 && end !== 'cheer') return [here.x + lane(12), here.z - 9 - 12 * dice];
    const away = Math.hypot(dx, dz) || 1;
    const near = Math.min(away * 0.8, 3.4 + 6 * spare);
    return [here.x + (dx / away) * near + (dice - 0.5) * 2.4, here.z + (dz / away) * near];
  }
  /** Where somebody is on the ground at a moment, and how fast. */
  function place(runner: Runner, time: number, arrives = runner.arrives) {
    const { from, stop, goes, pace } = runner;
    const to = bound(runner);
    const first = Math.hypot(stop[0] - from[0], stop[1] - from[1]);
    const second = Math.hypot(to[0] - stop[0], to[1] - stop[1]) || 1e-3;
    const near = first ? clamp(first - 11 * (arrives - time), 0, first) : 0;
    const brake = 0.5;
    const ends = goes + second / pace + brake / 2;
    const left = ends - time;
    const gone = time < goes ? 0 : left > brake ? pace * (time - goes) : Math.max(0, second - (pace * Math.max(0, left) ** 2) / (2 * brake));
    const settled = smoothstep(time, ends - 0.25, ends + 0.15);
    const k = gone / second;
    const j = first ? near / first : 1;
    return {
      x: gone > 0 ? lerp(stop[0], to[0], k) : lerp(from[0], stop[0], j),
      z: gone > 0 ? lerp(stop[1], to[1], k) : lerp(from[1], stop[1], j),
      heading: gone > 0 ? Math.atan2(to[0] - stop[0], to[1] - stop[1]) : first ? Math.atan2(stop[0] - from[0], stop[1] - from[1]) : null,
      gone,
      run: gone > 0 ? first + gone : near,
      running: gone > 0 ? 1 - settled : first ? smoothstep(arrives - time, -0.1, 0.12) : 0,
      settled,
      ends,
    };
  }

  /** The table goes up and over whoever is standing there, and lands on its back behind them. */
  function flip(time: number) {
    const age = Math.max(0, time - all);
    const way = Math.hypot(here.x - table.x, here.z - table.z) || 1;
    const [dx, dz] = [(here.x - table.x) / way, (here.z - table.z) / way];
    goal.set(here.x + dx * 11 - dz * 4.5, 0, here.z + dz * 11 + dx * 4.5);
    goal.y = heightAt(goal.x, goal.z) + HALFWAY;
    const from = table.y + HALFWAY;
    const flight = (FLIP + Math.sqrt(FLIP * FLIP + 2 * GRAVITY * (from - goal.y))) / GRAVITY;
    const t = Math.min(age, flight);
    const k = t / flight;
    const after = Math.max(0, age - flight);
    at.set(lerp(table.x, goal.x, k), from + FLIP * t - (GRAVITY / 2) * t * t + 0.5 * Math.exp(-5 * after) * Math.abs(Math.sin(after * 9)), lerp(table.z, goal.z, k));
    q.setFromAxisAngle(axis.set(dz, 0, -dx), Math.PI * 3 * k);
    if (age <= 0) at.y += HEAVY * bed.tossed(time, table.x, table.z).up + bed.sinks(table.x, table.z);
    meeting.position.copy(at);
    meeting.quaternion.copy(q);
    return all + flight;
  }

  /** A laptop the owner threw: how long ago, and how far on its way down it is. */
  function hurled({ at: from, toward, time: goes }: Pick<Deed, 'at' | 'toward' | 'time'>, time: number, out: THREE.Vector3) {
    const age = time - goes;
    const rise = THROWN.up + THROWN.ahead * toward.y;
    let flight = 1;
    for (let pass = 0; pass < 3; pass++) {
      const under = heightAt(from.x + toward.x * THROWN.ahead * flight, from.z + toward.z * THROWN.ahead * flight) + 0.05;
      flight = (rise + Math.sqrt(Math.max(1, rise * rise + 2 * GRAVITY * (from.y - under)))) / GRAVITY;
    }
    const t = Math.min(age, flight);
    out.copy(from).addScaledVector(toward, THROWN.ahead * t);
    out.y += THROWN.up * t - (GRAVITY / 2) * t * t;
    out.y = Math.max(out.y, heightAt(out.x, out.z) + 0.05);
    return { age, land: clamp(age / flight, 0, 1), lands: goes + flight };
  }

  const flops: { id: number; at: THREE.Vector3; time: number }[] = [];
  return {
    group,
    /** Where the table is until it goes, for whoever wants to run round it. */
    hurled,
    table: { x: table.x, z: table.z, half: [4.3, 0.75] as const, top: table.y + 0.95 },
    flips: all,
    /** The first laptop is on the ground by then. */
    dropped: T.drops + Math.sqrt((2 * 0.8) / GRAVITY),
    all,
    /** The beats a few more go up on. */
    throws: STOMPS.slice(TOSS + 1),
    /** Where and when somebody lands on their back in the grass. */
    flops,
    /** When the table comes down, and where. */
    lands: Infinity,
    landing: new THREE.Vector3(),
    /** `freed` is when each of the windows round about closed. */
    update(cue: Cue, owner: Pick<Owner, 'at' | 'eye' | 'trail' | 'friends' | 'deeds'>, freed: readonly number[]) {
      const { time } = cue;
      group.visible = time > SHUT || freed.some((moment) => time > moment);
      if (!group.visible) return;
      here.copy((time > all && owner.trail.when(all, print)?.at) || owner.at);
      meeting.visible = chairs.visible = time > SHUT;
      this.lands = flip(time);
      this.landing.set(goal.x, goal.y - HALFWAY, goal.z);
      for (let i = 0; i < CREW; i++) {
        const [x, z] = seat(i);
        const age = Math.max(0, time - all - 0.012 * i);
        const dice = (i * 0.618034 + 0.2) % 1;
        const y = heightAt(x, z) - 0.09 + HALFWAY + (age > 0 ? 0 : HEAVY * bed.tossed(time, x, z).up * (0.8 + 0.4 * dice) + bed.sinks(x, z));
        const up = 6 + 4 * dice;
        const [vx, vz] = [(i - MIDDLE) * 2.3 + (dice - 0.5) * 3, -3.5 - 3 * dice];
        // Uphill it is met by the ground before it has come all the way down again.
        const flight = (2 * up) / (GRAVITY - 0.9 * vz);
        const t = Math.min(age, flight);
        at.set(x + vx * t, y + up * t - (GRAVITY / 2) * t * t, z - 0.13 + vz * t);
        at.y = Math.max(at.y, heightAt(at.x, at.z) + 0.36);
        const k = t / flight;
        q.setFromEuler(e.set(-(Math.PI / 2) * k * (dice > 0.5 ? 1 : 5), 0.12 * Math.sin(i * 2.3) + k * dice * 4, (dice - 0.5) * 2 * k, 'YXZ'));
        chairs.setMatrixAt(i, m.compose(at, q, whole));
      }
      chairs.instanceMatrix.needsUpdate = true;
      flops.length = 0;

      runners.forEach((runner, i) => {
        const { kind, stop, size, color, dice, spare, drops, up, end } = runner;
        const free = kind === 'ring' ? time - freed[i - CREW] - 0.12 : time - SHUT;
        if (free < 0) {
          troupe.hide(i);
          bases.setMatrixAt(i, none);
          lids.setMatrixAt(i, none);
          return;
        }
        const comes = kind === 'ring' ? Math.max(freed[i - CREW] + 1.4, SHUT + 0.5 + dice) : runner.arrives;
        const now = place(runner, time, comes);
        const { gone, running, settled, ends } = now;
        // Nobody runs into the owner: everybody bends round them, a little even from far off.
        const [dx, dz] = [now.x - owner.at.x, now.z - owner.at.z];
        const d = Math.hypot(dx, dz) || 1e-3;
        const clear = Math.sqrt(d * d + 2.2) / d;
        let x = owner.at.x + dx * clear;
        let z = owner.at.z + dz * clear;
        // And round the friends, who have to give up their places for nobody.
        for (const { at: friend } of owner.friends) {
          const [fx, fz] = [x - friend.x, z - friend.z];
          const off = Math.hypot(fx, fz) || 1e-3;
          if (off > 4) continue;
          const aside = Math.sqrt(off * off + 1.3 * (1 - off / 4)) / off;
          x = friend.x + fx * aside;
          z = friend.z + fz * aside;
        }
        const [bx, bz] = [x - bed.at.x, z - bed.at.z];
        const near = Math.hypot(bx, bz) || 1e-3;
        if (near < HOLLOW * 2) {
          const out = Math.sqrt(near * near + HOLLOW * HOLLOW * (1 - near / (HOLLOW * 2))) / near;
          x = bed.at.x + bx * out;
          z = bed.at.z + bz * out;
        }
        const toss = bed.tossed(time, x, z, 0.3 + 0.7 * spare);
        const toward = Math.atan2(owner.eye.x - x, owner.eye.z - z);
        const heading = now.heading ?? (kind === 'crew' ? 0 : toward);
        const ground = heightAt(x, z) + bed.lift(x, z);
        const [sx, sz] = [Math.sin(heading) * 0.5, Math.cos(heading) * 0.5];
        const slope = heightAt(x + sx, z + sz) - heightAt(x - sx, z - sz);
        const steps = now.run / STEP;
        // Blinking in the light, or at the last window: left, right, up, and then at whoever is standing in the grass.
        const spots = T.sees + (i === MIDDLE ? 0 : 0.35 + 0.7 * dice);
        const lost = kind === 'brow' ? 0 : 1 - smoothstep(time, spots, spots + 0.25);
        const still = kind === 'ring' && gone <= 0 && running < 0.5;
        // Until it is shut the last window is all there is to look at.
        const front = still ? Math.atan2(foot.x - x, foot.z - LAST.away - z) : heading;
        const watched = still && time < SHUT + 0.2 ? front : lerp(toward, toward + Math.sin(time * 2.1 + dice * 9) * 1.1, lost);
        const facing = kind === 'crew' && gone <= 0 ? 0 : heading + Math.atan2(Math.sin(watched - heading), Math.cos(watched - heading)) * (1 - running) * (end === 'run' && gone > 0 ? 0 : 1);

        let pose: Pose;
        let y = ground + toss.up;
        let tilt = 0;
        let roll = 0;
        const blink = Math.abs(((time * 1.6 + dice) % 1) - 0.5) < 0.07 ? 0.1 : 1;
        if (kind === 'crew' && gone <= 0) {
          const stood = i === MIDDLE ? T.stands : T.drops - 0.1 + 0.3 * dice;
          const rise = smoothstep(time, stood, stood + 0.32);
          const looks = Math.sin((time - SHUT) * 3.4 + dice * 6) * lost;
          const gaze = Math.atan2(Math.sin(toward), Math.cos(toward)) * (1 - lost);
          const sit: Pose = { ...SEATED, neck: [-0.35 * lost * smoothstep(time, SHUT + 0.3, SHUT + 0.8), clamp(looks * 0.8 + gaze, -1.2, 1.2), 0], eyes: blink };
          pose = between(sit, { ...STAND, neck: [-0.08, clamp(gaze, -1.2, 1.2), 0] }, rise);
          y += lerp(0.06, 0, rise);
        } else {
          pose = between(end === 'roll' && gone > 1.5 ? ROLLING : stride(steps, STEP / size, slope), STAND, 1 - running);
          if (still) {
            // Out of a window and into the grass: a hop, a look up, and a wave for anybody who comes close.
            const hop = Math.max(0, 1 - free / 0.4);
            y += 2.4 * hop * (1 - hop) * 1.3;
            const wave = smoothstep(9 - d, 0, 3) * (1 - lost * 0.6) * (1 - smoothstep(time, T.drops - 0.3, T.drops));
            const chin = time < SHUT + 0.2 ? -0.42 : -0.5 * lost;
            pose = { ...pose, eyes: blink, neck: [chin, 0.3 * Math.sin(time * 1.7 + dice * 11) * lost, 0], armL: [-2.7 * wave, 0, -0.12 - 0.3 * wave - 0.35 * wave * Math.sin(time * 11 + dice * 5)] };
          }
        }
        if (time > drops - 0.12) {
          // Hands in the air from the moment they are empty. The table goes the same way as what was on it.
          const threw = smoothstep(time, drops - 0.12, drops + 0.1) * (end === 'roll' && gone > 1.5 ? 0 : 1) * (kind === 'crew' && gone <= 0 && time < all - 0.12 ? 0 : 1);
          const wave = Math.sin(cue.beat * Math.PI * 2 + dice * 6) * 0.25;
          pose = {
            ...pose,
            armL: [lerp(pose.armL?.[0] ?? 0, -2.6, threw), 0, lerp(pose.armL?.[2] ?? 0, -0.45 + wave, threw)],
            armR: [lerp(pose.armR?.[0] ?? 0, -2.6, threw), 0, lerp(pose.armR?.[2] ?? 0, 0.45 + wave, threw)],
            neck: [lerp(pose.neck?.[0] ?? 0, -0.25, threw), (pose.neck?.[1] ?? 0) * (1 - threw), 0],
          };
        }
        if (end === 'roll' && gone > 0) {
          const over = smoothstep(gone, 0.6, 2.4);
          roll = (Math.PI / 2) * over;
          tilt = (gone / 0.42) * over;
          y += 0.34 * over + 0.12 * Math.abs(Math.sin(gone * 1.3)) * over * (1 - settled);
        }
        if (settled > 0) {
          if (end === 'cheer') pose = between(pose, cheer(cue.beat + 0.12 * dice, 1), settled);
          else if (end === 'open') pose = between(pose, OPEN, settled);
          else if (end === 'lie') {
            const down = clamp((time - ends) / 0.36, 0, 1) ** 2;
            pose = between(between(pose, OPEN, settled), LYING, smoothstep(time, ends + 0.25, ends + 0.6));
            tilt = -1.42 * down;
            y += 0.14 * down;
          }
        }
        if (toss.k > 0) {
          // Arms and legs out at the top, and the ones who went highest turn over on the way.
          const out = Math.sin(Math.PI * toss.k);
          const kick = Math.sin(time * 13 + dice * 9) * 0.35 * out;
          const flat = end === 'lie' && settled > 0;
          pose = {
            ...pose,
            armL: [lerp(pose.armL?.[0] ?? 0, -0.6 + kick, out), 0, lerp(pose.armL?.[2] ?? 0, -1.9, out)],
            armR: [lerp(pose.armR?.[0] ?? 0, -0.6 - kick, out), 0, lerp(pose.armR?.[2] ?? 0, 1.9, out)],
            thighL: [lerp(pose.thighL?.[0] ?? 0, -0.35 + kick, out), 0, -0.55 * out],
            thighR: [lerp(pose.thighR?.[0] ?? 0, -0.35 - kick, out), 0, 0.55 * out],
            shinL: [lerp(pose.shinL?.[0] ?? 0, 0.6, out), 0, 0],
            shinR: [lerp(pose.shinR?.[0] ?? 0, 0.6, out), 0, 0],
          };
          if (toss.big && spare > 0.35 && !flat && end !== 'roll') {
            const over = smoothstep(toss.k, 0.08, 0.9) * Math.PI * 2 * (dice > 0.5 ? 1 : -1);
            tilt += over;
            // About their middle, and not their feet.
            const waist = 0.75 * size;
            y += waist * (1 - Math.cos(over));
            x -= Math.sin(facing) * waist * Math.sin(over);
            z -= Math.cos(facing) * waist * Math.sin(over);
          }
        }
        if (end === 'lie' && time > ends + 0.3) flops.push({ id: i, at: new THREE.Vector3(x, ground, z), time: ends + 0.36 });
        troupe.set(i, { x, y, z, turn: facing, tilt, roll, size: size * smoothstep(free, 0, 0.12), color }, pose);

        // The laptop: on the table, under an arm, in the air, in the grass.
        let open = 0;
        if (time < drops) {
          const bob = running * 0.05 * Math.sin(steps * Math.PI * 2);
          carried(x, y + bob, z, facing, size, at, q);
          if (kind === 'crew') {
            const stood = i === MIDDLE ? T.stands : T.drops - 0.1 + 0.3 * dice;
            const take = smoothstep(time, stood, stood + 0.3);
            goal.set(stop[0] + 0.02, table.y + 0.93 + HEAVY * bed.tossed(time, table.x, table.z).up + bed.sinks(table.x, table.z), table.z - 0.32);
            at.lerpVectors(goal, at, take);
            q.slerpQuaternions(other.setFromEuler(e.set(0, Math.PI, 0)), q.clone(), take);
            open = 1.9 * (1 - take);
          }
        } else {
          const then = place(runner, drops, comes);
          carried(then.x, heightAt(then.x, then.z) + bed.tossed(drops, then.x, then.z, 0.3 + 0.7 * spare).up, then.z, kind === 'crew' ? 0 : Math.atan2(here.x - then.x, here.z - then.z), size, at, q);
          const age = time - drops;
          const way = dice * 40;
          const on = then.gone > 0 ? runner.pace * 0.55 : 0;
          const vx = Math.sin(way) * (0.6 + 1.6 * dice) + Math.sin(then.heading ?? 0) * on;
          const vz = Math.abs(Math.cos(way)) * (0.6 + 1.6 * dice) + Math.cos(then.heading ?? 0) * on;
          // Thrown off a slope it falls further than it went up.
          let flight = (2 * up) / GRAVITY;
          for (let pass = 0; pass < 2; pass++) flight = (up + Math.sqrt(Math.max(1, up * up + 2 * GRAVITY * (at.y - heightAt(at.x + vx * flight, at.z + vz * flight))))) / GRAVITY;
          const t = Math.min(age, flight);
          const land = clamp(age / flight, 0, 1);
          at.x += vx * t;
          at.z += vz * t;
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
      const mine = owner.deeds.all('hurl').slice(-MINE);
      for (let i = 0; i < MINE; i++) {
        const deed = mine[i];
        const n = runners.length + i;
        if (!deed) {
          bases.setMatrixAt(n, none);
          lids.setMatrixAt(n, none);
          continue;
        }
        const { age, land } = hurled(deed, time, at);
        q.setFromEuler(e.set(0.2 + 9 * (1 - land) * Math.min(1, age * 3), Math.atan2(deed.toward.x, deed.toward.z) + deed.id * (0.4 + land), 2.6 * (1 - land), 'YXZ'));
        m.compose(at, q, one);
        bases.setMatrixAt(n, m);
        hinge.makeRotationX(Math.PI / 2 - 2.1 * Math.sin(land * Math.PI) ** 0.6 - 0.02).setPosition(0, 0.016, -0.15);
        lids.setMatrixAt(n, m.multiply(hinge));
      }
      troupe.commit();
      bases.instanceMatrix.needsUpdate = lids.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      for (const thing of [wood, chair, chairs, stuff, base, lid, shell, bases, lids, troupe]) thing.dispose();
      group.clear();
    },
  };
}
