import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { AIR_GLSL, SHADOW_GLSL, type AirUniforms } from './air';
import { liftedMost } from './heave';
import { RADIUS, seeded, type Random } from './survey';

type Ring = { tile: number; clumps: number; geometry: THREE.BufferGeometry; from: number; fade: number; crop: 0 | 1 | 2; ceiling: readonly [from: number, to: number] };

/**
 * Triangles in clump space. `form` is height 0 to 1, a seed, sideways swell and which part it is:
 * 0 stem, 1 ear, 2 leaf, 3 petal, 4 poppy heart, 5 grass, 6 daisy.
 * The last value runs −1 to 1 across a strip.
 */
class Sheaf {
  private readonly position: number[] = [];
  private readonly form: number[] = [];
  constructor(private readonly random: Random) {}
  private point(x: number, y: number, z: number, height: number, seed: number, part: number, side = 0) {
    this.position.push(x, y, z);
    this.form.push(height, seed, part, side);
  }
  private strip(points: readonly (readonly [x: number, y: number, z: number, w: number])[], angle: number, top: number, seed: number, part: number) {
    const [dx, dz] = [Math.cos(angle), Math.sin(angle)];
    for (let i = 0; i < points.length - 1; i++) {
      const [a, b] = [points[i], points[i + 1]];
      const corner = (p: typeof a, side: number) => this.point(p[0] + dx * p[3] * side, p[1], p[2] + dz * p[3] * side, p[1] / top, seed, part, side);
      corner(a, -1);
      corner(a, 1);
      corner(b, 1);
      if (b[3] <= 0) continue;
      corner(a, -1);
      corner(b, 1);
      corner(b, -1);
    }
  }
  stalk(spread: number, scale: number, detail: boolean) {
    const { random } = this;
    const seed = random();
    const [x, z, angle] = [(random() - 0.5) * spread, (random() - 0.5) * spread, random() * Math.PI];
    const tall = 0.74 + random() * 0.26;
    const lean = (random() - 0.5) * 0.14;
    const stem = 0.0045 * scale;
    this.strip(
      detail
        ? [
            [x, 0, z, stem * 1.4],
            [x + lean * 0.3, tall * 0.45, z, stem],
            [x + lean, tall * 0.8, z, stem * 0.8],
          ]
        : [
            [x, tall * 0.2, z, stem * 1.2],
            [x + lean, tall * 0.8, z, stem * 0.8],
          ],
      angle,
      1,
      seed,
      0,
    );
    const ear = 0.0105 * scale;
    for (const turn of detail ? [0, Math.PI / 2] : [0])
      this.strip([[x + lean, tall * 0.78, z, ear * 0.5], [x + lean * 1.09, tall * 0.87, z, ear], ...(detail ? [[x + lean * 1.15, tall * 0.94, z, ear * 0.75] as const] : []), [x + lean * 1.22, tall * 1.02, z, 0]], angle + turn, 1, seed, 1);
    if (!detail) return;
    // Beard: three fine awns past the tip.
    for (const k of [-1, 0, 1])
      this.strip(
        [
          [x + lean * 1.1, tall * 0.9, z, 0.003],
          [x + lean * 1.3 + Math.cos(angle) * k * 0.035, tall * 1.13, z + Math.sin(angle) * k * 0.035, 0],
        ],
        angle,
        1,
        seed,
        1,
      );
    if (seed > 0.45)
      this.strip(
        [
          [x + lean * 0.2, tall * 0.3, z, 0.008],
          [x + Math.cos(angle) * 0.1, tall * 0.52, z + Math.sin(angle) * 0.1, 0.007],
          [x + Math.cos(angle) * 0.24, tall * 0.44, z + Math.sin(angle) * 0.24, 0],
        ],
        angle + 1.3,
        1,
        seed,
        2,
      );
  }
  /** Dead leaves low in the crop, so the soil never shows as a bare floor between stems. */
  litter(spread: number) {
    const { random } = this;
    const [x, z, angle] = [(random() - 0.5) * spread, (random() - 0.5) * spread, random() * Math.PI * 2];
    const [dx, dz] = [Math.cos(angle), Math.sin(angle)];
    const tall = 0.24 + random() * 0.26;
    this.strip(
      [
        [x, 0, z, 0.012],
        [x + dx * 0.09, tall, z + dz * 0.09, 0.014],
        [x + dx * 0.24, tall * 0.8, z + dz * 0.24, 0],
      ],
      angle + 1.57,
      1,
      random(),
      2,
    );
  }
  tuft() {
    const { random } = this;
    const [x, z] = [(random() - 0.5) * 0.3, (random() - 0.5) * 0.3];
    for (let i = 0; i < 9; i++) {
      const [angle, seed] = [random() * 6.283, random()];
      const [dx, dz] = [Math.cos(angle), Math.sin(angle)];
      const [tall, out] = [0.09 + random() * 0.17, 0.03 + random() * 0.08];
      this.strip(
        [
          [x, 0, z, 0.006],
          [x + dx * out * 0.5, tall * 0.7, z + dz * out * 0.5, 0.005],
          [x + dx * out * 1.5, tall, z + dz * out * 1.5, 0],
        ],
        angle + 1.57,
        0.3,
        seed,
        5,
      );
    }
    if (random() > 0.3) return;
    const [seed, tall] = [random(), 0.16 + random() * 0.12];
    this.strip(
      [
        [x, 0, z, 0.003],
        [x, tall, z, 0.003],
      ],
      0.4,
      0.3,
      seed,
      5,
    );
    for (let i = 0; i < 6; i++) {
      const [a, b] = [i, i + 0.8].map((k) => (k / 6) * 6.283);
      this.point(x, tall, z, 0.9, seed, 6, 0);
      this.point(x + Math.cos(b) * 0.024, tall + 0.005, z + Math.sin(b) * 0.024, 0.9, seed, 6, 1);
      this.point(x + Math.cos(a) * 0.024, tall + 0.005, z + Math.sin(a) * 0.024, 0.9, seed, 6, 1);
    }
  }
  poppy() {
    const { random } = this;
    const seed = random();
    const [x, z] = [(random() - 0.5) * 0.7, (random() - 0.5) * 0.7];
    const tall = 0.62 + random() * 0.32;
    this.strip(
      [
        [x, 0, z, 0.006],
        [x, tall, z, 0.004],
      ],
      random() * 3,
      1,
      seed,
      0,
    );
    const size = 0.05 + random() * 0.03;
    const tilt = random() * 6.28;
    for (let i = 0; i < 5; i++) {
      const [a, b] = [(i / 5) * 6.283 + seed * 6, ((i + 1.15) / 5) * 6.283 + seed * 6];
      const rim = (t: number, r: number): [number, number, number] => [x + Math.cos(t) * r, tall + size * (r > size ? 1.25 : 0.7) + Math.cos(t - tilt) * r * 0.5, z + Math.sin(t) * r];
      this.point(x, tall, z, tall, seed, 4);
      this.point(...rim(b, size), tall, seed, 3);
      this.point(...rim(a, size), tall, seed, 3);
      this.point(...rim(a, size), tall, seed, 3);
      this.point(...rim(b, size), tall, seed, 3);
      this.point(...rim((a + b) / 2, size * 1.22), tall, seed, 3);
    }
  }
  geometry(): THREE.BufferGeometry {
    const loose = new THREE.BufferGeometry();
    loose.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    loose.setAttribute('form', new THREE.Float32BufferAttribute(this.form, 4));
    const shared = mergeVertices(loose, 1e-6);
    const made = new THREE.InstancedBufferGeometry();
    made.setIndex(shared.index);
    for (const [name, attribute] of Object.entries(shared.attributes)) made.setAttribute(name, attribute);
    return made;
  }
}

