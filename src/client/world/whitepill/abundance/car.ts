import * as THREE from 'three';
import { bend, RADIUS } from '../colony/survey';
import type { Cue } from '../score';
import { clamp01, mix, pop } from '../stage/kit';
import type { PaintBox } from './paint';
import { Troupe } from './troupe';

const { sin, cos, PI, exp, max } = Math;
const smooth = THREE.MathUtils.smoothstep;

export type CarShow = {
  /** Radians the road wheels have turned. */
  roll?: number;
  /** Steering angle of the wheel nobody is holding. */
  steer?: number;
  /** Hands behind the head at 0, reaching forward to shake at 1. */
  offer?: number;
  /** The glove compartment opens and its glove comes out, 0 to 1. */
  glove?: number;
  /** Up and down of the handshake, -1 to 1. */
  shake?: number;
};

/** The little white car, its passenger, and the glove that lives in the glove compartment. */
export async function buildCar(box: PaintBox, color: string) {
  const model = await box.model('abundance-car');
  const group = new THREE.Group();
  group.name = 'Car';
  const body = new THREE.Group();
  const lacquer = box.paint(undefined, true);
  for (const id of ['Body', 'Rails', 'Guard', 'Glovebox']) model.part(id).material = lacquer;
  for (const id of ['Body', 'Cabin', 'Rails', 'Canopy', 'Steering', 'Glovebox', 'Glove', 'GloveArm']) body.add(model.node(id));
  // The dash is lit by the cabin, not the sun, so glass must not black it out.
  model.part('Canopy', 'Glass').castShadow = false;
  const wheels = ['WheelFL', 'WheelFR', 'WheelBL', 'WheelBR'].map((id) => model.node(id));
  const troupe = new Troupe(box, [color]);
  body.add(troupe.mesh);
  group.add(body, ...wheels);
  const steering = model.node('Steering');
  const lid = model.node('Glovebox');
  const glove = model.node('Glove');
  const sleeve = model.node('GloveArm');
  const home = glove.position.clone();
  const axis = new THREE.Vector3(0, sin(0.42), cos(0.42)).normalize();
  return {
    group,
    troupe,
    guard: model.part('Guard').geometry,
    material: lacquer,
    pose(k: number, cue: Cue, show: CarShow = {}) {
      group.visible = k > 0;
      group.scale.setScalar(max(0.001, pop(clamp01(k))));
      const roll = show.roll ?? cue.time * 9;
      const steer = show.steer ?? 0.5 * sin(cue.beat * 0.8);
      for (const [i, wheel] of wheels.entries()) wheel.rotation.set(roll, i < 2 ? steer * 0.35 : 0, 0, 'YXZ');
      body.position.y = 0.014 * sin(cue.beat * PI) + 0.012 * cue.kick;
      body.rotation.set(0.006 * sin(cue.beat * PI * 0.5), 0, -steer * 0.03);
      steering.quaternion.setFromAxisAngle(axis, -steer * 1.9);
      const offer = show.offer ?? 0;
      const out = show.glove ?? 0;
      const shake = show.shake ?? 0;
      lid.rotation.x = 1.75 * smooth(out, 0, 0.4);
      const reach = smooth(out, 0.25, 1) * 0.56;
      const rise = smooth(out, 0.25, 0.9) * 0.2 + shake * 0.05;
      glove.position.set(home.x, home.y + rise, home.z - reach);
      glove.scale.setScalar(out > 0.05 ? 1 : 0.001);
      glove.rotation.x = -shake * 0.25;
      sleeve.position.set(home.x, home.y, home.z);
      const length = Math.hypot(reach, rise);
      sleeve.scale.set(1, 1, max(0.001, length));
      sleeve.rotation.x = Math.atan2(rise, max(reach, 0.001));
      const nod = 0.05 * sin(cue.beat * PI);
      const tap = 0.05 * max(0, sin(cue.beat * PI * 2));
      const behind = 1 - offer;
      troupe.pose(0, {
        at: [-0.33, 0.67, -0.4],
        scale: 1,
        hips: 0.08,
        lean: mix(-0.1, -0.42, behind),
        roll: 0.02 * sin(cue.beat * PI * 0.5),
        // One boot up on the dash.
        footL: [-0.12, 0.26 + tap, 0.5],
        footR: [0.1, -0.12, 0.5],
        toe: -0.5,
        armL: [mix(-1.0, -2.62, behind), 0, mix(-0.1, -0.5, behind)],
        armR: [mix(-1.42 + 0.1 * shake, -2.62, behind), 0, mix(-0.12, 0.5, behind)],
        elbowL: [mix(-0.5, -1.7, behind), 0, mix(0, 1.05, behind)],
        elbowR: [mix(-0.12, -1.7, behind), 0, mix(0, -1.05, behind)],
        head: [mix(0.05, 0.22, behind) + nod, mix(0.05, 0.3 * sin(cue.beat * PI * 0.25), behind), 0.05 * sin(cue.beat * PI * 0.5)],
        eyes: mix(1, 0.45, behind),
        smile: 1,
        rotor: cue.beat * 0.25,
      });
    },
    dispose: () => troupe.dispose(),
  };
}
export type Car = Awaited<ReturnType<typeof buildCar>>;

