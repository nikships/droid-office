import * as THREE from 'three';
import { bearing, footprint, type Owner } from '../../concert/owner';
import { hanging } from '../office/arrow';
import type { Performance, Touch } from '../performer';
import { type Cue, cueAt, ramp, timeOfBeat } from '../score';
import { haulFrom } from './drag';
import { BOTTOM, markAt, MARKS, paperAt, topAt } from './ground';
import { BIN, CAPS, capNamed, KEY_SINK, KEY_TOP, ROOF, SPACE } from './place';
import { gait, onMouse } from './ride';
import { floor, type Tale, was } from './tale';
import { T } from './times';

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const { clamp, lerp } = THREE.MathUtils;
/** On the last letters, with the mouse's tail in its hands. */
const HAUL = v(4.5, KEY_TOP, 2.4);
/** Side by side in the middle of the monitor, turned a little to whoever is thrown down at the end of it, who can see them both that way. */
export const PERCH = { at: v(ROOF.x - 0.5, ROOF.y, ROOF.z + 1.25), yaw: 0.8, him: v(0.5, 0, -0.06), ex: v(-0.44, 1.66, 0) } as const;
for (const seat of [PERCH.him, PERCH.ex]) seat.applyAxisAngle(v(0, 1, 0), PERCH.yaw);
/** The two keys somebody threw away. They lie on the slope of the paper with their faces to whoever is dropped at the bottom of it, who can walk up onto them. */
export const THROWN = [
  { at: v(BIN.x - 2.9, BOTTOM.y + 0.95, BIN.z + 1.6), half: [1.1, 1.62] },
  { at: v(BIN.x - 2.8, BOTTOM.y + 0.95, BIN.z - 1.35), half: [1.1, 1.1] },
] as const;
/** How far back they lean. */
export const LEAN = 0.46;
const [RISE, OUT] = [0.05, 0.63];
/** The top of one of them under a point, or the paper beside it. */
export function faceAt(i: number, x: number, z: number, paper: number): number {
  const { at, half } = THROWN[i];
  const [dx, dz] = [x - at.x - OUT, z - at.z];
  const inside = Math.min(half[0] - 0.05 - Math.abs(dx), half[1] - 0.05 - Math.abs(dz));
  if (inside <= 0) return paper;
  return lerp(paper, Math.max(paper, at.y - RISE - Math.tan(LEAN) * dx), ramp(inside, 0, 0.3));
}
/** From the middle of one to its upper end. */
const FURTHER = v(-0.66, 0.66 * Math.tan(LEAN), 0);
/** Where feet go on each. */
const STANDS = THROWN.map(({ at }, i) => v(at.x + OUT, at.y - RISE, at.z + (i ? 0.3 : -0.6)));
/** Beside them, in their box, on their right. */
export const ELBOW = 1.25;

