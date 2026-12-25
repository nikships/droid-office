import * as THREE from 'three';
import type { Owner } from '../../concert/owner';
import { beatAt, timeOfBeat, type Cue } from '../score';
import { onCourse } from './current';
import { F } from './when';

const FIRST = Math.ceil(beatAt(F.start)) + 2;
const LAST = Math.floor(beatAt(F.im));
const COUNT = LAST - FIRST + 1;
/** Metres from the middle to the light. The first of every bar is a wide one. */
const NARROW = 17;
const WIDE = 25;
/** How many beats ahead of everybody they open. */
const AHEAD = 5;
const AFTER = 0.7;
const Z = new THREE.Vector3(0, 0, 1);

type Ring = { at: THREE.Vector3; way: THREE.Vector3; radius: number };
const newRing = (): Ring => ({ at: new THREE.Vector3(), way: new THREE.Vector3(), radius: NARROW });
/** Where the ring of a beat is in the current, which goes through the middle of it on that beat. */
function ringAt(beat: number, time: number, out: Ring): Ring {
  const when = timeOfBeat(beat);
  onCourse(when + 0.03, time, out.way);
  onCourse(when, time, out.at);
  out.way.sub(out.at).normalize();
  out.radius = beat % 4 === 0 ? WIDE : NARROW;
  return out;
}

const vertexShader = /* glsl */ `
attribute vec4 aState;
varying vec2 vAt;
varying vec4 vState;
varying float vFar;
void main() {
  vAt = position.xy;
  vState = aState;
  vec4 view = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  vFar = -view.z;
  gl_Position = projectionMatrix * view;
}`;
const fragmentShader = /* glsl */ `
uniform float uBeat, uKick;
varying vec2 vAt;
varying vec4 vState;
varying float vFar;
void main() {
  float r = length(vAt);
  float px = fwidth(r);
  float a = atan(vAt.y, vAt.x) / 6.2831853;
  // A tube of light, and round it the bulbs of a fairground, chasing.
  float tube = smoothstep(0.017 + px, 0.017, abs(r - 1.0));
  float bulbs = 64.0;
  vec2 cell = vec2((fract(a * bulbs) - 0.5) * 6.2831853 / bulbs, r - 1.055);
  float lamp = smoothstep(0.02 + px, 0.012, length(cell)) * smoothstep(0.03, 0.012, px);
  float chase = 0.45 + 0.55 * step(0.5, fract(floor(a * bulbs) / 4.0 - floor(uBeat * 2.0) * 0.5));
  float film = smoothstep(0.88, 1.0, r) * step(r, 1.0) * 0.14;
  vec3 gold = vec3(1.0, 0.62, 0.16), coral = vec3(1.0, 0.09, 0.03), blue = vec3(0.05, 0.36, 1.0);
  vec3 tint = vState.z < 0.5 ? mix(coral, gold, vState.z * 2.0) : mix(gold, blue, vState.z * 2.0 - 1.0);
  float lit = 1.15 + 0.9 * uKick + 5.0 * vState.y;
  vec3 c = mix(tint, vec3(1.0, 0.86, 0.55), 0.35 * tube * vState.z) * lit * (tube + lamp * chase * 1.5) + tint * film * (1.0 + 6.0 * vState.y);
  float alpha = max(max(tube, lamp * chase), film) * vState.x * smoothstep(7.0, 24.0, vFar);
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(c / max(max(tube, lamp * chase), max(film, 0.01)), alpha);
}`;

/** A ring of light for every beat, opened on the kick down the way they are going, and everybody goes through it on the beat it is for. */
export function buildRings() {
  const geometry = new THREE.RingGeometry(0.88, 1.12, 160, 1);
  const states = new THREE.InstancedBufferAttribute(new Float32Array(COUNT * 4), 4);
  geometry.setAttribute('aState', states);
  const uniforms = { uBeat: { value: 0 }, uKick: { value: 0 } };
  const mesh = new THREE.InstancedMesh(geometry, new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false, side: THREE.DoubleSide }), COUNT);
  mesh.frustumCulled = false;
  const ring = newRing();
  const seat = new THREE.Matrix4();
  const turn = new THREE.Quaternion();
  const size = new THREE.Vector3();
  const near = newRing();
  const off = new THREE.Vector3();
  return {
    mesh,
    update({ time, beat, kick }: Cue, { deeds }: Owner) {
      let n = 0;
      // Farthest first, since they are seen through each other.
      for (let i = Math.min(LAST, Math.floor(beat) + AHEAD); i >= FIRST; i--) {
        const age = time - timeOfBeat(i);
        if (age > AFTER) break;
        const opens = beat - (i - AHEAD);
        ringAt(i, time, ring);
        const flown = deeds.log.findLast((deed) => deed.kind === 'ring' && deed.what === String(i));
        const since = flown ? time - flown.time : 9;
        const open = 1 - (1 - Math.min(1, opens * 1.6)) ** 3;
        const burst = since < AFTER ? 1 + 0.5 * (1 - Math.exp(-5 * since)) : 1;
        mesh.setMatrixAt(n, seat.compose(ring.at, turn.setFromUnitVectors(Z, ring.way), size.setScalar(ring.radius * open * burst)));
        const tint = time > F.outcome + 1.5 && i > beatAt(F.red) - 1 ? (i % 2 ? 1 : 0) : i % 4 === 0 ? 0 : 0.42;
        states.setXYZW(n, Math.min(1, opens * 2) * (1 - Math.max(0, age) / AFTER) * (0.75 + 0.25 * kick), Math.exp(-5 * since), tint, 0);
        n++;
      }
      mesh.count = n;
      mesh.visible = n > 0;
      mesh.instanceMatrix.needsUpdate = states.needsUpdate = true;
      uniforms.uBeat.value = beat;
      uniforms.uKick.value = kick;
    },
    /** The beat of a ring they have only just gone through, noted, or null. For `play`. */
    through({ time, beat }: Cue, { at, deeds }: Owner): number | null {
      for (let i = Math.max(FIRST, Math.floor(beat) - 3); i <= Math.min(LAST, Math.floor(beat) + 3); i++) {
        ringAt(i, time, near);
        off.subVectors(at, near.at);
        const past = off.dot(near.way);
        if (past < 0 || past > 5 || off.addScaledVector(near.way, -past).length() > near.radius) continue;
        if (deeds.log.some((deed) => deed.kind === 'ring' && deed.what === String(i))) continue;
        deeds.note('ring', time, near.at, near.way, 1, String(i));
        return i;
      }
      return null;
    },
  };
}
