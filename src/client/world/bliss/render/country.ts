import * as THREE from 'three';
import { breathe } from '../../concert/turns';
import { seeded } from '../../concert/crowd/seating';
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

const GLOW = /* glsl */ `
/** The ring is a line of light on the ground, and everything else that is being made has a thinner one. */
vec3 glowing(vec2 p, float level) {
  float ring = ringAt(p);
  // Bright where it has only just come, and gone before the ground has settled.
  float line = ring > 0.0 && ring < 1.0 ? smoothstep(0.0, 0.03, ring) * exp(-ring * 9.0) : 0.0;
  return mix(vec3(1.0, 0.95, 0.86), vec3(1.0, 0.72, 0.26), min(level * 0.5, 1.0)) * (line * 1.5 + making(level) * 0.07) * step(0.02, level);
}`;

/** The country in columns. Every one knows how tall it is at each level, so four blocks rise out of the one they were. */
async function buildBlocks(hill: THREE.ShaderMaterial, field: Field): Promise<THREE.Mesh> {
  const line = lines(FINE, 64, 1500, 1.17);
  const n = line.length - 1;
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, -0.5, 0);
  // Nobody will see underneath.
  box.setIndex([...box.index!.array].filter((_, i) => i < 18 || i >= 24));
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = box.index;
  geometry.setAttribute('position', box.attributes.position);
  geometry.setAttribute('normal', box.attributes.normal);
  const at = new Float32Array(n * n * 4);
  const tops = new Float32Array(n * n * 4);
  const last = new Float32Array(n * n);
  const top = (level: number, x: number, z: number, wide: number) => {
    const tile = TILE[level];
    if (tile < wide * 1.01) return blockTop(level, x, z, wide);
    return blockTop(level, (Math.floor(x / tile) + 0.5) * tile, (Math.floor(z / tile) + 0.5) * tile);
  };
  for (let j = 0, i = 0; j < n; j++) {
    await breathe();
    for (let k = 0; k < n; k++, i++) {
      const [w, d] = [line[k + 1] - line[k], line[j + 1] - line[j]];
      const [x, z] = [HEART.x + line[k] + w / 2, HEART.z + line[j] + d / 2];
      const wide = Math.max(w, d);
      at.set([x, z, w, d], i * 4);
      tops.set([top(1, x, z, wide), top(2, x, z, wide), top(3, x, z, wide), top(4, x, z, wide)], i * 4);
      last[i] = heightAt(x, z) + lumpy(5, x, z);
    }
  }
  geometry.setAttribute('aAt', new THREE.InstancedBufferAttribute(at, 4));
  geometry.setAttribute('aTops', new THREE.InstancedBufferAttribute(tops, 4));
  geometry.setAttribute('aLast', new THREE.InstancedBufferAttribute(last, 1));
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms: { ...hill.uniforms, ...field.uniforms },
      vertexShader: /* glsl */ `
attribute vec4 aAt, aTops; attribute float aLast;
varying vec3 vAt, vN; varying float vDepth, vWide; varying vec2 vIn;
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
}`,
      fragmentShader: /* glsl */ `#define IN_VERTEX
varying vec3 vAt, vN; varying float vDepth, vWide; varying vec2 vIn;
${LIGHT_GLSL}
${FIELD_GLSL}
${COLORS_GLSL}
${GLOW}
float diceAt(vec3 p) { return fract(sin(dot(p, vec3(12.98, 78.23, 37.72))) * 43758.5); }
void main() {
  float level = levelOf(vAt.xz);
  if (level > 4.9) discard;
  float size = 12.8 / exp2(clamp(floor(level + 0.5), 1.0, 4.0));
  vec3 n = normalize(vN);
  float texel = max(size, vWide) / 8.0;
  vec3 q = floor((vAt - n * 0.02) / texel);
  float dice = diceAt(q);
  vec3 c = fieldAt((q.xz + 0.5) * texel) * (0.74 + 0.52 * dice);
  // Turf on top, hanging a ragged edge over the earth.
  float lip = texel * (1.0 + floor(2.6 * diceAt(vec3(q.xz, 4.0))));
  if (n.y < 0.5 && vDepth > lip) c = mix(vec3(0.115, 0.062, 0.03), vec3(0.2, 0.118, 0.062), dice);
  // A worn edge round the top of each, and less light down between them.
  vec2 in1 = vWide > ${(FINE * 1.01).toFixed(3)} ? vIn : min(fract(vAt.xz / size), 1.0 - fract(vAt.xz / size)) * size;
  float edge = min(in1.x, in1.y), blur = fwidth(edge);
  if (n.y > 0.5) c *= 1.0 + 0.5 * smoothstep(texel * 0.55 + blur, texel * 0.4, edge) * (1.0 - smoothstep(texel * 0.3, texel, blur));
  else c *= mix(1.0, 0.45, smoothstep(0.0, size * 1.3, vDepth));
  c *= lightOn(n, cloudShade((q.xz + 0.5) * texel));
  if (level < 2.5) c = inColors(c * 1.25, level, n.y > 0.5 ? q.xz : vec2(q.x + q.z, q.y));
  else c = throughAir(c, vAt);
  gl_FragColor = vec4(c + glowing(vAt.xz, level), 1.0);
}`,
    }),
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  return mesh;
}