// The road leaves the lane, banks right and climbs the inside of the hull.
const STEP = 4;
const LENGTH = 1500;
type Station = { s: number; z: number; heading: number };
const STATIONS: Station[] = [];
{
  let s = 0;
  let z = 30;
  for (let u = 0; u <= LENGTH; u += STEP) {
    const heading = 1.22 * smooth(u, 70, 260);
    STATIONS.push({ s, z, heading });
    s += sin(heading) * STEP;
    z -= cos(heading) * STEP;
  }
}
const HEIGHT = (u: number) => 0.75 + 24 * smooth(u, 60, 330);

const right = new THREE.Vector3();
const up = new THREE.Vector3();
const ahead = new THREE.Vector3();
/** Frame of the road `u` metres along and `side` metres to the right of its middle. */
export function roadFrame(u: number, side: number, height: number, out: THREE.Matrix4): THREE.Matrix4 {
  const i = Math.min(STATIONS.length - 2, max(0, Math.floor(u / STEP)));
  const k = u / STEP - i;
  const a = STATIONS[i];
  const b = STATIONS[i + 1];
  const heading = mix(a.heading, b.heading, k);
  const s = mix(a.s, b.s, k) + cos(heading) * side;
  const z = mix(a.z, b.z, k) + sin(heading) * side;
  const [x, y] = bend(s, z, HEIGHT(u) + height);
  const t = s / RADIUS;
  up.set(-sin(t), cos(t), 0);
  ahead.set(cos(t) * sin(heading), sin(t) * sin(heading), -cos(heading));
  const climb = (HEIGHT(u + 1) - HEIGHT(u - 1)) / 2;
  ahead.addScaledVector(up, climb).normalize();
  right.crossVectors(ahead, up).normalize();
  up.crossVectors(right, ahead).normalize();
  // Models face +z, so the frame looks along the road with x to the car's left.
  return out.makeBasis(right.clone().negate(), up, ahead).setPosition(x, y, z);
}

const ROAD_GLSL = /* glsl */ `
varying vec2 vRoad;
uniform float uTip, uTail, uTime, uKick;
void main() {
  float edge = abs(vRoad.x);
  float rail = smoothstep(0.86, 0.93, edge) * smoothstep(1.0, 0.975, edge);
  float dash = smoothstep(0.045, 0.03, edge) * step(0.42, fract(vRoad.y / 9.0));
  float stream = 0.5 + 0.5 * sin(vRoad.y * 0.34 - uTime * 16.0 + sin(vRoad.x * 5.0 + vRoad.y * 0.05) * 1.6);
  float fibre = 0.5 + 0.5 * sin(vRoad.x * 46.0 + sin(vRoad.y * 0.06) * 3.0);
  vec3 gold = mix(vec3(1.0, 0.56, 0.12), vec3(1.0, 0.84, 0.46), stream * 0.6 + 0.3 * fibre);
  float near = smoothstep(uTip, uTip - 14.0, vRoad.y);
  // Rays inside the ribbon converge on the middle, so it reads as a beam laid flat and not as tarmac.
  float beam = exp(-edge * edge * 3.2);
  vec2 cell = vec2(vRoad.x * 13.0, vRoad.y * 1.1 - uTime * 7.0);
  vec2 id = floor(cell);
  float seed = fract(sin(dot(id, vec2(12.9898, 78.233))) * 43758.5453);
  float mote = step(0.9, seed) * smoothstep(0.32, 0.0, length(fract(cell) - 0.5)) * (0.5 + 0.5 * sin(uTime * 9.0 + seed * 40.0));
  vec3 c = gold * (0.68 + 0.42 * stream * fibre + 0.6 * beam) + vec3(1.0, 0.93, 0.74) * (rail * 1.7 + dash * 0.9 + mote * 2.6);
  c += vec3(1.0, 0.8, 0.46) * (1.0 - near) * 1.6;
  c *= 1.0 + 0.16 * uKick;
  float a = (0.7 + 0.3 * max(rail, dash)) * smoothstep(1.0, 0.97, edge) * step(vRoad.y, uTip) * smoothstep(uTail, uTail + 30.0, vRoad.y);
  if (a < 0.01) discard;
  gl_FragColor = vec4(c, a);
}`;

