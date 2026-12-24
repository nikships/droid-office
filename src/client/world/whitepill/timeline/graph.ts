import * as THREE from 'three';
import { seeded } from '../stage/kit';

const { abs, floor, max, min, round, sin, PI } = Math;

export const TOP = 46;
const LANE = 1.5;
const COLUMNS = 72;
const ROWS = 40;
const PITCH = 1.15;

/** A lane of history: it leaves its parent on an S-curve, runs straight up, and stops where that world ended. */
type Twig = { x0: number; y0: number; z0: number; x1: number; y1: number; z1: number; curve: number; width: number };
type Commit = { x: number; y: number; z: number; end: boolean };

export type GraphUniforms = {
  uTime: THREE.IUniform<number>;
  /** 0 a tree of bad endings, 1 every commit in line. Each piece snaps on its own delay. */
  uAlign: THREE.IUniform<number>;
  /** The gold front, and how brightly it lights what it passes. */
  uFront: THREE.IUniform<THREE.Vector3>;
  uWarm: THREE.IUniform<number>;
  uFade: THREE.IUniform<number>;
};

function grow(): Twig[] {
  const random = seeded(67);
  const twigs: Twig[] = [{ x0: 0, y0: -8, z0: 0, x1: 0, y1: 43, z1: 0, curve: 0.01, width: 0.62 }];
  const canopy = (x: number) => TOP + 1 - abs(x) * 0.42;
  const fork = (parent: Twig, y0: number, dx: number, dz: number, length: number, width: number) => {
    const rise = 1.3 + abs(dx) * 0.5;
    const x1 = parent.x1 + dx;
    const y1 = min(canopy(x1) - random() * 5, y0 + rise + length);
    if (y1 < y0 + rise + 0.6) return undefined;
    const twig = { x0: parent.x1, y0, z0: parent.z1, x1, y1, z1: parent.z1 + dz, curve: rise / (y1 - y0), width };
    twigs.push(twig);
    return twig;
  };
  const start = (twig: Twig) => twig.y0 + (twig.y1 - twig.y0) * twig.curve;
  for (let i = 0; i < 46; i++) {
    const y0 = 3.5 + (i / 46) * 33 + random();
    const reach = 2 + round(random() ** 0.7 * 19 * (1 - (y0 / TOP) * 0.55));
    const limb = fork(twigs[0], y0, (i % 2 ? 1 : -1) * reach * LANE, (random() - 0.5) * 12, 60, 0.24);
    if (!limb) continue;
    for (let j = 0; j < 7; j++) {
      const from = start(limb) + random() * max(0.5, limb.y1 - start(limb) - 2);
      const bough = fork(limb, from, (random() < 0.5 ? -1 : 1) * (1 + floor(random() * 5)) * LANE, (random() - 0.5) * 7, 3 + random() * 12, 0.11);
      if (!bough) continue;
      for (let k = 0; k < 7; k++) {
        const at = start(bough) + random() * max(0.3, bough.y1 - start(bough) - 1);
        fork(bough, at, (random() < 0.5 ? -1 : 1) * (1 + floor(random() * 2)) * LANE * 0.7, (random() - 0.5) * 4, 1 + random() * 5, 0.055);
      }
    }
  }
  return twigs;
}

const eased = (k: number) => k * k * (3 - 2 * k);

