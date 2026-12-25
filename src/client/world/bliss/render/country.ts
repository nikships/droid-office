import * as THREE from 'three';
import { seeded } from '../../concert/crowd/seating';
import { breathe } from '../../concert/turns';
import type { Hill } from '../hill';
import { LIGHT_GLSL } from '../hill/light';
import { heightAt } from '../hill/shape';
import { blockTop, lumpy, TILE } from './course';
import { COLORS_GLSL, FIELD_GLSL, type Field } from './field';

const FINE = TILE[4];
/** Blocks and facets are laid out round here, on the grid of the biggest tiles. */
const HEART = { x: 0, z: 6.4 * 7 };

/** Even steps near the middle, growing further out. */
function lines(fine: number, reach: number, end: number, growth: number): number[] {
  const half = [0];
  for (let x = 0, d = fine; x < end; ) {
    if (x >= reach - 1e-6) d *= growth;
    x = Math.min(end, x + d);
    half.push(x);
  }
  return [
    ...half
      .slice(1)
      .reverse()
      .map((x) => -x),
    ...half,
  ];
}

/** Needs `LIGHT_GLSL`. */
const PAST = /* glsl */ `
/** Where the country stopped, when it had only just got corners, and what hid that. */
const vec3 FOGGED = vec3(0.50, 0.63, 0.80);
float fogged(vec3 world) { return smoothstep(9.0, 40.0, distance(world.xz, cameraPosition.xz)); }
vec3 plastic(vec2 p, vec3 n, vec3 world) {
  vec3 to = normalize(cameraPosition - world), r = reflect(-to, n);
  // Lit like a button and not like a hill: a lamp of its own, a long window in the shine, and light from inside along the foot.
  float key = clamp(dot(n, normalize(vec3(-0.75, 0.42, 0.40))) * 1.5 - 0.02, 0.0, 1.0), graze = 1.0 - max(dot(n, to), 0.0);
  vec3 c = mix(vec3(0.02, 0.17, 0.01), vec3(0.16, 0.62, 0.03), key * key) * (0.9 + 0.25 * fieldAt(p).g);
  c += vec3(0.30, 0.55, 0.05) * pow(graze, 3.0) * 0.35;
  float pane = smoothstep(0.10, 0.13, r.y) * smoothstep(0.34, 0.30, r.y) * (0.6 + 0.4 * smoothstep(0.03, 0.05, abs(r.y - 0.2)));
  return c + vec3(0.85, 1.0, 0.8) * pane * 0.34;
}`;
const GLOW = /* glsl */ `
/** The ring is a line of light on the ground, and everything else that is being made has a thinner one. */
uniform vec4 sunBar;
vec3 glowing(vec2 p, float level) {
  // A tube of light, this far off and overhead.
  float away = length(vec2(p.y - sunBar.z, 5.0));
  float bar = sunBar.w * (atan((sunBar.y - p.x) / away) - atan((sunBar.x - p.x) / away)) / away;
  float ring = ringAt(p);
  // Bright where it has only just come, and gone before the ground has settled.
  float line = ring > 0.0 && ring < 1.0 ? smoothstep(0.0, 0.03, ring) * exp(-ring * 9.0) : 0.0;
  return mix(vec3(1.0, 0.95, 0.86), vec3(1.0, 0.72, 0.26), min(level * 0.5, 1.0)) * (line * 1.5 + making(level) * 0.07) * step(0.02, level) + vec3(1.0, 0.58, 0.16) * bar * step(0.5, level);
}`;

/** Patches of blocks a side. Whatever is out of sight goes a patch at a time. */
const PATCHES = 8;
/** How far down a block goes, by how wide it is. */
const tallAt = (wide: number) => 7 + wide * 1.5;

