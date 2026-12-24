import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { seeded } from '../../concert/crowd/seating';
import { heightAt } from '../hill/shape';
import { inTurns } from '../../concert/turns';

/** Everything on the way to finished shares one light and one pulse. */
export type Matter = {
  uSun: { value: THREE.Vector3 };
  uSunColor: { value: THREE.Color };
  uFill: { value: THREE.Color };
  uAir: { value: THREE.Color };
  /** 0 is one flat colour each, 1 is lit. */
  uShaded: { value: number };
  /** 1 gives every triangle its own flat face, 0 rounds them off. */
  uFlat: { value: number };
  /** Metres of the grid that corners snap to. */
  uSnap: { value: number };
  /** Where the runners are, and seconds since the world last stepped up. */
  uHere: { value: THREE.Vector3 };
  uSince: { value: number };
  uJolt: { value: number };
  /** Metres out from the runners that the newest detail has reached. */
  uFront: { value: number };
};
export const matter = (): Matter => ({
  uSun: { value: new THREE.Vector3(0.3, 0.6, -0.4).normalize() },
  uSunColor: { value: new THREE.Color(2, 1.9, 1.6) },
  uFill: { value: new THREE.Color(0.4, 0.55, 0.8) },
  uAir: { value: new THREE.Color(0.4, 0.65, 0.95) },
  uShaded: { value: 1 },
  uFlat: { value: 1 },
  uSnap: { value: 0 },
  uHere: { value: new THREE.Vector3() },
  uSince: { value: 9 },
  uJolt: { value: 1 },
  uFront: { value: 1e4 },
});

/** A ring runs outward from the runners each time the world steps up, and the ground jumps as it passes. */
export const JOLT = /* glsl */ `
uniform vec3 uHere; uniform float uSince, uJolt;
float joltAt(vec2 p) {
  float d = distance(p, uHere.xz);
  float front = uSince * 95.0 - d;
  return uJolt * step(0.0, front) * exp(-front * 0.075) * sin(front * 0.2) * min(1.0, d * 0.12) * (0.5 + d * 0.016) * exp(-d * 0.006);
}`;
export const SHADE = /* glsl */ `
uniform vec3 uSun, uSunColor, uFill, uAir; uniform float uShaded, uFlat;
vec3 shaded(vec3 paint, vec3 n, vec3 at) {
  float key = max(0.0, dot(n, uSun) * 0.8 + 0.2);
  vec3 c = mix(paint, paint * (uSunColor * key + uFill * (0.6 + 0.4 * n.y)), uShaded);
  float far = distance(at, cameraPosition);
  return mix(c, uAir, uShaded * 0.85 * (1.0 - exp(-max(0.0, far - 90.0) / 900.0)));
}
vec3 faceOf(vec3 at, vec3 smoothed) {
  vec3 flat1 = normalize(cross(dFdx(at), dFdy(at)));
  return normalize(mix(normalize(smoothed), flat1, uFlat));
}`;

// Inside the front the ground is what it has become, outside it what it was. They overlap a little so no gap opens between.
const FRONT = /* glsl */ `
uniform vec3 uHere; uniform float uFront, uSide;
vec3 fronted(vec3 c, vec3 at) {
  float out1 = distance(at.xz, uHere.xz) - uFront;
  if (uSide > 0.0 ? out1 > 0.0 : uSide < 0.0 && out1 < -0.8) discard;
  return c + vec3(1.0, 0.74, 0.28) * (1.1 * exp(-abs(out1) * 2.6) + 0.22 * exp(-abs(out1) * 0.5)) * step(uFront, 400.0);
}`;

