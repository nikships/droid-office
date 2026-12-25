import * as THREE from 'three';
import { footprint, lately, type Owner } from '../../concert/owner';
import type { Assets } from '../monuments/assets';
import { type Pose, Troupe } from '../monuments/troupe';
import { envelope, ramp, type Cue } from '../score';
import { clamp01, mix } from '../stage/kit';
import { riderAt } from './air';
import { onCourse } from './current';
import { F } from './when';

const TAU = Math.PI * 2;
/** Squads that loop and dive round the owner, one for every way they could be looking. */
const WINGS = 6;
const EACH = 5;
/** What each squad draws in the air behind it. */
const SMOKE = ['#ff3b1c', '#ffc21f', '#17b4ea', '#2a52ff', '#ff4f9a', '#7fe04a'];
const COATS = ['#ff4a24', '#ffcf33', '#1fb9ec', '#4668ff', '#ff62a8', '#8ce65a', '#ffe9c4', '#b06bff'];
/** Which of a squad trail smoke. */
const TRAILS = [0, 3, 4];
const BITS = 22;
/** Seconds of smoke. */
const LASTS = 0.85;
/** Share of the current's own way that the smoke is left behind by. */
const HANGS = 0.34;

/** When one of them comes alongside with a hand up, on which side of where the owner looks. */
const VISITS: readonly (readonly [from: number, until: number, side: 1 | -1])[] = [
  [F.woke + 0.6, F.wake - 0.2, 1],
  [F.high + 0.15, F.climb - 0.1, -1],
  [F.red + 0.1, F.im - 0.3, 1],
];
const SIZE = 1.22;
const VISITORS = ['#ffd23a', '#ff62a8', '#8ce65a'];
/** Their palm from the soles of their feet, held up, and how far it is out in front of them. */
const PALM = { high: 1.27, out: 0.34 } as const;
/** Where two hands meet, from the owner's eye. */
const MEET = { aside: 0.8, high: 0.02, out: 1.5 } as const;

const prone: Pose = {
  neck: [-0.95, 0, 0],
  armL: [-2.95, 0, -0.12],
  armR: [-2.95, 0, 0.12],
  forearmL: [-0.1, 0, 0],
  forearmR: [-0.1, 0, 0],
  thighL: [0.12, 0, 0],
  thighR: [0.2, 0, 0],
  shinL: [0.25, 0, 0],
  shinR: [0.12, 0, 0],
  footL: [0.7, 0, 0],
  footR: [0.7, 0, 0],
};
/** One arm on ahead and the other round to whoever they are flying past. */
const greets = (beat: number, k: number, roll: number): Pose => {
  const wag = Math.sin(beat * TAU) * 0.35;
  return { ...prone, body: [0, roll, 0], neck: [-0.95 + 0.4 * k, 0.3 * k, 0], armR: [-2.95 + 0.3 * k, 0, 0.12 + k * (0.95 + wag)], forearmR: [-0.1, 0, k * 0.5 * wag] };
};

/** How many ride the warm air up. */
const RIDERS = 8;
/** Sat back on nothing, arms wide. */
const rides = (time: number, i: number): Pose => ({
  neck: [-0.3, 0.3 * Math.sin(time * 2 + i), 0],
  armL: [-0.4, 0, 1.75 + 0.3 * Math.sin(time * 6 + i)],
  armR: [-0.4, 0, -1.75 - 0.3 * Math.sin(time * 6 + i + 1)],
  thighL: [-1.2 + 0.35 * Math.sin(time * 7 + i), 0, 0],
  thighR: [-1.2 - 0.35 * Math.sin(time * 7 + i), 0, 0],
  shinL: [0.8, 0, 0],
  shinR: [0.7, 0, 0],
});

type Visit = { n: number; k: number; side: 1 | -1; five: number };
const visiting: Visit = { n: 0, k: 0, side: 1, five: -1 };

