import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { GLOBE_GLSL, globeUniforms } from '../city/globe';
import { KERB } from '../city/plan';
import { WATER } from './arc';
import { AIR, DUSK_GLSL } from './dusk';

/** Metres. Where the canal starts, half its width, and the lamps down both of its quays. */
export const CANAL = { mouth: -(KERB + 13), half: 15, end: -580 } as const;
const LAMPS = { apart: 13, out: 17.4, tall: 4.3, count: 37 } as const;
/** How many wakes the water can show at once. */
export const WAKES = 8;

const NOISE = /* glsl */ `
float hash2(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash2(i), hash2(i + vec2(1, 0)), f.x), mix(hash2(i + vec2(0, 1)), hash2(i + vec2(1, 1)), f.x), f.y); }`;
const HAZE = /* glsl */ `
vec3 hazed(vec3 c, float far) { return mix(c, uAir * 0.95 + vec3(0.16, 0.07, 0.04) * min(1.0, uAir.r * 8.4), 0.7 * (1.0 - exp(-max(0.0, far - 60.0) / 420.0))); }`;

/** Paving, and streets with the evening's traffic in them. */
function streets(uniforms: Record<string, THREE.IUniform>, park: number) {
  const outline = new THREE.Shape([new THREE.Vector2(-700, -700), new THREE.Vector2(700, -700), new THREE.Vector2(700, 700), new THREE.Vector2(-700, 700)]);
  const { half, mouth, end } = CANAL;
  // Shapes lie in x and -z.
  outline.holes.push(new THREE.Path([new THREE.Vector2(-half, -mouth), new THREE.Vector2(half, -mouth), new THREE.Vector2(half, -end), new THREE.Vector2(-half, -end)]));
  if (park) outline.holes.push(new THREE.Path().absarc(0, 0, park, 0, Math.PI * 2, true));
  const mesh = new THREE.Mesh(
    new THREE.ShapeGeometry(outline, 48).rotateX(-Math.PI / 2).translate(0, WATER + 0.5, 0),
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: 'varying vec3 vAt; void main() { vAt = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
varying vec3 vAt;
uniform vec3 uAir, uHigh;
uniform float uTime, uLit;
${GLOBE_GLSL}
${NOISE}
${HAZE}
// One street: across it, along it, and which one it is.
vec3 street(float x, float z, float id, float px) {
  float d = abs(x);
  vec3 c = mix(vec3(0.03, 0.034, 0.05), vec3(0.09, 0.09, 0.11), smoothstep(4.6, 4.8, d));
  c += vec3(0.35, 0.34, 0.3) * (1.0 - smoothstep(0.06, 0.06 + px, d)) * step(0.5, fract(z / 5.0)) * 0.4;
  for (int lane = 0; lane < 4; lane++) {
    float to = lane < 2 ? 1.0 : -1.0;
    float at = to * (lane % 2 == 0 ? 1.3 : 3.4);
    float own = hash2(vec2(id, float(lane)));
    float run = (z * to + uTime * (9.0 + 5.0 * own) + own * 300.0) / 15.0;
    float car = floor(run), in1 = (fract(run) - 0.5) * 15.0 + 5.0 * (hash2(vec2(car, id + float(lane) * 7.0)) - 0.5);
    if (hash2(vec2(car + 0.5, id * 3.0 + float(lane))) < 0.3) continue;
    vec2 q = vec2(x - at, in1);
    float body = 1.0 - smoothstep(0.85, 0.85 + px, max(abs(q.x), abs(q.y) * 0.42));
    c = mix(c, vec3(0.05, 0.06, 0.09), body);
    float wide = 0.16 + px * 0.7;
    float front = exp(-pow(max(abs(abs(q.x) - 0.6) - 0.0, 0.0) / wide, 2.0) - pow((q.y + 2.0) / (wide * 1.3), 2.0));
    float back = exp(-pow((abs(q.x) - 0.6) / wide, 2.0) - pow((q.y - 2.0) / (wide * 1.3), 2.0));
    float gain = min(1.0, 0.35 / wide);
    c += (vec3(1.0, 0.86, 0.6) * front * 5.0 * gain + vec3(1.0, 0.08, 0.05) * back * 3.4 * gain) * uLit;
    // What the headlamps throw on the road.
    c += uLit * vec3(1.0, 0.82, 0.55) * 0.5 * exp(-abs(q.x) * 0.9) * smoothstep(-13.0, -2.4, q.y) * step(q.y, -2.0);
  }
  return c;
}
void main() {
  vec3 to = vAt - cameraPosition;
  float far = length(to), px = clamp(far * 0.0011 / max(0.12, abs(to.y / far)), 0.01, 3.0);
  vec2 slab1 = abs(fract(vAt.xz / 1.6) - 0.5);
  float fine = 1.0 - smoothstep(20.0, 80.0, far);
  vec3 c = mix(vec3(0.15, 0.15, 0.2), vec3(0.2, 0.19, 0.22), hash2(floor(vAt.xz / 1.6))) * (1.0 - 0.55 * fine * smoothstep(0.47, 0.5, max(slab1.x, slab1.y)));
  vec3 light = uHigh * 1.2 + uAir * 0.6 + vec3(1.0, 0.56, 0.26) * 0.1;
  // The lamps down both quays.
  float along = (vAt.z - ${CANAL.mouth.toFixed(1)}) / ${LAMPS.apart.toFixed(1)};
  vec2 off = vec2(abs(vAt.x) - ${LAMPS.out.toFixed(1)}, (fract(along) - 0.5) * ${LAMPS.apart.toFixed(1)});
  light += vec3(1.0, 0.62, 0.28) * 2.6 / (1.0 + dot(off, off) * 0.16) * step(vAt.z, ${CANAL.mouth.toFixed(1)});
  c *= light;
  float away = length(vAt.xz);
  if (away > ${(KERB + 12).toFixed(1)}) {
    vec2 block = floor(vAt.xz / 40.0);
    vec2 q = vAt.xz - block * 40.0 - 20.0;
    // Nobody drives along the canal.
    bool down = abs(q.x) < 7.5 && abs(vAt.x) > 30.0, across = abs(q.y) < 7.5 && abs(vAt.x) > 22.0;
    if (down && across) c = vec3(0.05, 0.05, 0.07) + vec3(0.5, 0.3, 0.14) * 0.16;
    else if (down) c = street(q.x, vAt.z, block.x + 0.5, px);
    else if (across) c = street(q.y, vAt.x, block.y + 40.5, px);
    c += vec3(1.0, 0.55, 0.24) * 0.07 * float(down || across);
  }
  c += vec3(0.17, 0.17, 0.2) * dayOn(vAt, vec3(0.0, 1.0, 0.0));
  c += wetAt(vAt, to / far, (vec2(noise2(vAt.xz * 1.7), noise2(vAt.xz * 1.9 + 9.0)) - 0.5) * 0.1) * 0.55;
  gl_FragColor = vec4(hazed(c, far), 1.0);
}`,
    }),
  );
  mesh.frustumCulled = false;
  return mesh;
}

/** Still water at street level, that shows what really stands over it. */
function water(uniforms: Record<string, THREE.IUniform>, soft: boolean) {
  const { half, mouth, end } = CANAL;
  const plane = new Reflector(new THREE.PlaneGeometry(half * 2, mouth - end, 1, 1), {
    textureWidth: soft ? 768 : 1024,
    textureHeight: soft ? 480 : 640,
    clipBias: 0.02,
    multisample: 0,
    shader: {
      name: 'Canal',
      uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null } },
      vertexShader:
        'uniform mat4 textureMatrix; varying vec4 vUv; varying vec3 vAt; void main() { vUv = textureMatrix * vec4(position, 1.0); vec4 w = modelMatrix * vec4(position, 1.0); vAt = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: /* glsl */ `
varying vec4 vUv;
varying vec3 vAt;
uniform sampler2D tDiffuse;
uniform vec3 uAir, uHigh;
uniform float uTime, uMirror, uDusk, uLit;
uniform vec4 uWakes[${WAKES}];
${DUSK_GLSL}
${GLOBE_GLSL}
${NOISE}
${HAZE}
void main() {
  vec3 to = vAt - cameraPosition;
  float far = length(to);
  vec2 w = vAt.xz;
  float calm = smoothstep(260.0, 10.0, far);
  vec2 slope = (vec2(noise2(w * vec2(0.8, 0.3) + uTime * 0.4), noise2(w * vec2(0.7, 0.34) - uTime * 0.33 + 7.0)) - 0.5) * 0.05;
  slope += (vec2(noise2(w * 2.6 + uTime), noise2(w * 2.3 - uTime + 3.0)) - 0.5) * 0.045 * calm;
  float foam = 0.0;
  // Everybody whose feet went through it leaves a V behind them: x, when they passed z = 0, how fast, and how deep.
  for (int i = 0; i < ${WAKES}; i++) {
    vec4 k = uWakes[i];
    if (k.w <= 0.0) continue;
    float age = uTime - (k.y - vAt.z / k.z);
    if (age < 0.0 || age > 4.0) continue;
    float d = abs(vAt.x - k.x), front = d - age * 3.4;
    float wave = k.w * exp(-age * 0.8) * smoothstep(0.9, -0.2, front);
    slope.x += sign(vAt.x - k.x) * wave * 0.34 * sin(front * 4.2) * exp(front * 0.22);
    foam += k.w * (exp(-age * 2.6) * exp(-d * d * 5.0) * (0.5 + noise2(w * vec2(7.0, 2.0))) + 0.5 * exp(-age * 1.4) * exp(-front * front * 7.0) * noise2(w * 5.0));
  }
  vec3 seen = vec3(0.0), dark = vec3(0.0);
  if (uMirror < 1.0) {
    // Without a second picture of the place: the sky, and the towers on both quays as two walls of windows.
    vec3 ray = reflect(to / far, normalize(vec3(slope.x, 1.0, slope.y)));
    ray.y = abs(ray.y);
    seen = mix(mix(uAir, uHigh, smoothstep(0.0, 0.7, ray.y)), duskAt(ray), uDusk);
    float side = sign(ray.x), t = (28.0 - vAt.x * side) / max(1e-3, abs(ray.x));
    vec3 hit = vAt + ray * t;
    float block = floor(hit.z / 40.0);
    float roof = 34.0 + 74.0 * hash2(vec2(block, side + 3.0));
    float wall = step(hit.y, roof) * smoothstep(17.5, 16.0, abs(hit.z - (block + 0.5) * 40.0));
    vec2 pane = vec2(hit.z / 3.4, hit.y / 3.6);
    // Too small to count from further off, so there it is only a glow.
    float lit = 0.62 * mix(step(0.18, hash2(floor(pane) + side * 9.0)), 0.8, smoothstep(12.0, 50.0, far + t));
    seen = mix(seen, uAir * 0.35 + vec3(1.0, 0.66, 0.31) * lit * uLit, wall);
    if (uDay.b > 0.0) {
      seen += globeIn(vAt, ray);
      // At night the ripples are all there is to see of it, and the stars that come and go on them.
      vec2 cell = floor(w * 0.9);
      vec2 off = fract(w * 0.9) - 0.5 - 0.35 * (vec2(hash2(cell + 5.0), hash2(cell + 9.0)) - 0.5) - slope * 3.0;
      float glint = step(0.93, hash2(cell)) * exp(-dot(off, off) * 160.0) * (0.5 + 0.5 * sin(uTime * (1.5 + 2.0 * hash2(cell + 2.0)) + hash2(cell + 3.0) * 40.0));
      dark = (1.0 - uDusk) * vec3(0.7, 0.85, 1.1) * (glint * 1.6 + 0.05 * smoothstep(0.0, 0.035, slope.x + slope.y));
    }
  }
  if (uMirror > 0.0) {
    vec4 uv = vUv;
    uv.xy += slope * uv.w * vec2(0.55, 1.1) * min(1.0, 14.0 / far + 0.35);
    seen = mix(seen, min(texture2DProj(tDiffuse, uv).rgb, vec3(6.0)), uMirror);
  }
  float face = max(0.05, -normalize(to + vec3(slope.x, 0.0, slope.y) * far).y);
  float mirror = 0.12 + 0.88 * pow(1.0 - face, 4.0);
  vec3 c = mix(vec3(0.012, 0.03, 0.07), seen, mirror) + dark;
  c += (uAir * 1.6 + vec3(1.0, 0.62, 0.32) * 0.5) * min(foam, 1.4);
  gl_FragColor = vec4(hazed(c, far), 1.0);
}`,
    },
  });
  // The reflector clones what it is given, and these move.
  Object.assign((plane.material as THREE.ShaderMaterial).uniforms, uniforms);
  plane.rotation.x = -Math.PI / 2;
  plane.position.set(0, WATER, (mouth + end) / 2);
  return plane;
}

/** Iron, and the lamps on it: `aGlow` is 1 for the glass. */
const iron = (uniforms: Record<string, THREE.IUniform>) =>
  new THREE.ShaderMaterial({
    uniforms,
    vertexShader: 'attribute float aGlow; varying vec3 vAt, vN; varying float vGlow; void main() { vGlow = aGlow; vN = normal; vec4 w = instanceMatrix * vec4(position, 1.0); vAt = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: /* glsl */ `
varying vec3 vAt, vN; varying float vGlow; uniform vec3 uAir, uHigh;
${HAZE}
void main() {
  vec3 to = vAt - cameraPosition;
  vec3 n = normalize(vN);
  float f = max(0.0, -dot(n, normalize(to)));
  vec3 iron = vec3(0.04, 0.05, 0.07) * (0.5 + n.y * 0.5) + uAir * pow(1.0 - f, 3.0) * 0.4 + vec3(1.0, 0.6, 0.28) * 0.12 * smoothstep(2.4, 4.0, vAt.y);
  vec3 lit = mix(vec3(1.0, 0.58, 0.24) * 1.6, vec3(1.0, 0.86, 0.6) * 4.6, f * f);
  gl_FragColor = vec4(hazed(mix(iron, lit, vGlow), length(to) * mix(1.0, 0.4, vGlow)), 1.0);
}`,
  });
const glowing = (geometry: THREE.BufferGeometry, glow: number) => {
  geometry.deleteAttribute('uv');
  geometry.setAttribute('aGlow', new THREE.BufferAttribute(new Float32Array(geometry.getAttribute('position').count).fill(glow), 1));
  return geometry;
};

/** The park's own railing, at the foot of the cloud that has filled it, and its gate at the head of the canal. */
const PARK = { z: CANAL.mouth - 0.4, gate: 19.5, bay: 4.4, bays: 23, tall: 2.3 } as const;
function railing(uniforms: Record<string, THREE.IUniform>) {
  const { bay, bays, tall, gate, z } = PARK;
  const box = (w: number, h: number, d: number, x: number, y: number) => glowing(new THREE.BoxGeometry(w, h, d).translate(x, y, 0), 0);
  const parts = [box(bay, 0.09, 0.09, 0, 0.35), box(bay, 0.09, 0.09, 0, tall - 0.3), box(0.22, tall + 0.25, 0.22, bay / 2, tall / 2 + 0.12), glowing(new THREE.SphereGeometry(0.17, 12, 8).translate(bay / 2, tall + 0.4, 0), 0)];
  for (let x = -bay / 2 + 0.22; x < bay / 2 - 0.1; x += 0.31) parts.push(box(0.05, tall, 0.05, x, tall / 2));
  const fence = new THREE.InstancedMesh(mergeGeometries(parts), iron(uniforms), bays * 2);
  const globes = new THREE.InstancedMesh(glowing(new THREE.SphereGeometry(0.62, 20, 14), 1), fence.material, 2);
  const m = new THREE.Matrix4();
  for (const side of [0, 1]) {
    const out = side ? 1 : -1;
    for (let i = 0; i < bays; i++) fence.setMatrixAt(i * 2 + side, m.makeTranslation(out * (gate + 1 + (i + 0.5) * bay), WATER + 0.5, z));
    globes.setMatrixAt(side, m.makeTranslation(out * gate, WATER + 7.4, z));
  }
  for (const part of parts) part.dispose();
  fence.frustumCulled = globes.frustumCulled = false;
  return [fence, globes];
}

function lamps(uniforms: Record<string, THREE.IUniform>) {
  const post = new THREE.LatheGeometry(
    [
      [0, 0],
      [0.26, 0],
      [0.26, 0.14],
      [0.13, 0.5],
      [0.06, 0.8],
      [0.05, 3.7],
      [0.2, 3.95],
      [0, 3.96],
    ].map(([x, y]) => new THREE.Vector2(x, y)),
    12,
  );
  const globe = new THREE.SphereGeometry(0.36, 16, 12).translate(0, LAMPS.tall, 0);
  const solid = new THREE.InstancedMesh(mergeGeometries([glowing(post, 0), glowing(globe, 1)]), iron(uniforms), LAMPS.count * 2);
  post.dispose();
  globe.dispose();
  const m = new THREE.Matrix4();
  for (let i = 0; i < LAMPS.count; i++) for (const side of [0, 1]) solid.setMatrixAt(i * 2 + side, m.makeTranslation((side ? 1 : -1) * LAMPS.out, WATER + 0.5, CANAL.mouth - (i + 0.5) * LAMPS.apart));
  solid.frustumCulled = false;
  return solid;
}

/** The avenue everybody swings along: water, quays, lamps and the streets behind them. `park` leaves a hole that many metres round its middle. */
export function buildCanal(sky: { tDusk: THREE.IUniform }, soft: boolean, park = 0) {
  const uniforms = {
    ...sky,
    uAir: { value: AIR.air },
    uHigh: { value: AIR.high },
    uTime: { value: 0 },
    /** How much of what the water shows is really there. At 0 the place isn't drawn a second time. */
    uMirror: { value: 1 },
    /** How much is left of the dusk, for the water without its mirror, and of the lights in the windows and on the cars. */
    uDusk: { value: 1 },
    uLit: { value: 1 },
    ...globeUniforms(),
    uWakes: { value: Array.from({ length: WAKES }, () => new THREE.Vector4()) },
  };
  const group = new THREE.Group();
  const plane = water(uniforms, soft);
  const mirror = plane.onBeforeRender;
  const view = new THREE.Frustum();
  const clip = new THREE.Matrix4();
  plane.geometry.computeBoundingBox();
  let unseen: readonly THREE.Object3D[] = [];
  plane.onBeforeRender = (...given) => {
    if (uniforms.uMirror.value <= 0) return;
    // A sphere round this long strip reaches hundreds of metres up the sky. Only draw a reflection for the strip itself.
    const camera = given[2];
    clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(plane.matrixWorld);
    if (plane.frustumCulled && !view.setFromProjectionMatrix(clip).intersectsBox(plane.geometry.boundingBox!)) return;
    const shown = unseen.filter(({ visible }) => visible);
    for (const node of shown) node.visible = false;
    mirror.apply(plane, given);
    for (const node of shown) node.visible = true;
  };
  const kerbs = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 0.72, 1),
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: 'varying vec3 vAt, vN; void main() { vN = normal; vec4 w = instanceMatrix * vec4(position, 1.0); vAt = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: `varying vec3 vAt, vN; uniform vec3 uAir, uHigh; ${HAZE} void main() { float lamp = 0.5 + 0.5 * cos((vAt.z - ${CANAL.mouth.toFixed(1)}) / ${LAMPS.apart.toFixed(1)} * 6.2831853 + 3.1415926); vec3 c = vec3(0.36, 0.35, 0.4) * (uHigh * 1.2 + uAir * 0.7 + vec3(1.0, 0.6, 0.28) * (0.1 + 0.9 * lamp * lamp) * (0.25 + max(0.0, vN.y)) + vec3(1.0, 0.6, 0.28) * 0.8 * smoothstep(1.0, 7.0, vAt.y)); gl_FragColor = vec4(hazed(c, length(vAt - cameraPosition)), 1.0); }`,
    }),
    7,
  );
  const long = CANAL.mouth - CANAL.end;
  const m = new THREE.Matrix4();
  for (const side of [0, 1]) kerbs.setMatrixAt(side, m.makeScale(0.7, 1, long).setPosition((side ? 1 : -1) * (CANAL.half + 0.3), WATER + 0.3, (CANAL.mouth + CANAL.end) / 2));
  kerbs.setMatrixAt(2, m.makeScale(CANAL.half * 2 + 1.3, 1, 0.7).setPosition(0, WATER + 0.3, CANAL.mouth + 0.3));
  // The gate is two piers of the same stone, each with a cap.
  for (const side of [0, 1]) {
    const x = (side ? 1 : -1) * PARK.gate;
    kerbs.setMatrixAt(3 + side, m.makeScale(1.7, 6 / 0.72, 1.7).setPosition(x, WATER + 3.5, PARK.z));
    kerbs.setMatrixAt(5 + side, m.makeScale(2.2, 0.6, 2.2).setPosition(x, WATER + 6.7, PARK.z));
  }
  kerbs.frustumCulled = false;
  group.add(streets(uniforms, park), plane, kerbs, lamps(uniforms), ...railing(uniforms));
  return {
    group,
    uniforms,
    /** The water draws the place a second time, from below. These are left out of that. */
    unmirrored(hidden: readonly THREE.Object3D[]) {
      unseen = hidden;
    },
    dispose: () => plane.dispose(),
  };
}
