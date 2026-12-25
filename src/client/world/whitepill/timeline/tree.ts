import * as THREE from 'three';
import { seeded } from '../stage/kit';
import { ACROSS, DOWN, ENDINGS, paintEndings } from './endings';
import { NIGHT } from './night';
import { buildSigns, type Sign } from './signs';
import { dip, frame, frameAt, GAP, GAPS, LENGTH, metres, nearest, OUT, T } from './rail';
import { breathe } from '../../concert/turns';

/** Everything that went wrong, everywhere at once, round the one line that did not. */

const RINGS = 9;
const SIDES = 7;
/** Clear air round whoever is riding, in metres. */
const CLEAR = 2.3;
/** How many of the bad endings hang close enough to touch by leaning. */
const REACHABLE = 12;

type Twig = { a: THREE.Vector3; b: THREE.Vector3; c: THREE.Vector3; d: THREE.Vector3; from: number; to: number };
export type Leaf = { at: THREE.Vector3; radius: number; tile: number; s: number; away: number; seed: number; touch: number };

/** A swept tube along the rail, in one piece between two gaps. */
function sweep(radius: (s: number) => number, drop: number, sides: number, step: number, shy: number): THREE.BufferGeometry {
  const position: number[] = [];
  const normal: number[] = [];
  const along: number[] = [];
  const index: number[] = [];
  const f = frame();
  const ends = [-0.01, ...GAPS.flatMap((gap) => [gap - GAP + shy, gap + GAP - shy]), LENGTH];
  for (let piece = 0; piece < ends.length; piece += 2) {
    const [from, to] = [ends[piece], ends[piece + 1]];
    const rings = Math.max(2, Math.ceil((to - from) / step));
    const base = position.length / 3;
    for (let i = 0; i <= rings; i++) {
      const s = from + ((to - from) * i) / rings;
      frameAt(s, f);
      // Snapped off, not sawn off.
      const r = radius(s) * Math.min(1, 0.12 + Math.min(s - from + (piece ? 0 : 9), to - s + (piece === ends.length - 2 ? 0.2 : 0)) / 0.7);
      for (let k = 0; k <= sides; k++) {
        const a = (k / sides) * Math.PI * 2;
        const nx = f.side.x * Math.cos(a) + f.up.x * Math.sin(a);
        const ny = f.side.y * Math.cos(a) + f.up.y * Math.sin(a);
        const nz = f.side.z * Math.cos(a) + f.up.z * Math.sin(a);
        normal.push(nx, ny, nz);
        position.push(f.at.x + nx * r + f.up.x * drop, f.at.y + ny * r + f.up.y * drop, f.at.z + nz * r + f.up.z * drop);
        along.push(s);
        if (i < rings && k < sides) {
          const p = base + i * (sides + 1) + k;
          index.push(p, p + sides + 1, p + 1, p + 1, p + sides + 1, p + sides + 2);
        }
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('aS', new THREE.Float32BufferAttribute(along, 1));
  geometry.setIndex(index);
  return geometry;
}

/** Bark: black, wet, lit from below by what is burning, and by the line once that has caught. */
const BARK = /* glsl */ `
varying vec3 vAt, vN, vLine; varying float vS, vRough;
uniform vec3 uRider; uniform float uFlare, uKick;
float grain(vec2 p) { return fract(sin(dot(floor(p), vec2(12.9898, 78.233))) * 43758.5453); }
float smoothGrain(vec2 p) { vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(grain(p), grain(p + vec2(1, 0)), f.x), mix(grain(p + vec2(0, 1)), grain(p + vec2(1, 1)), f.x), f.y); }
void main() {
  vec3 e = vAt - cameraPosition; float far = length(e); e /= far;
  float ridge = smoothGrain(vec2(vRough * 9.0, vS * 1.7)) * 0.6 + smoothGrain(vec2(vRough * 23.0, vS * 5.0)) * 0.4;
  vec3 n = normalize(vN + 0.55 * (ridge - 0.5) * vec3(1.0, 0.4, -1.0));
  float rim = pow(1.0 - clamp(-dot(n, e), 0.0, 1.0), 3.0);
  vec3 bark = vec3(0.060, 0.044, 0.060) * (0.45 + 0.9 * ridge);
  vec3 c = bark * (vec3(0.10, 0.08, 0.17) + vec3(1.9, 0.42, 0.12) * pow(clamp(0.45 - 0.55 * n.y, 0.0, 1.0), 2.0));
  c += rim * vec3(0.30, 0.055, 0.025) * (0.4 + 0.6 * clamp(0.5 - n.y, 0.0, 1.0));
  vec3 to = vLine - vAt; float d = length(to);
  float gold = litAt(vS2(vS), d);
  float facing = clamp(dot(n, to / max(d, 0.01)) * 0.7 + 0.3, 0.0, 1.0);
  c += (bark * 1.0 + 0.42 * rim) * vec3(1.0, 0.50, 0.11) * gold * facing * (2.0 + 1.0 * uKick) / (1.0 + d * d * 0.09);
  to = uRider - vAt; d = length(to);
  facing = clamp(dot(n, to / max(d, 0.01)) * 0.7 + 0.3, 0.0, 1.0);
  c += (bark * 1.5 + 0.65 * rim) * vec3(1.0, 0.56, 0.17) * uFlare * facing * 2.4 / (1.0 + d * d * 0.05);
  gl_FragColor = vec4(mix(night(e), c, exp(-far * 0.0105)), 1.0);
}`;

function grow() {
  const random = seeded(66);
  const f = frame();
  const twigs: Twig[] = [];
  const leaves: Omit<Leaf, 's' | 'away' | 'tile' | 'touch' | 'seed'>[] = [];
  const at = new THREE.Vector3();
  const curve = new THREE.CubicBezierCurve3();
  const any = () => new THREE.Vector3(random() - 0.5, random() - 0.5, random() - 0.5).normalize();
  const clear = (twig: Twig, room: number, from = 0) => {
    curve.v0 = twig.a;
    curve.v1 = twig.b;
    curve.v2 = twig.c;
    curve.v3 = twig.d;
    for (let i = 0; i <= 10; i++) if (i / 10 >= from && nearest(curve.getPoint(i / 10, at)).away < room + twig.from + (twig.to - twig.from) * (i / 10)) return false;
    return true;
  };
  const shoot = (a: THREE.Vector3, way: THREE.Vector3, length: number, from: number, bend: number) => {
    const b = a.clone().addScaledVector(way, length * 0.33);
    const turned = way.clone().addScaledVector(any(), bend).normalize();
    const c = b.clone().addScaledVector(turned, length * 0.34);
    turned.addScaledVector(any(), bend).normalize();
    return { twig: { a, b, c, d: c.clone().addScaledVector(turned, length * 0.36), from, to: from * 0.42 }, turned };
  };
  const branch = (parent: Twig, count: number, length: number, depth: number) => {
    curve.v0 = parent.a;
    curve.v1 = parent.b;
    curve.v2 = parent.c;
    curve.v3 = parent.d;
    const stem = curve.clone();
    for (let i = 0; i < count; i++) {
      const t = 0.24 + (0.76 * (i + random() * 0.8)) / count;
      const a = stem.getPoint(t);
      const way = stem.getTangent(t).addScaledVector(any(), 1.25).normalize();
      const { twig, turned } = shoot(a, way, length * (0.6 + 0.7 * random()), (parent.from + (parent.to - parent.from) * t) * (depth ? 0.5 : 0.42), 1.15);
      if (!clear(twig, CLEAR)) continue;
      twigs.push(twig);
      if (depth) branch(twig, 4, length * 0.46, depth - 1);
      else leaves.push({ at: twig.d.clone().addScaledVector(turned, 0.4), radius: 0.34 + 0.75 * random() ** 2.2 });
    }
  };
  // The branches that leave the line, one every few metres, and go wrong.
  for (let i = 0; i < 34; i++) {
    const s = 1 + ((LENGTH - 6) * i) / 34;
    if (GAPS.some((gap) => Math.abs(gap - s) < GAP + 3)) continue;
    frameAt(s, f);
    const angle = i * 2.4 + random();
    const out = f.side
      .clone()
      .multiplyScalar(Math.cos(angle))
      .addScaledVector(f.up, Math.sin(angle) * 0.9 - 0.15)
      .normalize();
    const a = f.at.clone().addScaledVector(f.up, -0.75);
    const b = a.clone().addScaledVector(f.ahead, 9).addScaledVector(f.up, -1.6);
    const reach = 24 + 30 * random();
    const c = a
      .clone()
      .addScaledVector(f.ahead, 15 + 6 * random())
      .addScaledVector(out, reach * 0.42);
    const twig = {
      a,
      b,
      c,
      d: c
        .clone()
        .addScaledVector(out, reach * 0.6)
        .addScaledVector(any(), 9),
      from: 0.62,
      to: 0.24,
    };
    if (!clear(twig, 1.5, 0.3)) continue;
    twigs.push(twig);
    branch(twig, 9, 13, 1);
  }
  // The ones that whip past an arm's length away.
  for (let i = 0; i < 150; i++) {
    const s = 14 + (LENGTH - 18) * random();
    frameAt(s, f);
    const angle = random() * Math.PI * 2;
    const spoke = (a: number, r: number, ahead: number) =>
      f.at
        .clone()
        .setY(f.at.y + 1.1)
        .addScaledVector(f.side, Math.cos(a) * r)
        .addScaledVector(f.up, Math.sin(a) * r)
        .addScaledVector(f.ahead, ahead);
    const close = 2.75 + 1.5 * random();
    const twig = { a: spoke(angle - 1.1, 17, -4), b: spoke(angle - 0.55, close * 1.18, 0), c: spoke(angle + 0.55, close * 1.18, 1), d: spoke(angle + 1.2, 12 + 6 * random(), 5), from: 0.34, to: 0.07 };
    if (!clear(twig, CLEAR - 0.35)) continue;
    twigs.push(twig);
    branch(twig, 5, 4.5, 0);
  }
  // Trunks as big as streets, far off, all the way round.
  for (let i = 0; i < 17; i++) {
    const angle = (i / 17) * Math.PI * 2 + random() * 0.3;
    const away = 62 + 62 * random();
    const a = new THREE.Vector3(Math.cos(angle) * away, -78, -48 + Math.sin(angle) * away);
    const d = a.clone().add(new THREE.Vector3((random() - 0.5) * 40, 96 + 50 * random(), (random() - 0.5) * 40));
    const twig = { a, b: a.clone().lerp(d, 0.33).addScaledVector(any(), 13), c: a.clone().lerp(d, 0.67).addScaledVector(any(), 13), d, from: 4.6 + 2.5 * random(), to: 1.2 };
    if (!clear(twig, 14)) continue;
    twigs.push(twig);
    branch(twig, 11, 42, 1);
  }
  return { twigs, leaves, random };
}

function branches(twigs: readonly Twig[], uniforms: Record<string, THREE.IUniform>): THREE.Mesh {
  const tube = new THREE.CylinderGeometry(1, 1, 1, SIDES, RINGS, true).translate(0, 0.5, 0);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = tube.index;
  geometry.setAttribute('position', tube.attributes.position);
  const point = new THREE.Vector3();
  const line = new THREE.Vector3();
  const f = frame();
  const put = (name: string, size: number, value: (twig: Twig) => number[]) => geometry.setAttribute(name, new THREE.InstancedBufferAttribute(Float32Array.from(twigs.flatMap(value)), size));
  put('iA', 4, ({ a, from }) => [...a.toArray(), from]);
  put('iB', 3, ({ b }) => b.toArray());
  put('iC', 3, ({ c }) => c.toArray());
  put('iD', 4, ({ d, to }) => [...d.toArray(), to]);
  // The piece of the line that lights each end of it.
  const beside = (p: THREE.Vector3) => {
    const { s } = nearest(point.copy(p));
    line.copy(frameAt(s, f).at);
    return [...line.toArray(), s];
  };
  put('iL', 4, ({ a, b }) => beside(point.copy(a).lerp(b, 0.5).clone()));
  put('iM', 4, ({ c, d }) => beside(point.copy(c).lerp(d, 0.5).clone()));
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
attribute vec4 iA, iD, iL, iM; attribute vec3 iB, iC;
varying vec3 vAt, vN, vLine; varying float vS, vRough, vMetre;
void main() {
  float t = position.y, u = 1.0 - t;
  vec3 p = u * u * u * iA.xyz + 3.0 * u * u * t * iB + 3.0 * u * t * t * iC + t * t * t * iD.xyz;
  vec3 way = normalize(3.0 * u * u * (iB - iA.xyz) + 6.0 * u * t * (iC - iB) + 3.0 * t * t * (iD.xyz - iC));
  vec3 x = normalize(cross(way, abs(way.y) > 0.9 ? vec3(1, 0, 0) : vec3(0, 1, 0))), y = cross(x, way);
  float r = mix(iA.w, iD.w, t);
  vN = x * position.x + y * position.z;
  vAt = p + vN * r * (1.0 + 0.10 * sin(t * 31.0 + iA.x * 7.0));
  vS = t * length(iD.xyz - iA.xyz) / max(r * 4.0, 0.4) + iA.y;
  vRough = atan(position.x, position.z);
  vec4 line = mix(iL, iM, smoothstep(0.2, 0.8, t));
  vLine = line.xyz; vMetre = line.w;
  gl_Position = projectionMatrix * viewMatrix * vec4(vAt, 1.0);
}`,
    fragmentShader: `${NIGHT}\nvarying float vMetre;\nfloat vS2(float s) { return vMetre; }\n${BARK}`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}

function hang(leaves: readonly Leaf[], uniforms: Record<string, THREE.IUniform>) {
  const quad = new THREE.PlaneGeometry(2, 2);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = quad.index;
  geometry.setAttribute('position', quad.attributes.position);
  geometry.setAttribute('iAt', new THREE.InstancedBufferAttribute(Float32Array.from(leaves.flatMap(({ at, radius }) => [...at.toArray(), radius])), 4));
  geometry.setAttribute('iWhat', new THREE.InstancedBufferAttribute(Float32Array.from(leaves.flatMap(({ tile, s, away, seed }) => [tile, s, away, seed])), 4));
  /** For the ones within reach: when it was touched. For the rest, never, as they turn with the line. */
  const touched = new THREE.InstancedBufferAttribute(new Float32Array(leaves.length).fill(-1), 1);
  geometry.setAttribute('iTouched', touched);
  const material = new THREE.ShaderMaterial({
    uniforms: { ...uniforms, uScenes: { value: paintEndings() } },
    vertexShader: /* glsl */ `
${NIGHT}
attribute vec4 iAt, iWhat; attribute float iTouched;
uniform float uTime, uKick;
varying vec2 vUv; varying vec3 vRay; varying float vGood, vTile, vFlash, vSeed, vFar;
void main() {
  vUv = position.xy; vTile = iWhat.x; vSeed = iWhat.w;
  vGood = iTouched >= 0.0 ? 1.0 : iTouched < -1.5 ? step(0.01, uLit.z) * smoothstep(0.0, 34.0, uLit.z * 230.0 - iWhat.z) : goodAt(iWhat.y, iWhat.z);
  float since = iTouched >= 0.0 ? uTime - iTouched : 1e3;
  vFlash = exp(-since * 5.0) + 2.2 * vGood * (1.0 - vGood);
  vec3 at = iAt.xyz; at.y += 0.10 * sin(uTime * (1.2 + iWhat.w) + iWhat.w * 40.0);
  vFar = distance(at, cameraPosition); vRay = at - cameraPosition;
  vec4 view = viewMatrix * vec4(at, 1.0);
  // Never smaller than a spark, however far off.
  float r = max(iAt.w * (1.0 + 0.35 * exp(-since * 6.0) + 0.05 * uKick), vFar * 0.0016);
  view.xy += position.xy * r;
  gl_Position = projectionMatrix * view;
}`,
    fragmentShader: /* glsl */ `
${NIGHT}
uniform sampler2D uScenes; uniform float uTime, uKick;
varying vec2 vUv; varying vec3 vRay; varying float vGood, vTile, vFlash, vSeed, vFar;
void main() {
  float r = length(vUv);
  if (r > 1.0) discard;
  // The little world is at the bottom of a glass ball.
  vec2 q = vUv * (0.74 + 0.24 * r * r) * 0.5 + 0.5;
  float good = step(0.5, vGood);
  float tile = vTile + good * ${ENDINGS.length.toFixed(1)};
  vec2 cell = vec2(mod(tile, ${ACROSS.toFixed(1)}), floor(tile / ${ACROSS.toFixed(1)}));
  vec2 at = vec2((cell.x + q.x) / ${ACROSS.toFixed(1)}, 1.0 - (cell.y + 1.0 - q.y) / ${DOWN.toFixed(1)});
  vec2 dx = dFdx(vUv) * 0.5 / vec2(${ACROSS.toFixed(1)}, ${DOWN.toFixed(1)}), dy = dFdy(vUv) * 0.5 / vec2(${ACROSS.toFixed(1)}, ${DOWN.toFixed(1)});
  vec3 c = textureGrad(uScenes, at, dx, dy).rgb;
  float flicker = mix(0.80 + 0.20 * sin(uTime * (7.0 + 9.0 * vSeed) + vSeed * 90.0) * sin(uTime * 3.1 + vSeed * 20.0), 1.0, good);
  c *= mix(1.15, 0.92, good) * flicker;
  float edge = smoothstep(0.62, 1.0, r);
  c = mix(c, mix(vec3(0.55, 0.085, 0.03), vec3(1.15, 0.50, 0.10), good), edge * 0.72);
  c += (1.0 - smoothstep(0.0, 0.20, length((vUv - vec2(-0.40, 0.52)) * vec2(1.0, 1.7)))) * vec3(0.75, 0.72, 0.68);
  c += vFlash * vec3(1.7, 1.05, 0.42);
  // Far away there is only the light of it.
  float fog = exp(-vFar * mix(0.0075, 0.0055, good));
  gl_FragColor = vec4(mix(night(normalize(vRay)), c, fog), 1.0);
}`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return { mesh, touched };
}

/** Embers and ash hanging in the air, drawn out into streaks by whoever goes through them. */
function motes(uniforms: Record<string, THREE.IUniform>, random: () => number): THREE.Mesh {
  const COUNT = 5200;
  const quad = new THREE.PlaneGeometry(1, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = quad.index;
  geometry.setAttribute('position', quad.attributes.position);
  const where: number[] = [];
  const f = frame();
  for (let i = 0; i < COUNT; i++) {
    // A fifth of them hang where the line runs out, for whoever is thrown up through them.
    const past = i % 5 ? 0 : 34 * random();
    const s = past ? LENGTH : random() * (LENGTH + 7) - 7;
    frameAt(s, f);
    f.at.addScaledVector(f.ahead, past);
    const angle = random() * Math.PI * 2;
    const away = 2 + 17 * random() ** 1.5;
    f.at
      .setY(f.at.y + 1.1)
      .addScaledVector(f.side, Math.cos(angle) * away)
      .addScaledVector(f.up, Math.sin(angle) * away);
    where.push(...f.at.toArray(), s);
  }
  geometry.setAttribute('iAt', new THREE.InstancedBufferAttribute(Float32Array.from(where), 4));
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
${NIGHT}
attribute vec4 iAt; uniform float uTime; uniform vec3 uRush; varying vec3 vColor; varying vec2 vUv;
void main() {
  float seed = fract(iAt.w * 91.7);
  vec3 at = iAt.xyz + 0.4 * vec3(sin(uTime * 0.7 + seed * 50.0), uTime * 0.3 * seed, cos(uTime * 0.6 + seed * 90.0));
  float size = 0.012 + 0.026 * seed;
  vec4 a = viewMatrix * vec4(at - uRush * 0.5, 1.0), b = viewMatrix * vec4(at + uRush * 0.5, 1.0);
  vec2 way = a.xy / max(-a.z, 0.1) - b.xy / max(-b.z, 0.1);
  way = length(way) > 1e-4 ? normalize(way) : vec2(0.0, 1.0);
  vec4 view = position.y > 0.0 ? a : b;
  // One that passes right by the eye stays as thin as the rest.
  size *= clamp(-view.z * 0.28, 0.12, 1.0);
  view.xy += vec2(-way.y, way.x) * position.x * size * 2.0 + way * position.y * size * 2.0;
  float gold = litAt(iAt.w, 1e4);
  vUv = uv; vColor = mix(vec3(0.62, 0.10, 0.03), vec3(1.0, 0.60, 0.20) * 1.6, gold) * (0.35 + seed) * smoothstep(0.4, 1.6, -view.z);
  gl_Position = max(a.z, b.z) > -0.15 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * view;
}`,
      fragmentShader: 'varying vec3 vColor; varying vec2 vUv; void main() { gl_FragColor = vec4(vColor * smoothstep(0.5, 0.0, abs(vUv.x - 0.5)) * smoothstep(0.5, 0.25, abs(vUv.y - 0.5)), 1.0); }',
    }),
  );
  mesh.frustumCulled = false;
  return mesh;
}

