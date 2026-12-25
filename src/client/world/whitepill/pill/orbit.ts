import * as THREE from 'three';
import { EYE_HEIGHT } from '../../../player';
import type { Deed, Owner } from '../../concert/owner';
import { seeded } from '../stage/kit';
import { PILL } from './nesting';

/** Out there nothing moves but the Earth and the sun. The owner grows, from the size of an office pill to one for whom the Earth is a ball. */
export const GROWN = 53;
/** The Earth as they have it before them in the end, in their own sizes from the soles of their feet. */
const BALL = { at: new THREE.Vector3(0, 0.78, -2.4), radius: 0.75 } as const;
export const EARTH = { at: new THREE.Vector3(0, -38.5, -14.5), radius: BALL.radius * GROWN } as const;
/** Where their feet are when it is, and what stays put in their view all the way there. */
export const ENDS = EARTH.at.clone().addScaledVector(BALL.at, -GROWN);
export const PIN = ENDS.clone().divideScalar(1 - GROWN);
/** Their feet when they are so many times the size they came out at. */
export const feetAt = (size: number, out: THREE.Vector3) => out.copy(PIN).multiplyScalar(1 - size);

export const EYES = new THREE.Vector3(0, EYE_HEIGHT * GROWN, 0).add(ENDS);
const toEarth = new THREE.Vector3().subVectors(EARTH.at, EYES);
/** Half the width of the ball in the end, as an angle. */
const LIMB = Math.asin(EARTH.radius / toEarth.length());
toEarth.normalize();
/** The way from the middle of the ball to the point on its edge where the sun comes up, as they see it. */
export const DAWNS = new THREE.Vector3(0, 1, 0).addScaledVector(toEarth, -toEarth.y).normalize().applyAxisAngle(toEarth, 0.42);
/** The way to the sun when it stands `past` half widths of the ball from its middle. 1 is on the edge. */
export const sunBehind = (past: number, out: THREE.Vector3) =>
  out
    .copy(toEarth)
    .multiplyScalar(Math.cos(LIMB * past))
    .addScaledVector(DAWNS, Math.sin(LIMB * past));

