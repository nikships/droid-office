import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { Owner } from '../../concert/owner';
import { heightAt } from '../hill/shape';
import { ramp, timeOfBeat } from '../score';
import { BLOCKS, type Course, DOUBLINGS, LIGHT, LIGHTS, loaded, STOP } from './course';

const { lerp } = THREE.MathUtils;

/** The bar lies along the brow, this many metres from one block to the next. */
const APART = 3.45;
const ALONG = { x: 4, z: -5 };
const GOLD = new THREE.Color('#ffc23a');
const CREAM = new THREE.Color('#fff3cf');
const BEAT = timeOfBeat(1) - timeOfBeat(0);
const hidden = new THREE.Matrix4().makeScale(0, 0, 0);

/** The sun as a loading bar on the skyline, a block for every beat, and the loose blocks of it that hang along the way. */
export function buildSun() {
  const group = new THREE.Group();
  const box = new RoundedBoxGeometry(1, 1, 1, 3, 0.09);
  const bright = new THREE.MeshBasicMaterial({ toneMapped: false });
  const blocks = new THREE.InstancedMesh(box, bright, BLOCKS + LIGHTS.length);
  const track = new THREE.InstancedMesh(box, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.32, depthWrite: false }), BLOCKS);
  const ball = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 24), new THREE.MeshBasicMaterial({ toneMapped: false }));
  // A shaft of light over each loose one, so they can be seen from the foot of the hill.
  const shaft = new THREE.CylinderGeometry(0.42, 0.62, 9, 20, 1, true).translate(0, 4.5, 0);
  const shafts = new THREE.InstancedMesh(
    shaft,
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `varying float vUp; varying vec3 vN, vEye;
void main() { vUp = uv.y; vec4 at = modelViewMatrix * instanceMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * mat3(instanceMatrix) * normal); vEye = normalize(-at.xyz); gl_Position = projectionMatrix * at; }`,
      fragmentShader: /* glsl */ `varying float vUp; varying vec3 vN, vEye;
void main() { gl_FragColor = vec4(vec3(1.0, 0.76, 0.3) * 0.55 * pow(abs(dot(vN, vEye)), 2.0) * pow(max(1.0 - vUp, 0.0), 1.6), 1.0); }`,
    }),
    LIGHTS.length,
  );
  for (const mesh of [blocks, track, shafts, ball]) mesh.frustumCulled = false;
  ball.renderOrder = 3;
  group.add(track, blocks, shafts, ball);

  const middle = new THREE.Vector3(ALONG.x, heightAt(ALONG.x, ALONG.z) + 4.4, ALONG.z);
  const matrix = new THREE.Matrix4();
  const at = new THREE.Vector3();
  const from = new THREE.Vector3();
  const size = new THREE.Vector3();
  const turn = new THREE.Quaternion();
  const tilt = new THREE.Euler();
  const color = new THREE.Color();
  /** Where a block of the bar stands. It bends round the brow a little, as a smile does. */
  const slot = (i: number, out: THREE.Vector3) => {
    const k = i - (BLOCKS - 1) / 2;
    return out.set(middle.x + k * APART, middle.y + 0.006 * k * k, middle.z + 0.022 * k * k);
  };

  return {
    group,
    /** Where the sun is on its way up, for whoever wants to look. */
    middle,
    /** `toSun` is the way to the real one, `shines` what the hill gets from it. */
    update(time: number, beat: number, course: Course, owner: Owner, toSun: THREE.Vector3, shines: THREE.Vector4) {
      const done = loaded(time, owner);
      const born = time - LIGHT;
      // All of them rush together on the bar line, and go up as one.
      const gather = ramp(born, -0.02, 0.32);
      const rise = ramp(born, 0.22, 1.5);
      const seen = time > DOUBLINGS[0] ? 1 : 0;
      for (let i = 0; i < BLOCKS; i++) {
        const full = THREE.MathUtils.clamp(done - i, 0, 1);
        slot(i, at);
        const pop = full > 0 && full < 1 ? Math.sin(full * Math.PI) * 0.45 : 0;
        const pulse = 0.07 * Math.exp(-(((beat % 1) * BEAT) / 0.12)) * full;
        turn.identity();
        size.set(2.95, 5.6, 1.9).multiplyScalar(1 + pop + pulse);
        track.setMatrixAt(i, seen && gather < 1 ? matrix.compose(at, turn, from.copy(size).multiplyScalar(0.96 * (1 - gather))) : hidden);
        at.lerp(middle, gather);
        size.multiplyScalar(full * (1 - 0.7 * gather));
        blocks.setMatrixAt(i, seen && full > 0 && gather < 1 ? matrix.compose(at, turn, size) : hidden);
        blocks.setColorAt(
          i,
          color
            .copy(GOLD)
            .lerp(CREAM, 0.35 + 0.65 * Math.max(pop, gather))
            .multiplyScalar(1.5 + 3 * pop + 3 * gather),
        );
      }
      slot(0, at);
      const lit = at.x - APART / 2;
      const beaten = Math.exp(-(((beat % 1) * BEAT) / 0.16));
      shines.set(lerp(lit, middle.x - 3, gather), lerp(lit + done * APART, middle.x + 3, gather), middle.z, seen * (1.5 + 0.7 * beaten + 13 * gather) * (1 - rise));
      LIGHTS.forEach(({ x, z }, i) => {
        const taken = owner.deeds.log.find(({ kind, what }) => kind === 'light' && what === `${i}`);
        const age = taken ? time - taken.time : 0;
        const spin = time * 1.7 + i;
        const y = course.groundAt(x, z);
        at.set(x, y + 1.25 + 0.12 * Math.sin(time * 2.6 + i * 1.3), z);
        let big = 0.56 * ramp(time, DOUBLINGS[0] + 0.25 + i * 0.05, DOUBLINGS[0] + 0.7 + i * 0.05);
        if (taken) {
          // Up out of the owner's hands and over to its place in the bar.
          const k = ramp(age, 0.02, 0.75);
          slot(Math.min(BLOCKS - 1, Math.floor(loaded(taken.time + 0.6, owner))), from);
          at.lerp(from, k);
          at.y += Math.sin(k * Math.PI) * 9;
          big = age < 0.78 ? lerp(0.56, 1.9, k) : 0;
        } else if (time > LIGHT) {
          at.lerp(middle, ramp(born, 0, 0.3));
          big *= 1 - ramp(born, 0.1, 0.3);
        }
        turn.setFromEuler(tilt.set(0.6, spin, 0.4 * Math.sin(spin * 0.7)));
        blocks.setMatrixAt(BLOCKS + i, big > 0 ? matrix.compose(at, turn, size.setScalar(big)) : hidden);
        blocks.setColorAt(BLOCKS + i, color.copy(GOLD).lerp(CREAM, 0.3).multiplyScalar(2.2));
        const up = taken ? 1 - ramp(age, 0, 0.2) : ramp(time, DOUBLINGS[0] + 0.4, DOUBLINGS[0] + 0.9) * (1 - ramp(born, 0, 0.2));
        shafts.setMatrixAt(i, up > 0 ? matrix.compose(at.set(x, y, z), turn.identity(), size.set(up, up, up)) : hidden);
      });
      for (const mesh of [blocks, track, shafts]) mesh.instanceMatrix.needsUpdate = true;
      blocks.instanceColor!.needsUpdate = true;
      ball.visible = born > 0.12 && rise < 1;
      at.copy(toSun).multiplyScalar(1500).add(owner.eye);
      ball.position.copy(middle).lerp(at, rise ** 2.2);
      const far = ball.position.distanceTo(owner.eye);
      ball.scale.setScalar(lerp(5.5 * ramp(born, 0.12, 0.34), far * 0.03, rise));
      ball.material.color.copy(CREAM).multiplyScalar(lerp(7, 3, rise));
      blocks.visible = time < STOP;
    },
  };
}