const print = footprint();
const way = v(0, 0, 0);
/** The way the box faces: square to what they were looking at while it is drawn, and then the way it is dragged. */
export function pulled(owner: Owner, t: number): number {
  const seen = owner.trail.when(T.draws, print)?.yaw ?? 0;
  haulFrom(taken(owner)).along(t, way);
  const to = Math.atan2(-way.x, -way.z);
  return seen + Math.atan2(Math.sin(to - seen), Math.cos(to - seen)) * ramp(t, T.drags, T.drags + 0.4);
}
const [p, q] = [v(0, 0, 0), v(0, 0, 0)];
/** What it hops out for somebody who stays where they were set down, a key a beat. */
const GREETS = ['U', 'O', 'K', 'M', '8', '8', '8'].map(capNamed);
/** The first beat it hops on. */
const HOPS = 18;
/** How far in front of them it keeps: near enough to dance with, and far enough to be seen from hat to boots. */
const AHEAD = 4.6;
/** The key it is on from beat `n`: on ahead of them, whichever way they look, where they can see it. */
function keyOn(n: number, owner: Owner): number {
  const mark = markAt(owner.deeds.last('set')?.at ?? owner.at) ?? MARKS[0];
  if (n < HOPS) return mark.waits;
  const then = owner.trail.when(timeOfBeat(n) - 0.34, print);
  // Nobody reads a greeting on a screen behind them: it dances in front of those instead.
  if (!then || (!mark.away && Math.hypot(then.at.x - mark.at.x, then.at.z - mark.at.z) < 1.6)) return GREETS[Math.min(n - HOPS, GREETS.length - 1)];
  const toward = (Math.round(then.yaw / (Math.PI / 4)) * Math.PI) / 4 - 0.25;
  const [x, z] = [then.at.x - Math.sin(toward) * AHEAD, then.at.z - Math.cos(toward) * AHEAD];
  let best = mark.waits;
  let least = Infinity;
  for (const [i, cap] of CAPS.entries()) {
    if (cap.row === 0 || cap.half[0] > 1.4 || Math.hypot(cap.x - then.at.x, cap.z - then.at.z) < 0.6 * AHEAD) continue;
    const far = Math.hypot(cap.x - x, cap.z - z);
    if (far < least) [best, least] = [i, far];
  }
  return best;
}
/** How far down the key under it is, `f` beats after it landed. */
const pressed = (f: number) => (f < -0.04 ? 0 : ramp(f, -0.04, 0.03) * (1 - ramp(f, 0.24, 0.42)));
/** The key it is pressing now and how far, or null while it is elsewhere. */
export function tread({ t, undone }: Tale, cue: Cue, owner: Owner) {
  if (t > T.wakes || undone) return null;
  const n = Math.floor(cue.beat);
  return { key: keyOn(n, owner), down: pressed(cue.beat - n), age: cue.beat - n };
}

/** The beats the spaces in that fall on, which nobody has to be seen to hop on. */
const GAPS = [18.5, 20.5];
/** The letters it has hopped on by a moment, as `typed` counts them: a key it stays on is one letter. */
export function hopped(until: number, owner: Owner): { time: number; key: number }[] {
  const list: { time: number; key: number }[] = [];
  for (let n = HOPS; timeOfBeat(n) < Math.min(until, T.wakes); n++) {
    const key = keyOn(n, owner);
    if (key !== list.at(-1)?.key) list.push({ time: timeOfBeat(n), key });
    const gap = GAPS.find((beat) => beat > n && beat < n + 1);
    if (gap && key === GREETS[n - HOPS]) list.push({ time: timeOfBeat(gap), key: SPACE });
  }
  return list;
}

/** What it is copying of them, a beat behind: how high it is, and whether it throws its arms about. */
function copied(tale: Tale, owner: Owner) {
  const late = 0.44;
  let high = 0;
  let shows = 0;
  for (const deed of owner.deeds.log) {
    const age = tale.age(deed) - late;
    if (age < 0 || age > 2.6) continue;
    if (deed.kind === 'jump' || deed.kind === 'launch') {
      const speed = deed.kind === 'jump' ? 6.4 : Math.min(deed.strength, 14);
      high = Math.max(high, speed * age - 9 * age * age);
    } else if ((deed.kind === 'emote' || deed.kind === 'press') && age < 1.4) shows = Math.max(shows, ramp(age, 0, 0.15) * (1 - ramp(age, 1.1, 1.4)));
  }
  return { high, shows };
}

const arc = (from: THREE.Vector3, to: THREE.Vector3, k: number, up: number, out: THREE.Vector3) => {
  out.lerpVectors(from, to, k).y += up * 4 * k * (1 - k);
  return out;
};
const HEAVES = [24.5, 25.5, 26.5].map(timeOfBeat);

