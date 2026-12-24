import * as THREE from 'three';
import { FLOOR } from '../../../../shared/layout';
import { MONO, SANS } from '../../../fonts';
import { paintGlyph } from '../../toon';

export const NOTE = { width: 0.38, height: 0.175 };
/** The heap: a normal distribution across the room, seen from the lounge. */
export const BELL = { x: 2.6, z: 0, sigma: 2.75, height: 4.15, depth: 1.25 } as const;
export const bellAt = (z: number) => BELL.height * Math.exp(-((z - BELL.z) ** 2) / (2 * BELL.sigma ** 2));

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

const FLIGHT = /* glsl */ `
  uniform float time, start, gather, burst;
  attribute vec3 source;
  attribute vec3 kick;
  attribute vec4 seed;
  attribute vec3 heap;
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vWorld;
  varying float vBack;
  mat3 spin(vec3 r) {
    vec3 s = sin(r), c = cos(r);
    return mat3(c.y * c.z, c.y * s.z, -s.y, s.x * s.y * c.z - c.x * s.z, s.x * s.y * s.z + c.x * c.z, s.x * c.y, c.x * s.y * c.z + s.x * s.z, c.x * s.y * s.z - s.x * c.z, c.x * c.y);
  }
  void main() {
    vUv = uv;
    float age = time - start - seed.x * burst;
    float t = max(age, 0.0);
    float drag = 1.5 + seed.y * 0.5;
    float settle = (1.0 - exp(-drag * t)) / drag;
    vec3 p = source + kick * settle;
    float falling = max(0.0, t - 0.7);
    p.y -= (0.62 + seed.z * 0.5) * falling * falling / (falling + 1.0);
    float sway = smoothstep(0.5, 1.6, t);
    p.x += sin(t * (1.6 + seed.y) + seed.w * 6.28) * 0.32 * sway;
    p.z += cos(t * (1.3 + seed.z) + seed.w * 9.0) * 0.32 * sway;
    float landed = smoothstep(0.35, 0.0, p.y);
    p.y = max(p.y, 0.012 + seed.w * 0.02);
    vec3 r = vec3(seed.y * 6.28 + t * (2.2 + seed.z * 3.0), seed.w * 6.28 + t * (1.1 + seed.x), seed.z * 6.28 + t * (1.6 + seed.y * 2.0));
    r = mix(r, vec3(-1.5708, seed.w * 6.28, 0.0), landed);
    float pull = clamp((time - gather - seed.y * 0.55) / 0.95, 0.0, 1.0);
    pull = pull * pull * (3.0 - 2.0 * pull);
    vec3 lift = vec3(0.0, sin(pull * 3.1416) * (0.5 + seed.z * 1.3), 0.0);
    p = mix(p, heap, pull) + lift;
    vec3 lie = vec3(-1.5708 + (seed.y - 0.5) * 0.9 + clamp(heap.x - ${BELL.x.toFixed(2)}, -1.0, 1.0) * -0.2, (seed.w - 0.5) * 1.6 + 1.5708 * step(0.5, seed.z), clamp(heap.z, -4.0, 4.0) * 0.17);
    r = mix(r, lie, pull);
    mat3 turn = spin(r);
    vec3 shape = position;
    float curl = (0.055 + 0.05 * seed.z) * (1.0 - 0.6 * max(landed, pull));
    shape.z += (cos(uv.x * 6.28 + t * 5.0 * (1.0 - landed) * (1.0 - pull)) - 0.3) * curl * 0.55;
    vNormalW = turn * vec3(sin(uv.x * 6.28 + t * 5.0) * curl * 5.0, 0.0, 1.0);
    vec4 world = vec4(p + turn * shape * smoothstep(0.0, 0.12, age), 1.0);
    vWorld = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
    if (age <= 0.0) gl_Position = vec4(0.0, 0.0, 9.0, 1.0);
  }`;
const PAPER = /* glsl */ `
  uniform sampler2D map;
  uniform vec3 key, fill, sun;
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vWorld;
  void main() {
    vec3 n = normalize(vNormalW) * (gl_FrontFacing ? 1.0 : -1.0);
    vec3 view = normalize(cameraPosition - vWorld);
    vec3 paper = texture2D(map, gl_FrontFacing ? vUv : vec2(1.0 - vUv.x, vUv.y)).rgb;
    float through = pow(max(dot(-view, sun), 0.0), 3.0);
    vec3 light = fill + key * (0.35 + 0.65 * abs(dot(n, sun))) + key * through * 0.9;
    gl_FragColor = vec4(paper * light, 1.0);
  }`;

export type Fountain = { at: THREE.Vector3; facing: THREE.Vector3; weight: number };