/** The country in columns. Every one knows how tall it is at each level, so four blocks rise out of the one they were. */
async function buildBlocks(hill: THREE.ShaderMaterial, field: Field): Promise<THREE.Group> {
  const line = lines(FINE, 64, 1500, 1.17);
  const n = line.length - 1;
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, -0.5, 0);
  // Nobody will see underneath.
  box.setIndex([...box.index!.array].filter((_, i) => i < 18 || i >= 24));
  const top = (level: number, x: number, z: number, wide: number) => {
    const tile = TILE[level];
    if (tile < wide * 1.01) return blockTop(level, x, z, wide);
    return blockTop(level, (Math.floor(x / tile) + 0.5) * tile, (Math.floor(z / tile) + 0.5) * tile);
  };
  const cut = (patch: number) => Math.round((patch * n) / PATCHES);
  const patches: THREE.InstancedBufferGeometry[] = [];
  for (let patch = 0; patch < PATCHES * PATCHES; patch++) {
    const [a, b] = [patch % PATCHES, Math.floor(patch / PATCHES)];
    const [at, tops, last]: number[][] = [[], [], []];
    let [low, high] = [Infinity, -Infinity];
    for (let j = cut(b); j < cut(b + 1); j++) {
      await breathe();
      for (let k = cut(a); k < cut(a + 1); k++) {
        const [w, d] = [line[k + 1] - line[k], line[j + 1] - line[j]];
        const [x, z] = [HEART.x + line[k] + w / 2, HEART.z + line[j] + d / 2];
        const wide = Math.max(w, d);
        const heights = [top(1, x, z, wide), top(2, x, z, wide), top(3, x, z, wide), top(4, x, z, wide), heightAt(x, z) + lumpy(5, x, z)];
        at.push(x, z, w, d);
        tops.push(...heights.slice(0, 4));
        last.push(heights[4]);
        low = Math.min(low, Math.min(...heights) - tallAt(w));
        // The wave that goes through them lifts them this far at most.
        high = Math.max(high, Math.max(...heights) + 2);
      }
    }
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = box.index;
    geometry.setAttribute('position', box.attributes.position);
    geometry.setAttribute('normal', box.attributes.normal);
    geometry.setAttribute('aAt', new THREE.InstancedBufferAttribute(new Float32Array(at), 4));
    geometry.setAttribute('aTops', new THREE.InstancedBufferAttribute(new Float32Array(tops), 4));
    geometry.setAttribute('aLast', new THREE.InstancedBufferAttribute(new Float32Array(last), 1));
    const all = new THREE.Box3(new THREE.Vector3(HEART.x + line[cut(a)], low, HEART.z + line[cut(b)]), new THREE.Vector3(HEART.x + line[cut(a + 1)], high, HEART.z + line[cut(b + 1)]));
    geometry.boundingSphere = all.getBoundingSphere(new THREE.Sphere());
    patches.push(geometry);
  }
  const uniforms = { ...hill.uniforms, ...field.uniforms };
  const vertexShader = /* glsl */ `
attribute vec4 aAt, aTops; attribute float aLast;
varying vec3 vAt, vN; varying float vDepth, vWide; varying vec2 vIn;
invariant gl_Position;
${FIELD_GLSL}
float topAt(int k) { return k < 1 ? aTops.x : k > 4 ? aLast : aTops[k - 1]; }
void main() {
  float level = min(levelOf(aAt.xy), 5.0);
  int whole = int(floor(level));
  float top = mix(topAt(whole), topAt(whole + 1), smoothstep(0.0, 1.0, level - float(whole)));
  // A wave goes through them with the ring. It is flat round the feet it sets out from.
  float ring = ringAt(aAt.xy);
  float off = min(distance(aAt.xy, ringFrom.xy), distance(aAt.xy, ringFrom.zw));
  top += sin(ring * 3.14159) * 0.055 * clamp(off - 7.0, 0.0, 34.0);
  float tall = 7.0 + aAt.z * 1.5;
  vec3 p = vec3(aAt.x + position.x * aAt.z, top + position.y * tall, aAt.y + position.z * aAt.w);
  vAt = p; vN = normal; vDepth = -position.y * tall; vWide = max(aAt.z, aAt.w); vIn = (0.5 - abs(position.xz)) * aAt.zw;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;
  // Where a shader may leave pixels out, everything behind them is shaded too, and there are a dozen blocks behind each other.
  // So the nearest are found first, for next to nothing.
  const nearest = new THREE.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader: /* glsl */ `
varying vec3 vAt;
${FIELD_GLSL}
void main() {
  if (levelOf(vAt.xz) > 4.9) discard;
  gl_FragColor = vec4(0.0);
}`,
    colorWrite: false,
  });
  const shaded = new THREE.ShaderMaterial({
    uniforms,
    vertexShader,
    // Only what the first pass left in front.
    depthFunc: THREE.EqualDepth,
    depthWrite: false,
    fragmentShader: /* glsl */ `#define IN_VERTEX
