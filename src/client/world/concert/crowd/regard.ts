import * as THREE from 'three';
import { EMOTES } from '../../../../shared/emotes';
import { footprint, lately, since, type Owner } from '../owner';
import { ramp, type Cue } from '../score';

const PALS = 4;
/** Moments of the owner's jump that travel out through the crowd, and the seconds between them. */
const HOPS = 12;
const EVERY = 0.07;
const LANDINGS = 3;
/** Off the ground for longer than this is no jump, and nobody can follow it. */
const HOP = [0.75, 1.1] as const;
/** Seconds a landing is felt. */
const FELT = 2.6;

/**
 * All that a crowd knows of the owner at one instant, in the crowd's own flat metres. Worked out from the trail, the
 * deeds and the clock, so nobody in it has to remember anything.
 */
export type Regard = {
  /** x, height above the ground, z, and the room they are given. No room, nobody there. */
  me: THREE.Vector4;
  /** The way they are going, how surely, and how many metres behind them people stay out of the way. */
  way: THREE.Vector4;
  /** x, z and room of each friend who is with them. */
  pals: THREE.Vector3[];
  /** How high they were off the ground, now and in the moments before. */
  hops: number[];
  /** x, z, seconds ago and strength, 0 to 1, of the last landings. */
  landings: THREE.Vector4[];
  /** Which emote, counted from 1, seconds ago, and the x and z of where. */
  emoted: THREE.Vector4;
  /** The way they have been looking, how steadily, and the yaw towards whatever they point at. */
  gaze: THREE.Vector4;
  /** How much of a dance circle there is round them, how far everything about them carries, and how much anybody notices. */
  round: THREE.Vector3;
};
export const newRegard = (): Regard => ({
  me: new THREE.Vector4(0, 0, 0, 0),
  way: new THREE.Vector4(0, -1, 0, 1),
  pals: Array.from({ length: PALS }, () => new THREE.Vector3()),
  hops: Array.from({ length: HOPS }, () => 0),
  landings: Array.from({ length: LANDINGS }, () => new THREE.Vector4(0, 0, 1e3, 0)),
  emoted: new THREE.Vector4(0, 1e3, 0, 0),
  gaze: new THREE.Vector4(0, -1, 0, 0),
  round: new THREE.Vector3(0, 1, 0),
});

const step = footprint();
const spot = new THREE.Vector3();
/** Seconds somebody had been off the ground at one of their steps, as far as it matters. */
function aloft({ steps }: Owner['trail'], i: number) {
  let k = i;
  while (k > 0 && !steps[k].grounded && steps[i].time - steps[k].time < HOP[1]) k--;
  return i < 0 ? 0 : steps[i].time - steps[k].time;
}