export function buildAces({ droid, quarry }: Assets, workers: readonly { color: string }[]) {
  const troupe = new Troupe(WINGS * EACH + 1 + RIDERS, droid, quarry);
  const { mesh } = troupe;
  mesh.castShadow = mesh.receiveShadow = false;
  const own = workers.map(({ color }) => color);
  const coats = Array.from({ length: WINGS * EACH + 1 }, (_, i) => own[i] ?? COATS[(i * 5) % COATS.length]);

  const lines = WINGS * TRAILS.length + 1;
  const smoke = new THREE.BufferGeometry();
  const buffer = (size: number) => new THREE.BufferAttribute(new Float32Array(lines * BITS * 2 * size), size).setUsage(THREE.DynamicDrawUsage);
  const [spots, ways, looks] = [buffer(3), buffer(3), buffer(4)];
  smoke.setAttribute('position', spots).setAttribute('aWay', ways).setAttribute('aLook', looks);
  const index: number[] = [];
  for (let line = 0; line < lines; line++)
    for (let bit = 0; bit < BITS - 1; bit++) {
      const a = (line * BITS + bit) * 2;
      index.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
    }
  smoke.setIndex(index);
  const tints = [...SMOKE, '#fff0c8'].map((tint) => new THREE.Color(tint));
  const trails = new THREE.Mesh(
    smoke,
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: { uTints: { value: tints }, uKick: { value: 0 } },
      vertexShader: /* glsl */ `
uniform vec3 uTints[${tints.length}];
attribute vec3 aWay;
attribute vec4 aLook;
varying vec3 vTint;
varying vec2 vAt;
void main() {
  vec3 eye = cameraPosition - position;
  float far = length(eye);
  vec3 across = cross(aWay, eye);
  across /= max(length(across), 0.0001);
  float k = aLook.x;
  // Never thinner than a pixel, where it would break up into dots: it fades instead.
  float wide = max((0.05 + 0.34 * k) * aLook.z, far * 0.0022);
  vTint = uTints[int(aLook.w + 0.5)];
  vAt = vec2(aLook.y, (1.0 - k) * smoothstep(0.0, 0.08, k) * smoothstep(1.2, 4.0, far) * min(1.0, aLook.z * 1.5));
  gl_Position = projectionMatrix * viewMatrix * vec4(position + across * aLook.y * wide, 1.0);
}`,
      fragmentShader: /* glsl */ `
uniform float uKick;
varying vec3 vTint;
varying vec2 vAt;
void main() {
  float soft = max(0.0, 1.0 - vAt.x * vAt.x);
  gl_FragColor = vec4(vTint * (1.05 + 0.5 * uKick) + 0.35 * soft * soft * vAt.y, soft * vAt.y * 0.95);
}`,
    }),
  );
  trails.frustumCulled = false;

  /** Where a squad is, from the middle of its owner. */
  function wingAt(wing: number, time: number, out: THREE.Vector3) {
    const p = TAU * (time * (0.135 + 0.022 * (wing % 3)) + wing * 0.37);
    const bearing = (wing / WINGS) * TAU + 0.35 + 0.85 * Math.sin(p);
    const away = 7.5 + 8.5 * (1 + Math.cos(2 * p + wing));
    return out.set(Math.sin(bearing) * away, 2 + (3 + 0.55 * away) * Math.sin(p * 1.5 + wing * 2), -Math.cos(bearing) * away);
  }
  const print = footprint();
  /** About where the owner is, so that a squad flies with them and is not fastened to them. */
  const them = new THREE.Vector3();
  const at = new THREE.Vector3();
  const next = new THREE.Vector3();
  const way = new THREE.Vector3();
  const side = new THREE.Vector3();
  const seat = new THREE.Vector3();
  const blown = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0);

  /** Not behind their back, where a whole droid costs as much as in front of them. */
  const seen = (spot: THREE.Vector3, { eye, ahead }: Owner) => way.subVectors(spot, eye).dot(ahead) > -2;

  /** The visit that is on, if there is one, and how far they have come, 0 to 1. */
  function visitAt(time: number, { deeds }: Owner): Visit | null {
    const n = VISITS.findIndex(([from, until]) => time > from - 0.7 && time < until + 0.9);
    if (n < 0) return null;
    const [from, until, aside] = VISITS[n];
    const five = deeds.log.findLast(({ kind, time: when }) => kind === 'five' && when > from - 0.7)?.time ?? -1;
    const leaves = five > 0 ? Math.min(until, five + 0.22) : until;
    return Object.assign(visiting, { n, side: aside, five, k: ramp(time, from - 0.7, from) * (1 - ramp(time, leaves, leaves + 0.75)) });
  }
  /** Which way the owner has been looking, near enough, so a glance does not fling anybody about. */
  function gaze(time: number, owner: Owner) {
    let [x, z] = [0, 0];
    lately(time, 0.4, (moment, weight) => {
      const yaw = owner.trail.seen(moment, print)?.yaw ?? owner.yaw;
      x -= Math.sin(yaw) * weight;
      z -= Math.cos(yaw) * weight;
    });
    return Math.atan2(-x, -z);
  }

  function lay(line: number, tint: number, wide: number, spot: (ago: number, out: THREE.Vector3) => void, time: number) {
    for (let bit = 0; bit < BITS; bit++) {
      const k = bit / (BITS - 1);
      spot(k * LASTS, at);
      onCourse(time - k * LASTS, time, blown);
      at.addScaledVector(blown, HANGS);
      if (bit) way.subVectors(at, next);
      next.copy(at);
      for (const s of [0, 1]) {
        const v = (line * BITS + bit) * 2 + s;
        spots.setXYZ(v, at.x, at.y, at.z);
        looks.setXYZW(v, k, s * 2 - 1, wide, tint);
        ways.setXYZ(v, way.x, way.y, way.z);
        if (bit === 1) ways.setXYZ(v - 2, way.x, way.y, way.z);
      }
    }
  }

  return {
    group: new THREE.Group().add(mesh, trails),
    /** `low` is the height of the land under them. */
    update(cue: Cue, owner: Owner, low: number) {
      const { time, beat, kick } = cue;
      them.set(0, 0, 0);
      lately(time, 0.6, (moment, weight) => void them.addScaledVector(owner.trail.seen(moment, print)?.at ?? owner.at, weight));
      const last = owner.deeds.log.findLast(({ kind }) => kind === 'emote' || kind === 'throw' || kind === 'five' || kind === 'kick');
      const stirred = last ? envelope(time, last.time + 0.1, last.time + 0.3, last.time + 1, last.time + 2.2) : 0;
      const here = ramp(time, F.start - 0.4, F.start + 0.6) * (1 - ramp(time, F.you + 0.4, F.love));
      let shown = 0;
      const lift = (y: number) => Math.max(y, low + 2.5);
      for (let wing = 0; wing < WINGS; wing++) {
        const place = (when: number, member: number, out: THREE.Vector3) => {
          wingAt(wing, when, out);
          wingAt(wing, when + 0.05, seat)
            .sub(out)
            .multiplyScalar(20);
          seat.z -= 5;
          seat.normalize();
          const rank = Math.ceil(member / 2);
          const flank = member === 0 ? 0 : member % 2 ? 1 : -1;
          side.crossVectors(seat, UP).normalize();
          out.addScaledVector(seat, -rank * 1.75).addScaledVector(side, flank * rank * 1.6);
          out.y += 0.3 * Math.sin(when * 2.3 + member * 1.9);
          out.add(them);
          out.y = lift(out.y);
          return out;
        };
        wingAt(wing, time, at);
        const near = 1 - clamp01((at.length() - 10) / 8);
        const bank = THREE.MathUtils.clamp((wingAt(wing, time + 0.25, next).x - 2 * at.x + wingAt(wing, time - 0.25, way).x) * 0.12, -0.9, 0.9);
        for (let member = 0; member < EACH; member++) {
          place(time, member, at);
          const { x, y, z } = seat;
          // A barrel roll now and then, one after another.
          const rolls = TAU * ramp((beat + wing * 2.7 + member * 0.3) % 16, 0, 2);
          const greeting = Math.max(member === 0 || member === 3 ? near : 0, stirred);
          if (seen(at, owner))
            troupe.set(
              shown++,
              { x: at.x, y: at.y - 0.6, z: at.z, turn: Math.atan2(x, z), tilt: Math.PI / 2 - Math.asin(THREE.MathUtils.clamp(y, -1, 1)), size: SIZE * here, color: coats[wing * EACH + member] },
              greets(beat + member * 0.2, greeting, rolls + bank),
            );
          const line = TRAILS.indexOf(member);
          if (line >= 0) lay(wing * TRAILS.length + line, wing, here * (member ? 0.7 : 1), (ago, out) => void place(time - ago, member, out), time);
        }
      }
      for (let i = 0; i < RIDERS; i++) {
        const { k, turn } = riderAt(i, time, low, at);
        if (k > 0.01 && seen(at, owner)) troupe.set(shown++, { x: at.x, y: at.y, z: at.z, turn, tilt: 0.15, size: SIZE * k, color: COATS[(i * 3 + 1) % COATS.length] }, rides(time, i));
      }
      // Somebody alongside, with a hand up.
      const visit = visitAt(time, owner);
      const came = visit ? visit.k : 0;
      if (visit && came > 0.001) {
        const yaw = gaze(time, owner);
        const [s, c] = [Math.sin(yaw), Math.cos(yaw)];
        const since = visit.five > 0 ? time - visit.five : 9;
        const hit = Math.exp(-7 * since) * Math.sin(Math.min(3, since * 14));
        const put = (when: number, k: number, out: THREE.Vector3) => {
          const out1 = MEET.out + PALM.out + 0.25 * hit + 19 * (1 - k) ** 1.5;
          const aside = visit.side * (MEET.aside + 13 * (1 - k) ** 2) + 0.04 * Math.sin(when * 3);
          return out.set(owner.eye.x + aside * c - out1 * s, owner.eye.y + MEET.high - PALM.high + 9 * (1 - k) ** 1.4 + 0.03 * Math.sin(when * 4.1), owner.eye.z - aside * s - out1 * c);
        };
        put(time, came, seat);
        const spin = visit.five > 0 ? TAU * 2 * ramp(time, visit.five + 0.2, visit.five + 1) : 0;
        const up = ramp(came, 0.35, 0.85);
        const wag = 0.08 * Math.sin(beat * Math.PI);
        const arm = [mix(-2.95, -2.05 + 0.4 * hit, up), 0, 0.08 * visit.side] as const;
        const other = [-0.5 + wag, 0, visit.side * 0.5] as const;
        troupe.set(
          shown++,
          { x: seat.x, y: seat.y, z: seat.z, turn: yaw + spin, tilt: mix(0.9, 0.06, up), size: Math.min(1, came * 5), color: VISITORS[visit.n] },
          {
            body: [0, 0, wag],
            neck: [-0.12 - 0.15 * wag, 0, wag],
            // Their right is on the owner's left.
            ...(visit.side > 0 ? { armL: arm, armR: other, forearmL: [-0.35, 0, 0], forearmR: [-0.7, 0, 0] } : { armR: arm, armL: other, forearmR: [-0.35, 0, 0], forearmL: [-0.7, 0, 0] }),
            thighL: [-0.15 + 0.3 * Math.sin(time * 5), 0, 0],
            thighR: [-0.15 - 0.3 * Math.sin(time * 5), 0, 0],
            shinL: [0.7, 0, 0],
            shinR: [0.5, 0, 0],
            eyes: since < 0.35 ? 0.1 : 1,
          },
        );
        lay(lines - 1, tints.length - 1, came < 0.97 ? 1.2 : 0, (ago, out) => void put(time - ago, visitAt(time - ago, owner)?.k ?? 0, out), time);
      } else {
        lay(lines - 1, 0, 0, (_ago, out) => void out.copy(them), time);
      }
      (trails.material as THREE.ShaderMaterial).uniforms.uKick.value = kick;
      spots.needsUpdate = ways.needsUpdate = looks.needsUpdate = true;
      mesh.visible = trails.visible = here > 0.001;
      mesh.count = shown;
      troupe.commit();
    },
    /** Whether a hand is up for them right now. For `press` and `prompt`. */
    offered: (time: number, owner: Owner) => {
      const visit = visitAt(time, owner);
      return !!visit && visit.five < 0 && visit.k > 0.9;
    },
    dispose: () => troupe.dispose(),
  };
}