function commits(twigs: readonly Twig[]): Commit[] {
  const random = seeded(4);
  const ends: Commit[] = [];
  const rest: Commit[] = [];
  for (const [i, t] of twigs.entries()) {
    if (i > 0) ends.push({ x: t.x1, y: t.y1, z: t.z1, end: true });
    const gap = i === 0 ? 2.2 : 1.25;
    for (let y = t.y0 + gap; y < t.y1 - 0.7; y += gap) {
      const k = eased(min(1, (y - t.y0) / (t.y1 - t.y0) / t.curve));
      rest.push({ x: t.x0 + (t.x1 - t.x0) * k, y, z: t.z0 + (t.z1 - t.z0) * k + t.width, end: false });
    }
  }
  for (let i = rest.length - 1; i > 0; i--) {
    const j = floor(random() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  const all = [...ends, ...rest];
  const layer = COLUMNS * ROWS;
  return all.slice(0, max(layer, floor(all.length / layer) * layer));
}

const column = (c: number) => (c - (COLUMNS - 1) / 2) * PITCH;
const row = (r: number) => TOP / 2 + (r - (ROWS - 1) / 2) * PITCH;

const SNAP = /* glsl */ `
uniform float uAlign, uTime, uWarm, uFade; uniform vec3 uFront;
float snapAt(vec2 home) {
  float late = length(home - vec2(0.0, 23.0)) / 48.0 * 0.55;
  float k = clamp((uAlign - late) / 0.42, 0.0, 1.0);
  float r = k - 1.0;
  return k <= 0.0 ? 0.0 : 1.0 + 2.2 * r * r * r + 1.2 * r * r;
}
float lamp(vec3 p) { vec3 d = p - uFront; return uWarm / (1.0 + 0.16 * dot(d, d)); }`;

function branches(twigs: readonly Twig[], uniforms: GraphUniforms, sides: number, rings: number): THREE.Mesh {
  const tube = new THREE.CylinderGeometry(1, 1, 1, sides, rings, true);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = tube.index;
  geometry.setAttribute('position', tube.attributes.position);
  const from = new Float32Array(twigs.length * 4);
  const to = new Float32Array(twigs.length * 4);
  const home = new Float32Array(twigs.length * 2);
  const ranked = [...twigs.keys()].sort((a, b) => twigs[a].x1 - twigs[b].x1);
  for (const [rank, i] of ranked.entries()) {
    const t = twigs[i];
    from.set([t.x0, t.y0, t.z0, t.curve], i * 4);
    to.set([t.x1, t.y1, t.z1, t.width], i * 4);
    home.set([t.x0 === t.x1 ? 0 : column(floor((rank / twigs.length) * COLUMNS)), -PITCH * 1.05], i * 2);
  }
  geometry.setAttribute('iFrom', new THREE.InstancedBufferAttribute(from, 4));
  geometry.setAttribute('iTo', new THREE.InstancedBufferAttribute(to, 4));
  geometry.setAttribute('iHome', new THREE.InstancedBufferAttribute(home, 2));
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      attribute vec4 iFrom, iTo; attribute vec2 iHome;
      varying vec3 vN, vAt; varying float vSnap, vAlong, vWide;
      ${SNAP}
      vec3 spine(float t) {
        float k = clamp(t / iFrom.w, 0.0, 1.0); k = k * k * (3.0 - 2.0 * k);
        return vec3(mix(iFrom.x, iTo.x, k), mix(iFrom.y, iTo.y, t), mix(iFrom.z, iTo.z, k));
      }
      void main() {
        // More rings on the bend than on the straight.
        float u = position.y + 0.5;
        float t = iFrom.w > 0.9 ? u : u < 0.7 ? u / 0.7 * iFrom.w : mix(iFrom.w, 1.0, (u - 0.7) / 0.3);
        vec3 c = spine(t);
        vec3 tangent = normalize(spine(t + 0.01) - spine(t - 0.01));
        float s = snapAt(vec2(iHome.x, mix(iFrom.y, iTo.y, 0.5)));
        c = mix(c, vec3(iHome.x, mix(-4.0, 50.0, t), iHome.y), s);
        tangent = normalize(mix(tangent, vec3(0.0, 1.0, 0.0), clamp(s, 0.0, 1.0)));
        vec3 side = normalize(cross(tangent, vec3(0.0, 0.0, 1.0)));
        vec3 front = cross(side, tangent);
        float wide = mix(iTo.w * mix(1.35, 0.7, t), 0.03, clamp(s, 0.0, 1.0));
        vN = side * position.x + front * position.z;
        vAt = c + vN * wide; vSnap = clamp(s, 0.0, 1.0); vAlong = mix(iFrom.y, iTo.y, t); vWide = iTo.w;
        gl_Position = projectionMatrix * viewMatrix * vec4(vAt, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vN, vAt; varying float vSnap, vAlong, vWide;
      ${SNAP}
      void main() {
        vec3 n = normalize(vN), v = normalize(cameraPosition - vAt);
        float rim = pow(1.0 - max(dot(n, v), 0.0), 3.0);
        vec3 key = normalize(vec3(-0.6, 0.35, 0.55));
        float spec = pow(max(dot(n, normalize(key + v)), 0.0), 36.0);
        // Cable jacket: a woven sleeve on the thick runs, clamped every so often.
        float thread = vAlong * 46.0 + atan(n.x, n.z) * 6.0;
        float weave = vWide > 0.2 ? 0.75 + 0.25 * sin(thread) * smoothstep(1.6, 0.4, fwidth(vAlong) * 46.0) : 1.0;
        float band = vWide > 0.2 ? smoothstep(0.06, 0.03, abs(fract(vAlong * 0.42) - 0.5)) : 0.0;
        vec3 cold = vec3(0.016, 0.021, 0.034) * weave * (0.4 + 0.9 * max(dot(n, key), 0.0));
        cold += vec3(0.1, 0.17, 0.3) * rim * 0.62 + vec3(0.3, 0.42, 0.6) * spec * (0.22 + band * 0.8) + band * vec3(0.03, 0.04, 0.06);
        vec3 toFront = normalize(uFront - vAt);
        float warm = lamp(vAt);
        cold += vec3(1.0, 0.56, 0.16) * warm * (max(dot(n, toFront), 0.0) * 0.8 * weave + rim * 0.7 + 0.08);
        cold *= exp(-0.0085 * max(0.0, distance(cameraPosition, vAt) - 22.0));
        vec3 calm = vec3(0.3, 0.2, 0.09) * 0.3;
        gl_FragColor = vec4(mix(cold, calm, vSnap) * uFade, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}

/** Commits as git draws them: a ring, or a red cross where the branch died. */
function dots(list: readonly Commit[], uniforms: GraphUniforms): THREE.Mesh {
  const quad = new THREE.PlaneGeometry(2, 2);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = quad.index;
  geometry.setAttribute('position', quad.attributes.position);
  const at = new Float32Array(list.length * 4);
  const home = new Float32Array(list.length * 4);
  const layer = COLUMNS * ROWS;
  const layers = floor(list.length / layer);
  const random = seeded(9);
  // Sorted into columns by x and then rows by height, so the snap reads as tidying up rather than as a shuffle.
  const ranked = [...list.keys()].sort((a, b) => list[a].x - list[b].x);
  const deep = ROWS * layers;
  for (let c = 0; c < COLUMNS; c++) {
    const stack = ranked.slice(c * deep, (c + 1) * deep).sort((a, b) => list[a].y - list[b].y);
    for (const [n, i] of stack.entries()) {
      const { x, y, z, end } = list[i];
      at.set([x, y, z, end ? 1 : 0], i * 4);
      home.set([column(c), row(floor(n / layers)), -(n % layers) * PITCH, random()], i * 4);
    }
  }
  geometry.setAttribute('iAt', new THREE.InstancedBufferAttribute(at, 4));
  geometry.setAttribute('iHome', new THREE.InstancedBufferAttribute(home, 4));
  geometry.instanceCount = layers * layer;
  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    vertexShader: /* glsl */ `
      attribute vec4 iAt, iHome;
      varying vec2 vUv; varying vec3 vAt; varying vec4 vKind;
      ${SNAP}
      float capsule(vec2 p) {
        p -= vec2(0.0, 23.0); float a = 0.42; p = mat2(cos(a), -sin(a), sin(a), cos(a)) * p;
        p.x -= clamp(p.x, -9.5, 9.5); return length(p) - 8.6;
      }
      void main() {
        float s = snapAt(iHome.xy);
        vec3 c = mix(iAt.xyz, iHome.xyz, s);
        float inside = smoothstep(0.6, -0.6, capsule(iHome.xy));
        float size = mix(mix(0.17, 0.27, iAt.w), mix(0.17, 0.47, inside), clamp(s, 0.0, 1.0));
        vec4 view = viewMatrix * vec4(c, 1.0);
        // Toward the lens along the same ray, so a ring sits on its cable from any angle.
        view.xyz -= normalize(view.xyz) * 1.0 * (1.0 - clamp(s, 0.0, 1.0));
        view.xy += position.xy * size * 2.0;
        vUv = position.xy * 2.0; vAt = c; vKind = vec4(iAt.w, clamp(s, 0.0, 1.0), inside, iHome.w);
        gl_Position = projectionMatrix * view;
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv; varying vec3 vAt; varying vec4 vKind;
      ${SNAP}
      void main() {
        float r = length(vUv), aa = fwidth(r) + 1e-4;
        float disc = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, r);
        float ring = disc * smoothstep(0.62 - aa, 0.62 + aa, r);
        vec2 x = abs(mat2(0.7071, -0.7071, 0.7071, 0.7071) * vUv);
        float cross = 1.0 - smoothstep(0.13, 0.13 + aa, min(x.x, x.y)); cross *= 1.0 - smoothstep(0.6, 0.6 + aa, max(x.x, x.y));
        float ember = 0.72 + 0.28 * sin(uTime * 2.4 + vKind.w * 40.0);
        float dim = exp(-0.011 * max(0.0, distance(cameraPosition, vAt) - 20.0));
        vec3 red = vec3(1.0, 0.075, 0.055);
        // A dead end is a filled red commit with its cross cut out; the rest are only rings.
        vec3 dead = red * mix(ring * 0.85, (disc - cross * 0.8) * 2.1 * ember, vKind.x);
        dead += red * exp(-r * 2.6) * 0.32 * vKind.x * ember * (1.0 - smoothstep(1.6, 2.0, r));
        dead = dead * dim + vec3(1.0, 0.6, 0.2) * lamp(vAt) * ring * 1.3;
        vec3 calm = mix(vec3(0.95, 0.6, 0.24) * 0.75, vec3(1.0, 0.95, 0.86) * 1.75, vKind.z) * disc;
        vec3 c = mix(dead, calm, vKind.y);
        gl_FragColor = vec4(c, disc * mix(0.92, 1.0, vKind.y)) * uFade;
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  return mesh;
}

/** The one good branch, as points for a curve: out of the trunk, across three lanes and up. */
export function goodBranch(): THREE.CatmullRomCurve3 {
  const lanes = [
    [0, 0.72, -3],
    [0, 0.72, 6],
    [6, 5, 13.5],
    [6, 5, 18],
    [-3, 8, 25],
    [-3, 8, 29],
    [2.4, 11, 35],
    [2.4, 11, 41],
  ] as const;
  const points: THREE.Vector3[] = [];
  for (let i = 0; i < lanes.length - 1; i++) {
    const [x0, z0, y0] = lanes[i];
    const [x1, z1, y1] = lanes[i + 1];
    for (let j = 0; j < 10; j++) {
      const k = eased(j / 10);
      points.push(new THREE.Vector3(x0 + (x1 - x0) * k, y0 + (y1 - y0) * (j / 10), z0 + (z1 - z0) * k));
    }
  }
  const [x, z, y] = lanes[lanes.length - 1];
  points.push(new THREE.Vector3(x, y, z));
  return new THREE.CatmullRomCurve3(points);
}

function goldLine(curve: THREE.CatmullRomCurve3, uniforms: GraphUniforms, reach: THREE.IUniform<number>): THREE.Mesh {
  const geometry = new THREE.TubeGeometry(curve, 420, 0.15, 14);
  const material = new THREE.ShaderMaterial({
    uniforms: { ...uniforms, uReach: reach },
    vertexShader: /* glsl */ `
      varying vec3 vN, vAt; varying float vAlong;
      ${SNAP}
      void main() {
        float s = clamp(snapAt(vec2(0.0, 23.0)), 0.0, 1.0);
        vN = normal; vAlong = uv.x;
        vec3 spine = position - normal * 0.15;
        vAt = mix(spine, vec3(0.0, mix(-4.0, 50.0, uv.x), 0.3), s) + normal * mix(0.15, 0.09, s);
        gl_Position = projectionMatrix * viewMatrix * vec4(vAt, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vN, vAt; varying float vAlong; uniform float uReach;
      ${SNAP}
      void main() {
        if (vAlong > uReach) discard;
        vec3 v = normalize(cameraPosition - vAt);
        float face = max(dot(normalize(vN), v), 0.0);
        float behind = uReach - vAlong;
        float head = exp(-behind * 26.0);
        // Light runs up it in packets, like a push.
        float packet = pow(0.5 + 0.5 * sin(vAlong * 90.0 - uTime * 16.0), 6.0);
        vec3 c = mix(vec3(1.0, 0.36, 0.05), vec3(1.0, 0.76, 0.34), face) * (0.7 + 0.45 * face);
        c += vec3(1.0, 0.8, 0.45) * (packet * 0.6 + head * 2.4) * face;
        gl_FragColor = vec4(c * uFade, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}

/** Cold light far behind the canopy, so that thousands of black twigs read as one silhouette. */
function backdrop(uniforms: GraphUniforms): THREE.Mesh {
  const material = new THREE.ShaderMaterial({
    uniforms,
    depthWrite: false,
    vertexShader: 'varying vec2 vAt; void main() { vAt = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */ `
      varying vec2 vAt; uniform float uAlign, uFade, uTime;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      void main() {
        float d = length(vAt * vec2(0.8, 1.0) - vec2(0.0, 6.0)) / 74.0;
        vec3 c = vec3(0.012, 0.026, 0.056) * exp(-d * d * 3.2) + vec3(0.03, 0.002, 0.004) * exp(-pow((vAt.y + 34.0) / 15.0, 2.0)) * exp(-pow(vAt.x / 80.0, 2.0));
        c *= 1.0 - 0.72 * clamp(uAlign * 1.4, 0.0, 1.0);
        c += (hash(gl_FragCoord.xy) - 0.5) / 420.0;
        gl_FragColor = vec4(max(c, 0.0) * uFade, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(420, 260), material);
  mesh.position.set(0, 24, -46);
  mesh.renderOrder = -1;
  return mesh;
}

/** Ash in the dead timelines, sparks around the live one. */
function ash(uniforms: GraphUniforms): THREE.Points {
  const random = seeded(23);
  const n = 1400;
  const at = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) at.set([(random() - 0.5) * 90, random() * 52, -14 + random() * 60], i * 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(at, 3));
  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      varying vec3 vTint;
      ${SNAP}
      void main() {
        vec3 p = position;
        p.y = mod(p.y - uTime * (0.5 + fract(position.x * 7.0)), 52.0);
        p.x += sin(uTime * 0.7 + position.z) * 0.6;
        vec4 view = viewMatrix * vec4(p, 1.0);
        vTint = (vec3(0.1, 0.13, 0.2) + vec3(1.0, 0.6, 0.2) * lamp(p) * 2.2) * (1.0 - clamp(uAlign, 0.0, 1.0)) * smoothstep(0.6, 3.0, -view.z);
        gl_PointSize = min(9.0, 0.07 * projectionMatrix[1][1] * 900.0 / max(0.5, -view.z));
        gl_Position = projectionMatrix * view;
      }`,
    fragmentShader: 'varying vec3 vTint; uniform float uFade; void main() { float r = length(gl_PointCoord - 0.5); gl_FragColor = vec4(vTint * smoothstep(0.5, 0.1, r) * uFade, 1.0); }',
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  return points;
}

export function buildGraph() {
  const uniforms: GraphUniforms = {
    uTime: { value: 0 },
    uAlign: { value: 0 },
    uFront: { value: new THREE.Vector3(0, -20, 0) },
    uWarm: { value: 0 },
    uFade: { value: 1 },
  };
  const reach = { value: 0 };
  const twigs = grow();
  const curve = goodBranch();
  const group = new THREE.Group();
  const line = goldLine(curve, uniforms, reach);
  group.add(
    backdrop(uniforms),
    branches(
      twigs.filter((t) => t.width > 0.2),
      uniforms,
      20,
      30,
    ),
    branches(
      twigs.filter((t) => t.width <= 0.2),
      uniforms,
      6,
      15,
    ),
    dots(commits(twigs), uniforms),
    line,
    ash(uniforms),
  );
  const front = new THREE.Vector3();
  return {
    group,
    curve,
    pose(time: number, lit: number, align: number, fade: number) {
      uniforms.uTime.value = time;
      uniforms.uAlign.value = align;
      uniforms.uFade.value = fade;
      reach.value = lit;
      line.visible = lit > 0;
      curve.getPointAt(min(1, lit), front);
      uniforms.uFront.value.copy(front).z += 0.6;
      uniforms.uWarm.value = min(1, lit * 12) * (1 - min(1, align * 2)) * (1.5 + 0.2 * sin(time * PI * 4));
    },
  };
}