/** Even steps near the middle, growing further out. */
function lines(fine: number, reach: number, end: number, growth: number): number[] {
  const half = [0];
  for (let x = 0, d = fine; x < end; ) {
    if (x >= reach) d *= growth;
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

const TURF = /* glsl */ `
vec3 turf(vec3 at, float dice) {
  vec3 c = mix(vec3(0.045, 0.2, 0.018), vec3(0.13, 0.36, 0.03), smoothstep(-6.0, 11.0, at.y));
  return c * (0.7 + 0.6 * dice);
}`;

/** The country in columns, each as tall as the ground in its middle, rounded to whole blocks. */
function* blocks(m: Matter, fine: number): Generator<void, THREE.Mesh> {
  const line = lines(fine, fine < 2 ? 56 : 84, 1500, fine < 2 ? 1.11 : 1.13);
  const n = line.length - 1;
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, -0.5, 0);
  // Nobody will see underneath.
  box.setIndex([...box.index!.array].filter((_, i) => i < 18 || i >= 24));
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = box.index;
  geometry.setAttribute('position', box.attributes.position);
  geometry.setAttribute('normal', box.attributes.normal);
  const at = new Float32Array(n * n * 4);
  const tall = new Float32Array(n * n * 2);
  const random = seeded(16);
  const step = fine * 0.25;
  for (let j = 0, i = 0; j < n; j++) {
    for (let k = 0; k < n; k++, i++) {
      const [w, d] = [line[k + 1] - line[k], line[j + 1] - line[j]];
      const [x, z] = [line[k] + w / 2, line[j] + d / 2];
      const rise = step * Math.max(1, Math.min(w, d) / fine);
      at.set([x, z, w, d], i * 4);
      tall.set([Math.round(heightAt(x, z) / rise) * rise, random()], i * 2);
    }
    yield;
  }
  geometry.setAttribute('aAt', new THREE.InstancedBufferAttribute(at, 4));
  geometry.setAttribute('aTall', new THREE.InstancedBufferAttribute(tall, 2));
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms: { ...m, uSide: { value: 0 } },
      vertexShader: /* glsl */ `
attribute vec4 aAt; attribute vec2 aTall;
varying vec3 vAt, vN; varying float vDice, vTop; varying vec2 vIn;
${JOLT}
void main() {
  vec3 p = vec3(aAt.x + position.x * aAt.z, aTall.x + joltAt(aAt.xy) + position.y * (6.0 + aAt.z * 1.5), aAt.y + position.z * aAt.w);
  vAt = p; vN = normal; vDice = aTall.y; vTop = position.y; vIn = (0.5 - abs(position.xz)) * aAt.zw;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`,
      fragmentShader: /* glsl */ `
varying vec3 vAt, vN; varying float vDice, vTop; varying vec2 vIn;
${SHADE}
${TURF}
${FRONT}
void main() {
  // Turf on top, earth down the sides.
  float depth = -vTop * 6.0;
  vec3 paint = vN.y > 0.5 ? turf(vAt, vDice) : mix(turf(vAt, vDice) * 0.8, vec3(0.2, 0.125, 0.07) * (0.8 + 0.4 * vDice), step(0.35, depth));
  // A worn edge round the top of each.
  float edge = min(vIn.x, vIn.y), wide = fwidth(edge);
  if (vN.y > 0.5) paint *= 1.0 + 0.55 * smoothstep(0.09 + wide, 0.05, edge) * (1.0 - smoothstep(0.05, 0.3, wide));
  gl_FragColor = vec4(fronted(shaded(paint, normalize(vN), vAt), vAt), 1.0);
}`,
    }),
  );
  mesh.frustumCulled = false;
  return mesh;
}

/** The same country in triangles, big ones or small. */
function* facets(m: Matter, fine: number, growth: number, loose: number, rough: number): Generator<void, THREE.Mesh> {
  const line = lines(fine, 84, 3200, growth);
  const n = line.length;
  const random = seeded(3);
  const position = new Float32Array(n * n * 3);
  for (let j = 0, i = 0; j < n; j++) {
    for (let k = 0; k < n; k++, i++) {
      const gap = (a: number) => Math.min(line[a] - (line[a - 1] ?? -9e9), (line[a + 1] ?? 9e9) - line[a]);
      const edge = !j || !k || j === n - 1 || k === n - 1;
      const x = line[k] + (edge ? 0 : (random() - 0.5) * loose * gap(k));
      const z = line[j] + (edge ? 0 : (random() - 0.5) * loose * gap(j));
      position.set([x, heightAt(x, z) + (random() - 0.5) * rough, z], i * 3);
    }
    yield;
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
  geometry.setIndex(index);
  yield;
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms: { ...m, uSide: { value: 0 } },
      vertexShader: /* glsl */ `
varying vec3 vAt, vN;
flat varying float vDice;
${JOLT}
void main() {
  vec3 p = position; p.y += joltAt(p.xz);
  vAt = p; vN = normal; vDice = fract(sin(dot(floor(position.xz * 3.0), vec2(12.98, 78.23))) * 43758.5);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`,
      fragmentShader: /* glsl */ `
varying vec3 vAt, vN;
flat varying float vDice;
${SHADE}
${TURF}
${FRONT}
void main() { gl_FragColor = vec4(fronted(shaded(turf(vAt, mix(0.5, vDice, uFlat)), faceOf(vAt, vN), vAt), vAt), 1.0); }`,
    }),
  );
  mesh.frustumCulled = false;
  return mesh;
}

/** A dome of flat bands that multiply until they are a sky. */
function sky(m: Matter, bands: { value: number }): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(3400, 48, 24),
    new THREE.ShaderMaterial({
      uniforms: { ...m, uBands: bands },
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: /* glsl */ `varying vec3 vDir; void main() { vDir = position; gl_Position = (projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0)).xyww; }`,
      fragmentShader: /* glsl */ `
varying vec3 vDir; uniform vec3 uAir; uniform float uBands;
void main() {
  float up = sqrt(max(0.0, normalize(vDir).y));
  if (uBands < 1.5) up = 0.62;
  else if (uBands < 60.0) up = (floor(up * uBands) + 0.5) / uBands;
  vec3 c = mix(uAir, vec3(0.055, 0.26, 0.82), smoothstep(0.0, 0.62, up));
  gl_FragColor = vec4(mix(c, vec3(0.012, 0.075, 0.42), smoothstep(0.5, 1.0, up)), 1.0);
}`,
    }),
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = -20;
  return mesh;
}

