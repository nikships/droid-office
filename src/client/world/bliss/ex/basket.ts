import * as THREE from 'three';
import { drawDrafts, PAGES, STOCK } from './drafts';
import { breathe } from '../../concert/turns';

/** A wire waste basket, in metres of its own: whoever uses it puts it where it belongs, at its size. */
const BASKET = { rim: 11, floor: -30, radius: 27, base: 20 } as const;

const dice = (seed: number) => {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
};

/** Straight ramps up and down, so everything bent by it is flat between hard folds. */
const pleat = (x: number) => 4 * Math.abs(x - Math.floor(x) - 0.5) - 1;

function pleats(random: () => number, count: number) {
  return Array.from({ length: count }, (_, i) => {
    const z = random() * 2 - 1;
    const a = random() * Math.PI * 2;
    const r = Math.sqrt(1 - z * z);
    const often = 0.42 + 0.17 * i;
    return { n: new THREE.Vector3(r * Math.cos(a), z, r * Math.sin(a)), often, phase: random(), deep: 0.15 / (0.6 + often) };
  });
}

/** Creased paper: `crease` is 0 in the valleys and 1 on the ridges, `shift` lets each copy show another part of the page. */
function finish(geometry: THREE.BufferGeometry, crease: Float32Array, uv: Float32Array, shift: number) {
  let [low, high] = [Infinity, -Infinity];
  for (const c of crease) [low, high] = [Math.min(low, c), Math.max(high, c)];
  geometry.setAttribute(
    'crease',
    new THREE.BufferAttribute(
      crease.map((c) => (c - low) / (high - low)),
      1,
    ),
  );
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.setAttribute('shift', new THREE.BufferAttribute(new Float32Array(crease.length).fill(shift), 1));
  geometry.computeVertexNormals();
  return geometry;
}

/** A page screwed up into a ball. The print runs a different way on every side of it. */
function ball(seed: number, detail: number) {
  const random = dice(seed);
  const folds = pleats(random, 11);
  const sides = Array.from({ length: 6 }, () => ({ turn: random() * 6.28, u: random(), v: random() }));
  const geometry = new THREE.IcosahedronGeometry(1, detail);
  const at = geometry.attributes.position;
  const crease = new Float32Array(at.count);
  const uv = new Float32Array(at.count * 2);
  const p = new THREE.Vector3();
  const q = new THREE.Vector3();
  const middle = new THREE.Vector3();
  for (let i = 0; i < at.count; i += 3) {
    middle.set(0, 0, 0);
    for (let k = 0; k < 3; k++) middle.add(p.fromBufferAttribute(at, i + k));
    const size = [Math.abs(middle.x), Math.abs(middle.y), Math.abs(middle.z)];
    const axis = size.indexOf(Math.max(...size));
    const side = sides[axis * 2 + Number(middle.getComponent(axis) > 0)];
    const [c, s] = [Math.cos(side.turn), Math.sin(side.turn)];
    for (let k = i; k < i + 3; k++) {
      p.fromBufferAttribute(at, k);
      const [x, y] = [p.getComponent((axis + 1) % 3), p.getComponent((axis + 2) % 3)];
      uv.set([side.u + 0.3 * (c * x - s * y), side.v + 0.3 * (s * x + c * y)], k * 2);
      let out = 0;
      q.copy(p);
      for (const [j, { n, often, phase, deep }] of folds.entries()) {
        const bend = pleat(p.dot(n) * often + phase) * deep;
        out += bend;
        // Every other fold also slides sideways, which tucks some edges under others.
        if (j % 2) q.addScaledVector(folds[j - 1].n, bend * 0.7);
      }
      crease[k] = out;
      q.multiplyScalar(1 + out);
      at.setXYZ(k, q.x, q.y, q.z);
    }
  }
  return finish(geometry, crease, uv, 1);
}

