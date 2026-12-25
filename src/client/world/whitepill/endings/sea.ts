import * as THREE from 'three';
import { DECK, STANDS } from './ship';

export const nightChunk = /* glsl */ `
uniform float uDawn, uLate, uHaze;
vec3 night(vec3 dir) {
  float up = max(dir.y, 0.0);
  vec3 c = mix(vec3(0.0105, 0.0150, 0.0400), vec3(0.0022, 0.0028, 0.0110), smoothstep(0.0, 0.55, up));
  c += vec3(0.060, 0.030, 0.034) * exp(-up * 15.0) * uDawn;
  // Whatever burns out there is in the air on every side.
  c += vec3(1.0, 0.38, 0.11) * uHaze * (0.13 * exp(-up * 11.0) + 0.036 * exp(-up * 2.6));
  if (uLate > 0.0) {
    // What is left of the paper town's last evening.
    vec3 late = mix(vec3(0.46, 0.165, 0.110), vec3(0.075, 0.045, 0.115), smoothstep(0.0, 0.16, up));
    c = mix(c, mix(late, vec3(0.0035, 0.0050, 0.0180), smoothstep(0.08, 0.55, up)), uLate);
  }
  return c;
}`;

/** A still ocean under a night sky. It mirrors whatever shares its scene, broken by small ripples. */
export function makeSea(stands: { value: THREE.Vector4[] }, mirroring: (on: boolean) => void = () => undefined) {
  const target = new THREE.WebGLRenderTarget(512, 512, { type: THREE.HalfFloatType, samples: 0 });
  const eye = new THREE.PerspectiveCamera();
  const uniforms = {
    tMirror: { value: target.texture },
    uMirror: { value: new THREE.Matrix4() },
    uTime: { value: 0 },
    uDawn: { value: 1 },
    uLate: { value: 0 },
    uHaze: { value: 0 },
    /** The light on its way down to the ship, and how much of it there is. */
    uLight: { value: new THREE.Vector4(0, 100, 0, 0) },
    uStands: stands,
    uPress: { value: 0 },
    uCalm: { value: 1 },
    uFire: { value: new THREE.Vector4(0, 0, 0, 0) },
  };
  const surface = new THREE.Mesh(
    new THREE.CircleGeometry(9000, 64).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: 'varying vec3 vWorld; void main() { vec4 p = modelMatrix * vec4(position, 1.0); vWorld = p.xyz; gl_Position = projectionMatrix * viewMatrix * p; }',
      fragmentShader: /* glsl */ `
varying vec3 vWorld;
uniform sampler2D tMirror;
uniform mat4 uMirror;
uniform float uTime, uCalm, uPress;
uniform vec4 uFire, uLight, uStands[${STANDS}];
${nightChunk}
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec3 waves(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0), du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
  float a = hash(i), b = hash(i + vec2(1, 0)), c = hash(i + vec2(0, 1)), d = hash(i + 1.0);
  return vec3(a + (b - a) * u.x + (c - a) * u.y + (a - b - c + d) * u.x * u.y, du * (vec2(b - a, c - a) + (a - b - c + d) * u.yx));
}
// How much of the light gets past the ship and whoever stands on it. What it misses lies longer on the water the lower it is.
float past(vec3 ray) {
  float up = ${DECK.height.toFixed(1)} / ray.y;
  vec2 edge = abs(vWorld.xz + ray.xz * up) - vec2(${(DECK.width / 2).toFixed(1)}, ${(DECK.depth / 2).toFixed(1)});
  float level = length(ray.xz), far = level * up;
  float open = smoothstep(-0.1 - far * 0.012, 0.1 + far * 0.012, max(edge.x, edge.y));
  vec2 way = ray.xz / level;
  for (int i = 0; i < ${STANDS}; i++) {
    vec4 one = uStands[i];
    if (one.y < -50.0) continue;
    vec2 off = one.xz - vWorld.xz;
    float along = dot(off, way);
    if (along < 0.0 || along > level) continue;
    float high = along * ray.y / level - one.y, aside = abs(off.x * way.y - off.y * way.x), soft = 0.03 + along * 0.004;
    float wide = mix(0.30, 0.20, smoothstep(0.62, 0.68, high / one.w));
    open *= 1.0 - (1.0 - smoothstep(wide - soft, wide + soft, aside)) * smoothstep(-soft, soft, high) * (1.0 - smoothstep(one.w - soft, one.w + soft, high));
  }
  return open;
}
void main() {
  vec3 to = vWorld - cameraPosition;
  float away = length(to);
  vec3 dir = to / away;
  vec2 slope = vec2(0);
  float fine = 1.0;
  mat2 turn = mat2(0.80, 0.60, -0.60, 0.80);
  vec2 p = vWorld.xz * 0.045;
  for (int i = 0; i < 6; i++) {
    float cell = 1.0 / (0.045 * pow(2.1, float(i)));
    float keep = 1.0 - smoothstep(0.25, 1.2, away * 0.0011 / (cell * max(-dir.y, 0.02)));
    slope += waves(p + vec2(uTime * 0.16, uTime * 0.11) * (1.0 + float(i) * 0.4)).yz * fine * keep;
    p = turn * p * 2.1;
    fine *= 0.74;
  }
  // Under the engine it is blown flat, and torn into streaks that run out from the ship.
  vec2 out2 = vWorld.xz - uFire.xy;
  float off = length(out2), blown = uPress * smoothstep(190.0, 60.0, off);
  float bearing = atan(out2.x, out2.y);
  float streak = 0.0;
  if (blown > 0.001) {
    vec2 q = vec2(bearing * 46.0, off * 0.055 - uTime * 3.4);
    streak = smoothstep(0.52, 0.95, waves(q).x) * (0.5 + 0.5 * waves(q * vec2(3.1, 2.3) + 9.0).x) * blown * smoothstep(24.0, 44.0, off) * exp(-off * 0.011);
    slope = mix(slope, normalize(out2) * 1.4 * (waves(q * 1.7).x - 0.5), blown * 0.85);
  }
  vec3 n = normalize(vec3(-slope.x * 0.021 * uCalm, 1.0, -slope.y * 0.021 * uCalm));
  float fresnel = 0.02 + 0.98 * pow(1.0 - max(dot(-dir, n), 0.0), 5.0);
  vec4 q = uMirror * vec4(vWorld, 1.0);
  vec2 uv = q.xy / q.w;
  // Ripples stretch a reflection toward the viewer far more than they shift it sideways.
  vec2 bend = vec2(n.x * 0.22, n.z * 1.1) / (1.0 + away * 0.0016);
  float reach = 0.010 + 0.018 * smoothstep(0.0, 260.0, away);
  vec3 seen = vec3(0);
  float total = 0.0;
  for (int i = -3; i <= 3; i++) {
    float w = 1.0 - abs(float(i)) * 0.2;
    seen += texture2D(tMirror, clamp(uv + bend + vec2(0, float(i) * reach), 0.002, 0.998)).rgb * w;
    total += w;
  }
  vec3 c = vec3(0.0012, 0.0030, 0.0075) + seen / total * mix(0.30, 1.0, smoothstep(0.02, 0.6, fresnel));
  float open = 1.0;
  if (uLight.w > 0.001) {
    vec3 ray = uLight.xyz - vWorld;
    float d = length(ray);
    // Every crest that leans towards it is lit, and the hollows are not.
    float faces = max(dot(normalize(vec3(-slope.x * 0.6, 1.0, -slope.y * 0.6)), ray / d), 0.0);
    open = past(ray);
    // And the mist that lies on it is, wherever nothing stands in the way.
    c += vec3(1.0, 0.43, 0.14) * uLight.w * (0.10 + 1.15 * pow(faces, 4.0)) / (1.0 + d * d / 26000.0) * open;
  }
  vec2 spread = (vWorld.xz - uFire.xy) / 46.0;
  c += vec3(0.95, 0.40, 0.13) * uFire.w * exp(-dot(spread, spread)) * (0.05 + 0.55 * smoothstep(0.35, 1.1, length(slope)));
  c += (vec3(0.9, 0.42, 0.17) * uFire.w * 3.0 + vec3(0.05, 0.07, 0.11)) * streak * exp(-off * 0.008) * (0.3 + 0.7 * open);
  c = mix(night(vec3(dir.x, 0.0, dir.z)), c, exp(-away / 5200.0));
  gl_FragColor = vec4(c, 1.0);
}`,
    }),
  );
  const heavens = new THREE.Mesh(
    new THREE.SphereGeometry(3600, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms,
      vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0); }',
      fragmentShader: `varying vec3 vDir;\n${nightChunk}\nvoid main() { gl_FragColor = vec4(night(normalize(vDir)), 1.0); }`,
    }),
  );
  heavens.renderOrder = -10;
  for (const mesh of [surface, heavens]) mesh.frustumCulled = false;
  const half = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
  const flip = new THREE.Matrix4().makeScale(1, -1, 1);
  const plane = new THREE.Vector4();
  const corner = new THREE.Vector4();
  const ground = new THREE.Plane();
  let busy = false;
  surface.onBeforeRender = (renderer, scene, camera) => {
    if (busy || !(camera instanceof THREE.PerspectiveCamera) || !(scene instanceof THREE.Scene)) return;
    const before = renderer.getRenderTarget();
    const width = Math.max(2, (before?.width ?? renderer.domElement.width) >> 1);
    const height = Math.max(2, (before?.height ?? renderer.domElement.height) >> 1);
    if (target.width !== width || target.height !== height) target.setSize(width, height);
    // A mirrored eye: reflect the camera, then flip its own up axis so triangles keep their winding.
    eye.matrixAutoUpdate = false;
    eye.matrix.multiplyMatrices(flip, camera.matrixWorld).multiply(flip);
    eye.matrixWorld.copy(eye.matrix);
    eye.matrixWorldInverse.copy(eye.matrixWorld).invert();
    eye.projectionMatrix.copy(camera.projectionMatrix);
    uniforms.uMirror.value.copy(half).multiply(eye.projectionMatrix).multiply(eye.matrixWorldInverse);
    // Lean the near plane onto the water so nothing under it is mirrored.
    ground.setComponents(0, 1, 0, 0.02).applyMatrix4(eye.matrixWorldInverse);
    plane.set(ground.normal.x, ground.normal.y, ground.normal.z, ground.constant);
    const m = eye.projectionMatrix.elements;
    corner.set((Math.sign(plane.x) + m[8]) / m[0], (Math.sign(plane.y) + m[9]) / m[5], -1, (1 + m[10]) / m[14]);
    plane.multiplyScalar(2 / plane.dot(corner));
    [m[2], m[6], m[10], m[14]] = [plane.x, plane.y, plane.z + 1, plane.w];
    eye.projectionMatrixInverse.copy(eye.projectionMatrix).invert();
    busy = true;
    surface.visible = false;
    mirroring(true);
    const { autoClear } = renderer;
    renderer.autoClear = true;
    renderer.setRenderTarget(target);
    renderer.render(scene, eye);
    renderer.setRenderTarget(before);
    renderer.autoClear = autoClear;
    surface.visible = true;
    mirroring(false);
    busy = false;
  };
  const group = new THREE.Group();
  group.add(heavens, surface);
  return {
    group,
    uniforms,
    dispose() {
      target.dispose();
      for (const mesh of [surface, heavens]) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
    },
  };
}
