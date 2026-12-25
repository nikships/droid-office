import * as THREE from 'three';
import { FLOOR } from '../../../../shared/layout';
import type { Host } from '../../concert/act';
import { type Owner, wrap } from '../../concert/owner';
import type { Arrival } from '../../concert/seam';
import type { Colony, ColonyLight } from '../colony';
import type { Heave } from './heave';
import { cueAt, ramp, timeOfBar } from '../score';
import { FURROW_SIDES } from './air';
import { clamp01, mix } from '../stage/kit';

/** The raft stops with its bow at the head of the boulevard, its deck a doorstep above the road. */
const ASHORE = { y: 0.12, z: 19 } as const;
/** How high the office hangs when its walls fall, and the most it climbs to. */
export const HIGH = 60;
/** Metres a second, bar by bar. It leaves from a standstill, so nothing jolts as the walls go. */
const PACE = (
  [
    [9, 0],
    [10, 17],
    [11, 32],
    [12, 37],
    [13, 44],
    [14, 47],
    [15, 34],
    [15.5, 16],
    [15.75, 13],
    [16.1, 0],
  ] as const
).map(([bar, speed]) => ({ time: timeOfBar(bar), speed }));

/** Metres sailed, and how fast it is going. */
export function sailed(time: number): { gone: number; speed: number } {
  let gone = 0;
  let speed: number = PACE[0].speed;
  for (let i = 1; i < PACE.length && time > PACE[i - 1].time; i++) {
    const [a, b] = [PACE[i - 1], PACE[i]];
    const k = Math.min(1, (time - a.time) / (b.time - a.time));
    speed = mix(a.speed, b.speed, k);
    gone += (b.time - a.time) * k * ((a.speed + speed) / 2);
  }
  return { gone, speed };
}

/** Where the office floor hangs in the colony when its walls fall, and which way it is turned: its west is the bow. */
export const RAFT = { x: 0, y: HIGH, z: ASHORE.z + sailed(Number.POSITIVE_INFINITY).gone, yaw: -Math.PI / 2 } as const;

/** From 0 to 1 between two bars, setting off and arriving with no speed and no push. */
const glide = (time: number, from: number, to: number) => {
  const k = clamp01((time - timeOfBar(from)) / (timeOfBar(to) - timeOfBar(from)));
  return k ** 3 * (k * (k * 6 - 15) + 10);
};
/** It climbs out of its own building, clears the clouds, drops for the lake, skims it, and settles into the wheat. */
const SKIM = 1.1;
const CLIMB = 26;
/** It slaps down on the lake and is thrown off again like a flat stone, in time with the drums: how high, and how hard. */
export const SKIPS = [
  { time: timeOfBar(14), high: 3.4, hard: 1 },
  { time: timeOfBar(14.5), high: 1.5, hard: 0.75 },
  { time: timeOfBar(14.75), high: 0.9, hard: 0.5 },
  { time: timeOfBar(15), high: 0.5, hard: 0.85 },
] as const;
const ASHORE_FROM = timeOfBar(15.4);
/** The last time it touched, and how long ago. */
export function touched(time: number): { since: number; hard: number; i: number } {
  const i = SKIPS.findLastIndex((skip) => time >= skip.time);
  return i < 0 ? { since: 99, hard: 0, i } : { since: time - SKIPS[i].time, hard: SKIPS[i].hard, i };
}
/** Metres up between two touches, falling as a thrown stone does. */
function skipped(time: number): number {
  const { i, since } = touched(time);
  if (i < 0) return 0;
  const k = Math.min(1, since / ((SKIPS[i + 1]?.time ?? ASHORE_FROM) - SKIPS[i].time));
  return 4 * SKIPS[i].high * k * (1 - k);
}
const DIVE = { from: 12.2, to: 14.3 } as const;
const TOP = HIGH + CLIMB - 4;
/** It would level out below the water, so it meets it still on its way down. */
const UNDER = TOP - (TOP - SKIM) / glide(SKIPS[0].time, DIVE.from, DIVE.to);
/** Metres from the deck to the valley floor. */
export const heightAt = (time: number, soft = false) => {
  const high = HIGH + CLIMB * glide(time, 9.2, 11) - 4 * glide(time, 11, 12.2);
  const y = time < SKIPS[0].time ? mix(high, UNDER, glide(time, DIVE.from, DIVE.to)) : SKIM + skipped(time) * (soft ? 0.25 : 1);
  return mix(y, ASHORE.y, ramp(time, ASHORE_FROM, timeOfBar(15.75)));
};
/** Metres to the right of the middle of the valley: out round one tower, back round the other, and home. */
export const across = (time: number) => 10 * glide(time, 9.5, 10.9) - 21 * glide(time, 10.9, 12.15) + 11 * glide(time, 12.15, 13.5);
/** Where it is at a bar, for whatever it is to pass there. */
export const passing = (bar: number) => ({ x: across(timeOfBar(bar)), y: heightAt(timeOfBar(bar)), z: RAFT.z - sailed(timeOfBar(bar)).gone });