/** A page that has half opened again: cupped, creased, one corner folded over and another torn off. */
function sheet(seed: number) {
  const random = dice(seed);
  const folds = pleats(random, 7);
  const plane = new THREE.PlaneGeometry(2, 2.6, 22, 28).toNonIndexed();
  const at = plane.attributes.position;
  const position: number[] = [];
  const uv: number[] = [];
  const crease: number[] = [];
  const p = new THREE.Vector3();
  for (let i = 0; i < at.count; i += 3) {
    const [x, y] = [0, 1].map((c) => (at.getComponent(i, c) + at.getComponent(i + 1, c) + at.getComponent(i + 2, c)) / 3);
    const jag = 0.09 * pleat(3.1 * (x - y)) + 0.05 * pleat(7.7 * (x - y) + 0.3);
    if (x + y > 1.55 + jag) continue;
    for (let k = i; k < i + 3; k++) {
      p.fromBufferAttribute(at, k);
      uv.push(p.x / 2 + 0.5, p.y / 2.6 + 0.5);
      let bend = 0;
      for (const { n, often, phase, deep } of folds) bend += pleat((p.x * n.x + p.y * n.z) * often * 0.9 + phase) * deep;
      const over = -p.x - p.y - 1.5;
      if (over > 0) {
        p.x += over * 0.92;
        p.y += over * 0.92;
        p.z += 0.1 + 0.5 * over;
      }
      p.z += 0.34 * p.x * p.x + 0.16 * p.y * p.y + bend * 1.25;
      crease.push(bend);
      position.push(p.x, p.y, p.z);
    }
  }
  plane.dispose();
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  return finish(geometry, new Float32Array(crease), new Float32Array(uv), 0);
}