/** `flat` takes a point of the place to where it would be if the crowd stood on a level floor at height 0. */
export function regard(out: Regard, cue: Cue, owner: Owner | undefined, flat: (at: THREE.Vector3) => THREE.Vector3, soft = false, { bears = 0, room = 1 }: { bears?: number; room?: number } = {}): Regard {
  const { me, way, pals, hops, landings, emoted, gaze, round } = out;
  me.set(0, 0, 0, 0);
  round.set(0, 1, 0);
  for (const pal of pals) pal.set(0, 0, 0);
  if (!owner?.trail.steps.length) return out;
  const { time } = cue;
  const { trail, deeds, size } = owner;
  const reach = Math.max(1, size);

  flat(spot.copy(owner.at));
  // Whoever drops in from above is seen coming, and the faster they come the more room they get to do it in.
  const falls = Math.max(0, -owner.velocity.y);
  const above = Math.max(0, spot.y - falls * 0.45);
  const down = 1 - ramp(above, 1.1, 2.4);
  const gently = soft ? 0.35 : 1;
  let crater = spot.y > 0.5 * size ? ramp(falls / size, 9, 20) * gently : 0;
  let [vx, vz] = [0, 0];
  lately(time, 0.5, (moment, _, change) => {
    const { at } = trail.seen(moment, step)!;
    vx += at.x * change;
    vz += at.z * change;
  });
  const speed = Math.hypot(vx, vz);
  if (speed > 1e-4) way.set(vx / speed, vz / speed, ramp(speed / size, 0.4, 2.4), Math.max(0.5 * reach, speed * 0.7));
  else way.set(0, -1, 0, 1);

  // Whoever stays on one spot and dances or jumps there gets a circle to do it in.
  let staying = 0;
  lately(time, 3.4, (moment, weight) => void (staying += trail.seen(moment, step)!.at.distanceTo(owner.at) < 1.6 * size ? weight : 0));
  let lively = 0;
  for (const { kind, what, time: when } of deeds.log) {
    const ago = time - when;
    if (ago < 0 || ago > 8) continue;
    const fades = 1 - ramp(ago, 5, 8);
    if (kind === 'emote' && what === 'dance') lively += ramp(ago, 0.4, 1.6) * fades;
    else if (kind === 'jump') lively += 0.3 * ramp(ago, 0, 0.8) * fades;
  }
  const circle = ramp(staying, 0.6, 0.95) * ramp(lively, 0.5, 1);

  let n = 0;
  for (const { at, present, size: tall } of owner.friends) {
    if (present < 0.05 || n >= PALS) continue;
    flat(spot.copy(at));
    pals[n++].set(spot.x, spot.z, present * (1 - ramp(spot.y, 1.1, 2.4)) * (0.3 + 0.36 * tall));
  }
  for (let i = 0; i < HOPS; i++) {
    const moment = time - i * EVERY;
    const { at, grounded, flying, floor } = trail.seen(moment, step)!;
    hops[i] = grounded || flying ? 0 : THREE.MathUtils.clamp((at.y - floor) / size, 0, 1.3) * (1 - ramp(aloft(trail, trail.index(moment)), ...HOP));
  }

  let l = 0;
  for (let i = deeds.log.length - 1; i >= 0 && l < LANDINGS; i--) {
    const deed = deeds.log[i];
    const ago = time - deed.time;
    if (ago > FELT) break;
    // An ordinary jump comes down at about six metres a second, and moves nobody.
    const hard = deed.kind === 'land' ? ramp(deed.strength, 8, 22) * gently : 0;
    if (!hard) continue;
    flat(spot.copy(deed.at));
    landings[l++].set(spot.x, spot.z, ago, hard);
    crater = Math.max(crater, hard * (1 - ramp(ago, 0.5, 2.2)) * (1 - ramp(spot.distanceTo(owner.at) / reach, 1, 4)));
  }
  for (; l < LANDINGS; l++) landings[l].set(0, 0, 1e3, 0);

  flat(spot.copy(owner.at));
  // Somebody on their hands counts as somebody flying over: they reach up, and stay underneath.
  me.set(spot.x, THREE.MathUtils.lerp(spot.y, 3.4 * reach, bears), spot.z, down * (1 - 0.9 * bears) * room * (0.46 + 0.46 * size + reach * Math.max(1.5 * circle, 1.3 * crater)));
  round.set(circle * down, reach, 1 - ramp(above / reach, 6, 15));

  const said = deeds.last('emote');
  if (said) {
    flat(spot.copy(said.at));
    emoted.set(EMOTES.findIndex(({ id }) => id === said.what) + 1, since(said, cue), spot.x, spot.z);
  } else emoted.set(0, 1e3, 0, 0);

  let [gx, gz] = [0, 0];
  lately(time, 0.7, (moment, weight) => {
    const { yaw } = trail.seen(moment, step)!;
    gx -= Math.sin(yaw) * weight;
    gz -= Math.cos(yaw) * weight;
  });
  const steady = Math.hypot(gx, gz);
  const level = 1 - ramp(Math.abs(owner.pitch), 0.35, 0.7);
  gaze.set(gx / Math.max(steady, 1e-4), gz / Math.max(steady, 1e-4), ramp(steady, 0.93, 0.995) * level, said ? Math.atan2(said.toward.x, said.toward.z) : 0);
  return out;
}

