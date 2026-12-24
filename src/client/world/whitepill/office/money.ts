import * as THREE from 'three';
import { FLOOR } from '../../../../shared/layout';
import { MONO, SANS } from '../../../fonts';
import { paintGlyph } from '../../toon';

export const NOTE = { width: 0.38, height: 0.175 };
/** Metres of money on the floor at its deepest. */
export const DEEP = 0.46;
/** The bell curve: where its mean is, how high it stands and how wide it is. */
export type Bell = { x: number; z: number; height: number; sigma: number };
export const bellAt = (bell: Bell, x: number, z: number) => bell.height * Math.exp(-((x - bell.x) ** 2 + (z - bell.z) ** 2) / (2 * bell.sigma ** 2));
/** Moments of the owner's way through the money: where, when, and how hard they hit it. */
export const STEPS = 24;

/** A droid sits for its portrait on the 1 UNIVERSAL HIGH INCOME note. */
export function noteCanvas() {
  const canvas = document.createElement('canvas');
  const W = (canvas.width = 1536);
  const H = (canvas.height = 708);
  const c = canvas.getContext('2d')!;
  const ink = '#0d5a3c';
  c.fillStyle = '#c3dca6';
  c.fillRect(0, 0, W, H);
  c.strokeStyle = 'rgba(28, 120, 82, 0.2)';
  c.lineWidth = 2;
  for (let k = 0; k < 44; k++) {
    c.beginPath();
    for (let x = 0; x <= W; x += 12) c.lineTo(x, H / 2 + Math.sin(x / 74 + k * 0.33) * (36 + k * 6.5) * Math.cos(x / 410 + k * 0.05));
    c.stroke();
  }
  c.strokeStyle = ink;
  c.lineWidth = 16;
  c.strokeRect(24, 24, W - 48, H - 48);
  c.lineWidth = 4;
  c.strokeRect(48, 48, W - 96, H - 96);
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillStyle = ink;
  c.font = `900 66px ${SANS}`;
  c.letterSpacing = '5px';
  c.fillText('UNIVERSAL HIGH INCOME', W / 2, 108);
  c.letterSpacing = '0px';
  for (const [x, y] of [
    [162, 566],
    [W - 162, 566],
  ]) {
    c.beginPath();
    c.arc(x, y, 76, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = '#f5f7dd';
    c.font = `900 124px ${SANS}`;
    c.fillText('1', x, y + 7);
    c.fillStyle = ink;
  }
  c.font = `700 30px ${MONO}`;
  c.fillText('THIS NOTE IS', 288, 268);
  c.fillText('ENOUGH FOR', 288, 312);
  c.fillText('EVERYONE', 288, 356);
  c.fillText('IN DROID', W - 288, 268);
  c.fillText('WE TRUST', W - 288, 312);
  paintGlyph(c, W - 288, 392, 86);

  // The portrait oval.
  const x = W / 2;
  c.save();
  c.beginPath();
  c.ellipse(x, 398, 222, 246, 0, 0, Math.PI * 2);
  c.fillStyle = '#f5f7dd';
  c.fill();
  c.lineWidth = 12;
  c.stroke();
  c.clip();
  c.lineWidth = 3;
  c.strokeStyle = 'rgba(13, 90, 60, 0.32)';
  for (let y = 150; y < 660; y += 11) {
    c.beginPath();
    c.moveTo(x - 230, y);
    c.lineTo(x + 230, y);
    c.stroke();
  }
  c.fillStyle = ink;
  c.beginPath();
  c.roundRect(x - 142, 540, 284, 160, 56);
  c.fill();
  c.fillRect(x - 7, 192, 14, 70);
  c.beginPath();
  c.arc(x, 190, 20, 0, Math.PI * 2);
  c.fill();
  c.beginPath();
  c.roundRect(x - 164, 252, 328, 256, 72);
  c.fill();
  c.fillStyle = '#dcebc9';
  c.beginPath();
  c.roundRect(x - 132, 292, 264, 176, 50);
  c.fill();
  c.fillStyle = ink;
  for (const side of [-1, 1]) {
    c.beginPath();
    c.ellipse(x + side * 60, 368, 29, 37, 0, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = '#f5f7dd';
    c.beginPath();
    c.arc(x + side * 60 + 9, 355, 11, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = ink;
  }
  c.lineWidth = 9;
  c.strokeStyle = ink;
  c.lineCap = 'round';
  c.beginPath();
  c.arc(x, 402, 38, 0.35, Math.PI - 0.35);
  c.stroke();
  c.restore();
  return canvas;
}

const hash = (i: number, k: number) => {
  const v = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
  return v - Math.floor(v);
};

const DRIFT = /* glsl */ `
uniform float time, depth;
uniform vec4 bell;
uniform vec4 steps[${STEPS}];
float lumps(vec2 p) { return 0.5 + 0.22 * sin(p.x * 1.3 + sin(p.y * 0.9) * 1.4) + 0.16 * sin(p.y * 2.1 + p.x * 0.6) + 0.12 * sin(p.x * 3.7 - p.y * 2.9); }
float risen(vec2 p) { vec2 d = p - bell.xy; return bell.z * exp(-dot(d, d) / (2.0 * bell.w * bell.w)); }
/** How high the money lies. Whoever wades leaves a channel that fills in behind them. */
float drift(vec2 p) {
  float trough = 0.0;
  for (int i = 0; i < ${STEPS}; i++) {
    vec4 s = steps[i];
    if (s.w <= 0.0) continue;
    vec2 d = p - s.xy;
    trough = max(trough, exp(-dot(d, d) * 7.0) * exp(-max(time - s.z, 0.0) * 1.1));
  }
  return depth * (0.72 + 0.5 * lumps(p)) * (1.0 - 0.85 * trough) + risen(p);
}
mat3 spin(vec3 r) {
  vec3 s = sin(r), c = cos(r);
  return mat3(c.y * c.z, c.y * s.z, -s.y, s.x * s.y * c.z - c.x * s.z, s.x * s.y * s.z + c.x * c.z, s.x * c.y, c.x * s.y * c.z + s.x * s.z, c.x * s.y * s.z - s.x * c.z, c.x * c.y);
}
varying vec2 vUv;
varying vec3 vNormalW, vWorld;
`;

const FLIGHT = /* glsl */ `
uniform float start, burst;
attribute vec3 source, kick;
attribute vec4 seed;
${DRIFT}
void main() {
  vUv = uv;
  float age = time - start - seed.x * burst;
  float t = max(age, 0.0);
  float drag = 1.5 + seed.y * 0.5;
  vec3 p = source + kick * (1.0 - exp(-drag * t)) / drag;
  float falling = max(0.0, t - 0.7);
  p.y -= (0.62 + seed.z * 0.5) * falling * falling / (falling + 1.0);
  float sway = smoothstep(0.5, 1.6, t);
  p.x = clamp(p.x + sin(t * (1.6 + seed.y) + seed.w * 6.28) * 0.32 * sway, ${(FLOOR.minX + 0.2).toFixed(1)}, ${(FLOOR.maxX - 0.2).toFixed(1)});
  p.z = clamp(p.z + cos(t * (1.3 + seed.z) + seed.w * 9.0) * 0.32 * sway, ${(FLOOR.minZ + 0.2).toFixed(1)}, ${(FLOOR.maxZ - 0.2).toFixed(1)});
  float floor_ = drift(p.xz) + 0.012 + seed.w * 0.02;
  float landed = smoothstep(0.35, 0.0, p.y - floor_);
  p.y = max(p.y, floor_);
  vec3 r = vec3(seed.y * 6.28 + t * (2.2 + seed.z * 3.0), seed.w * 6.28 + t * (1.1 + seed.x), seed.z * 6.28 + t * (1.6 + seed.y * 2.0));
  mat3 turn = spin(mix(r, vec3(-1.5708, seed.w * 6.28, 0.0), landed));
  float curl = (0.055 + 0.05 * seed.z) * (1.0 - 0.6 * landed);
  vec3 shape = position;
  shape.z += (cos(uv.x * 6.28 + t * 5.0 * (1.0 - landed)) - 0.3) * curl * 0.55;
  vNormalW = turn * vec3(sin(uv.x * 6.28 + t * 5.0) * curl * 5.0, 0.0, 1.0);
  vWorld = p + turn * shape * smoothstep(0.0, 0.12, age);
  gl_Position = age <= 0.0 ? vec4(0.0, 0.0, 9.0, 1.0) : projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;

/** The notes on top of the drift. Feet send them up, and each flutters back to where it lay. */
const LOOSE = /* glsl */ `
attribute vec2 spot;
attribute vec4 seed;
${DRIFT}
void main() {
  vUv = uv;
  float show = smoothstep(seed.x * 0.7, seed.x * 0.7 + 0.25, depth / ${DEEP.toFixed(2)}) + step(0.05, bell.z);
  if (show <= 0.0) { gl_Position = vec4(0.0, 0.0, 9.0, 1.0); return; }
  float up = 0.0, turned = 0.0;
  vec2 blown = vec2(0.0);
  for (int i = 0; i < ${STEPS}; i++) {
    vec4 s = steps[i];
    if (s.w <= 0.0) continue;
    vec2 d = spot - s.xy;
    float away = length(d);
    float reach = 0.55 + 0.6 * s.w;
    if (away > reach) continue;
    float t = max(time - s.z - away * 0.12, 0.0);
    float hit = s.w * (1.0 - away / reach) * (0.35 + seed.y * 1.1);
    float rise = hit * 5.2 * t * exp(-t * (1.25 + seed.z * 0.8));
    if (rise <= up) continue;
    up = rise;
    turned = t * hit * 7.0;
    blown = d / max(away, 0.05) * hit * (1.0 - exp(-3.0 * t)) * exp(-0.7 * t) * 1.3;
  }
  vec2 at = spot + blown;
  float air = smoothstep(0.0, 0.35, up);
  vec3 p = vec3(at.x, drift(at) + 0.01 + seed.w * 0.035 + up, at.y);
  p.xz += air * 0.18 * vec2(sin(time * 3.1 + seed.w * 40.0), cos(time * 2.7 + seed.y * 40.0));
  // Lies along the slope it is on, never quite flat.
  vec2 slope = vec2(risen(at + vec2(0.1, 0.0)), risen(at + vec2(0.0, 0.1))) * 10.0 - risen(at) * 10.0;
  vec3 lie = vec3(-1.5708 + (seed.y - 0.5) * 0.9 + slope.y * 0.75, seed.w * 6.28, 0.0);
  mat3 turn = spin(lie + vec3(turned, turned * 0.6, turned * 0.8) * air);
  vec3 shape = position * min(show, 1.0);
  float curl = 0.03 + 0.05 * seed.z;
  shape.z += (cos(uv.x * 6.28 + time * 5.0 * air) - 0.3) * curl * 0.55;
  vNormalW = turn * vec3(sin(uv.x * 6.28) * curl * 5.0, 0.0, 1.0);
  vWorld = p + turn * shape;
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;
/** Notes blown flat against the walls. They hold on by a corner until the walls go. */
const STUCK = /* glsl */ `
uniform float start, freed;
attribute vec3 source, spot;
attribute vec2 facing;
attribute vec4 seed;
${DRIFT}
void main() {
  vUv = uv;
  float age = time - start - 0.25 - seed.x * 3.2;
  float k = clamp(age / (0.7 + 0.5 * seed.y), 0.0, 1.0);
  float e = 1.0 - (1.0 - k) * (1.0 - k);
  float loose = max(time - freed - seed.z * 0.3, 0.0);
  vec3 n = vec3(facing.x, 0.0, facing.y);
  vec3 p = mix(source, spot, e);
  p.y += sin(e * 3.1416) * (0.5 + seed.w);
  p.y -= 0.03 * max(age - 1.5, 0.0) * step(0.7, seed.w);
  p += loose * (n * (1.0 + 2.5 * seed.y) + vec3(seed.x - 0.5, 1.8 - 1.6 * loose, seed.w - 0.5) * 2.0);
  float flat_ = smoothstep(0.75, 1.0, k) * smoothstep(0.25, 0.0, loose);
  float roll = (seed.y - 0.5) * 1.7;
  mat3 onWall = mat3(vec3(n.z, 0.0, -n.x), vec3(0.0, 1.0, 0.0), n) * mat3(cos(roll), sin(roll), 0.0, -sin(roll), cos(roll), 0.0, 0.0, 0.0, 1.0);
  mat3 tumbling = spin(vec3(seed.y * 6.28 + (age + loose) * 6.0, seed.w * 6.28 + age * 4.0, seed.z * 6.28 + age * 5.0));
  vec3 shape = position;
  // One end is stuck down and the other lifts in the draught.
  float free = smoothstep(0.35, 1.0, seed.z > 0.5 ? uv.x : 1.0 - uv.x);
  shape.z += free * free * (0.05 + 0.035 * sin(time * (7.0 + seed.x * 5.0) + seed.w * 30.0));
  mat3 turn = tumbling * (1.0 - flat_) + onWall * flat_;
  vNormalW = turn * normalize(vec3(-free * 0.7, 0.0, 1.0));
  vWorld = p + turn * shape * smoothstep(0.0, 0.1, age) * smoothstep(1.7, 1.2, loose);
  gl_Position = age <= 0.0 || loose > 1.7 ? vec4(0.0, 0.0, 9.0, 1.0) : projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;
const PAPER = /* glsl */ `
  uniform sampler2D map;
  uniform vec3 key, fill, sun;
  varying vec2 vUv;
  varying vec3 vNormalW, vWorld;
  void main() {
    vec3 n = normalize(vNormalW) * (gl_FrontFacing ? 1.0 : -1.0);
    vec3 view = normalize(cameraPosition - vWorld);
    vec3 paper = texture2D(map, gl_FrontFacing ? vUv : vec2(1.0 - vUv.x, vUv.y)).rgb;
    float through = pow(max(dot(-view, sun), 0.0), 3.0);
    vec3 light = fill + key * (0.35 + 0.65 * abs(dot(n, sun))) + key * through * 0.9;
    gl_FragColor = vec4(paper * light, 1.0);
  }`;
const BODY = /* glsl */ `
${DRIFT}
void main() {
  vUv = uv;
  vec2 p = position.xz;
  float h = drift(p);
  vNormalW = normalize(vec3(h - drift(p + vec2(0.12, 0.0)), 0.12, h - drift(p + vec2(0.0, 0.12))));
  vWorld = vec3(p.x, h - 0.03, p.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;
const PRINT = /* glsl */ `
  uniform sampler2D map;
  uniform vec3 key, fill, sun;
  uniform float depth;
  uniform vec4 bell;
  varying vec3 vWorld, vNormalW;
  float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  vec4 scatter(vec2 p, float layer) {
    vec2 cell = floor(p);
    vec4 top = vec4(0.0);
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 c = cell + vec2(x, y);
      float r = h(c + layer * 17.0), a = (h(c + 5.0 + layer) - 0.5) * 2.4 + 1.5708 * step(0.6, r);
      vec2 d = p - c - 0.5 - (vec2(h(c + 9.0), h(c + 13.0)) - 0.5) * 0.7;
      d = mat2(cos(a), -sin(a), sin(a), cos(a)) * d / vec2(1.36, 0.63);
      vec2 e = abs(d);
      if (max(e.x, e.y) < 0.5 && r > top.a) top = vec4(textureGrad(map, d + 0.5, dFdx(p) * 0.73, dFdy(p) * 1.6).rgb * (0.62 + 0.38 * r), r);
      else if (max(e.x - 0.03, e.y - 0.06) < 0.5 && r > top.a) top.rgb *= 0.72;
    }
    return top;
  }
  void main() {
    if (vWorld.y < -0.005) discard;
    vec3 n = normalize(vNormalW);
    vec2 p = (n.y > 0.55 ? vWorld.xz : vec2(vWorld.x + vWorld.z, vWorld.y)) / 0.28;
    vec4 a = scatter(p, 0.0);
    vec3 paper = a.rgb;
    if (dot(paper, vec3(1.0)) < 0.01) paper = vec3(0.16, 0.24, 0.13);
    vec3 light = fill * (0.7 + 0.3 * n.y) + key * (0.25 + 0.75 * max(dot(n, normalize(sun + vec3(0.0, 0.6, 0.0))), 0.0));
    gl_FragColor = vec4(paper * light * 0.8, 1.0);
  }`;

export type Fountain = { at: THREE.Vector3; facing: THREE.Vector3; weight: number };
/** Somewhere on a wall a note may land, just off the plaster. */
export type Patch = { x: number; y: number; z: number; facing: readonly [x: number, z: number] };

/** Banknotes out of every screen, until the floor is deep in them and then a hill. */
export class Money {
  readonly group = new THREE.Group();
  readonly uniforms;
  private readonly body: THREE.Mesh;
  private readonly loose: THREE.Mesh;

  constructor(fountains: readonly Fountain[], count: number, walls: readonly Patch[]) {
    const map = new THREE.CanvasTexture(noteCanvas());
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 8;
    this.uniforms = {
      time: { value: 0 },
      start: { value: 0 },
      burst: { value: 3 },
      freed: { value: 99 },
      depth: { value: 0 },
      bell: { value: new THREE.Vector4(0, 0, 0, 1) },
      steps: { value: Array.from({ length: STEPS }, () => new THREE.Vector4()) },
      map: { value: map },
      key: { value: new THREE.Color(1, 0.86, 0.62) },
      fill: { value: new THREE.Color(0.4, 0.42, 0.5) },
      sun: { value: new THREE.Vector3(-0.9, 0.35, 0).normalize() },
    };
    const sheet = new THREE.PlaneGeometry(NOTE.width, NOTE.height, 6, 1);
    const instanced = (n: number, extra: Record<string, readonly [Float32Array, number]>) => {
      const geo = new THREE.InstancedBufferGeometry();
      geo.index = sheet.index;
      geo.attributes = { ...sheet.attributes };
      geo.instanceCount = n;
      for (const [name, [values, size]] of Object.entries(extra)) geo.setAttribute(name, new THREE.InstancedBufferAttribute(values, size));
      return geo;
    };
    const paper = (geometry: THREE.BufferGeometry, vertexShader: string, fragmentShader = PAPER) => {
      const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader, fragmentShader, side: THREE.DoubleSide }));
      mesh.frustumCulled = false;
      return mesh;
    };

    const source = new Float32Array(count * 3);
    const kick = new Float32Array(count * 3);
    const seed = new Float32Array(count * 4);
    const total = fountains.reduce((sum, f) => sum + f.weight, 0);
    const from = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      let pick = hash(i, 1) * total;
      const jet = fountains.find((f) => (pick -= f.weight) <= 0) ?? fountains[0];
      from
        .copy(jet.at)
        .addScaledVector(jet.facing, 0.1)
        .add(new THREE.Vector3((hash(i, 2) - 0.5) * 0.8 * Math.abs(jet.facing.z), (hash(i, 3) - 0.5) * 0.3, (hash(i, 2) - 0.5) * 0.8 * Math.abs(jet.facing.x)));
      from.toArray(source, i * 3);
      const out = 1.6 + hash(i, 4) * 5.4;
      kick.set([jet.facing.x * out + (hash(i, 5) - 0.5) * 6.5, 3.6 + hash(i, 6) * 5.4, jet.facing.z * out + (hash(i, 7) - 0.5) * 5], i * 3);
      seed.set([hash(i, 8), hash(i, 9), hash(i, 10), hash(i, 11)], i * 4);
    }

    const [width, length] = [FLOOR.maxX - FLOOR.minX - 0.3, FLOOR.maxZ - FLOOR.minZ - 0.3];
    const pitch = 0.17;
    const [across, along] = [Math.floor(width / pitch), Math.floor(length / pitch)];
    const spot = new Float32Array(across * along * 2);
    const own = new Float32Array(across * along * 4);
    for (let i = 0; i < across * along; i++) {
      spot.set([FLOOR.minX + 0.15 + ((i % across) + hash(i, 21)) * pitch, FLOOR.minZ + 0.15 + (Math.floor(i / across) + hash(i, 22)) * pitch], i * 2);
      own.set([hash(i, 23), hash(i, 24), hash(i, 25), hash(i, 26)], i * 4);
    }
    this.loose = paper(instanced(across * along, { spot: [spot, 2], seed: [own, 4] }), LOOSE);
    const [thrown, plaster, faces, whims] = [new Float32Array(walls.length * 3), new Float32Array(walls.length * 3), new Float32Array(walls.length * 2), new Float32Array(walls.length * 4)];
    for (const [i, wall] of walls.entries()) {
      const jet = fountains.toSorted((a, b) => Math.hypot(a.at.x - wall.x, a.at.z - wall.z) - Math.hypot(b.at.x - wall.x, b.at.z - wall.z))[i % 3];
      jet.at.toArray(thrown, i * 3);
      plaster.set([wall.x, wall.y, wall.z], i * 3);
      faces.set(wall.facing, i * 2);
      whims.set([hash(i, 31), hash(i, 32), hash(i, 33), hash(i, 34)], i * 4);
    }
    this.body = paper(new THREE.PlaneGeometry(width, length, 180, 130).rotateX(-Math.PI / 2), BODY, PRINT);
    this.group.add(
      paper(instanced(count, { source: [source, 3], kick: [kick, 3], seed: [seed, 4] }), FLIGHT),
      paper(instanced(walls.length, { source: [thrown, 3], spot: [plaster, 3], facing: [faces, 2], seed: [whims, 4] }), STUCK),
      this.loose,
      this.body,
    );
  }

  show(time: number, depth: number, bell: Bell) {
    this.uniforms.time.value = time;
    this.uniforms.depth.value = depth;
    this.uniforms.bell.value.set(bell.x, bell.z, bell.height, bell.sigma);
    this.body.visible = this.loose.visible = depth > 0.001;
  }
}