varying vec3 vAt, vN; varying float vDepth, vWide; varying vec2 vIn;
${LIGHT_GLSL}
${FIELD_GLSL}
${COLORS_GLSL}
${GLOW}
float diceAt(vec3 p) { return fract(sin(dot(p, vec3(12.98, 78.23, 37.72))) * 43758.5); }
void main() {
  float level = levelOf(vAt.xz);
  float size = 12.8 / exp2(clamp(floor(level + 0.5), 1.0, 4.0));
  vec3 n = normalize(vN);
  // A worn edge round the top of each, and less light down between them.
  vec2 in1 = vWide > ${(FINE * 1.01).toFixed(3)} ? vIn : min(fract(vAt.xz / size), 1.0 - fract(vAt.xz / size)) * size;
  float edge = min(in1.x, in1.y), blur = fwidth(edge), pixel = length(fwidth(vAt)) * 0.75;
  vec3 c;
  if (level < 1.5) {
    // Every block is drawn with its diagonals, so a screen of them reads as a mesh.
    vec2 part = vWide > ${(FINE * 1.01).toFixed(3)} ? vIn : in1;
    float mesh = size * 0.25;
    vec2 at = fract(vAt.xz / mesh);
    float slant = abs(at.x - at.y) * mesh * 0.7071;
    vec2 fine = min(at, 1.0 - at) * mesh;
    float off = n.y > 0.5 ? min(min(fine.x, fine.y), slant) : min(abs(n.x) > 0.5 ? part.y : part.x, vDepth);
    c = wired(off, pixel, n.y > 0.5 ? mesh : size, level);
  } else if (level < 2.5) c = n.y > 0.5 ? FOUR[1] : FOUR[1] * vec3(0.42, 0.5, 0.6);
  else {
    float texel = max(size, vWide) / 8.0;
    vec3 q = floor((vAt - n * 0.02) / texel);
    float dice = diceAt(q);
    c = fieldAt((q.xz + 0.5) * texel) * (0.74 + 0.52 * dice);
    // Turf on top, hanging a ragged edge over the earth.
    float lip = texel * (1.0 + floor(2.6 * diceAt(vec3(q.xz, 4.0))));
    if (n.y < 0.5 && vDepth > lip) c = mix(vec3(0.115, 0.062, 0.03), vec3(0.2, 0.118, 0.062), dice);
    if (n.y > 0.5) c *= 1.0 + 0.5 * smoothstep(texel * 0.55 + blur, texel * 0.4, edge) * (1.0 - smoothstep(texel * 0.3, texel, blur));
    else c *= mix(1.0, 0.45, smoothstep(0.0, size * 1.3, vDepth));
    c *= lightOn(n, cloudShade((q.xz + 0.5) * texel));
    c = level < 3.5 ? inColors(c * 1.25, level, n.y > 0.5 ? q.xz : vec2(q.x + q.z, q.y)) : throughAir(c, vAt);
  }
  gl_FragColor = vec4(c + glowing(vAt.xz, level), 1.0);
}`,
  });
  const group = new THREE.Group();
  for (const [order, material] of [nearest, shaded].entries())
    for (const geometry of patches) {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.renderOrder = order + 1;
      group.add(mesh);
    }
  return group;
}

/** The same country in triangles. */
async function buildFacets(hill: THREE.ShaderMaterial, field: Field): Promise<THREE.Mesh> {
  const line = lines(2.4, 62, 3200, 1.13);
  const n = line.length;
  const random = seeded(3);
  const position = new Float32Array(n * n * 3);
  const truth = new Float32Array(n * n);
  for (let j = 0, i = 0; j < n; j++) {
    await breathe();
    for (let k = 0; k < n; k++, i++) {
      const gap = (a: number) => Math.min(line[a] - (line[a - 1] ?? -9e9), (line[a + 1] ?? 9e9) - line[a]);
      const edge = !j || !k || j === n - 1 || k === n - 1;
      const x = HEART.x + line[k] + (edge ? 0 : (random() - 0.5) * 0.62 * gap(k));
      const z = HEART.z + line[j] + (edge ? 0 : (random() - 0.5) * 0.62 * gap(j));
      truth[i] = heightAt(x, z);
      position.set([x, truth[i] + lumpy(5, x, z), z], i * 3);
    }
  }
  const index: number[] = [];
  for (let j = 0; j < n - 1; j++)
    for (let k = 0; k < n - 1; k++) {
      const a = j * n + k;
      if ((j + k) % 2) index.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
      else index.push(a, a + n, a + n + 1, a, a + n + 1, a + 1);
    }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('aTruth', new THREE.BufferAttribute(truth, 1));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms: { ...hill.uniforms, ...field.uniforms },
      vertexShader: /* glsl */ `