const cube = (d: number, r: number) => Math.cbrt(d * d * d + r * r * r);
/** Moves somebody standing at x, z out of the way of the owner and their friends. The shaders do the same sums in `stepAside`. */
export function stepAside({ me, way, pals }: Regard, at: { x: number; z: number }) {
  const give = (x: number, z: number, room: number) => {
    const dx = at.x - x;
    const dz = at.z - z;
    const d = Math.max(Math.hypot(dx, dz), 1e-3);
    const k = cube(d, room) / d;
    at.x = x + dx * k;
    at.z = z + dz * k;
  };
  for (const { x, y, z } of pals) if (z > 0) give(x, y, z);
  if (me.w <= 0) return at;
  const dx = at.x - me.x;
  const dz = at.z - me.z;
  const along = dx * way.x + dz * way.y;
  const side = -dx * way.y + dz * way.x;
  const opens = me.w * way.z * (along > 0 ? 1 - ramp(along, 0, 2.8 * me.w) : 1 - ramp(-along, 0, way.w));
  if (opens > 0) {
    // The lane ahead opens to both sides. Nobody dead centre has to choose in an instant.
    const push = (cube(Math.abs(side), opens) - Math.abs(side)) * (side / Math.hypot(side, 0.3 * opens));
    at.x -= way.y * push;
    at.z += way.x * push;
  }
  give(me.x, me.z, me.w);
  return at;
}

export const regardUniforms = (r: Regard) => ({
  uMe: { value: r.me },
  uWay: { value: r.way },
  uPals: { value: r.pals },
  uHops: { value: r.hops },
  uLandings: { value: r.landings },
  uEmoted: { value: r.emoted },
  uGaze: { value: r.gaze },
  uRound: { value: r.round },
});

export const REGARD_GLSL = /* glsl */ `
uniform vec4 uMe, uWay, uEmoted, uGaze;
uniform vec3 uRound;
uniform vec3 uPals[${PALS}];
uniform float uHops[${HOPS}];
uniform vec4 uLandings[${LANDINGS}];
float cubed(float d, float r) { return pow(d * d * d + r * r * r, 1.0 / 3.0); }
vec2 giveRoom(vec2 p, vec2 c, float r) {
  vec2 off = p - c;
  float d = max(length(off), 0.001);
  return c + off * (cubed(d, r) / d);
}
vec2 stepAside(vec2 p) {
  for (int i = 0; i < ${PALS}; i++) if (uPals[i].z > 0.0) p = giveRoom(p, uPals[i].xy, uPals[i].z);
  if (uMe.w <= 0.0) return p;
  vec2 off = p - uMe.xz;
  vec2 across = vec2(-uWay.y, uWay.x);
  float along = dot(off, uWay.xy), side = dot(off, across);
  float opens = uMe.w * uWay.z * (along > 0.0 ? 1.0 - smoothstep(0.0, 2.8 * uMe.w, along) : 1.0 - smoothstep(0.0, uWay.w, -along));
  if (opens > 0.0) p += across * (cubed(abs(side), opens) - abs(side)) * (side / length(vec2(side, 0.3 * opens)));
  return giveRoom(p, uMe.xz, uMe.w);
}
// How high the owner was this many seconds ago.
float hopped(float ago) {
  float at = clamp(ago / ${EVERY.toFixed(3)}, 0.0, ${(HOPS - 1).toFixed(1)});
  int i = int(at);
  return mix(uHops[i], uHops[min(i + 1, ${HOPS - 1})], at - float(i));
}
// Which way a landing knocks somebody over, how far, and how high it bounces them, as it goes by.
vec3 staggered(vec2 p, float dice) {
  vec3 tip = vec3(0.0);
  for (int i = 0; i < ${LANDINGS}; i++) {
    vec4 hit = uLandings[i];
    if (hit.w <= 0.0) continue;
    vec2 off = p - hit.xy;
    float d = length(off);
    float felt = hit.z - d / (13.0 * uRound.y);
    if (felt <= 0.0) continue;
    float hard = hit.w * exp(-d / (uRound.y * (4.0 + 9.0 * hit.w))) * (0.7 + 0.6 * dice);
    tip.xy += off / max(d, 0.05) * hard * exp(-2.4 * felt) * sin(felt * (6.0 + 1.6 * dice)) * 1.1;
    float up = felt / (0.3 + 0.16 * hard);
    tip.z = max(tip.z, up < 1.0 ? 4.0 * up * (1.0 - up) * 0.55 * hard : 0.0);
  }
  return tip;
}
`;
