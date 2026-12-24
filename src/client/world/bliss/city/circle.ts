import * as THREE from 'three';
import { ramp } from '../score';
import { buildDroid, lighting, type Droid } from './droid';

/** Where a head comes into the picture: across and up in halves of the frame, metres off, and beats after the first. */
type Place = { x: number; y: number; far: number; late: number; tilt: number };
const PLACES: readonly Place[] = [
  { x: -0.5, y: 0.86, far: 1.72, late: 0, tilt: 0.1 },
  { x: 0.42, y: 0.92, far: 1.85, late: 0.5, tilt: -0.14 },
  { x: -0.93, y: 0.2, far: 1.68, late: 0.25, tilt: -0.08 },
  { x: 0.94, y: 0.42, far: 1.74, late: 0.75, tilt: 0.12 },
  { x: -0.72, y: -0.62, far: 1.78, late: 1, tilt: 0.16 },
  { x: 0.08, y: -1.16, far: 1.6, late: 1.25, tilt: 0 },
];
/** The headliner's place in the ring, and what it points past. */
const HOST: Place = { x: 0.68, y: -0.3, far: 1.9, late: 0.4, tilt: 0 };
const POINT = { x: 0.12, y: 0.14, far: 1.1 };

export type View = { at: THREE.Vector3; quaternion: THREE.Quaternion; fov: number; aspect: number };
export type Circle = {
  group: THREE.Group;
  /** Leans everybody in round the picture. `beat` counts from the first head, `star` from the shooting star. */
  update(view: View, beat: number, star: number, stars: number, soft: boolean): void;
  /** Stands the headliner in the ring too; gives back where its hand should reach. */
  seat(host: THREE.Group, view: View, beat: number, globe: number): THREE.Vector3;
};

/** A ray through the picture, `x` and `y` in halves of the frame. */
export function through({ quaternion, fov, aspect }: View, x: number, y: number, into: THREE.Vector3): THREE.Vector3 {
  const tall = Math.tan(THREE.MathUtils.degToRad(fov / 2));
  return into
    .set(x * tall * aspect, y * tall, -1)
    .normalize()
    .applyQuaternion(quaternion);
}

export function buildCircle(geometry: THREE.BufferGeometry, colors: readonly string[]): Circle {
  const group = new THREE.Group();
  const light = lighting();
  const droids: Droid[] = PLACES.map((_, i) => buildDroid(geometry, colors[i % colors.length], light));
  group.add(...droids.map(({ mesh }) => mesh));
  const [p, up, front, side, out] = Array.from({ length: 5 }, () => new THREE.Vector3());
  const basis = new THREE.Matrix4();
  /** Feet away outside the picture, head at its place, face turned in and down. */
  const lean = (on: THREE.Object3D, view: View, { x, y, far, tilt }: Place, away: number, height: number, stoop: number) => {
    const near = Math.max(1, 1.55 / view.aspect);
    through(view, x * (1 + away), y * (1 + away), p).multiplyScalar(far * near);
    out.set(p.x, 0, p.z).normalize();
    up.set(-out.x * stoop, 1, -out.z * stoop).normalize();
    front.copy(out).negate().addScaledVector(up, out.dot(up)).normalize();
    side.crossVectors(up, front);
    on.quaternion.setFromRotationMatrix(basis.makeBasis(side, up, front));
    on.rotateZ(tilt);
    up.set(0, 1, 0).applyQuaternion(on.quaternion);
    on.position.copy(view.at).add(p).addScaledVector(up, -height);
  };
  return {
    group,
    update(view, beat, star, stars, soft) {
      droids.forEach((droid, i) => {
        const place = PLACES[i];
        const came = ramp(beat, place.late, place.late + 1.1);
        lean(droid.mesh, view, place, 0.9 * (1 - came), 1.13, 0.62);
        // They look down at whoever is lying there, and up when the star goes over.
        const awe = ramp(star, 0.02 + 0.07 * i, 0.5 + 0.07 * i) * (1 - 0.75 * ramp(star, 4 + 0.6 * i, 5.4 + 0.6 * i));
        const nod = soft ? 0 : 0.045 * Math.cos(Math.PI * (beat + 0.13 * i));
        const blink = Math.abs(((beat * 0.37 + i * 0.61) % 2.2) - 1) < 0.045 ? 0.1 : 1;
        droid.pose({ head: [0.36 - 0.66 * awe + nod, (i % 2 ? 0.2 : -0.2) * awe, 0.05 * Math.sin(beat * 0.8 + i)], armL: [0.1, 0, -0.12], armR: [0.1, 0, 0.12], lids: blink * (1 + 0.14 * awe) }, beat);
      });
      // Lit from below by the lamps along the paths, and from behind by the sky.
      light.uLampAt.value.copy(view.at).add(out.set(0.25, -0.1, 0.5));
      light.uLampColor.value.setRGB(1, 0.72, 0.42).multiplyScalar(0.34);
      light.uLow.value.setRGB(0.045, 0.06, 0.095);
      light.uHighlight.value.setRGB(0.1, 0.15, 0.27).multiplyScalar(stars);
      const flash = star > 0 ? Math.exp(-star * 1.3) : 0;
      light.uEdge.value.setRGB(0.6 + 1.1 * flash, 0.84 + 0.9 * flash, 1.35 + 0.5 * flash).multiplyScalar(stars);
      light.uEyes.value = 1.15;
    },
    seat(host, view, beat, globe) {
      lean(host, view, HOST, 0.9 * (1 - ramp(beat, HOST.late, HOST.late + 1.1)), globe, 0.5);
      return through(view, POINT.x, POINT.y, new THREE.Vector3()).multiplyScalar(POINT.far).add(view.at);
    },
  };
}