attribute float aTruth;
varying vec3 vAt, vN, vSkin; flat varying float vDice; flat varying vec2 vOwn;
${FIELD_GLSL}
void main() {
  vec3 p = position;
  float smoother = smoothstep(5.0, 6.0, levelOf(p.xz));
  p.y = mix(p.y, aTruth, smoother);
  vAt = p; vN = normal; vOwn = p.xz;
  vDice = fract(sin(dot(floor(position.xz * 3.0), vec2(12.98, 78.23))) * 43758.5);
  vec4 at = projectionMatrix * viewMatrix * vec4(p, 1.0);
  // Corners could only be where there was a pixel, so everything shivers as they go by.
  const vec2 GRID = vec2(128.0, 80.0);
  if (at.w > 0.4 && smoother < 0.5) at.xy = floor(at.xy / at.w * GRID + 0.5) / GRID * at.w;
  // And a picture was stretched over them without a thought for how far off they were.
  float w = mix(1.0, max(at.w, 0.4), 0.55);
  vSkin = vec3(p.xz * w, w);
  gl_Position = at;
}`,
      fragmentShader: /* glsl */ `#define IN_VERTEX
varying vec3 vAt, vN, vSkin; flat varying float vDice; flat varying vec2 vOwn;
${LIGHT_GLSL}
${FIELD_GLSL}
${COLORS_GLSL}
${PAST}
${GLOW}
void main() {
  float level = levelOf(vAt.xz);
  // Each kind of ground reaches a little under the next, so no sky shows between them.
  if (level <= 4.8 || level >= 6.0) discard;
  float smoother = smoothstep(5.0, 6.0, level);
  vec3 n = normalize(cross(dFdx(vAt), dFdy(vAt)));
  if (n.y < 0.0) n = -n;
  // Tipped further than they are, so that each catches its own light.
  n = normalize(mix(normalize(n * vec3(2.1, 1.0, 2.1)), normalize(vN), smoother));
  // One small picture of grass, laid over the whole country again and again.
  vec2 texel = mod(floor(vSkin.xy / vSkin.z * 7.0), 24.0);
  float weave = fract(sin(dot(texel, vec2(12.98, 78.23))) * 43758.5);
  float blade = fract(sin(dot(vec2(texel.x, floor(texel.y / 4.0)), vec2(39.34, 11.13))) * 24634.6);
  vec3 rough = fieldAt(vOwn) * (0.8 + 0.4 * vDice) * (0.55 + 0.45 * weave + 0.55 * blade) * lightOn(n, 1.0) * 1.15;
  if (weave > 0.988) rough = vec3(0.9, 0.72, 0.1);
  rough = early(mix(rough, FOGGED, fogged(vAt)));
  vec3 c = smoother < 0.5 ? rough : throughAir(plastic(vAt.xz, n, vAt), vAt);
  gl_FragColor = vec4(c + glowing(vAt.xz, level), 1.0);
}`,
    }),
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  return mesh;
}

/** The hill's own shader with a few of its lines changed. It says so at once if the hill has moved on and a line is no longer there. */
function changed(source: string, edits: readonly (readonly [from: string, to: string])[]): string {
  let text = source;
  for (const [from, to] of edits) {
    if (text.split(from).length !== 2) throw new Error(`BLISS's hill no longer has this line exactly once: ${from}`);
    text = text.replace(from, () => to);
  }
  return text;
}

type Edits = { vertex?: readonly (readonly [string, string])[]; fragment?: readonly (readonly [string, string])[] };
/** The same mesh, made of the same numbers, that only shows as far as the field lets it. */
function twin(original: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>, field: Field, { vertex = [], fragment = [] }: Edits): THREE.Mesh {
  const { material } = original;
  const mesh = new THREE.Mesh(
    original.geometry,
    new THREE.ShaderMaterial({
      uniforms: { ...material.uniforms, ...field.uniforms },
      defines: { ...material.defines },
      side: material.side,
      transparent: material.transparent,
      depthWrite: material.depthWrite,
      vertexShader: changed(material.vertexShader, vertex),
      fragmentShader: changed(material.fragmentShader, fragment),
    }),
  );
  mesh.frustumCulled = original.frustumCulled;
  mesh.renderOrder = original.renderOrder;
  mesh.onBeforeRender = original.onBeforeRender;
  return mesh;
}
const READS = `${FIELD_GLSL}\n${COLORS_GLSL}`;

