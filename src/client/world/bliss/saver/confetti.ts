import * as THREE from 'three';
import { seeded } from '../../whitepill/stage/kit';
import { instanced, linear, material, solid, type Atmosphere } from './gloss';
import { TURNS, type Way } from './way';

const MANY = 2600;
const COLORS = ['#7fe3f5', '#b4e33f', '#fff04a', '#2f6bff', '#fbfdff', '#ff5f8f', '#a98bff'];

/** Offcuts of ribbon, thrown up all round the owner as the bow snaps tight. */
export function confetti(air: Atmosphere, way: Way) {
  const random = seeded(280);
  const at = new THREE.Vector3();
  const uniforms = { uAge: { value: 0 } };
  const from: number[] = [];
  const skin: number[] = [];
  for (let i = 0; i < MANY; i++) {
    // Along the last of the way, in a sleeve that leaves the owner's own line clear.
    way.at(TURNS.tight - 0.4 + 4.4 * random(), at);
    const a = random() * Math.PI * 2;
    const r = 5 + 46 * random() ** 1.4;
    from.push(at.x + Math.cos(a) * r, at.y + 3 + Math.sin(a) * r * 0.7, at.z, random());
    skin.push(...linear(COLORS[i % COLORS.length]));
  }
  const mesh = solid(
    instanced(new THREE.PlaneGeometry(0.34, 0.8), MANY, { aFrom: [new Float32Array(from), 4], aSkin: [new Float32Array(skin), 3] }),
    material(
      air,
      uniforms,
      /* glsl */ `attribute vec4 aFrom; attribute vec3 aSkin; uniform float uAge; varying vec3 vN, vP, vSkin;
void main() {
  float age = max(uAge - aFrom.w * 0.12, 0.0), k = 1.0 - exp(-3.2 * age);
  float a = aFrom.w * 6.2832 + age * (3.0 + 5.0 * fract(aFrom.w * 7.0)), b = aFrom.w * 40.0 + age * (4.0 + 4.0 * fract(aFrom.w * 13.0));
  mat3 turn = mat3(cos(a), 0.0, -sin(a), 0.0, 1.0, 0.0, sin(a), 0.0, cos(a)) * mat3(1.0, 0.0, 0.0, 0.0, cos(b), sin(b), 0.0, -sin(b), cos(b));
  vN = turn * normal;
  vSkin = aSkin;
  vP = turn * position * smoothstep(0.0, 0.1, age) + aFrom.xyz + vec3(1.4 * sin(age * 2.0 + aFrom.w * 30.0), 13.0 * (k - 1.0) + 7.0 * k - 3.4 * age, 1.4 * cos(age * 1.7 + aFrom.w * 50.0));
  gl_Position = age <= 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(vP, 1.0);
}`,
      /* glsl */ `varying vec3 vN, vP, vSkin;
void main() {
  vec3 toEye = cameraPosition - vP, v = normalize(toEye), n = normalize(vN);
  if (dot(n, v) < 0.0) n = -n;
  gl_FragColor = vec4(distant(candy(vSkin, n, v, 0.15) + vSkin * 0.35, toEye), 1.0);
}`,
      { side: THREE.DoubleSide },
    ),
  );
  return {
    mesh,
    /** Seconds since the bow snapped tight. */
    update(age: number) {
      uniforms.uAge.value = age;
      mesh.visible = age > 0;
    },
  };
}