/** Banknotes from every screen, flying on the GPU, that later drift together into the bell curve. */
export class Money {
  readonly group = new THREE.Group();
  readonly uniforms: Record<'time' | 'start' | 'gather' | 'burst', { value: number }> & { map: { value: THREE.Texture }; key: { value: THREE.Color }; fill: { value: THREE.Color }; sun: { value: THREE.Vector3 } };
  private readonly flying: THREE.Mesh;
  private readonly heap: THREE.Mesh;
  private readonly grown = { value: 0 };

  constructor(fountains: readonly Fountain[], count: number) {
    const map = new THREE.CanvasTexture(noteCanvas());
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 8;
    this.uniforms = {
      time: { value: 0 },
      start: { value: 0 },
      gather: { value: 1e6 },
      burst: { value: 3 },
      map: { value: map },
      key: { value: new THREE.Color(1, 0.86, 0.62) },
      fill: { value: new THREE.Color(0.4, 0.42, 0.5) },
      sun: { value: new THREE.Vector3(-0.9, 0.35, 0).normalize() },
    };
    const geo = new THREE.InstancedBufferGeometry();
    const sheet = new THREE.PlaneGeometry(NOTE.width, NOTE.height, 6, 1);
    geo.index = sheet.index;
    geo.attributes = { ...sheet.attributes };
    geo.instanceCount = count;
    const source = new Float32Array(count * 3);
    const kick = new Float32Array(count * 3);
    const seed = new Float32Array(count * 4);
    const heap = new Float32Array(count * 3);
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
      // Even cover by area: most of the notes lie on the wide middle of the curve.
      let z = 0;
      for (let k = 0; k < 24; k++) {
        z = (hash(i, 20 + k) - 0.5) * 2 * (FLOOR.maxZ - 3);
        if (hash(i, 60 + k) * BELL.height < bellAt(z) + 0.35) break;
      }
      const across = (hash(i, 12) - 0.5) * 2;
      heap.set([BELL.x + across * BELL.depth, bellAt(z) * Math.sqrt(Math.max(0, 1 - across * across)) + 0.03, z], i * 3);
    }
    geo.setAttribute('source', new THREE.InstancedBufferAttribute(source, 3));
    geo.setAttribute('kick', new THREE.InstancedBufferAttribute(kick, 3));
    geo.setAttribute('seed', new THREE.InstancedBufferAttribute(seed, 4));
    geo.setAttribute('heap', new THREE.InstancedBufferAttribute(heap, 3));
    this.flying = new THREE.Mesh(geo, new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: FLIGHT, fragmentShader: PAPER, side: THREE.DoubleSide }));
    this.flying.frustumCulled = false;

    // What lies under the loose notes: the same curve, printed all over.
    const body = new THREE.PlaneGeometry(1, 1, 160, 22);
    const at = body.getAttribute('position');
    for (let i = 0; i < at.count; i++) {
      const z = at.getX(i) * 2 * (FLOOR.maxZ - 2.6);
      const across = at.getY(i) * 2;
      const rough = (hash(i, 3) - 0.5) * 0.09;
      at.setXYZ(i, BELL.x + across * BELL.depth, bellAt(z) * Math.sqrt(Math.max(0, 1 - across * across)) + (Math.abs(across) < 0.99 ? rough : -0.05), z);
    }
    body.computeVertexNormals();
    this.heap = new THREE.Mesh(
      body,
      new THREE.ShaderMaterial({
        uniforms: { ...this.uniforms, grown: this.grown },
        vertexShader: /* glsl */ `
          uniform float grown;
          varying vec3 vWorld;
          varying vec3 vNormalW;
          void main() {
            vNormalW = normalize(vec3(normal.x, normal.y / max(grown, 0.05), normal.z));
            vWorld = vec3(position.x, position.y * grown - 0.04 * (1.0 - grown), position.z);
            gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          uniform sampler2D map;
          uniform vec3 key, fill, sun;
          varying vec3 vWorld;
          varying vec3 vNormalW;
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
            vec3 n = normalize(vNormalW);
            vec2 p = vec2(vWorld.z, vWorld.y + (vWorld.x - ${BELL.x.toFixed(2)}) * -0.7) / 0.28;
            vec4 a = scatter(p, 0.0);
            vec4 b = scatter(p + 0.5, 1.0);
            vec3 paper = b.a > 0.35 ? b.rgb : a.rgb;
            if (dot(paper, vec3(1.0)) < 0.01) paper = vec3(0.16, 0.24, 0.13);
            vec3 light = fill * (0.7 + 0.3 * n.y) + key * (0.3 + 0.7 * max(dot(n, normalize(vec3(0.55, 0.7, 0.35))), 0.0)) + key * 0.35 * max(dot(n, sun), 0.0);
            gl_FragColor = vec4(paper * light * smoothstep(-0.05, 0.5, vWorld.y + 0.2), 1.0);
          }`,
      }),
    );
    this.heap.frustumCulled = false;
    this.group.add(this.flying, this.heap);
  }

  show(time: number, grown: number) {
    this.uniforms.time.value = time;
    this.grown.value = grown;
    this.heap.visible = grown > 0;
  }
}