const LAND: Edits = {
  fragment: [
    ['float growthAt(vec2 p) {', `${READS}\n${GLOW}\nfloat growthAt(vec2 p) {`],
    ['void main() {', `${PAST}\nfloat humps(vec2 p) { return 0.7 * texture2D(noiseMap, p * 0.035).g + 0.3 * texture2D(noiseMap, p * 0.11 + 0.4).b; }\nvoid main() {`],
    ['  vec2 p = vWorld.xz;', '  vec2 p = vWorld.xz;\n  float level = levelOf(p);\n  if (level < 5.85) discard;'],
    ['  float growth = growthAt(p);', '  float growth = 1.0;'],
    // No blades yet: nothing to look down between, and the low sun finds every hump in the bare ground.
    [
      '  vec3 n = normalize(vUp);',
      `  vec3 n = normalize(vUp), smoothed = n;
  float bare = 1.0 - smoothstep(7.0, 8.0, level);
  if (bare > 0.0) {
    vec2 e = vec2(0.45, 0.0);
    float here = humps(p);
    n = normalize(n - vec3(humps(p + e) - here, 0.0, humps(p + e.yx) - here) * 2.1 * bare * smoothstep(120.0, 20.0, d));
  }`,
    ],
    ['  float far = smoothstep(3.0, 60.0, d);', '  float far = mix(smoothstep(3.0, 60.0, d), 1.0, bare);'],
    [
      '  gl_FragColor = vec4(throughAir(lit, vWorld), 1.0);',
      '  lit = mix(plastic(p, smoothed, vWorld) * mix(0.42, 1.0, sunAt(vShade)), lit, smoothstep(6.0, 7.0, level));\n  gl_FragColor = vec4(throughAir(lit, vWorld) + glowing(p, level), 1.0);',
    ],
  ],
};
const GRASS: Edits = {
  vertex: [['float growthAt(vec2 p) {', `${FIELD_GLSL}\nfloat growthAt(vec2 p) { return smoothstep(7.0, 8.0, levelOf(p)); }\nfloat grownAt(vec2 p) {`]],
};
const SKY: Edits = {
  fragment: [
    [
      'float hash(vec3 p) {',
      `${READS}
/** The middle of the square of sky a direction is in. */
vec3 squared(vec3 dir, float level, out vec2 cell) {
  float k = floor(level + 0.5);
  float size = 0.28 / exp2(max(k, 1.0));
  vec2 at = vec2(atan(dir.x, dir.z), asin(clamp(dir.y, -1.0, 1.0)));
  cell = floor(at / size);
  if (k > 5.5) return dir;
  at = (cell + 0.5) * size;
  return vec3(sin(at.x) * cos(at.y), sin(at.y), cos(at.x) * cos(at.y));
}
float hash(vec3 p) {`,
    ],
    ['  vec3 dir = normalize(vDir);\n  vec3 c = skyAt(dir);', '  vec2 cell;\n  vec3 seen = normalize(vDir);\n  float level = skyLevel(seen);\n  vec3 dir = squared(seen, level, cell);\n  vec3 c = skyAt(dir);'],
    [
      '  gl_FragColor = vec4(c, 1.0);',
      '  c = inColors(airy(c, level), level, cell);\n  float k = floor(level + 0.5);\n  if (k == 1.0) {\n    vec2 at = vec2(atan(seen.x, seen.z), asin(clamp(seen.y, -1.0, 1.0))) / 0.14;\n    vec2 off = abs(fract(at + 0.5) - 0.5);\n    off.x *= sqrt(max(1.0 - seen.y * seen.y, 0.0));\n    c = mix(c, LINES, smoothstep(1.3, 0.4, min(off.x, off.y) * 0.14 / length(fwidth(seen))) * 0.42);\n  }\n  if (k == 5.0) c = early(mix(vec3(0.50, 0.63, 0.80), c * vec3(0.9, 0.96, 1.05), smoothstep(0.03, 0.42, seen.y)));\n  c += vec3(1.0, 0.86, 0.6) * making(level) * 0.35;\n  gl_FragColor = vec4(c, 1.0);',
    ],
  ],
};
const CLOUDS: Edits = {
  fragment: [
    [
      'void main() {',
      `${READS}
vec4 puff(sampler2D atlas, vec2 at, float lod) { return lod < 0.0 ? texture2D(atlas, at) : textureLod(atlas, at, lod); }
void main() {
  float level = skyLevel(normalize(vDir));
  float k = floor(level + 0.5);
  if (k < 0.5) discard;
  bool rough = k < 5.5;
  vec2 grid = vec2(7.0, 3.5) * exp2(k);
  vec2 cell = floor(vUv * grid);`,
    ],
    ['  vec2 uv = clamp(vUv + roll * vec2(0.010, 0.020), 0.002, 0.998);', '  vec2 uv = clamp(rough ? (cell + 0.5) / grid : vUv + roll * vec2(0.010, 0.020), 0.002, 0.998);'],
    ['  vec4 a = texture2D(atlasA, at);', '  float lod = rough ? max(0.0, log2(float(textureSize(atlasA, 0).x) * 0.5 / grid.x) - 1.0) : -1.0;\n  vec4 a = puff(atlasA, at, lod);\n  if (rough && a.a < 0.42) discard;'],
    ['  vec4 b = texture2D(atlasB, at);', '  vec4 b = puff(atlasB, at, lod);'],
    ['  float far = 1.0 - smoothstep(0.03, 0.26, dir.y);', '  if (rough) a.a = 1.0;\n  float far = 1.0 - smoothstep(0.03, 0.26, dir.y);'],
    [
      '  lit = mix(lit, day, far * 0.5);',
      '  lit = inColors(airy(mix(lit, day, far * 0.5) * 1.25, level), level, cell);\n  if (k == 5.0) lit = early(mix(lit, vec3(0.50, 0.63, 0.80), far));\n  if (k == 1.0) {\n    vec2 edge = abs(fract(vUv * grid + 0.5) - 0.5) / fwidth(vUv * grid);\n    if (min(edge.x, edge.y) > 1.1) discard;\n    lit = LINES;\n  }',
    ],
  ],
};