/** It has stopped by then, a little before the next place comes in, so the two can be laid over one another. */
export const STOPPED = timeOfBar(16.1);
/**
 * The third touch sets it spinning, and it slides the rest of the way in sideways. `turn` is how far it has come round
 * when it stops, which puts the street in front of whoever is on board, whichever way they were looking. Whoever has it
 * ahead of them already gets as good a slide: the stern swings `out` and back.
 */
export type Skid = { turn: number; out: number };
export const STRAIGHT: Skid = { turn: 0, out: 0 };
export const SPINS = SKIPS[2].time;
/** `toward` is the way they look on deck as it starts. */
export function skidFor(toward: { x: number; z: number }): Skid {
  const turn = -wrap(Math.atan2(-toward.x, -toward.z) + RAFT.yaw);
  return { turn, out: (turn < 0 ? -0.8 : 0.8) * (1 - ramp(Math.abs(turn), 0.4, 1.5)) };
}
/** The one they set off, or none yet. */
export function skidOf({ deeds }: Pick<Owner, 'deeds'>): Skid {
  const deed = deeds.last('skid');
  return deed ? skidFor(deed.toward) : STRAIGHT;
}
/** How far it has come round, to its left. */
export function skidded(time: number, { turn, out }: Skid): number {
  const k = clamp01((time - SPINS) / (STOPPED - SPINS));
  return turn * k * k * (3 - 2 * k) + out * 16 * (k * (1 - k)) ** 2;
}
/** Metres from its middle to its foremost edge and to its outermost side, turned as it is. */
export function reach(angle: number) {
  const [c, s] = [Math.abs(Math.cos(angle)), Math.abs(Math.sin(angle))];
  return { along: FLOOR.maxX * c + FLOOR.maxZ * s, across: FLOOR.maxX * s + FLOOR.maxZ * c };
}
/** It stands on its leading edge for a moment as that digs in, and slams down. */
const DIGS_IN = 0.06;

const D = 0.05;
/** The pace changes at the bar, and what is loose on deck takes this long to feel it. */
const EASE = 0.45;
/** Metres a second a second, for whatever is loose on board: to its own left, and astern. */
export const swung = (time: number, soft: boolean) => ({
  side: soft ? 0 : -(across(time + D) + across(time - D) - 2 * across(time)) / D ** 2,
  ahead: soft ? 0 : -(sailed(time + EASE).speed - sailed(time - EASE).speed) / (2 * EASE),
});