type Streak = { from: readonly [number, number]; to: readonly [number, number]; at: number; long: number; size: number };
export type Meteors = { mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>; update(view: View, time: number): void };

/** Shooting stars, laid across the picture. The first is the light that got out of the last window. */
export function buildMeteors(streaks: readonly Streak[]): Meteors {
  const STEPS = 40;
  const position: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= STEPS; i++) {
    position.push(i / STEPS, -1, 0, i / STEPS, 1, 0);
    if (i) index.push(i * 2 - 2, i * 2, i * 2 - 1, i * 2 - 1, i * 2, i * 2 + 1);
  }
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setIndex(index);
  const [from, to] = [0, 1].map(() => new THREE.InstancedBufferAttribute(new Float32Array(streaks.length * 3), 3));
  geometry.setAttribute('aFrom', from);
  geometry.setAttribute('aTo', to);
  geometry.setAttribute('aWhen', new THREE.InstancedBufferAttribute(new Float32Array(streaks.flatMap(({ at, long, size }) => [at, long, size])), 3));
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms: { uNow: { value: 0 } },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
attribute vec3 aFrom, aTo, aWhen;
uniform float uNow;
varying float vBehind, vAcross, vGlow, vOld;
void main() {
  float since = uNow - aWhen.x;
  float head = clamp(since / aWhen.y, 0.0, 1.0);
  float s = position.x * head;
  vec3 d = normalize(mix(aFrom, aTo, s));
  vec3 across = normalize(cross(aTo - aFrom, d));
  vBehind = head - s;
  vAcross = position.y;
  vOld = max(0.0, since - s * aWhen.y);
  vGlow = aWhen.z * smoothstep(0.0, 0.08, s + 0.02) * step(0.0, since);
  float wide = 0.011 * aWhen.z;
  gl_Position = since < 0.0 || since > aWhen.y + 3.0 ? vec4(2.0, 2.0, 2.0, 1.0) : (projectionMatrix * mat4(mat3(viewMatrix)) * vec4((d + across * position.y * wide) * 1000.0, 1.0)).xyww;
}`,
      fragmentShader: /* glsl */ `
varying float vBehind, vAcross, vGlow, vOld;
uniform float uNow;
void main() {
  float a = abs(vAcross);
  // White at the front, gold behind it, and a thread of smoke that hangs on for a couple of seconds.
  float hot = exp(-vBehind * 26.0) * exp(-vOld * 5.0);
  float tail = exp(-vOld * 2.6);
  float core = exp(-a * a * 60.0), soft1 = exp(-a * a * 7.0);
  vec3 c = vec3(1.0, 0.97, 0.9) * hot * (core * 9.0 + soft1 * 1.4) + vec3(1.0, 0.78, 0.42) * tail * (core * 2.2 + soft1 * 0.22) + vec3(0.42, 0.7, 1.0) * exp(-vOld * 1.1) * core * 0.24;
  gl_FragColor = vec4(c * vGlow * smoothstep(1.0, 0.75, a), 1.0);
}`,
    }),
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  const d = new THREE.Vector3();
  return {
    mesh,
    update(view, time) {
      streaks.forEach((streak, i) => {
        through(view, ...streak.from, d).toArray(from.array, i * 3);
        through(view, ...streak.to, d).toArray(to.array, i * 3);
      });
      from.needsUpdate = to.needsUpdate = true;
      mesh.material.uniforms.uNow.value = time;
    },
  };
}
