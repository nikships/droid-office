import * as THREE from 'three';
import { copies, piece, RIG_GLSL, type RigUniforms } from './rig';

const SLIPS = 5200;
const PILLS = 1300;

// Fired once from cannons round the stage, then falling again from above for as
// long as the act wants it. Time stops for each piece where it lands.
const FALL = /* glsl */ `
attribute float aId; attribute vec4 aDice;
varying vec3 vNormal2, vEye, vTone;
varying float vSide;
mat3 spinAbout(vec3 a, float t) {
  float s = sin(t), c = cos(t), k = 1.0 - c;
  return mat3(a.x * a.x * k + c, a.x * a.y * k + a.z * s, a.x * a.z * k - a.y * s, a.x * a.y * k - a.z * s, a.y * a.y * k + c, a.y * a.z * k + a.x * s, a.x * a.z * k + a.y * s, a.y * a.z * k - a.x * s, a.z * a.z * k + c);
}
bool fall(float sink, float flutter, out vec3 at, out mat3 tumble, out float size) {
  float t = uTime - uSince - aDice.x * 0.5;
  size = 1.0;
  if (t < 0.0) return false;
  const float K = 2.1;
  sink *= sqrt(uScale);
  flutter *= sqrt(uScale);
  float cannon = floor(hash1(aId * 3.7) * 8.0);
  float a = cannon * 0.7854 + 0.39;
  vec3 from = vec3(sin(a) * uSpan * 0.4, 0.4, cos(a) * uSpan * 0.4);
  float turn = a + (aDice.y - 0.5) * 2.1;
  float out1 = pow(aDice.z, 0.6) * uSpan * 2.5;
  vec3 v0 = vec3(sin(turn) * out1, (16.0 + 32.0 * aDice.w) * uScale, cos(turn) * out1);
  float rest = 3.0 + 3.0 * aDice.y;
  float land = (from.y + v0.y / K) / sink + 1.0 / K;
  float seed = aId;
  if (t > land + rest) {
    float cycle = (uSpan * 0.95) / sink + rest;
    float q = (t - land - rest) / cycle;
    float n = floor(q);
    seed = aId + n * 17.0;
    vec3 r = hash3(seed * 0.731);
    float round1 = r.x * 6.28318;
    from = vec3(sin(round1), 0.0, cos(round1)) * sqrt(r.y) * uSpan * 1.7;
    from.y = uSpan * (0.75 + 0.2 * r.z);
    v0 = vec3(0.0);
    t = (q - n) * cycle;
    land = from.y / sink + 1.0 / K;
    size = smoothstep(0.0, 0.5, t);
  }
  size *= 1.0 - smoothstep(land + rest * 0.7, land + rest, t);
  float s = min(t, land);
  float e = (1.0 - exp(-K * s)) / K;
  at = from + v0 * e - vec3(0.0, sink * (s - e), 0.0);
  at.xz += flutter * vec2(sin(s * (1.6 + aDice.x) + aDice.w * 40.0), cos(s * (1.3 + aDice.y) + aDice.z * 40.0)) * min(1.0, s);
  at.y = max(at.y, 0.0) + 0.03 + 0.05 * aDice.x;
  at = onLand(at + uCenter);
  vec3 axis = normalize(aDice.xyz - 0.5 + 0.013);
  tumble = spinAbout(axis, s * (2.5 + 6.0 * aDice.w) * (1.0 + 2.0 * exp(-1.5 * s)) + aDice.y * 6.28);
  return true;
}
`;