const vertex = /* glsl */ `
attribute vec4 form;
attribute vec4 spot;
uniform float tile, fadeFrom, fadeOver, crop;
uniform vec2 ceiling;
uniform mat4 shadowMatrix;
varying vec3 vWorld;
varying vec4 vShade;
varying vec4 vForm;
varying float vSide;
varying float vGust;
varying vec2 vMap;
varying float vWild;
${AIR_GLSL}
void main() {
  // The patch of blades travels with the camera over the unrolled hull, but each blade keeps its place in the field.
  float turn = atan(landEye.x, HULL - landEye.y);
  float altitude = HULL - length(vec2(landEye.x, HULL - landEye.y));
  vec2 middle = vec2(turn * HULL, landEye.z);
  vec2 ahead = -vec2(modelViewMatrix[0][2] * cos(turn) + modelViewMatrix[1][2] * sin(turn), modelViewMatrix[2][2]);
  vec2 center = middle + ahead * tile * 0.42;
  vec2 root = center + mod(spot.xy * tile - center + tile * 0.5, tile) - tile * 0.5;
  vec2 rim = abs(root - center) / tile;
  // Whoever is carried up with the land is no further above the crop.
  float lift = abs(root.x) < 300.0 ? heaveAt(vec2(HULL * tan(root.x / HULL), root.y)) : 0.0;
  altitude -= lift;
  float d = length(vec3(root - middle, altitude));
  float grow = 1.0 - smoothstep(0.38, 0.5, max(rim.x, rim.y));
  grow *= smoothstep(fadeFrom, fadeFrom + fadeOver, d + 0.001);
  // From high up a blade is one dark pixel, so the painted land takes over.
  grow *= 1.0 - smoothstep(ceiling.x, ceiling.y, altitude);
  vec2 uv = mapUv(root.x, root.y);
  vec3 data = textureLod(dataMap, uv, 0.0).rgb;
  if (abs(root.x) < 300.0) data = mix(data, vec3(0.0, 1.0, 0.0), smoothstep(0.05, 0.3, lakeAt(vec2(HULL * tan(root.x / HULL), root.y))));
  float standing = smoothstep(0.35, 0.7, data.r);
  if (crop < 0.5) grow *= standing;
  if (grow <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec3 base = bendTo(root.x, root.y, landHeight(root.x, root.y) + lift);
  vec2 here = base.xz;
  float low = step(base.y, 60.0);
  float lane = mix(1.0, standingAt(here), low);
  float wild = 0.0;
  if (crop < 0.5) grow *= lane;
  else {
    vec3 paint = textureLod(landMap, uv, 2.0).rgb;
    float dry = (1.0 - smoothstep(0.02, 0.3, data.g)) * (1.0 - smoothstep(0.1, 0.35, data.b));
    float red = smoothstep(2.6, 3.5, paint.r / max(paint.g, 0.01));
    float open1 = (1.0 - standing) * dry * lane;
    if (crop < 1.5) {
      float path = abs(here.x) - pathHalf;
      float drift = textureLod(noiseMap, root * 0.017 + 0.21, 0.0).r;
      grow *= max(open1 * red, standing * lane * step(spot.z, 0.36) * max(smoothstep(0.56, 0.6, drift), step(path, 3.4) * step(0.0, pathHalf)));
    } else {
      wild = open1 * max(red, smoothstep(0.86, 1.0, paint.g / max(paint.r, 0.01)));
      grow *= max(wild * step(0.12, spot.z), low * step(0.35, data.r) * step(0.4 + 0.5 * spot.z, borderAt(here) + 0.12));
    }
  }
  grow *= 1.0 - furrowAt(here) * low;
  if (grow <= 0.002) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float cut = mownAt(here) * low;
  float c = cos(spot.w), n = sin(spot.w);
  vec3 p = position;
  p.xz = mat2(c, n, -n, c) * p.xz;
  float patchy = textureLod(noiseMap, root * 0.043, 0.0).g;
  float tall = (0.82 + 0.4 * patchy) * mix(0.72, 1.0, spot.z) * smoothstep(0.0, 0.7, grow) * mix(1.0, 0.13, cut);
  p *= mix(vec3(1.0), vec3(1.7, 1.55, 1.7), wild);
  p.y *= tall;
  float gust = gustAt(root);
  float bow = form.x * form.x;
  float sway = sin(clock * 2.1 + spot.z * 6.28 + root.x * 0.7) * 0.05 + sin(clock * 5.3 + form.y * 19.0 + root.y * 0.9) * 0.018;
  vec2 push = vec2(0.42, -0.9) * (wind * (0.10 + 0.62 * gust) + sway * (0.25 + wind));
  float wave = rippleAt(here) * low;
  vec2 out1 = here - ripple.xy;
  push += out1 / max(length(out1), 0.01) * wave * 0.8;
  push *= bow * tall;
  // It parts round whoever wades through it, a clump at a time so no ear is bent out of shape, and never lies across their eyes.
  vec2 off = root - middle;
  float near = max(length(off), 0.02);
  float wading = (1.0 - smoothstep(1.9, 2.6, altitude)) * smoothstep(0.0, 0.12, near);
  push += off / near * max(0.78 - near, 0.0) * wading * (0.2 + 0.8 * form.x);
  p.y *= 1.0 - 0.45 * exp(-near * near * 9.0) * wading;
  p.xz += push;
  p.y -= dot(push, push) * 0.55;
  // Grows towards the axis, as everything here does.
  float lean = root.x / HULL * smoothstep(48.0, 112.0, abs(root.x));
  p.xy = mat2(cos(lean), sin(lean), -sin(lean), cos(lean)) * p.xy;
  vWorld = base + p;
  vShade = shadowMatrix * vec4(vWorld, 1.0);
  vForm = vec4(form.xyz, spot.z);
  vSide = form.w;
  vGust = gust * wind + wave;
  vMap = uv;
  vWild = wild;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(vWorld, 1.0);
}`;
const fragment = /* glsl */ `
varying vec3 vWorld;
varying vec4 vShade;
varying vec4 vForm;
varying float vSide;
varying float vGust;
varying vec2 vMap;
varying float vWild;
${AIR_GLSL}
${SHADOW_GLSL}
void main() {
  float h = vForm.x;
  float seed = vForm.y;
  float part = vForm.z;
  vec3 field = texture2D(landMap, vMap, 3.0).rgb;
  vec3 color = mix(vec3(0.50, 0.28, 0.10), mix(vec3(0.74, 0.50, 0.19), field, 0.4), smoothstep(0.05, 0.75, h));
  float close = 1.0 - smoothstep(4.0, 11.0, distance(vWorld, landEye));
  if (part > 0.5 && part < 1.5) color = mix(field, vec3(0.94, 0.58, 0.24), 0.25 + 0.5 * seed) * (0.88 + 0.3 * smoothstep(0.75, 1.0, h));
  if (part > 0.5 && part < 1.5 && close > 0.0) {
    // Two staggered rows of grains, each lit at its shoulder.
    float grain = fract(h * 27.0 - abs(vSide) * 0.75 + step(0.0, vSide) * 0.5);
    float seam = smoothstep(0.0, 0.3, grain) * (1.0 - smoothstep(0.72, 1.0, grain)) * smoothstep(0.02, 0.25, abs(vSide));
    color *= mix(1.0, 0.58 + 0.62 * seam, close);
  }
  if (part > 1.5 && part < 2.5) color = mix(vec3(0.42, 0.36, 0.09), vec3(0.7, 0.5, 0.18), seed);
  if (part > 5.5) color = mix(vec3(0.98, 0.66, 0.1), vec3(1.0, 0.95, 0.86), smoothstep(0.3, 0.42, vSide));
  else if (part > 4.5) {
    color = mix(mix(vec3(0.13, 0.17, 0.04), vec3(0.44, 0.47, 0.13), h), vec3(0.72, 0.6, 0.25), step(0.75, seed) * 0.6);
    // In a meadow each blade ends in the colour the field has from far away, so there is no edge where the blades stop.
    float same = vWild * smoothstep(0.8, 0.95, field.g / max(field.r, 0.01));
    color = mix(color, field * mix(0.42, 1.25, h) * (0.85 + 0.35 * seed), same * 0.85);
  }
  else if (part > 2.5) color = part > 3.5 ? vec3(0.09, 0.012, 0.03) : mix(vec3(0.90, 0.10, 0.035), vec3(0.96, 0.19, 0.07), seed);
  color = mix(color, vec3(1.0, 0.86, 0.56), vGust * 0.3 * h * step(part, 2.5));
  color = moonlit(color * (0.86 + 0.28 * vForm.w));
  float sun = sunAt(vShade) * cloudShade(vWorld.xz);
  // Light sinks into the crop: ears are in the sun, stems stand in each other's plum shade.
  float depth = part > 4.5 ? 0.9 : mix(smoothstep(0.05, 0.85, h), 1.0, smoothstep(15.0, 90.0, distance(vWorld, landEye)));
  vec3 n = normalize(vec3((seed - 0.5) * 0.9, 1.0, (vForm.w - 0.5) * 0.9));
  vec3 light = lit(n, vWorld, sun * (0.22 + 0.78 * depth));
  light *= mix(0.6, 1.0, depth);
  vec3 dir = normalize(vWorld - landEye);
  float through = pow(max(dot(dir, normalize(vec3(-0.12, 0.05, -1.0))), 0.0), 4.0) * depth;
  float petal = step(2.5, part) * step(part, 3.5);
  vec3 c = color * light + color * (blazeColor * through * (0.42 + petal * 0.7) + keyColor * pow(max(dot(dir, keyDir), 0.0), 3.0) * 0.5) * sun;
  c += color * lampsAt(vWorld, n, 0.8) * mix(0.18, 1.0, depth);
  gl_FragColor = vec4(throughAir(c, vWorld), 1.0);
}`;

