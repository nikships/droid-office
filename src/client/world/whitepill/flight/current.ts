import * as THREE from 'three';
import { ramp } from '../score';
import { mix } from '../stage/kit';
import { F } from './when';

/**
 * Everybody flies in a current, and the place is the current: its middle is 0, 0, 0 and hardly anything in it moves,
 * while the colony comes past it. This is the way it goes, in the colony's own metres.
 */
export type Course = {
  x: number;
  y: number;
  z: number;
  /** How far it has turned about the way it goes, in radians. */
  roll: number;
};

/** Metres over the wheat at the bottom of the dive, and up where it starts. */
const LOW = 11;
const START = 200;
const CREST = 214;
const TOP = 232;
/** How far beside the sun-line it keeps while it is up there. */
const ASIDE = 40;
const ROLL = -1.1;
/** Where along the axis it is lowest. The land is finest near the origin. */
const DEEPEST = 10;

const speedAt = (time: number) => {
  let v = mix(54, 86, ramp(time, F.tips, F.dropped + 0.4));
  v = mix(v, 62, ramp(time, F.climb, F.likely));
  v = mix(v, 44, ramp(time, F.outcome + 1, F.red));
  return mix(v, 8, ramp(time, F.smarter, F.still));
};
const heightAt = (time: number) => {
  const crest = mix(START, CREST, ramp(time, F.wake - 0.3, F.tips + 0.2));
  return mix(mix(crest, LOW, ramp(time, F.tips, F.low)), TOP, ramp(time, F.climb, F.likely + 0.25));
};
const asideAt = (time: number) => mix(mix(-ASIDE, 0, ramp(time, F.wake, F.dropped)), ASIDE, ramp(time, F.climb + 0.3, F.outcome)) * (1 - ramp(time, F.im, F.love));
const rollAt = (time: number) => ROLL * ramp(time, F.likely, F.white + 1);

const STEP = 0.02;
const FROM = F.start - 5;
const gone = (() => {
  const steps = new Float64Array(Math.ceil((F.end + 6 - FROM) / STEP) + 1);
  for (let i = 1; i < steps.length; i++) steps[i] = steps[i - 1] + speedAt(FROM + (i - 0.5) * STEP) * STEP;
  return steps;
})();
/** Metres it has come down the axis. */
function goneAt(time: number) {
  const i = THREE.MathUtils.clamp((time - FROM) / STEP, 0, gone.length - 1.001);
  return mix(gone[Math.floor(i)], gone[Math.floor(i) + 1], i % 1);
}
const DEEP = goneAt((F.low + F.climb) / 2);

export const course = (): Course => ({ x: 0, y: 0, z: 0, roll: 0 });
export const courseAt = (time: number, out: Course): Course => Object.assign(out, { x: asideAt(time), y: heightAt(time), z: DEEPEST + DEEP - goneAt(time), roll: rollAt(time) });

const now = course();
const turn = new THREE.Matrix4();
/** From the colony's metres into the current's. */
export function afloat(time: number, out: THREE.Matrix4): THREE.Matrix4 {
  const { x, y, z, roll } = courseAt(time, now);
  return out.makeRotationZ(-roll).multiply(turn.makeTranslation(-x, -y, -z));
}

const [before, after] = [course(), course()];
/** Metres a second the current makes through the colony, in its own axes. */
export function swiftAt(time: number, out: THREE.Vector3): THREE.Vector3 {
  courseAt(time - 0.02, before);
  courseAt(time + 0.02, after);
  return out
    .set(after.x - before.x, after.y - before.y, after.z - before.z)
    .divideScalar(0.04)
    .applyAxisAngle(ALONG, -courseAt(time, now).roll);
}
const ALONG = new THREE.Vector3(0, 0, 1);

/** Where the current will be at another moment, seen from where it is now. */
export function onCourse(when: number, time: number, out: THREE.Vector3): THREE.Vector3 {
  courseAt(when, after);
  const { x, y, z, roll } = courseAt(time, now);
  return out.set(after.x - x, after.y - y, after.z - z).applyAxisAngle(ALONG, -roll);
}