/** Half full of paper, but for a floor left `clear` in it, no higher there than `floor`. */
export async function buildBasket(clear: readonly { x: number; z: number; radius: number }[], floor: number) {
  const group = new THREE.Group();
  const tall = BASKET.rim - BASKET.floor;
  const wire = new THREE.Mesh(
    new THREE.CylinderGeometry(BASKET.radius, BASKET.base, tall, 128, 1, true).translate(0, (BASKET.rim + BASKET.floor) / 2, 0),
    new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      alphaToCoverage: true,
      vertexShader: 'varying vec2 vUv; varying vec3 vN, vW; void main() { vUv = uv; vN = normal; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: /* glsl */ `
      varying vec2 vUv; varying vec3 vN, vW;
      void main() {
        vec2 q = vec2(vUv.x * 84.0, vUv.y * 21.0);
        vec2 d = vec2(q.x + q.y, q.x - q.y);
        vec2 f = abs(fract(d) - 0.5);
        vec2 aa = fwidth(d);
        vec2 near = 0.5 - f;
        vec2 line = 1.0 - smoothstep(vec2(0.085) - aa, vec2(0.085) + aa, near);
        float a = max(line.x, line.y);
        if (a < 0.02) discard;
        float side = line.x > line.y ? (fract(d.x) - 0.5) : (fract(d.y) - 0.5);
        vec3 eye = normalize(cameraPosition - vW);
        vec3 n = normalize(vN) * (dot(vN, eye) < 0.0 ? -1.0 : 1.0);
        float round = 1.0 - min(1.0, min(near.x, near.y) / 0.085);
        float up = smoothstep(${BASKET.floor.toFixed(1)}, ${BASKET.rim.toFixed(1)}, vW.y);
        vec3 c = mix(vec3(0.05, 0.12, 0.34), vec3(0.42, 0.62, 0.95), up * up) * (0.35 + 0.75 * round);
        c += vec3(0.75, 0.90, 1.0) * pow(round, 6.0) * (0.25 + 0.75 * max(dot(n, normalize(vec3(-0.5, 0.5, 0.6))), 0.0)) * up;
        gl_FragColor = vec4(c, a);
      }`,
    }),
  );
  const steel = new THREE.MeshPhysicalMaterial({ color: '#d9e6f8', metalness: 0.9, roughness: 0.22 });
  const lip = new THREE.Mesh(new THREE.TorusGeometry(BASKET.radius, 0.75, 18, 144).rotateX(Math.PI / 2).translate(0, BASKET.rim, 0), steel);
  const collar = new THREE.Mesh(new THREE.TorusGeometry(BASKET.radius - 0.9, 0.3, 10, 144).rotateX(Math.PI / 2).translate(0, BASKET.rim - 4.6, 0), steel);
  group.add(wire, lip, collar);

  const paper = new THREE.MeshStandardMaterial({ color: '#f4f0ea', roughness: 0.95, flatShading: true, side: THREE.DoubleSide, emissive: '#3a62c8', emissiveIntensity: 0.05 });
  const print = { uPrint: { value: drawDrafts(dice(77)) } };
  paper.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, print);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute float crease, shift;\nvarying float vCrease;\nvarying vec2 vPage;').replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
        vCrease = crease;
        // A ball shows whatever is on its outside, and a page the one drawing that was on it.
        vec2 page = vec2(mod(float(gl_InstanceID) * 5.0 + 1.0, ${PAGES}.0), mod(float(gl_InstanceID) * 3.0 + 2.0, ${PAGES}.0));
        vPage = shift > 0.5 ? uv + float(gl_InstanceID) * vec2(0.37, 0.71) : (page + uv) / ${PAGES}.0;`,
    );
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vCrease;\nvarying vec2 vPage;\nuniform sampler2D uPrint;').replace(
      '#include <color_fragment>',
      `#include <color_fragment>
        diffuseColor.rgb *= texture2D(uPrint, vPage).rgb;
        diffuseColor.rgb *= mix(vec3(0.42, 0.40, 0.56), vec3(1.0), smoothstep(0.08, 0.66, vCrease));`,
    );
  };
  paper.customProgramCacheKey = () => 'bliss-paper';
  // `release` can't see a texture that only the compiled shader holds.
  paper.addEventListener('dispose', () => print.uPrint.value.dispose());
  const random = dice(31);
  const q = new THREE.Quaternion();
  const tint = new THREE.Color();
  const heap = (geometries: THREE.BufferGeometry[], places: THREE.Matrix4[]) =>
    geometries.forEach((geometry, kind) => {
      const mine = places.filter((_, i) => i % geometries.length === kind);
      const mesh = new THREE.InstancedMesh(geometry, paper, mine.length);
      mine.forEach((place, i) => {
        mesh.setMatrixAt(i, place);
        mesh.setColorAt(i, tint.set(STOCK[(i * 4 + kind * 3) % STOCK.length]));
      });
      mesh.frustumCulled = false;
      group.add(mesh);
    });
  // A hollow in the middle to land in, banked up at the walls.
  const bed = (r: number) => -17 + 11 * (r / BASKET.radius) ** 2;
  const open = (at: THREE.Vector3, size: number) => clear.some(({ x, z, radius }) => Math.hypot(at.x - x, at.z - z) < radius + size);
  const small: THREE.Matrix4[] = [];
  const big: THREE.Matrix4[] = [];
  for (let n = 0; n < 138; n++) {
    const r = Math.sqrt((n + 0.5) / 138) * (BASKET.radius - 5);
    const a = n * 2.399963;
    const at = new THREE.Vector3(Math.cos(a) * r, bed(r) + 3.4 * random(), Math.sin(a) * r);
    const size = 2 + 2 * random();
    q.setFromEuler(new THREE.Euler(random() * 6.28, random() * 6.28, random() * 6.28));
    // The nearest are looked at from arm's length.
    const near = r < 12;
    if (open(at, size)) at.y = Math.min(at.y, floor - size);
    (near ? big : small).push(new THREE.Matrix4().compose(at, q, new THREE.Vector3(size, size, size)));
  }
  await breathe();
  const round = ball(3, 13);
  await breathe();
  const flat = sheet(11);
  await breathe();
  heap([round, ball(17, 13)], big);
  await breathe();
  heap([ball(5, 6), ball(29, 6), ball(71, 6)], small);
  await breathe();
  const pages = Array.from({ length: 15 }, (_, n) => {
    const r = 6.5 + 13 * Math.sqrt(random());
    const a = n * 2.399963 + 0.4;
    const size = 2.3 + 1.3 * random();
    q.setFromEuler(new THREE.Euler(-Math.PI / 2 + 0.95 * random(), random() * 6.28, 0.7 * (random() - 0.5), 'YXZ'));
    const at = new THREE.Vector3(Math.cos(a) * r, bed(r) + 3.6, Math.sin(a) * r);
    if (open(at, size)) at.y = Math.min(at.y, floor - 0.2);
    return new THREE.Matrix4().compose(at, q, new THREE.Vector3(size, size, size));
  });
  heap([flat, sheet(47)], pages);
  /** The paper, and a ball and a page of it, for whoever wants some that is not lying still. */
  return { group, paper, round, page: flat };
}