function clouds(m: Matter, snap: { value: number }): THREE.Mesh {
  const random = seeded(9);
  const puffs: THREE.BufferGeometry[] = [];
  const banks = [
    [-420, 150, -760, 1.2],
    [-130, 215, -900, 1.5],
    [240, 165, -820, 1.35],
    [560, 230, -780, 1.6],
    [30, 120, -1250, 1.1],
    [-760, 210, -520, 1.5],
    [820, 140, -480, 1.2],
    [-300, 330, -560, 1.0],
    [380, 350, -520, 0.9],
    // Down the hill, and off to the left of it.
    [-260, 190, 860, 1.3],
    [170, 270, 940, 1.5],
    [520, 160, 760, 1.1],
    [-620, 280, 600, 1.2],
    [-900, 170, 60, 1.4],
    [-860, 290, 330, 1.1],
  ];
  for (const [x, y, z, size] of banks)
    for (let i = 0; i < 9; i++) {
      const off = (i / 8 - 0.5) * 2;
      const r = size * (22 + 30 * random()) * (1 - 0.55 * off * off);
      puffs.push(new THREE.IcosahedronGeometry(r, 4).scale(1.25, 0.8, 0.9).translate(x + off * 105 * size, y + r * 0.45 + 10 * random(), z + (random() - 0.5) * 50));
    }
  const geometry = mergeGeometries(puffs);
  for (const puff of puffs) puff.dispose();
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms: { ...m, uSnap: snap },
      vertexShader: /* glsl */ `
varying vec3 vAt, vN; uniform float uSnap;
void main() {
  vec3 p = uSnap > 0.0 ? (floor(position / uSnap) + 0.5) * uSnap : position;
  vAt = p; vN = normal;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`,
      fragmentShader: /* glsl */ `
varying vec3 vAt, vN;
${SHADE}
void main() {
  vec3 n = faceOf(vAt, vN);
  vec3 c = mix(vec3(0.95), vec3(0.42, 0.58, 0.86) + vec3(0.66, 0.5, 0.26) * smoothstep(-0.5, 0.7, n.y + 0.35 * dot(n, uSun)), uShaded);
  gl_FragColor = vec4(c, 1.0);
}`,
    }),
  );
  mesh.frustumCulled = false;
  return mesh;
}

export type Made = 'none' | 'blocks' | 'smallBlocks' | 'facets' | 'smallFacets' | 'form' | 'lawn';
export type Land = {
  group: THREE.Group;
  /** What the ground is made of: 'lawn' takes the real sun and its shadows, 'none' leaves it out. `was` is what it still is beyond the front. No `bands` leaves out the sky and clouds. */
  show(made: Made, bands: number, cloud: number, was?: Made): void;
};
export async function buildLand(m: Matter): Promise<Land> {
  const group = new THREE.Group();
  const bands = { value: 1 };
  const snap = { value: 0 };
  const form = await inTurns(facets(m, 1.7, 1.06, 0, 0));
  const lawn = new THREE.Mesh(form.geometry, new THREE.MeshLambertMaterial({ color: new THREE.Color(0.12, 0.36, 0.025) }));
  lawn.receiveShadow = true;
  lawn.frustumCulled = false;
  const kinds = {
    blocks: await inTurns(blocks(m, 3.2)),
    smallBlocks: await inTurns(blocks(m, 1.6)),
    facets: await inTurns(facets(m, 6.5, 1.17, 0.66, 0.75)),
    smallFacets: await inTurns(facets(m, 2.8, 1.1, 0.6, 0.26)),
    form,
    lawn,
  };
  const heaven = [sky(m, bands), clouds(m, snap)];
  group.add(...Object.values(kinds), ...heaven);
  return {
    group,
    show(made, many, cloud, was) {
      for (const [kind, mesh] of Object.entries(kinds)) {
        mesh.visible = kind === made || kind === was;
        // The old ground is mostly behind the new and the crowd. Drawn first, it triples the frame in the side shot.
        mesh.renderOrder = kind === was ? 1 : 0;
        if (mesh.material instanceof THREE.ShaderMaterial) mesh.material.uniforms.uSide.value = !was ? 0 : kind === made ? 1 : -1;
      }
      for (const mesh of heaven) mesh.visible = many > 0;
      heaven[1].visible = many > 0 && cloud >= 0;
      bands.value = many;
      snap.value = Math.max(0, cloud);
    },
  };
}