const place = new THREE.Vector3();
const turn = new THREE.Quaternion();
const lean = new THREE.Euler(0, RAFT.yaw, 0, 'YXZ');
const ONE = new THREE.Vector3(1, 1, 1);
/** From metres on the deck, which are the office's own, to metres in the colony. */
export function aboard(time: number, soft: boolean, out: THREE.Matrix4, skid = STRAIGHT): THREE.Matrix4 {
  const { gone, speed } = sailed(time);
  const y = heightAt(time, soft);
  const riding = soft ? 0 : ramp(time, timeOfBar(9), timeOfBar(10)) * (1 - ramp(time, timeOfBar(15.4), timeOfBar(15.75)));
  const climb = (heightAt(time + D) - heightAt(time - D)) / (2 * D);
  const slip = (across(time + D) - across(time - D)) / (2 * D);
  const { side } = swung(time, soft);
  const { since, hard } = touched(time);
  const shudder = hard * Math.exp(-6 * since) * Math.sin(since * 34);
  // Its bow is the office's west, so it pitches about z and rolls about x. It leans into a bend like a boat on rails.
  const round = skidded(time, skid);
  const dug = DIGS_IN * ramp(time, timeOfBar(15.5), timeOfBar(15.85)) * (1 - ramp(time, timeOfBar(15.9), STOPPED));
  lean.y = RAFT.yaw + round - riding * 0.85 * Math.atan2(slip, Math.max(14, speed));
  lean.z = riding * (0.42 * Math.atan2(-climb, Math.max(8, speed)) + 0.012 * Math.sin(gone * 0.062) + 0.012 * shudder) + dug * Math.cos(round);
  lean.x = riding * (0.018 * Math.sin(gone * 0.047) + 0.5 * Math.tanh(side / 16) + 0.016 * shudder) - dug * Math.sin(round);
  place.set(RAFT.x + across(time) * (soft ? 0.4 : 1), y + riding * 0.5 * Math.sin(gone * 0.053) * ramp(y, SKIM, 12) + dug * reach(round).along, RAFT.z - gone);
  return out.compose(place, turn.setFromEuler(lean), ONE);
}

/** The lake it skims, on the flat. */
export const LAKE = { x: 0, z: 101, half: [43, 62] } as const;
const TOUCHES = timeOfBar(15.6);
const SWEPT = 14;
/** The furthest the edge of the deck gets from the line it slides along between two places, both given from its middle. */
function half(from: number, to: number, angle: number): number {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const corners = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([i, k]) => [i * FLOOR.maxZ * c + k * FLOOR.maxX * s, k * FLOOR.maxX * c - i * FLOOR.maxZ * s]);
  let most = 0;
  for (const [i, [ax, az]] of corners.entries()) {
    const [bx, bz] = corners[(i + 1) % 4];
    if (az >= from && az <= to) most = Math.max(most, Math.abs(ax));
    for (const z of [from, to]) if (z >= Math.min(az, bz) && z <= Math.max(az, bz) && az !== bz) most = Math.max(most, Math.abs(mix(ax, bx, (z - az) / (bz - az))));
  }
  return most;
}
/** What the hull does to the wheat: it can't stand where the deck is, nor behind it once it is on the ground. */
export function ploughed(time: number, skid = STRAIGHT): ColonyLight['furrow'] {
  if (heightAt(time) > 4) return undefined;
  const swept = Array.from({ length: SWEPT }, (_, i) => {
    const at = mix(Math.min(time, TOUCHES), time, i / (SWEPT - 1));
    const angle = skidded(at, skid);
    return { z: RAFT.z - sailed(at).gone, angle, along: reach(angle).along };
  });
  const from = Math.min(...swept.map(({ z, along }) => z - along)) - 0.3;
  const to = Math.max(...swept.map(({ z, along }) => z + along)) + 0.3;
  const step = (to - from) / (FURROW_SIDES - 1);
  // Each place counts for everything as far as the next one, or a corner between two would have the crop come up through it.
  const sides = Array.from({ length: FURROW_SIDES }, (_, i) => {
    const z = from + i * step;
    return Math.max(...swept.map((hull) => half(z - step - hull.z, z + step - hull.z, hull.angle))) + 0.2;
  });
  return { x: RAFT.x, from, to, sides };
}
/** How hard it hits the water, 0 to 1. */
export function skims(time: number) {
  const { since, hard } = touched(time);
  return (0.35 * ramp(time, timeOfBar(13.85), SKIPS[0].time) + hard * ramp(since, 0, 0.07) * Math.exp(-2.4 * since)) * (1 - ramp(time, timeOfBar(15.1), timeOfBar(15.35)));
}

/** How wet the deck is, 0 to 1. The first wave comes down on it a little after it is thrown. */
export const drenched = (time: number) => ramp(time, SKIPS[0].time + 0.35, SKIPS[0].time + 1.1) * (1 - 0.95 * ramp(time, timeOfBar(15), timeOfBar(15.6)));

