import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { breathe } from '../../concert/turns';
import { type Cue, ramp, timeOfBar } from '../score';
import { clamp01, painted } from '../stage/kit';
import { AIR_GLSL, type AirUniforms } from './air';
import { seeded } from './survey';
import { passing } from './voyage';

/** What the raft passes on its way, in the colony's own metres. */

const [RED_AT, BLUE_AT] = [passing(11.4), passing(12.25)];
/** The two halves of the slalom, each as tall as a tower. */
const TOWERS = [
  { x: RED_AT.x - 66, z: RED_AT.z - 12, color: '#e31b06', word: 'HOPE' },
  { x: BLUE_AT.x + 59, z: BLUE_AT.z - 10, color: '#0f62c4', word: 'CALM' },
] as const;
const TOWER = { radius: 19, tall: 142 } as const;

/** Where the river leaves the valley floor for the land overhead. */
export const FALLS = { x: 0, z: 205, half: [25, 5] } as const;
const OVERHEAD = 520;

const SOLID_VERTEX = /* glsl */ `
  attribute vec2 wrap;
  varying vec3 vWorld, vN;
  varying vec2 vWrap;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = position;
    vN = normal;
    vWrap = wrap;
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;

/** A gelatin capsule people live in: glossy, a seam round its middle, and round windows up its sides. */
function buildTower(u: AirUniforms, it: (typeof TOWERS)[number]) {
  const { radius, tall } = TOWER;
  const seam = tall * 0.5;
  const points: THREE.Vector2[] = [];
  for (let i = 0; i <= 16; i++) points.push(new THREE.Vector2(radius * 0.965 * Math.sin((i / 16) * (Math.PI / 2)), radius * (1 - Math.cos((i / 16) * (Math.PI / 2)))));
  points.push(new THREE.Vector2(radius * 0.965, seam - 0.01), new THREE.Vector2(radius * 0.985, seam), new THREE.Vector2(radius, seam + 0.6));
  for (let i = 0; i <= 20; i++) points.push(new THREE.Vector2(Math.max(0.001, radius * Math.cos((i / 20) * (Math.PI / 2))), tall - radius + radius * Math.sin((i / 20) * (Math.PI / 2))));
  const geometry = new THREE.LatheGeometry(points, 96);
  const at = geometry.getAttribute('position');
  const wrap = new Float32Array(at.count * 2);
  for (let i = 0; i < at.count; i++) wrap.set([geometry.getAttribute('uv').getX(i), at.getY(i)], i * 2);
  geometry.setAttribute('wrap', new THREE.BufferAttribute(wrap, 2));
  // Sunk a little, so it stands in the field and not on it.
  geometry.translate(it.x, -7, it.z);
  const word = painted(1024, 320, (c) => {
    c.fillStyle = '#000';
    c.fillRect(0, 0, 1024, 320);
    c.fillStyle = '#fff';
    c.font = '900 250px "Helvetica Neue", Arial, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(it.word, 512, 172);
  });
  return new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms: { ...u, word: { value: word }, shell: { value: new THREE.Color(it.color) }, middle: { value: new THREE.Vector2(it.x, it.z) }, side: { value: Math.sign(it.x) } },
      vertexShader: SOLID_VERTEX,
      fragmentShader: /* glsl */ `
        uniform sampler2D word;
        uniform vec3 shell;
        uniform vec2 middle;
        uniform float side;
        varying vec3 vWorld, vN;
        varying vec2 vWrap;
        ${AIR_GLSL}
        void main() {
          vec3 n = normalize(vN);
          vec3 dir = normalize(vWorld - landEye);
          float h = vWrap.y, upper = step(${seam.toFixed(1)}, h);
          float around = vWrap.x * ${(Math.PI * 2 * radius).toFixed(2)};
          vec3 c = mix(vec3(0.93, 0.6, 0.2), shell, upper);
          // The far wall shows through the gelatin, brightest where the sun is behind it.
          float through = pow(max(dot(dir, keyDir), 0.0), 3.0) * 0.5 + 0.5;
          vec3 body = c * max(lit(n, vWorld, 1.0), vec3(0.5)) + c * through * blazeColor * 0.4;
          // Windows, a floor every four metres, where nobody has written anything.
          vec2 cell = vec2(around / 4.262, h / 4.4);
          vec2 id = floor(cell), q = (fract(cell) - 0.5) * vec2(4.262, 4.4);
          float own = fract(sin(dot(id, vec2(12.98, 78.23))) * 43758.5);
          float straight = step(${(radius + 2).toFixed(1)}, h) * step(h, ${(tall - radius).toFixed(1)}) * step(3.0, abs(h - ${seam.toFixed(1)}));
          // The word is on the side they pass.
          float facing = atan(n.z, -n.x * side) / 1.15;
          vec2 at = vec2(facing * side * 0.5 + 0.5, (h - ${(seam + 19).toFixed(1)}) / 14.0);
          bool there = abs(facing) < 1.0 && at.y > 0.0 && at.y < 1.0 && -n.x * side > 0.0;
          float ink = there ? texture2D(word, vec2(at.x, at.y)).r : 0.0;
          float room = there ? 0.0 : straight;
          float d = length(q) - 0.92;
          float aa = fwidth(d) + 0.01;
          float frame = (1.0 - smoothstep(-aa, aa, d - 0.2)) * room, glass = (1.0 - smoothstep(-aa, aa, d)) * room;
          body = mix(body, mix(vec3(0.95, 0.7, 0.36), c, 0.25) * lit(n, vWorld, 1.0) * 1.1, frame);
          vec3 inside = mix(vec3(0.1, 0.13, 0.2), vec3(1.5, 0.82, 0.3), step(0.42, own)) * (0.75 + 0.35 * q.y);
          // Somebody at some of them, waving.
          float arm = 0.3 * sin(clock * 6.0 + own * 30.0);
          float who = min(length(q - vec2(0.1, -0.25)) - 0.3, max(abs(q.x - 0.1) - 0.36, q.y + 0.55));
          who = min(who, length(vec2(q.x - 0.45 - arm * max(q.y + 0.2, 0.0), max(abs(q.y - 0.05) - 0.4, 0.0))) - 0.07);
          inside = mix(inside, vec3(0.2, 0.07, 0.05), (1.0 - smoothstep(-aa, aa, who)) * step(0.7, own));
          body = mix(body, inside, glass);
          body = mix(body, vec3(1.0, 0.8, 0.46) * max(lit(n, vWorld, 1.0), vec3(0.72)), ink * 0.94);
          float ring = exp(-pow((h - ${(seam + 0.5).toFixed(1)}) * 1.6, 2.0));
          body = mix(body, c * 1.9 * lit(n, vWorld, 1.0), ring * 0.6);
          // Gloss: the whole valley bent round it, and the window it is lit through as one long highlight.
          vec3 r = reflect(dir, n);
          float edge = pow(1.0 - max(dot(n, -dir), 0.0), 4.0);
          vec3 sky = mix(airColor(r), paneColor, smoothstep(0.2, 0.7, abs(r.x)) * 0.7);
          body = mix(body, sky, clamp(0.05 + 0.6 * edge, 0.0, 1.0));
          body += keyColor * (pow(max(dot(r, keyDir), 0.0), 180.0) * 1.6 + pow(max(dot(r, keyDir), 0.0), 14.0) * 0.12);
          gl_FragColor = vec4(throughAir(body, vWorld), 1.0);
        }`,
    }),
  );
}

/** The river that goes up: a curtain of water round an oval, its spray, and the pool it leaves. */
function buildFalls(u: AirUniforms) {
  const group = new THREE.Group();
  const { x, z, half } = FALLS;
  const [round, high] = [72, 90];
  const spots: number[] = [];
  const index: number[] = [];
  for (let k = 0; k <= high; k++) for (let i = 0; i <= round; i++) spots.push(i / round, k / high, 0);
  for (let k = 0; k < high; k++)
    for (let i = 0; i < round; i++) {
      const a = k * (round + 1) + i;
      index.push(a, a + 1, a + round + 1, a + 1, a + round + 2, a + round + 1);
    }
  const tube = new THREE.BufferGeometry();
  tube.setAttribute('position', new THREE.Float32BufferAttribute(spots, 3));
  tube.setIndex(index);
  const uniforms = { ...u, open: { value: 0 }, hole: { value: new THREE.Vector3() } };
  const RISING = /* glsl */ `
    const vec3 foot = vec3(${x.toFixed(1)}, 0.0, ${z.toFixed(1)});
    vec3 column(float around, float y) {
      // Narrow in the middle of its climb and spread at both ends, with a slow twist.
      float ends = pow(abs(y / ${(OVERHEAD / 2).toFixed(1)} - 1.0), 5.0);
      vec2 r = vec2(${half[0].toFixed(1)}, ${half[1].toFixed(1)}) * (0.82 + 1.5 * ends);
      float turn = 0.22 * sin(y * 0.011 - clock * 0.22);
      vec2 p = vec2(cos(around) * r.x, sin(around) * r.y);
      p = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * p;
      return foot + vec3(p.x + 4.0 * sin(y * 0.017 - clock * 0.5), y, p.y);
    }`;
  const curtain = new THREE.Mesh(
    tube,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        varying vec3 vWorld;
        varying vec2 vAt;
        ${AIR_GLSL}
        ${RISING}
        void main() {
          float y = position.y * position.y * (3.0 - 2.0 * position.y) * ${OVERHEAD.toFixed(1)};
          float around = position.x * 6.2832;
          vWorld = column(around, y);
          vWorld.xz += (textureLod(noiseMap, vec2(position.x * 3.0, y * 0.012 - clock * 0.5), 0.0).rg - 0.5) * 3.0;
          vAt = vec2(position.x * 118.0, y);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(vWorld, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 hole;
        uniform float open;
        varying vec3 vWorld;
        varying vec2 vAt;
        ${AIR_GLSL}
        void main() {
          // Long strands, two speeds, all of them going up.
          float slow = texture2D(noiseMap, vec2(vAt.x * 0.021, vAt.y * 0.0042 - clock * 0.17)).r;
          float fast = texture2D(noiseMap, vec2(vAt.x * 0.083, vAt.y * 0.011 - clock * 0.52)).g;
          float fine = texture2D(noiseMap, vec2(vAt.x * 0.31, vAt.y * 0.03 - clock * 1.1)).a;
          float strand = slow * 0.5 + fast * 0.36 + fine * 0.2;
          float foam = smoothstep(0.55, 0.72, strand);
          float ends = pow(abs(vAt.y / ${(OVERHEAD / 2).toFixed(1)} - 1.0), 8.0);
          float far = smoothstep(60.0, 190.0, distance(vWorld, landEye));
          float a = mix(mix(0.3, 0.74, far), 0.95, foam) * smoothstep(0.26, 0.44, strand + 0.1) * (1.0 - 0.55 * ends);
          // The raft tears a way through.
          vec2 q = (vWorld.xy - hole.xy) / vec2(17.0, 9.0);
          float torn = length(q) + (fine - 0.5) * 0.5;
          a *= mix(1.0, smoothstep(0.75, 1.25, torn), open);
          float rim = open * exp(-pow((torn - 1.15) * 5.0, 2.0));
          a = clamp(a + rim * 0.5, 0.0, 1.0) * smoothstep(1.5, 9.0, distance(vWorld, landEye));
          if (a < 0.01) discard;
          vec3 dir = normalize(vWorld - landEye);
          // From far off only the broadest strands are left, so they carry the climb.
          float broad = texture2D(noiseMap, vec2(vAt.x * 0.013, vAt.y * 0.0016 - clock * 0.075)).b;
          foam = max(foam, far * smoothstep(0.5, 0.66, broad * 0.75 + slow * 0.3) * 0.75);
          vec3 water = mix(vec3(0.13, 0.46, 0.55), vec3(0.1, 0.62, 0.78), far) * (shadeColor * 0.8 + axisColor * 0.5 + keyColor * 0.4);
          vec3 c = mix(water, vec3(0.86, 0.88, 0.84) * (shadeColor * 0.9 + axisColor * 0.4 + keyColor * 0.55), clamp(foam + rim, 0.0, 1.0));
          // Lit from behind by the far cap: gold in every thin place.
          c += blazeColor * pow(max(-dir.z, 0.0), 8.0) * (0.12 + 0.4 * fine * foam);
          // It is meant to be seen from the far end, so the haze only gets half of it.
          gl_FragColor = vec4(mix(c, throughAir(c, vWorld), 0.5), a);
        }`,
    }),
  );
  curtain.renderOrder = 6;
  const random = seeded(2024);
  const drops = new THREE.InstancedBufferGeometry();
  drops.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  drops.setIndex([0, 1, 2, 0, 2, 3]);
  const COUNT = 1100;
  drops.setAttribute('seed', new THREE.InstancedBufferAttribute(new Float32Array(Array.from({ length: COUNT * 4 }, random)), 4));
  drops.instanceCount = COUNT;
  const spray = new THREE.Mesh(
    drops,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute vec4 seed;
        varying vec2 vUv;
        varying vec3 vWorld;
        ${AIR_GLSL}
        ${RISING}
        void main() {
          vUv = position.xy;
          float y = mod(seed.y * 190.0 + clock * (16.0 + 14.0 * seed.z), 190.0);
          vec3 at = column(seed.x * 6.2832, y);
          at.xz += (at.xz - foot.xz) * (0.06 + 0.5 * seed.w * seed.w) + vec2(0.0, (seed.w - 0.5) * 9.0);
          vec3 look = normalize(at - landEye);
          vec3 side = normalize(vec3(look.z, 0.0, -look.x));
          float r = (0.07 + 0.2 * seed.z * seed.z) * smoothstep(190.0, 150.0, y);
          vWorld = at + side * position.x * r + vec3(0.0, 1.0, 0.0) * position.y * r * 2.4;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(vWorld, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        varying vec3 vWorld;
        ${AIR_GLSL}
        void main() {
          float d = dot(vUv, vUv);
          if (d > 1.0) discard;
          vec3 c = vec3(0.7, 0.82, 0.82) * (shadeColor * 0.7 + keyColor * 0.5) + blazeColor * 0.25 * d;
          gl_FragColor = vec4(throughAir(c, vWorld), 0.75 * (1.0 - d * d));
        }`,
    }),
  );
  spray.frustumCulled = curtain.frustumCulled = false;
  spray.renderOrder = 7;
  group.add(curtain, spray);
  for (const y of [0.35, OVERHEAD - 0.35]) {
    const pool = new THREE.Mesh(
      new THREE.CircleGeometry(1, 72)
        .rotateX(-Math.PI / 2)
        .scale(half[0] * 2.1, 1, 30)
        .translate(x, y, z),
      new THREE.ShaderMaterial({
        uniforms,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        vertexShader: 'varying vec3 vWorld; void main() { vWorld = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: /* glsl */ `
          varying vec3 vWorld;
          ${AIR_GLSL}
          void main() {
            vec2 p = (vWorld.xz - vec2(${x.toFixed(1)}, ${z.toFixed(1)})) / vec2(${(half[0] * 2.1).toFixed(1)}, 30.0);
            float d = length(p);
            float ragged = texture2D(noiseMap, vWorld.xz * 0.02).r;
            // Rings run inwards: it is being drunk.
            float ring = texture2D(noiseMap, vec2(atan(p.y, p.x) * 1.3, d * 1.4 + clock * 0.16)).g;
            float foam = smoothstep(0.5, 0.68, ring + 0.35 * exp(-pow((d - 0.42) * 7.0, 2.0)));
            float a = smoothstep(1.0, 0.86, d + (ragged - 0.5) * 0.35);
            vec3 dir = normalize(vWorld - landEye);
            vec3 c = mix(vec3(0.1, 0.4, 0.5), vec3(0.85, 0.88, 0.84), foam * 0.8) * (shadeColor * 0.8 + axisColor * 0.4 + keyColor * 0.45);
            c = mix(c, airColor(reflect(dir, vec3(0.0, 1.0, 0.0))), 0.25);
            gl_FragColor = vec4(throughAir(c, vWorld), a);
          }`,
      }),
    );
    pool.renderOrder = 2;
    group.add(pool);
  }
  return { group, uniforms };
}

const WHALE = 40;
/** Half its girth at each point from nose to tail. */
const girth = (s: number) => 5.4 * (1 - 0.86 * ramp(s, 0.36, 0.97)) * (0.72 + 0.28 * ramp(s, 0, 0.22));

/** A whale made of cloud: every part is a smooth body with heaps of cumulus standing out of it. */
async function whaleShape() {
  const random = seeded(77);
  const heap = async (smooth: THREE.BufferGeometry, lumps: number, size: (p: THREE.Vector3) => number) => {
    for (const name of Object.keys(smooth.attributes)) if (name !== 'position') smooth.deleteAttribute(name);
    await breathe();
    const made = mergeVertices(smooth, 1e-3);
    await breathe();
    made.computeVertexNormals();
    const [at, normal] = [made.getAttribute('position'), made.getAttribute('normal')];
    const [p, n, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    const heaps = Array.from({ length: lumps }, () => {
      const i = Math.floor(random() * at.count);
      c.fromBufferAttribute(at, i);
      return { x: c.x, y: c.y, z: c.z, r: size(c) * (0.6 + 0.8 * random()) };
    });
    const spots: number[] = [];
    const lump = new Float32Array(at.count);
    for (let i = 0; i < at.count; i++) {
      if (i % 512 === 0) await breathe();
      p.fromBufferAttribute(at, i);
      n.fromBufferAttribute(normal, i);
      let out = 0;
      let rise = 0;
      for (const h of heaps) {
        const d = (p.x - h.x) ** 2 + (p.y - h.y) ** 2 + (p.z - h.z) ** 2;
        if (d >= h.r * h.r) continue;
        const up = Math.sqrt(h.r * h.r - d);
        if (up * 0.62 > out) out = up * 0.62;
        rise = Math.max(rise, up / h.r);
      }
      spots.push(p.x + n.x * out, p.y + n.y * out, p.z + n.z * out);
      lump[i] = rise;
    }
    made.setAttribute('position', new THREE.Float32BufferAttribute(spots, 3));
    made.setAttribute('lump', new THREE.BufferAttribute(lump, 1));
    made.computeVertexNormals();
    return made;
  };
  await breathe();
  const body = new THREE.SphereGeometry(1, 150, 110).rotateX(Math.PI / 2);
  const at = body.getAttribute('position');
  for (let i = 0; i < at.count; i++) {
    const z = at.getZ(i);
    const s = (1 - Math.cos(Math.acos(THREE.MathUtils.clamp(-z, -1, 1)))) / 2;
    const round = Math.hypot(at.getX(i), at.getY(i)) || 1;
    const r = girth(s) * Math.sqrt(1 - z * z) ** 0.62;
    const y = (at.getY(i) / round) * r;
    // Broad and flat under the chin, a hump over the shoulders.
    at.setXYZ(i, (at.getX(i) / round) * r * 1.08, (y > 0 ? y * (0.78 + 0.16 * Math.exp(-(((s - 0.3) / 0.16) ** 2))) : y * 0.9) + 1.4 * ramp(s, 0.5, 1), (s - 0.42) * WHALE);
  }
  const blade = (x: number, y: number, z: number, long: number, wide: number, sweep: number, droop: number) => {
    const fin = new THREE.SphereGeometry(1, 40, 24);
    const f = fin.getAttribute('position');
    for (let i = 0; i < f.count; i++) {
      const k = (f.getX(i) * Math.sign(x || 1) + 1) / 2;
      const taper = 1 - 0.55 * k;
      f.setXYZ(i, x + Math.sign(x || 1) * k * long, y + f.getY(i) * 0.5 * taper - droop * k * k * long, z + f.getZ(i) * wide * taper + sweep * k * long);
    }
    return fin;
  };
  const parts = [await heap(body, 420, (p) => (p.y < -1.2 ? 0.5 : p.z < -13 ? 1 : 1.7) * (1 - 0.6 * ramp(p.z, 8, 22)))];
  for (const s of [-1, 1]) parts.push(await heap(blade(s * 4, -2.4, -6, 11, 2.1, 0.55, 0.16), 60, () => 0.75));
  for (const s of [-1, 1]) parts.push(await heap(blade(s * 0.3, 1.6, 21.6, 7.2, 2.4, 0.5, -0.05), 50, () => 0.7));
  await breathe();
  const merged = mergeGeometries(parts);
  for (const part of [...parts, body]) part.dispose();
  return merged;
}

/** Where it swims, by the bar: metres right of the raft, above its deck and ahead of it. It comes over their heads from behind. */
const SWIM = [
  [10.7, 10, 40, -120],
  [11.2, 7, 27, -74],
  [11.6, 4, 16, -36],
  [11.95, 1.5, 10.6, -6],
  [12.3, 0, 10.2, 21],
  [12.6, 0, 17, 40],
].map(([bar, right, up, ahead]) => {
  const at = passing(bar);
  return { time: timeOfBar(bar), at: new THREE.Vector3(at.x + right, at.y + up, at.z - ahead) };
});
/** Then up beside the river. */
SWIM.push(
  { time: timeOfBar(12.95), at: new THREE.Vector3(0, 118, FALLS.z + 9) },
  { time: timeOfBar(13.5), at: new THREE.Vector3(8, 165, FALLS.z - 12) },
  { time: timeOfBar(14.5), at: new THREE.Vector3(26, 236, FALLS.z - 46) },
  { time: timeOfBar(16.5), at: new THREE.Vector3(60, 292, FALLS.z - 170) },
);
const [ahead, across, over, tangent] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), [new THREE.Vector3(), new THREE.Vector3()] as const];
function swim(time: number, out: THREE.Vector3): THREE.Vector3 {
  const last = SWIM.length - 2;
  let i = 0;
  while (i < last && time > SWIM[i + 1].time) i++;
  const [a, b] = [SWIM[i], SWIM[i + 1]];
  const span = b.time - a.time;
  const slope = (n: number, into: THREE.Vector3) => {
    const [p, q] = [SWIM[Math.max(0, n - 1)], SWIM[Math.min(SWIM.length - 1, n + 1)]];
    return into.subVectors(q.at, p.at).multiplyScalar(span / (q.time - p.time));
  };
  const k = (time - a.time) / span;
  const [m0, m1] = [slope(i, tangent[0]), slope(i + 1, tangent[1])];
  const [k2, k3] = [k * k, k * k * k];
  return out
    .copy(a.at)
    .multiplyScalar(2 * k3 - 3 * k2 + 1)
    .addScaledVector(m0, k3 - 2 * k2 + k)
    .addScaledVector(b.at, 3 * k2 - 2 * k3)
    .addScaledVector(m1, k3 - k2);
}
const [here, next] = [new THREE.Vector3(), new THREE.Vector3()];
/** The whale in the colony's metres, nose along its own −z. */
export function whaleAt(time: number, out: THREE.Matrix4): THREE.Matrix4 {
  swim(time, here);
  swim(time + 0.08, next);
  ahead.subVectors(next, here).normalize();
  // It climbs until it is upright, so its back is told by its flippers and not by the sky.
  across.set(1, 0, 0).addScaledVector(ahead, -ahead.x).normalize();
  over.crossVectors(across, ahead);
  return out.makeBasis(across, over, ahead.negate()).setPosition(here);
}
export const WHALE_SHOWS = { from: timeOfBar(10.75), to: timeOfBar(16.4) } as const;
/** The eye on one side of it, in the whale's own metres. Its left is −1. */
export const whaleEye = (side: number, out: THREE.Vector3) => out.set(side * 4.2, -1.1, -10.2);
/** Half the whale's width, its length, and how far its belly hangs under its middle. */
export const WHALE_SIZE = { half: 5.8, long: WHALE, belly: 5.1 } as const;

async function buildWhale(u: AirUniforms) {
  const uniforms = { ...u, touched: { value: new THREE.Vector4(0, 0, 0, 9) }, pose: { value: new THREE.Matrix4() }, gaze: { value: 0 } };
  const mesh = new THREE.Mesh(
    await whaleShape(),
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: /* glsl */ `
        attribute float lump;
        uniform mat4 pose;
        uniform vec4 touched;
        varying vec3 vWorld, vN, vOwn;
        varying float vLump;
        ${AIR_GLSL}
        void main() {
          vec3 p = position;
          float s = clamp(p.z / ${WHALE.toFixed(1)} + 0.42, 0.0, 1.0);
          float swing = sin(s * 3.4 - clock * 2.35);
          p.y += swing * (0.25 + 2.6 * s * s);
          // Flippers row against the tail.
          p.y += sin(clock * 2.35 + 0.6) * 0.11 * max(abs(p.x) - 5.0, 0.0) * smoothstep(3.0, 0.0, abs(p.z + 4.0) - 5.0);
          // It breathes, and gives where a hand has been.
          p += normal * 0.16 * (textureLod(noiseMap, p.xz * 0.03 + clock * 0.05, 0.0).r - 0.5) * 3.0;
          float away = distance(p, touched.xyz);
          p -= normal * 1.3 * exp(-away * away * 0.3) * exp(-touched.w * 1.8) * smoothstep(0.0, 0.12, touched.w);
          vOwn = p;
          vLump = lump;
          vN = mat3(pose) * normal;
          vWorld = (pose * vec4(p, 1.0)).xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(vWorld, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec4 touched;
        uniform float gaze;
        varying vec3 vWorld, vN, vOwn;
        varying float vLump;
        ${AIR_GLSL}
        void main() {
          vec3 n = normalize(vN);
          vec3 dir = normalize(vWorld - landEye);
          float wisp = texture2D(noiseMap, vOwn.zy * 0.09 + clock * 0.02).r * 0.6 + texture2D(noiseMap, vOwn.xz * 0.21 - clock * 0.03).g * 0.4;
          float facing = max(dot(n, -dir), 0.0);
          // Its outline comes apart like a cloud's.
          if (facing < 0.42 * wisp) discard;
          float belly = smoothstep(-0.6, -2.4, vOwn.y) * smoothstep(9.0, -2.0, vOwn.z);
          float sun = smoothstep(-0.35, 0.8, dot(n, keyDir));
          float deep = mix(0.62, 1.0, smoothstep(0.05, 0.75, vLump));
          vec3 c = vec3(0.97, 0.88, 0.8) * (shadeColor * 1.25 * deep + axisColor * 0.45 + (keyColor * 0.66 + axisColor * 0.3) * sun * deep);
          // Pleats run back from the chin, warm with light off the fields.
          float pleat = smoothstep(0.25, 0.5, abs(fract(vOwn.x * 0.62) - 0.5) * 2.0 * 0.62);
          c = mix(c, vec3(1.0, 0.74, 0.5) * (shadeColor * 1.1 + axisColor * 0.55) * (0.62 + 0.5 * pleat), belly * 0.85);
          // The far cap shines through its thin places.
          c += blazeColor * pow(1.0 - facing, 2.5) * pow(max(-dir.z, 0.0), 3.0) * 0.5;
          // A kind eye on each side, low behind the corner of the mouth.
          vec2 e = vec2(vOwn.z + 10.2, vOwn.y + 1.25);
          float side = step(3.2, abs(vOwn.x));
          float lid = 0.5 * (0.12 + 0.88 * smoothstep(0.02, 0.06, abs(fract(clock * 0.21) - 0.5)));
          float eye = (1.0 - smoothstep(0.9, 1.0, length(e / vec2(0.62, lid)))) * side;
          float lash = (1.0 - smoothstep(0.0, 0.12, abs(length((e - vec2(0.0, 0.1)) / vec2(1.05, 0.95)) - 1.0))) * side * step(-0.15, e.y);
          float smile = (1.0 - smoothstep(0.08, 0.2, abs(e.y + 0.75 + 0.05 * (e.x + 5.0) * (e.x + 5.0) - 1.0))) * step(e.x, -0.7) * step(-8.0, e.x) * step(1.6, abs(vOwn.x));
          c = mix(c, vec3(0.32, 0.17, 0.2), max(lash * 0.7, smile * 0.6));
          c = mix(c, vec3(0.05, 0.03, 0.06), eye);
          c += vec3(1.3, 1.1, 0.8) * (1.0 - smoothstep(0.1, 0.17, length(e - vec2(-0.16 + 0.1 * gaze, 0.17)))) * eye;
          float away = distance(vOwn, touched.xyz);
          float wave = exp(-pow((away - touched.w * 9.0) * 0.8, 2.0)) * exp(-touched.w * 1.1);
          c += vec3(1.5, 0.78, 0.22) * wave;
          gl_FragColor = vec4(throughAir(c, vWorld), 1.0);
        }`,
    }),
  );
  mesh.frustumCulled = false;
  return { mesh, uniforms };
}

/** Everything the raft meets on its way across. The group stands in the colony. */
export async function buildWonders(u: AirUniforms) {
  const group = new THREE.Group();
  const falls = buildFalls(u);
  const whale = await buildWhale(u);
  group.add(...TOWERS.map((it) => buildTower(u, it)), falls.group, whale.mesh);
  return {
    group,
    /** `raft` is where the deck is, and `patted` the last touch: where on the whale, in its own metres, and when. */
    update({ time }: Cue, raft: THREE.Vector3, patted?: { toward: THREE.Vector3; time: number }) {
      const { uniforms } = falls;
      uniforms.open.value = clamp01(1 - (Math.abs(raft.z - FALLS.z) - 26) / 24);
      uniforms.hole.value.copy(raft);
      whale.mesh.visible = time > WHALE_SHOWS.from && time < WHALE_SHOWS.to;
      whaleAt(time, whale.uniforms.pose.value);
      if (patted) whale.uniforms.touched.value.set(patted.toward.x, patted.toward.y, patted.toward.z, time - patted.time);
      else whale.uniforms.touched.value.w = 9;
    },
  };
}