export function buildPaper(uniforms: RigUniforms) {
  const sheet = new THREE.PlaneGeometry(1, 1, 1, 3);
  const slips = piece(
    copies(sheet, SLIPS, 31),
    new THREE.ShaderMaterial({
      uniforms,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `${RIG_GLSL}${FALL}
void main() {
  vec3 at; mat3 tumble; float size;
  bool there = fall(0.95 + 0.9 * aDice.z, 0.75, at, tumble, size) && fract(aId * 0.618034) < uConfetti;
  float curl = (aDice.y - 0.5) * 2.4;
  vec3 p = vec3(position.x * 0.13, position.y * 0.21, curl * 0.21 * (position.y * position.y - 0.1));
  vec3 n = normalize(vec3(0.0, -2.0 * curl * position.y, 1.0));
  float far = distance(at, eyeAt());
  size *= max(sqrt(uScale), pixelAt(far) * 1.7 / 0.13);
  vNormal2 = tumble * n;
  vec3 where = at + tumble * p * size;
  vEye = normalize(eyeAt() - where);
  float dye = aDice.w * 7.0;
  vTone = dye < 2.2 ? vec3(1.0, 0.93, 0.8) : dye < 3.7 ? vec3(1.0, 0.6, 0.14) : dye < 4.8 ? vec3(0.88, 0.09, 0.05) : dye < 5.6 ? vec3(0.93, 0.27, 0.05) : dye < 6.4 ? vec3(0.13, 0.48, 0.72) : vec3(0.36, 0.68, 0.5);
  gl_Position = there ? toClip(where) : GONE;
}`,
      fragmentShader: /* glsl */ `varying vec3 vNormal2, vEye, vTone; uniform float uLight, uKick;
void main() {
  vec3 n = normalize(vNormal2);
  vec3 sun = normalize(vec3(-0.45, 0.72, 0.42));
  // Thin paper glows a little when the light is behind it, and foil flashes as it turns over.
  float faced = dot(n, sun) * sign(dot(n, vEye));
  float lit = max(faced, -faced * 0.55);
  float glint = pow(abs(dot(n, normalize(sun + vEye))), 60.0);
  gl_FragColor = vec4(vTone * (0.2 + 0.15 * uKick + uLight * (0.24 + 0.85 * lit)) + vec3(1.0, 0.9, 0.68) * glint * (0.6 + 2.0 * uLight), 1.0);
}`,
    }),
    2,
  );
  const capsule = new THREE.CapsuleGeometry(0.045, 0.1, 2, 6, 1);
  const pills = piece(
    copies(capsule, PILLS, 37),
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: /* glsl */ `${RIG_GLSL}${FALL}
void main() {
  vec3 at; mat3 tumble; float size;
  bool there = fall(2.6 + 1.6 * aDice.z, 0.12, at, tumble, size) && fract(aId * 0.618034) < uConfetti;
  size *= max(sqrt(uScale), pixelAt(distance(at, eyeAt())) * 1.6 / 0.045);
  vNormal2 = tumble * normal;
  vec3 where = at + tumble * position * size;
  vEye = normalize(eyeAt() - where);
  vSide = position.y;
  vTone = aDice.y < 0.8 ? vec3(1.0, 0.96, 0.88) : aDice.y < 0.9 ? vec3(0.8, 0.05, 0.05) : vec3(0.06, 0.2, 0.5);
  gl_Position = there ? toClip(where) : GONE;
}`,
      fragmentShader: /* glsl */ `varying vec3 vNormal2, vEye, vTone; varying float vSide; uniform float uLight, uKick;
void main() {
  vec3 n = normalize(vNormal2);
  vec3 sun = normalize(vec3(-0.45, 0.72, 0.42));
  vec3 base = vSide > 0.0 ? vTone : vec3(1.0, 0.96, 0.88);
  float glint = pow(max(0.0, dot(n, normalize(sun + vEye))), 40.0);
  float edge = pow(1.0 - max(0.0, dot(n, vEye)), 3.0);
  gl_FragColor = vec4(base * (0.32 + 0.25 * uKick + uLight * (0.25 + 0.8 * max(0.0, dot(n, sun)))) + vec3(1.0, 0.93, 0.8) * (glint * 2.2 + edge * 0.3) * (0.3 + 0.7 * uLight), 1.0);
}`,
    }),
    2,
  );
  return {
    meshes: [slips, pills],
    shared: [sheet, capsule],
    show() {
      slips.visible = pills.visible = uniforms.uConfetti.value > 0.005;
    },
  };
}