/** How hard it is digging into the field. */
export const digs = (time: number) => ramp(time, timeOfBar(15.45), timeOfBar(15.7)) * (1 - ramp(time, timeOfBar(15.95), timeOfBar(16.15)));

/** The road beside the raft once it has stopped, in the deck's metres. */
export const ROAD = -ASHORE.y;
/** Metres across half of the wave of earth, no steeper than the land has corners for. */
const WAVE = 9;
/** Just clear of the corners of the deck. */
const CLEAR = Math.hypot(FLOOR.maxX, FLOOR.maxZ) + WAVE + 0.5;
/** The earth it pushes up in front of it as it ploughs in. When it stops the wave goes on without it, down the valley. */
export function wave(time: number, soft: boolean): Heave | undefined {
  const high = ramp(time, timeOfBar(15.4), timeOfBar(15.85)) * (1 - ramp(time, STOPPED + 0.1, timeOfBar(16.5)));
  if (high <= 0) return undefined;
  const free = Math.max(0, time - STOPPED);
  return { x: RAFT.x, z: RAFT.z - sailed(time).gone, width: WAVE, rings: [{ radius: CLEAR + 34 * free, height: (soft ? 2.2 : 5.5) * high }] };
}
/** Light that runs out over the lake where the deck first touches it, and over the wheat where it stops. */
export function shine(time: number): ColonyLight['ripple'] {
  const [lit, from, pace, strength] = time < SKIPS[1].time ? ([SKIPS[0].time, 24, 46, 1.6] as const) : time < timeOfBar(15.4) ? ([SKIPS[1].time, 24, 46, 1.4] as const) : ([STOPPED, CLEAR, 34, 1.2] as const);
  const since = time - lit;
  if (since < 0 || since > 2) return undefined;
  return { x: RAFT.x, z: RAFT.z - sailed(time).gone, radius: from + pace * since, strength: strength * Math.min(1, since * 8) * (1 - since / 2) ** 1.5 };
}
/** The same spot in the colony for somebody on the deck of the stopped raft. */
export const landfall = ({ at, yaw }: Pick<Owner, 'at' | 'yaw'>, skid = STRAIGHT): Arrival => ({
  at: at.clone().applyMatrix4(aboard(STOPPED, false, new THREE.Matrix4(), skid)),
  yaw: yaw + RAFT.yaw + skid.turn,
  from: { at: at.clone(), yaw },
});

/** Share of the office's gravity on board: they are nearer the middle of the drum, where nothing weighs much. */
export const ADRIFT = 0.33;

/** The day over the voyage. The picture outside the falling walls and the place itself share it, or the join would show. */
export const daylight = (time: number): ColonyLight => ({
  day: 0.92,
  gold: mix(0.35, 0.8, ramp(time, timeOfBar(11), timeOfBar(13))) - 0.45 * ramp(time, timeOfBar(15) - 0.05, timeOfBar(15) + 0.05),
  haze: time < timeOfBar(15) ? 1 : 0.7,
  clouds: time < timeOfBar(15) ? 1 : 0.55,
  wind: time < timeOfBar(15) ? 0.7 : mix(0.7, 0.2, ramp(time, timeOfBar(15), timeOfBar(15) + 1.2)),
});

/** The whole colony as it looks from the raft at the moment it opens. */
export async function vista(host: Host, colony: Colony, soft: boolean): Promise<THREE.WebGLCubeRenderTarget> {
  const picture = new THREE.WebGLCubeRenderTarget(2048, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  const scene = new THREE.Scene();
  scene.fog = colony.fog;
  const camera = new THREE.CubeCamera(1, 4000, picture);
  camera.position.set(RAFT.x, RAFT.y + 3, RAFT.z);
  const cue = cueAt(timeOfBar(9), soft);
  const run = () => {
    scene.add(colony.group);
    colony.update(cue, { ...daylight(cue.time), path: 2.2, clear: [] });
    camera.update(host.renderer, scene);
    colony.group.removeFromParent();
  };
  await host.picture(run);
  return picture;
}