export async function buildTree(soft: boolean) {
  const group = new THREE.Group();
  const { twigs, leaves: grown, random } = grow();
  const f = frame();
  const leaves: Leaf[] = [];
  const add = (at: THREE.Vector3, radius: number, tile: number, touch = 0) => {
    const { s, away } = nearest(at);
    leaves.push({ at, radius, tile, s, away, seed: random(), touch });
  };
  await breathe();
  const signs: Sign[] = [];
  const beside = (s: number, right: number, up: number) => {
    frameAt(s, f);
    return f.at
      .clone()
      .setY(f.at.y + up)
      .addScaledVector(f.side, right);
  };
  // Round the start they hang at eye height on every side, and there is time to read them.
  for (let i = 0; i < 12; i++) {
    const angle = (i / 12) * Math.PI * 2 + 0.26;
    const away = 4.4 + 1.9 * (i % 3);
    const at = beside(metres(T.start, soft) + 4 + Math.cos(angle) * away, Math.sin(angle) * away, 1.2 + 0.9 * ((i * 5) % 4) - 0.6);
    const radius = 0.62 + 0.1 * (i % 3);
    if (nearest(at).away < radius + 2.1) continue;
    add(at, radius, i % ENDINGS.length);
    signs.push({ at: at.clone().setY(at.y - radius - 0.24), height: 0.2, tile: i % ENDINGS.length, s: leaves[leaves.length - 1].s, away: leaves[leaves.length - 1].away });
  }
  // Within reach of somebody who leans: just past where their shoulder can get to, left and right in turn.
  const first = metres(T.light, false) + 24;
  for (let i = 0; i < REACHABLE; i++) {
    const s = first + ((LENGTH - 14 - first) * i) / (REACHABLE - 1);
    const side = i % 2 ? -1 : 1;
    add(beside(s, side * (OUT + 0.95), 1.5 + dip(s)), 0.5, (i * 5 + 2) % ENDINGS.length, side);
  }
  // Big ones a little further out, with what they were called.
  for (let i = 0; i < 26; i++) {
    const s = 22 + ((LENGTH - 30) * i) / 25;
    const side = (i >> 1) % 2 ? -1 : 1;
    const at = beside(s, side * (4.6 + 2.6 * random()), i % 2 ? 3.6 + random() * 1.5 : -0.4 + random());
    if (nearest(at).away < 3.8) continue;
    const radius = 1 + 0.5 * random();
    add(at, radius, (i * 7 + 1) % ENDINGS.length);
    signs.push({ at: at.clone().setY(at.y - radius - 0.45), height: 0.5, tile: (i * 7 + 1) % ENDINGS.length, s: leaves[leaves.length - 1].s, away: leaves[leaves.length - 1].away });
  }
  for (const [i, { at, radius }] of grown.entries()) {
    const away = nearest(at).away;
    if (away > 2.2 + radius) add(at, away > 30 ? radius * 1.7 : radius, (i * 5) % ENDINGS.length);
  }

  const uniforms = {
    uTime: { value: 0 },
    uKick: { value: 0 },
    uLit: { value: new THREE.Vector4(0, 0, 0, 0) },
    uRider: { value: new THREE.Vector3() },
    uFlare: { value: 0 },
    uRush: { value: new THREE.Vector3() },
  };
  await breathe();
  const dome = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      uniforms,
      depthTest: false,
      depthWrite: false,
      vertexShader: 'varying vec3 vRay; void main() { vec4 v = inverse(projectionMatrix) * vec4(position.xy, 1.0, 1.0); vRay = mat3(inverse(viewMatrix)) * (v.xyz / v.w); gl_Position = vec4(position.xy, 1.0, 1.0); }',
      fragmentShader: `${NIGHT}\nvarying vec3 vRay;
float dice(vec3 p) { p = fract(p * vec3(0.1031, 0.11369, 0.13787)); p += dot(p, p.yzx + 19.19); return fract((p.x + p.y) * p.z); }
void main() {
  vec3 d = normalize(vRay), c = night(d), q = d * 95.0, cell = floor(q);
  // Holes in the dark, high up. The next place is under them.
  float pick = dice(cell), off = length(fract(q) - 0.5 - 0.4 * (vec3(dice(cell + 3.0), dice(cell + 5.0), dice(cell + 9.0)) - 0.5));
  c += mix(vec3(1.0, 0.72, 0.42), vec3(0.62, 0.78, 1.0), dice(cell + 1.0)) * smoothstep(0.20, 0.03, off) * step(0.965, pick) * (pick - 0.955) * 60.0 * smoothstep(0.0, 0.35, d.y);
  gl_FragColor = vec4(c + vec3(0.11, 0.055, 0.012) * uLit.z * smoothstep(0.7, -0.4, d.y), 1.0);
}`,
    }),
  );
  dome.frustumCulled = false;
  dome.renderOrder = -1;
  const bough = new THREE.Mesh(
    sweep((s) => 0.33 + 0.05 * Math.sin(s * 1.9) + 0.04 * Math.sin(s * 5.3), -0.42, 14, 0.5, 0),
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader:
        'attribute float aS; varying vec3 vAt, vN, vLine; varying float vS, vRough; void main() { vAt = position; vN = normal; vS = aS; vRough = atan(normal.x, normal.y); vLine = position + vec3(0.0, 2.8, 0.0); gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }',
      fragmentShader: `${NIGHT}\nfloat vS2(float s) { return s; }\n${BARK}`,
    }),
  );
  const line = new THREE.Mesh(
    sweep(() => 0.075, -0.075, 10, 0.4, -0.12),
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: 'attribute float aS; varying vec3 vAt, vN; varying float vS; void main() { vAt = position; vN = normal; vS = aS; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
${NIGHT}
uniform float uTime, uKick; varying vec3 vAt, vN; varying float vS;
void main() {
  vec3 e = normalize(vAt - cameraPosition);
  float gold = litAt(vS, 1e4), top = clamp(vN.y * 0.6 + 0.5, 0.0, 1.0);
  float front = exp(-abs(vS - uLit.y) * 0.45) * step(0.5, uLit.w);
  float pulse = pow(0.5 + 0.5 * sin(vS * 0.55 - uTime * 21.0), 6.0);
  vec3 dead = vec3(0.045, 0.034, 0.045) + vec3(0.20, 0.05, 0.03) * pow(1.0 - clamp(-dot(vN, e), 0.0, 1.0), 3.0);
  vec3 lit = mix(vec3(1.5, 0.52, 0.08), vec3(2.9, 1.55, 0.46), top) * (1.0 + 0.35 * uKick + 0.8 * pulse);
  gl_FragColor = vec4(mix(dead, lit, gold) + vec3(3.0, 2.2, 1.2) * front, 1.0);
}`,
    }),
  );
  bough.frustumCulled = line.frustumCulled = false;
  const hung = hang(leaves, uniforms);
  const names = buildSigns(signs, uniforms);
  group.add(dome, branches(twigs, uniforms), bough, line, hung.mesh, names, motes(uniforms, random));

  return {
    group,
    leaves,
    uniforms,
    counts: { twigs: twigs.length, leaves: leaves.length },
    /** `touches` says which leaves were touched and when. */
    pose(touches: ReadonlyMap<number, number>) {
      for (const [i, { touch }] of leaves.entries()) {
        if (!touch) continue;
        // Until somebody reaches out for it, it goes on burning, however bright the line is.
        touched(hung.touched, i, touches.get(i) ?? -2);
      }
      hung.touched.needsUpdate = true;
    },
  };
}
const touched = (to: THREE.InstancedBufferAttribute, i: number, value: number) => to.setX(i, value);