/** A carpet of sunlight that unrolls ahead of the car. */
export function buildRoad(car: Car, guards: number) {
  const group = new THREE.Group();
  group.name = 'Road';
  const uniforms = { uTip: { value: 0 }, uTail: { value: 0 }, uTime: { value: 0 }, uKick: { value: 0 } };
  const position: number[] = [];
  const road: number[] = [];
  const index: number[] = [];
  const m = new THREE.Matrix4();
  const p = new THREE.Vector3();
  const across = 6;
  const count = LENGTH / STEP;
  for (let j = 0; j <= count; j++)
    for (let i = 0; i <= across; i++) {
      const x = (i / across) * 2 - 1;
      const u = j * STEP;
      roadFrame(u, x * 2.6, 0.05 * x * x, m);
      p.setFromMatrixPosition(m).toArray(position, position.length);
      road.push(x, u);
      if (j < count && i < across) {
        const a = j * (across + 1) + i;
        index.push(a, a + 1, a + across + 1, a + 1, a + across + 2, a + across + 1);
      }
    }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('road', new THREE.Float32BufferAttribute(road, 2));
  geometry.setIndex(index);
  const ribbon = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: 'attribute vec2 road; varying vec2 vRoad; void main() { vRoad = road; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: ROAD_GLSL,
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  ribbon.renderOrder = 1;
  const curl = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 5.2, 40, 1, true).rotateZ(PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.1, 1.45, 0.72), side: THREE.DoubleSide }));
  const herd = new THREE.InstancedMesh(car.guard, car.material, guards);
  herd.castShadow = true;
  herd.frustumCulled = false;
  group.add(ribbon, curl, herd);

  // Slots round the car: a chevron ahead, files either side, a rounded rear guard.
  const slots = Array.from({ length: guards }, (_, i) => {
    const side = i % 2 ? 1 : -1;
    const row = Math.floor(i / 2);
    return { side: side * (1.15 + 3.1 * sin(((row + 0.5) / 10) * PI)), ahead: 12.5 - row * 2.35 };
  });
  return {
    group,
    /** `at` is the car's distance along the road, `tip` how far the road has unrolled, `form` the escort falling in, 0 to 1. */
    pose(cue: Cue, at: number, tip: number, form: number) {
      uniforms.uTip.value = tip;
      uniforms.uTail.value = at - 90;
      uniforms.uTime.value = cue.time;
      uniforms.uKick.value = cue.kick;
      const curlSize = 0.35 + 1.1 * clamp01((LENGTH - tip) / LENGTH);
      roadFrame(Math.min(tip, LENGTH - 6), 0, curlSize, m);
      curl.position.setFromMatrixPosition(m);
      curl.quaternion.setFromRotationMatrix(m);
      curl.scale.set(1, curlSize, curlSize);
      curl.visible = tip < LENGTH - 8;
      roadFrame(at, 0, 0.02, m);
      car.group.position.setFromMatrixPosition(m);
      car.group.quaternion.setFromRotationMatrix(m);
      slots.forEach((slot, i) => {
        const late = clamp01(form * 1.9 - (((i * 7) % guards) / guards) * 0.9);
        const k = 1 - (1 - late) ** 3;
        const from = slot.side > 0 ? 1 : -1;
        const wide = slot.side + from * (1 - k) * (16 + (i % 5) * 4);
        const back = slot.ahead - (1 - k) * (30 + (i % 4) * 9);
        const hop = sin(late * PI) * 3 + 0.06 * exp(-4 * cue.phase);
        roadFrame(at + back, wide, 0.05 + hop, m);
        m.scale(p.setScalar(late > 0 ? 1.12 * Math.min(1, late * 5) : 0.0001));
        m.multiply(tilt.makeRotationZ(from * -0.4 * sin(late * PI)));
        herd.setMatrixAt(i, m);
      });
      herd.instanceMatrix.needsUpdate = true;
      herd.visible = form > 0;
    },
  };
}
const tilt = new THREE.Matrix4();
export type Road = ReturnType<typeof buildRoad>;