/** The same country in triangles. */
function buildFacets(hill: THREE.ShaderMaterial, field: Field): THREE.Mesh {
  const line = lines(2.4, 62, 3200, 1.13);
  const n = line.length;
  const random = seeded(3);
  const position = new Float32Array(n * n * 3);
  const truth = new Float32Array(n * n);
  for (let j = 0, i = 0; j < n; j++)
    for (let k = 0; k < n; k++, i++) {
      const gap = (a: number) => Math.min(line[a] - (line[a - 1] ?? -9e9), (line[a + 1] ?? 9e9) - line[a]);
      const edge = !j || !k || j === n - 1 || k === n - 1;
      const x = HEART.x + line[k] + (edge ? 0 : (random() - 0.5) * 0.62 * gap(k));
      const z = HEART.z + line[j] + (edge ? 0 : (random() - 0.5) * 0.62 * gap(j));
      truth[i] = heightAt(x, z);
      position.set([x, truth[i] + lumpy(5, x, z), z], i * 3);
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
varying vec3 vAt, vN; flat varying float vDice; flat varying vec2 vOwn;
${FIELD_GLSL}
void main() {
  vec3 p = position;
  p.y = mix(p.y, aTruth, smoothstep(5.0, 6.0, levelOf(p.xz)));
  vAt = p; vN = normal; vOwn = p.xz;
  vDice = fract(sin(dot(floor(position.xz * 3.0), vec2(12.98, 78.23))) * 43758.5);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`,
      fragmentShader: /* glsl */ `#define IN_VERTEX
varying vec3 vAt, vN; flat varying float vDice; flat varying vec2 vOwn;
${LIGHT_GLSL}
${FIELD_GLSL}
${COLORS_GLSL}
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
  vec3 c = fieldAt(mix(vOwn, vAt.xz, smoother)) * mix(0.8 + 0.4 * vDice, 1.0, smoother);
  c *= lightOn(n, 1.0) * mix(1.0, 0.86, smoother);
  gl_FragColor = vec4(throughAir(c, vAt) + glowing(vAt.xz, level), 1.0);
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
    ['  vec2 p = vWorld.xz;', '  vec2 p = vWorld.xz;\n  float level = levelOf(p);\n  if (level < 5.85) discard;'],
    ['  float growth = growthAt(p);', '  float growth = 1.0;'],
    ['  gl_FragColor = vec4(throughAir(lit, vWorld), 1.0);', '  lit = mix(fieldAt(p) * lightOn(n, 1.0) * 0.86, lit, smoothstep(6.0, 7.0, level));\n  gl_FragColor = vec4(throughAir(lit, vWorld) + glowing(p, level), 1.0);'],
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
    ['  gl_FragColor = vec4(c, 1.0);', '  c = inColors(airy(c, level), level, cell) + vec3(1.0, 0.86, 0.6) * making(level) * 0.35;\n  gl_FragColor = vec4(c, 1.0);'],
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
    ['  lit = mix(lit, day, far * 0.5);', '  lit = inColors(airy(mix(lit, day, far * 0.5) * 1.25, level), level, cell);'],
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
  await breathe();
  const facets = buildFacets(material, field);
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
      for (const mesh of blades) mesh.visible = most > 7;
    },
  };
}