export function buildWheat(u: AirUniforms, soft: boolean): THREE.Group {
  const group = new THREE.Group();
  const random = seeded(31);
  const sheaf = (draw: (s: Sheaf) => void) => {
    const made = new Sheaf(random);
    draw(made);
    return made.geometry();
  };
  const repeat = (n: number, f: () => void) => {
    for (let i = 0; i < n; i++) f();
  };
  const rings: Ring[] = [
    {
      tile: 18,
      clumps: 1024,
      from: -1,
      fade: 0.5,
      crop: 0,
      ceiling: [7, 15],
      geometry: sheaf((s) => {
        repeat(8, () => s.stalk(0.62, 1, true));
        repeat(7, () => s.litter(0.62));
      }),
    },
    { tile: 54, clumps: 2916, from: 5, fade: 5, crop: 0, ceiling: [14, 42], geometry: sheaf((s) => repeat(5, () => s.stalk(1.15, 1.9, false))) },
    { tile: 190, clumps: 3400, from: 24, fade: 14, crop: 0, ceiling: [14, 42], geometry: sheaf((s) => repeat(3, () => s.stalk(2.6, 6.5, false))) },
    { tile: 40, clumps: 3600, from: -1, fade: 0.5, crop: 1, ceiling: [12, 26], geometry: sheaf((s) => repeat(2, () => s.poppy())) },
    { tile: 24, clumps: 3600, from: -1, fade: 0.5, crop: 2, ceiling: [6, 13], geometry: sheaf((s) => s.tuft()) },
  ];
  for (const ring of rings) {
    const geometry = ring.geometry as THREE.InstancedBufferGeometry;
    // A jittered grid leaves no bald spots, which white noise would.
    const side = Math.ceil(Math.sqrt(ring.clumps));
    const spots = new Float32Array(side * side * 4);
    for (let i = 0; i < side * side; i++) spots.set([((i % side) + random()) / side, (Math.floor(i / side) + random()) / side, random(), random() * Math.PI * 2], i * 4);
    geometry.setAttribute('spot', new THREE.InstancedBufferAttribute(spots, 4));
    geometry.instanceCount = side * side;
    const material = new THREE.ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: fragment,
      uniforms: { ...u, tile: { value: ring.tile }, fadeFrom: { value: ring.from }, fadeOver: { value: ring.fade }, crop: { value: ring.crop }, ceiling: { value: new THREE.Vector2(...ring.ceiling) } },
      side: THREE.DoubleSide,
      defines: { SUN_SHADOW: '', ...(soft ? { SOFT: '' } : {}) },
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.onBeforeRender = () => {
      const { x, y } = u.landEye.value;
      geometry.instanceCount = RADIUS - Math.hypot(x, RADIUS - y) - liftedMost() < ring.ceiling[1] ? side * side : 0;
    };
    group.add(mesh);
  }
  return group;
}