const AXIS = new THREE.Vector3(0.38, 0.92, 0.1).normalize();
const noise = /* glsl */ `
uniform sampler2D tClouds;
// The picture only repeats sideways, and is twice as wide as it is high. Up and down it is folded, well clear of its poles.
vec4 fold(vec2 p, float blur) { return texture2D(tClouds, vec2(p.x, 0.15 + 0.7 * (1.0 - abs(1.0 - mod(p.y * 2.857, 2.0)))), blur); }
vec4 soft3(vec3 q, float s, float o, float blur) {
  vec3 w = pow(abs(q), vec3(6.0));
  w /= w.x + w.y + w.z;
  return fold(q.yz * s + o, blur) * w.x + fold(q.zx * s + o + 0.24, blur) * w.y + fold(q.xy * s + o + 0.48, blur) * w.z;
}
vec4 round3(vec3 q, float s, float o) { return soft3(q, s, o, 0.0); }`;
const vertex = /* glsl */ `
varying vec3 vN, vAt;
void main() {
  vN = normalize(mat3(modelMatrix) * normal);
  vec4 world = modelMatrix * vec4(position, 1.0);
  vAt = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

/** The ring of pills goes round the Earth through the one they came out of. */
const HOME = new THREE.Vector3();
const N = { near: 900, far: 16000 } as const;
/** Whole worlds in pills of their own, a long way off: where, how many times the size of an office's, and how they lie. */
const WORLDS = [
  [-520, 120, 420, 700, 0.5],
  [380, -160, 760, 1000, -0.9],
  [-240, 330, 980, 900, 1.9],
  [760, 130, -160, 800, 2.4],
  [-820, -90, -260, 900, 0.9],
  [430, 420, -520, 600, -0.4],
  [-120, -420, 640, 800, 0.2],
] as const;
/** For whoever turns round. */
const MOON = { at: new THREE.Vector3(620, 190, 1060), radius: 210 } as const;

export class Orbit {
  readonly group = new THREE.Group();
  private readonly sun = { value: new THREE.Vector3(0, 0, 1) };
  private readonly turn = { value: new THREE.Matrix3() };
  private readonly time = { value: 0 };
  private readonly pixel = { value: 1 };
  private readonly touch = { value: new THREE.Vector4(0, 1, 0, -1) };
  private readonly flash = { value: 0 };
  private readonly light = new THREE.DirectionalLight('#fff1dc', 2.4);
  private readonly spin = new THREE.Matrix4();
  private readonly offices: THREE.InstancedMesh;
  private readonly homes: THREE.Matrix4[] = [];
  /** Those that are not where they belong. */
  private readonly astray = new Set<number>();
  private readonly touchedAt = new THREE.Vector3(0, 1, 0);
  private readonly at = new THREE.Vector3();
  private readonly way = new THREE.Vector3();
  private readonly roll = new THREE.Matrix4();
  private readonly moved = new THREE.Matrix4();
  private readonly euler = new THREE.Euler();

  constructor(clouds: THREE.Texture, pill: THREE.Vector3) {
    const { sun, turn, time, pixel, touch, flash } = this;
    const tClouds = { value: clouds };
    HOME.copy(pill);
    const earth = new THREE.Mesh(
      new THREE.SphereGeometry(EARTH.radius, 160, 96),
      new THREE.ShaderMaterial({
        uniforms: { tClouds, sun, turn, time, touch },
        vertexShader: vertex,
        fragmentShader: /* glsl */ `
          varying vec3 vN, vAt;
          uniform vec3 sun;
          uniform mat3 turn;
          uniform float time;
          /** Where a hand touched it, and the seconds since. */
          uniform vec4 touch;
          ${noise}
          void main() {
            vec3 n = normalize(vN), v = normalize(cameraPosition - vAt), q = turn * n;
            float rough = round3(q, 0.30, 0.11).a, fine = round3(q, 1.10, 0.37).a;
            float grit = round3(q, 6.0, 0.52).a, dirt = round3(q, 27.0, 0.18).a;
            float height = round3(q, 0.055, 0.13).a * 0.70 + rough * 0.18 + fine * 0.08 + grit * 0.03 + dirt * 0.01;
            float land = smoothstep(0.500, 0.515, height), shelf = smoothstep(0.455, 0.505, height);
            float cold = smoothstep(0.80, 0.90, abs(q.y) + (rough - 0.5) * 0.25);
            vec3 sea = mix(vec3(0.006, 0.040, 0.130), vec3(0.020, 0.230, 0.300), shelf * shelf);
            vec3 soil = mix(mix(vec3(0.045, 0.110, 0.030), vec3(0.330, 0.215, 0.090), smoothstep(0.52, 0.62, height + (abs(q.y) < 0.45 ? 0.05 : -0.05) * (1.0 - abs(q.y)))), vec3(0.42, 0.36, 0.30), smoothstep(0.62, 0.72, height));
            vec3 ground = mix(mix(sea, soil * (0.35 + 0.5 * fine + 0.45 * grit + 0.35 * dirt), land), vec3(0.80, 0.87, 0.93), cold);
            // Weather goes round a little faster than the ground, and throws a shadow on it.
            float slow = time * 0.004;
            vec3 up = vec3(q.x * cos(slow) - q.z * sin(slow), q.y, q.x * sin(slow) + q.z * cos(slow));
            vec4 a = round3(up, 0.42, 0.21), b = round3(up, 1.05, 0.40);
            vec4 wisps = round3(up, 5.0, 0.77);
            float cover = smoothstep(0.34, 0.90, a.b * 0.62 + b.b * 0.42 + (a.a - 0.5) * 0.35 + (wisps.a - 0.5) * 0.22 + (dirt - 0.5) * 0.08);
            float day = dot(n, sun), lit = smoothstep(-0.10, 0.28, day);
            ground *= 1.0 - 0.45 * smoothstep(0.30, 0.8, round3(up + turn * sun * 0.02, 0.42, 0.21).b) * (1.0 - cover);
            vec3 dusk = mix(vec3(1.0, 0.34, 0.10), vec3(1.0, 0.97, 0.92), smoothstep(-0.04, 0.34, day));
            float shine = pow(max(dot(reflect(-v, n), sun), 0.0), 42.0) * (1.0 - land) * (1.0 - cover);
            vec3 c = mix(ground, vec3(0.90, 0.92, 0.95) * (0.62 + 0.38 * b.g), cover) * dusk * lit * 1.75 + vec3(1.0, 0.86, 0.66) * shine * lit * 1.3;
            // Every light it goes past comes on, all the way round from where they touched it.
            float gone = acos(clamp(dot(n, touch.xyz), -1.0, 1.0)) - touch.w * 1.9;
            float wave = touch.w < 0.0 ? 0.0 : (exp(-gone * gone * 90.0) + 0.45 * smoothstep(0.0, -0.1, gone) * exp(gone * 1.6)) * exp(-touch.w * 0.75);
            // Where it is night they have left the lights on.
            float towns = smoothstep(0.50, 0.70, rough) * smoothstep(0.46, 0.62, fine) * land * (1.0 - cold);
            float street = smoothstep(0.50, 0.86, round3(q, 3.1, 0.7).a), lamps = smoothstep(0.52, 0.74, round3(q, 19.0, 0.33).a);
            c += vec3(1.0, 0.55, 0.20) * towns * (0.05 + street * street * (0.8 + 4.2 * lamps)) * (1.0 - 0.75 * cover) * smoothstep(0.02, -0.16, day) * 1.6;
            c += wave * (vec3(1.0, 0.72, 0.38) * towns * (0.35 + 5.0 * street) + vec3(0.10, 0.26, 0.50) * (0.25 + 0.9 * cover + 0.5 * shelf * (1.0 - land)));
            c += vec3(0.010, 0.018, 0.045) * (0.6 + cover * 1.6);
            // Air: thick at the edge, blue by day and copper where the sun comes through it.
            float rim = pow(1.0 - max(dot(n, v), 0.0), 3.2), through = max(dot(-v, sun), 0.0);
            float glow = smoothstep(-0.32, 0.25, day);
            c += mix(vec3(0.16, 0.42, 1.0), vec3(1.0, 0.42, 0.13), pow(through, 2.0) * smoothstep(0.35, -0.1, day)) * rim * (glow * 1.15 + pow(through, 8.0) * 2.2 + 0.05);
            gl_FragColor = vec4(c, 1.0);
          }`,
      }),
    );
    const air = new THREE.Mesh(
      new THREE.SphereGeometry(EARTH.radius * 1.045, 128, 64),
      new THREE.ShaderMaterial({
        uniforms: { sun },
        side: THREE.BackSide,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexShader: vertex,
        fragmentShader: /* glsl */ `
          varying vec3 vN, vAt;
          uniform vec3 sun;
          void main() {
            vec3 v = normalize(vAt - cameraPosition), to = vec3(${EARTH.at
              .toArray()
              .map((x) => x.toFixed(3))
              .join(', ')}) - cameraPosition;
            // How high over the ground the line of sight passes, against the depth of the air.
            vec3 low = v * dot(to, v) - to;
            float high = clamp((length(low) / ${EARTH.radius.toFixed(3)} - 1.0) / 0.045, 0.0, 1.0);
            float day = dot(normalize(low), sun), through = max(dot(v, sun), 0.0);
            float thin = exp(-high * 9.0) + 0.28 * exp(-high * 3.2) * (1.0 - high);
            vec3 c = mix(vec3(0.12, 0.38, 1.0), vec3(1.0, 0.45, 0.14), clamp(pow(through, 14.0) * 1.2, 0.0, 1.0));
            c = mix(c, vec3(1.0, 0.86, 0.66), pow(through, 90.0) * exp(-high * 6.0));
            gl_FragColor = vec4(c * thin * (smoothstep(-0.35, 0.35, day) * 0.9 + pow(through, 10.0) * 1.4 + pow(through, 120.0) * 7.0), 1.0);
          }`,
      }),
    );
    for (const mesh of [earth, air]) mesh.position.copy(EARTH.at);
    const moon = new THREE.Mesh(
      new THREE.SphereGeometry(MOON.radius, 64, 40),
      new THREE.ShaderMaterial({
        uniforms: { tClouds, sun },
        vertexShader: vertex,
        fragmentShader: /* glsl */ `
          varying vec3 vN, vAt;
          uniform vec3 sun;
          ${noise}
          void main() {
            vec3 n = normalize(vN);
            float seas = round3(n, 0.16, 0.42).a, rough = round3(n, 0.9, 0.12).a, fine = round3(n, 3.7, 0.66).a;
            vec3 bump = normalize(n + (vec3(rough, fine, round3(n, 1.7, 0.9).a) - 0.5) * 0.55);
            float lit = smoothstep(-0.02, 0.9, dot(bump, sun)) * smoothstep(-0.06, 0.12, dot(n, sun));
            vec3 c = mix(vec3(0.34, 0.35, 0.39), vec3(0.86, 0.82, 0.76), smoothstep(0.42, 0.60, seas + (rough - 0.5) * 0.35)) * (0.72 + 0.5 * fine);
            gl_FragColor = vec4(c * (lit * 1.5 + vec3(0.020, 0.028, 0.055)), 1.0);
          }`,
      }),
    );
    moon.position.copy(MOON.at);

    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(5000, 48, 24),
      new THREE.ShaderMaterial({
        uniforms: { tClouds, sun },
        side: THREE.BackSide,
        depthWrite: false,
        vertexShader: vertex,
        fragmentShader: /* glsl */ `
          varying vec3 vN, vAt;
          uniform vec3 sun;
          ${noise}
          float hash(vec3 p) { p = fract(p * vec3(0.1031, 0.11369, 0.13787)); p += dot(p, p.yzx + 19.19); return fract((p.x + p.y) * p.z); }
          void main() {
            vec3 d = normalize(vAt - cameraPosition);
            float band = exp(-pow(dot(d, normalize(vec3(0.42, 0.80, 0.42))) * 3.4, 2.0));
            float dust = soft3(d, 0.16, 0.30, 5.0).a, veins = soft3(d, 0.42, 0.62, 4.0).a;
            vec3 c = vec3(0.006, 0.007, 0.018) + mix(vec3(0.030, 0.028, 0.075), vec3(0.120, 0.065, 0.085), veins) * band * smoothstep(0.30, 0.75, dust) * (1.35 - smoothstep(0.45, 0.70, veins));
            for (int k = 0; k < 2; k++) {
              vec3 q = d * (k == 0 ? 190.0 : 95.0), cell = floor(q);
              float pick = hash(cell + float(k) * 7.0), rare = k == 0 ? 0.92 - 0.12 * band : 0.972;
              if (pick < rare) continue;
              float away = length(fract(q) - 0.5 - (vec3(hash(cell + 3.0), hash(cell + 5.0), hash(cell + 9.0)) - 0.5) * 0.5);
              c += mix(vec3(1.0, 0.82, 0.62), vec3(0.68, 0.82, 1.0), hash(cell + 1.0)) * smoothstep(0.21, 0.0, away) * (pick - rare) / (1.0 - rare) * (k == 0 ? 1.5 : 3.4);
            }
            float to = max(dot(d, sun), 0.0);
            c += vec3(1.0, 0.90, 0.74) * (smoothstep(0.99962, 0.99978, to) * 40.0 + pow(to, 2600.0) * 9.0 + pow(to, 260.0) * 0.8 + pow(to, 22.0) * 0.10);
            gl_FragColor = vec4(c, 1.0);
          }`,
      }),
    );
    sky.renderOrder = -1;
    this.light.target.position.copy(EARTH.at);
    this.offices = this.near(sun);
    this.group.add(sky, earth, moon, air, this.offices, this.far({ sun, time, pixel, flash }), this.light, this.light.target, new THREE.HemisphereLight('#5a78c8', '#1a1430', 0.55));
    this.group.traverse((node) => void (node.frustumCulled = false));
  }

  /** Everybody else's office, next to theirs. */
  private near(sun: { value: THREE.Vector3 }) {
    const material = new THREE.ShaderMaterial({
      uniforms: { sun },
      vertexShader: /* glsl */ `
        varying vec3 vN, vAt, vP;
        varying float vLit;
        void main() {
          vP = position;
          vLit = fract(sin(float(gl_InstanceID) * 12.9898) * 43758.5453);
          vN = normalize(mat3(instanceMatrix) * normal);
          vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
          vAt = world.xyz;
          gl_Position = projectionMatrix * viewMatrix * world;
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vN, vAt, vP;
        varying float vLit;
        uniform vec3 sun;
        void main() {
          vec3 n = normalize(vN), v = normalize(cameraPosition - vAt);
          float day = max(dot(n, sun) * 0.85 + 0.15, 0.0), rim = pow(1.0 - max(dot(n, v), 0.0), 3.0);
          vec3 c = vec3(1.0, 0.98, 0.94) * (0.10 + 0.95 * day) + vec3(0.10, 0.20, 0.42) * max(-n.y, 0.0);
          // Above the gilded line it is glass, with the lights on inside.
          float panes = step(0.22, fract(vP.x * 31.0)) * smoothstep(0.075, 0.03, vP.y) * smoothstep(0.0, 0.012, vP.y);
          vec3 room = mix(vec3(1.0, 0.50, 0.18), vec3(1.0, 0.78, 0.50), vLit) * (0.35 + panes * 1.7);
          c = mix(c, room * (1.0 - rim) + vec3(0.55, 0.70, 1.0) * rim * 0.6, smoothstep(0.001, 0.004, vP.y));
          vec3 r = reflect(-v, n);
          c += pow(max(dot(r, sun), 0.0), 60.0) * 2.5;
          c = mix(c, vec3(1.0, 0.72, 0.36) * 1.2, smoothstep(0.0030, 0.0018, abs(vP.y)));
          gl_FragColor = vec4(c, 1.0);
        }`,
    });
    const mesh = new THREE.InstancedMesh(new THREE.CapsuleGeometry(PILL.radius, PILL.half * 2, 8, 24).rotateZ(Math.PI / 2), material, N.near + WORLDS.length);
    const random = seeded(119);
    const lane = this.lane();
    const [at, turn, one] = [new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3(1, 1, 1)];
    const away = PIN.clone().negate().normalize();
    const matrix = new THREE.Matrix4();
    for (let i = 0; i < N.near; ) {
      const along = (random() * 2 - 1) ** 3 * 46;
      const wide = 0.5 + Math.abs(along) * 0.1;
      lane(along, (random() - 0.5) * 5 * wide, (random() - 0.5) * 2.2 * wide, at);
      // Nobody hangs in front of the one they came out of, or in the way they go.
      const off = at.distanceTo(HOME);
      if (off < 1.5 || (off < 24 && at.clone().sub(HOME).normalize().dot(away) > 0.72)) continue;
      turn.setFromEuler(new THREE.Euler((random() - 0.5) * 0.5, random() * Math.PI, (random() - 0.5) * 0.5));
      this.homes.push(matrix.compose(at, turn, one).clone());
      mesh.setMatrixAt(i++, matrix);
    }
    for (const [i, [x, y, z, size, yaw]] of WORLDS.entries()) {
      turn.setFromEuler(new THREE.Euler(0.25 * Math.sin(i * 2.1), yaw, 0.3 * Math.cos(i * 1.7)));
      mesh.setMatrixAt(N.near + i, matrix.compose(at.set(x, y, z), turn, one.setScalar(size)));
    }
    return mesh;
  }

  /** The office within reach that is closest to where they look, or -1. */
  aimed({ eye, ahead, size }: Pick<Owner, 'eye' | 'ahead' | 'size'>): number {
    let [found, least] = [-1, 0.42];
    for (const [i, home] of this.homes.entries()) {
      const to = this.way.setFromMatrixPosition(home).sub(eye);
      const away = to.length() / size;
      if (away > 7) continue;
      const off = to.angleTo(ahead) + 0.03 * away;
      if (off < least) [found, least] = [i, off];
    }
    return found;
  }
  office = (i: number, out: THREE.Vector3) => out.setFromMatrixPosition(this.homes[i]);

  /** The office they hit goes off tumbling, and the blow runs on through the rest and parts them. */
  private bat(batted: readonly Deed[], time: number) {
    const { offices, homes, astray, way, at, roll, moved } = this;
    if (!astray.size && !batted.length) return;
    for (const i of astray) offices.setMatrixAt(i, homes[i]);
    astray.clear();
    for (const { time: since, what, toward, strength } of batted) {
      const hit = Number(what);
      this.office(hit, at);
      for (const [i, home] of homes.entries()) {
        if (astray.has(i)) continue;
        const off = way.setFromMatrixPosition(home).sub(at);
        const along = off.dot(toward);
        if (along < -strength || along > 9 * strength) continue;
        off.addScaledVector(toward, -along);
        const wide = 1.9 * strength + 0.45 * Math.max(0, along);
        const near = i === hit ? 1 : 1 - (off.length() / wide) ** 2;
        const age = time - since - Math.max(0, along) / (14 * strength);
        if (near <= 0 || age <= 0) continue;
        const gone = strength * near * (1 - Math.exp(-4.5 * age)) * (i === hit ? 5 : 2.8);
        off
          .divideScalar(wide)
          .addScaledVector(toward, i === hit ? 1 : 0.35)
          .normalize()
          .multiplyScalar(gone);
        const over = (gone / strength) * (i % 2 ? 2.6 : -2.1);
        moved.copy(home).multiply(roll.makeRotationFromEuler(this.euler.set(over, 0.6 * over, 0.3 * over)));
        moved.elements[12] += off.x;
        moved.elements[13] += off.y;
        moved.elements[14] += off.z;
        offices.setMatrixAt(i, moved);
        astray.add(i);
      }
    }
    offices.instanceMatrix.needsUpdate = true;
  }

  /** A place on the ring: how far along it from theirs, how far to the side, and how high. */
  private lane() {
    const up = new THREE.Vector3().subVectors(HOME, EARTH.at);
    const radius = up.length();
    up.normalize();
    const along = new THREE.Vector3(1, 0, 0).addScaledVector(up, -up.x).normalize();
    const side = new THREE.Vector3().crossVectors(along, up);
    along.applyAxisAngle(up, 0.32);
    side.applyAxisAngle(up, 0.32);
    return (far: number, wide: number, high: number, out: THREE.Vector3) => {
      const a = far / radius;
      return out
        .copy(up)
        .multiplyScalar(Math.cos(a) * (radius + high))
        .addScaledVector(along, Math.sin(a) * (radius + high))
        .addScaledVector(side, wide)
        .add(EARTH.at);
    };
  }

  /** And everybody else's after that: one spark each, all the way round. */
  private far(uniforms: Record<'sun' | 'time' | 'pixel' | 'flash', THREE.IUniform>) {
    const random = seeded(121);
    const lane = this.lane();
    const round = HOME.distanceTo(EARTH.at) * Math.PI;
    const at = new THREE.Vector3();
    const spots = new Float32Array(N.far * 3);
    for (let i = 0; i < N.far; i++) {
      const wide = (random() + random() + random() - 1.5) * 4.6;
      lane((random() * 2 - 1) * round, wide, (random() - 0.5) * 1.1, at).toArray(spots, i * 3);
    }
    return new THREE.Points(
      new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(spots, 3)),
      new THREE.ShaderMaterial({
        uniforms,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexShader: /* glsl */ `
          uniform float time, pixel, flash;
          uniform vec3 sun;
          varying vec3 vTone;
          void main() {
            vec4 view = viewMatrix * vec4(position, 1.0);
            gl_Position = projectionMatrix * view;
            float dice = fract(sin(float(gl_VertexID) * 78.233) * 43758.5453);
            float size = 0.42 * projectionMatrix[1][1] / max(-view.z, 0.01) / pixel;
            gl_PointSize = clamp(size, 2.0, 7.0);
            vec3 out_ = normalize(position - vec3(${EARTH.at
              .toArray()
              .map((x) => x.toFixed(3))
              .join(', ')}));
            float day = smoothstep(-0.35, 0.3, dot(out_, sun));
            float glint = pow(0.5 + 0.5 * sin(time * (1.2 + dice * 2.0) + dice * 60.0), 12.0);
            vTone = (mix(vec3(1.0, 0.55, 0.22), vec3(1.0, 0.97, 0.90), day) * (0.30 + 0.55 * day) + vec3(1.0, 0.95, 0.85) * (glint * 1.6 + flash * (0.5 + 2.5 * dice))) * smoothstep(3.0, 14.0, -view.z);
          }`,
        fragmentShader: /* glsl */ `
          varying vec3 vTone;
          void main() {
            float d = length(gl_PointCoord - 0.5);
            gl_FragColor = vec4(vTone * smoothstep(0.5, 0.05, d), 1.0);
          }`,
      }),
    );
  }

  /**
   * `turned` is how far the Earth has gone round, `touched` where a hand was on it last and how many seconds ago,
   * `batted` the offices they have hit,
   * `flash` how brightly the whole ring answers, and `height` how many pixels there are up and down.
   */
  show(time: number, { turned, sun, touched, flash, height, batted }: { turned: number; sun: THREE.Vector3; touched: { at: THREE.Vector3; ago: number } | null; flash: number; height: number; batted: readonly Deed[] }) {
    this.bat(batted, time);
    this.time.value = time;
    this.sun.value.copy(sun);
    this.flash.value = flash;
    this.pixel.value = 2 / height;
    const { x, y, z } = touched ? this.touchedAt.subVectors(touched.at, EARTH.at).normalize() : this.touchedAt;
    this.touch.value.set(x, y, z, touched ? touched.ago : -1);
    this.turn.value.setFromMatrix4(this.spin.makeRotationAxis(AXIS, -turned));
    this.light.position.copy(EARTH.at).addScaledVector(sun, 400);
  }
}