export type Part = { at: THREE.Vector3; turn: THREE.Euler; act: Performance; cue: Cue };
/** Where the headliner is and what it is doing, at any moment of the story. */
export function costar(cue: Cue, owner: Owner, tale: Tale, tail: { near: THREE.Vector3; far: THREE.Vector3 }): Part {
  if (!tale.undoing || cue.time > T.z + 0.4) return played(cue, owner, tale, tail);
  // It is the one pressing the keys, so it goes on forward until both are down, and is only then run back with the rest.
  const now = played(cue, owner, { ...tale, t: cue.time, undoing: false }, tail);
  const back = ramp(cue.time, T.z + 0.12, T.z + 0.4);
  if (back > 0) now.at.lerp(played(cue, owner, tale, tail).at, back);
  return now;
}
function played(cue: Cue, owner: Owner, tale: Tale, tail: { near: THREE.Vector3; far: THREE.Vector3 }): Part {
  const { t } = tale;
  const at = v(0, 0, 0);
  const turn = new THREE.Euler(0, 0, 0, 'YXZ');
  const seen = tale.undoing ? cueAt(t, cue.soft) : cue;
  const night = ramp(t, T.dark, T.dark + 0.2) * (tale.undone ? 0 : 1);
  const act: Performance = { move: 'groove', energy: 0.85, gaze: owner.eye, sun: 1 - 0.8 * night, night, room: lerp(0.85, 0.4, night), glow: lerp(0.14, 0.3, night) };
  const part: Part = { at, turn, act, cue: seen };
  const face = (to: THREE.Vector3) => bearing(at, to) + Math.PI;

  if (tale.undone) {
    // Back on the beat, right in front of them.
    floor(owner, tale, p);
    const then = owner.trail.when(T.home + 0.05, print);
    const yaw = (then?.yaw ?? 0) + 0.42;
    at.set(clamp(p.x - Math.sin(yaw) * 2.6, -24, 24), 0, clamp(p.z - Math.cos(yaw) * 2.6, -10.5, 10.5));
    at.y = Math.max(0, topAt(at.x, at.z));
    const { high } = copied(tale, owner);
    at.y += high;
    turn.y = face(owner.at);
    Object.assign(act, { move: 'groove', energy: 1, was: 'jump', blend: 1 - ramp(high, 0.1, 0.6) });
    return part;
  }
  if (t < T.wakes) {
    const n = Math.floor(seen.beat);
    const f = seen.beat - n;
    const [a, b] = [CAPS[keyOn(n, owner)], CAPS[keyOn(n + 1, owner)]];
    const k = clamp((f - 0.24) / 0.76, 0, 1);
    const far = Math.hypot(a.x - b.x, a.z - b.z);
    p.set(a.x, KEY_TOP, a.z);
    q.set(b.x, KEY_TOP, b.z);
    arc(p, q, k, (0.14 + 0.16 * Math.min(far, 5)) * (cue.soft ? 0.5 : 1), at);
    at.y -= KEY_SINK * pressed(f);
    const { high, shows } = copied(tale, owner);
    at.y = Math.max(at.y, KEY_TOP + high);
    turn.y = face(owner.at);
    const leaping = Math.max(ramp(seen.beat, 17.2, 17.8) * ramp(far, 0.2, 1), ramp(high, 0.05, 0.4));
    Object.assign(act, shows > 0 ? { move: 'call', was: 'jump', blend: shows } : { move: 'jump', was: 'groove', blend: leaping });
    return part;
  }
  if (t < T.rides + 0.45) {
    const come = ramp(t, T.wakes, T.wakes + 0.34);
    const n = Math.floor(cueAt(T.wakes).beat);
    const cap = CAPS[keyOn(n, owner)];
    arc(p.set(cap.x, KEY_TOP, cap.z), HAUL, come, 1.6, at);
    const heave = HEAVES.reduce((sum, one) => sum + ramp(t, one - 0.08, one + 0.04) * (1 - ramp(t, one + 0.1, one + 0.34)), 0);
    const buck = ramp(t, T.bucks - 0.1, T.bucks + 0.14) * (1 - ramp(t, T.bucks + 0.34, T.rides));
    at.x += 0.8 * buck - 0.14 * heave;
    turn.set((-0.14 - 0.14 * heave - 0.2 * buck) * come, Math.PI / 2, 0);
    const vault = clamp((t - T.rides + 0.05) / 0.45, 0, 1);
    if (vault > 0) {
      const now = gait(t, cue.soft);
      arc(p.copy(at), onMouse(now, 0.1, 0.65, 0.02, q), vault, 1.7, at);
      turn.set(lerp(turn.x, -(now.rear ?? 0), vault), Math.PI / 2 + Math.atan2(Math.sin(now.yaw - Math.PI / 2), Math.cos(now.yaw - Math.PI / 2)) * vault, 0);
    }
    const hold = come >= 1 ? 1 - ramp(vault, 0.05, 0.3) : ramp(come, 0.8, 1);
    const touch: Touch[] = [
      { hand: 'left', at: tail.near, amount: hold, grip: 1 },
      { hand: 'right', at: tail.far, amount: hold, grip: 1 },
    ];
    Object.assign(act, { move: vault > 0 ? 'jump' : 'haul', was: vault > 0 ? 'haul' : 'jump', blend: vault > 0 ? ramp(vault, 0, 0.25) : come, energy: 1, storm: 0.5 * buck, touch, gaze: onMouse(gait(t, cue.soft), 0, 0.3, 0.9, v(0, 0, 0)) });
    return part;
  }
  if (t < T.roof + 0.02) {
    // Standing up in the saddle, with its tail for reins.
    const now = gait(t, cue.soft);
    onMouse(now, 0.1, 0.65, 0.02, at);
    turn.set(-(now.rear ?? 0) - 0.12, now.yaw, (now.roll ?? 0) * 1.3);
    // The day goes out of the room, and stays in its head until it is up on the roof with somebody.
    Object.assign(act, {
      move: 'haul',
      energy: 1,
      gaze: undefined,
      night: 0,
      sun: 1,
      room: lerp(0.85, 0.75, night),
      glow: lerp(0.14, 0.24, night),
      touch: [
        { hand: 'left', at: tail.near, amount: 1, grip: 1 },
        { hand: 'right', at: tail.far, amount: 1, grip: 1 },
      ],
    });
    return part;
  }
  const seat = v(0, 0, 0).copy(PERCH.at).add(PERCH.him);
  if (t < T.back + 0.1) {
    const down = clamp((t - T.roof - 0.02) / 0.5, 0, 1);
    arc(onMouse(gait(T.roof + 0.02, cue.soft), 0.1, 0.65, 0.02, p), seat, down, 0.7, at);
    turn.y = lerp(-Math.PI / 2, PERCH.yaw, down);
    const alone = ramp(t, T.boards, T.lifts);
    at.y += 0.36 * alone;
    const rain = ramp(t, T.lifts + 0.2, T.heart + 0.1) * (1 - ramp(t, T.alright, T.alright + 0.3));
    Object.assign(act, {
      move: down < 1 ? 'jump' : alone > 0 ? 'sit' : 'type',
      was: down < 1 ? 'haul' : 'type',
      blend: down < 1 ? ramp(down, 0, 0.3) : alone > 0 ? alone : 1,
      energy: 0.6,
      storm: rain,
      rainbow: ramp(t, T.alright - 0.12, T.alright + 0.04),
      night: ramp(t, T.roof + 0.1, T.roof + 0.6) * (1 - 0.85 * ramp(t, T.alright, T.alright + 0.25)),
      sun: ramp(t, T.alright, T.alright + 0.25),
      gaze: t < T.looks ? v(at.x + Math.sin(PERCH.yaw), at.y + 0.8, at.z + Math.cos(PERCH.yaw)) : t < T.alright ? v(at.x - 6, at.y + 5 + 12 * ramp(t, T.lifts, T.heart), at.z + 1) : owner.eye,
    });
    return part;
  }
  // Down beside them as the arrow comes back, and from then on whatever happens to them happens to it.
  const toward = pulled(owner, t);
  const [s, c] = [Math.sin(toward), Math.cos(toward)];
  const beside = v(c * ELBOW - s * 0.1, 0, -s * ELBOW - c * 0.1);
  if (t < T.drags) {
    was(owner, Math.min(t, T.drags), q).add(beside);
    q.y = Math.max(q.y, topAt(q.x, q.z), 0);
    const k = clamp((t - T.back - 0.1) / (T.draws - T.back - 0.1), 0, 1);
    arc(p.copy(seat).setY(seat.y + 0.36), q, k, 2.2, at);
    turn.y = k < 1 ? face(q) : face(owner.at);
    Object.assign(act, {
      move: k < 1 ? 'jump' : 'idle',
      was: k < 1 ? 'sit' : 'jump',
      blend: k < 1 ? ramp(k, 0, 0.2) : ramp(t, T.draws, T.draws + 0.2),
      storm: ramp(t, T.drawn, T.drags) * 0.6,
      rainbow: 1 - ramp(t, T.draws, T.drawn),
      night: 0.2,
      sun: 0.7,
    });
    return part;
  }
  const haul = haulFrom(taken(owner));
  if (t < T.binned) {
    haul.at(t, at).add(beside);
    const hold = ramp(t, T.drags, T.drags + 0.18) * (1 - ramp(t, T.drops, T.drops + 0.1));
    const drop = ramp(t, T.drops, T.binned);
    turn.set(Math.PI * 2 * drop, lerp(face(owner.at), toward + Math.PI, hold), 0.1 * Math.sin(t * 22) * hold);
    // Hanging from the same edge as they are.
    const { at: edge } = hanging(at, 1, toward);
    const touch: Touch[] = [
      { hand: 'left', at: v(edge.x - c * 0.2, edge.y, edge.z + s * 0.2), amount: hold, grip: 1 },
      { hand: 'right', at: v(edge.x + c * 0.2, edge.y, edge.z - s * 0.2), amount: hold, grip: 1 },
    ];
    Object.assign(act, { move: 'jump', energy: 1, storm: 1, sun: 0, night: 0.2, touch, gaze: drop > 0 ? undefined : owner.eye });
    part.cue = { ...cueAt(timeOfBeat(16 + (t - T.drags) * 6.4), cue.soft), voice: cue.voice };
    return part;
  }
  // It gets up out of the paper, finds the two keys and jumps on them: Ctrl on the word, and Z on the letter.
  const [ctrl, z] = STANDS.map((stand) => {
    // Whoever is standing on one already is left the near half of it, and has the other in front of them.
    const near = was(owner, T.control, q).sub(stand);
    return Math.hypot(near.x, near.z) < 1.3 ? stand.clone().add(FURTHER) : stand.clone();
  });
  const landed = v(BIN.x, 0, BIN.z).add(beside);
  landed.y = paperAt(landed.x, landed.z);
  const one = clamp((t - T.control + 0.42) / 0.42, 0, 1);
  const two = clamp((t - T.z + 0.34) / 0.34, 0, 1);
  if (two > 0) arc(ctrl, z, two, 1.1, at);
  else arc(landed, ctrl, one, 1.5, at);
  at.y -= two >= 1 ? 0.3 * struck(1, t) : one >= 1 ? 0.3 * struck(0, t) : 0;
  turn.y = face(owner.at);
  Object.assign(act, { move: (one > 0 && one < 1) || (two > 0 && two < 1) ? 'jump' : 'idle', was: 'jump', blend: 1, energy: 1, storm: 0.3, sun: 0.6, night: 0.2 });
  return part;
}
/** How far down the two keys in the bin are, against the bottom. */
export const struck = (i: number, time: number) => {
  const since = time - (i ? T.z : T.control);
  return since < 0 ? 0 : (1 - Math.exp(-40 * since)) * (0.45 + 0.55 * Math.exp(-5 * since) * Math.cos(20 * since));
};
/** Where they were when the arrow began to pull. */
export const taken = (owner: Owner) => was(owner, T.drags, v(0, 0, 0));