export type Country = {
  /** The whole place, from one flat colour to every blade. */
  group: THREE.Group;
  /** Leaves out whatever cannot be seen anywhere yet, or any more. */
  show(level: number, since: number): void;
  /** The hill's own light, sky and wind, for anything else that stands in it. */
  light: THREE.ShaderMaterial['uniforms'];
  /** For `release`: what belongs to the hill. */
  shared: ReadonlySet<unknown>;
};
type Solid = THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
/** Built out of the real hill, which has to be updated as ever for its light, its wind and its shadows. Only its lamps are needed in the scene. */
export async function buildCountry(hill: Hill, field: Field): Promise<Country> {
  const group = new THREE.Group();
  const [ground, grass, heaven] = hill.group.children;
  const land = ground.children.map((mesh) => twin(mesh as Solid, field, LAND));
  const blades = grass.children.map((mesh) => twin(mesh as Solid, field, GRASS));
  const [dome, clouds] = heaven.children;
  const sky = [twin(dome as Solid, field, SKY), twin(clouds as Solid, field, CLOUDS)];
  const { material } = ground.children[0] as Solid;
  const blocks = await buildBlocks(material, field);
  const facets = await buildFacets(material, field);
  group.add(blocks, facets, ...land, ...blades, ...sky);
  const shared = new Set<unknown>();
  for (const mesh of [...land, ...blades, ...sky]) {
    shared.add(mesh.geometry);
    for (const { value } of Object.values((mesh.material as THREE.ShaderMaterial).uniforms)) if (value instanceof THREE.Texture) shared.add(value);
  }
  return {
    group,
    light: material.uniforms,
    shared,
    show(level, since) {
      // The ring adds one, and what the owner does two more.
      const most = level + 3;
      const least = level + (since > 1.55 ? 1 : 0);
      blocks.visible = least < 4.9;
      facets.visible = most >= 5 && least < 6;
      for (const mesh of land) mesh.visible = most >= 6;
      for (const mesh of blades) mesh.visible = level >= 7;
    },
  };
}
