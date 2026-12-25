import * as THREE from 'three';
import { atOnce } from '../../concert/turns';

/** The number of endings the song counts, and how many of them are drawn. */
export const ENDINGS = 14_000_605;
const LEAVES = 200;
const TWIGS = 14;
const LEVELS = 7;
const BENDS = 5;
/** Of the first few hundred trees, the one that stands straightest. */
const SEED = 242;

export type TreePose = {
  /** The warm wave from root to tips: 0 not started, 1 every ending lit. */
  free: number;
  /** The one path from the opening. */
  path: number;
  /** The leaves let go and become the night sky. */
  lift: number;
  /** Overall brightness. */
  glow: number;
  /** Branches are drawn only as far as `free` has got. */
  grows?: boolean;
  /** 0 to 1: they go out, each in its own moment, from the top down. */
  out?: number;
  /** Everything within so many metres of a point is lit again. */
  back?: { x: number; z: number; radius: number };
  time: number;
  /** For the act that still asks for it. */
  soft?: boolean;
};

export function seeded(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Branch = { parent: number; from: number; points: THREE.Vector3[]; wide: number; start: number; end: number; level: number };

// Every limb divides the same way the trunk does, so the crown has detail at any distance.
export function grow(random: () => number) {
  const branches: Branch[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  const around = (axis: THREE.Vector3, tilt: number, turn: number) => {
    const side = new THREE.Vector3(axis.y, axis.z, axis.x).cross(axis).normalize();
    return axis.clone().applyAxisAngle(side, tilt).applyAxisAngle(axis, turn);
  };
  const extend = (parent: number, origin: THREE.Vector3, heading: THREE.Vector3, length: number, wide: number, level: number, travelled: number) => {
    const points = [origin.clone()];
    const at = origin.clone();
    const dir = heading.clone();
    for (let b = 0; b < BENDS; b++) {
      dir.add(new THREE.Vector3(random() - 0.5, (random() - 0.5) * 0.7, random() - 0.5).multiplyScalar(level === 0 ? 0.08 : 0.34));
      // Old limbs sag outward and young ones reach for the light.
      dir.addScaledVector(up, level < 2 ? -0.02 : 0.075 * (at.y < 440 ? 1 : -0.6)).normalize();
      at.addScaledVector(dir, length / BENDS);
      points.push(at.clone());
    }
    const end = travelled + length;
    const id = branches.push({ parent, from: 0, points, wide, start: travelled, end, level }) - 1;
    if (level === LEVELS) return;
    const children = level === 0 ? 7 : 3;
    const phase = random() * Math.PI * 2;
    for (let c = 0; c < children; c++) {
      const tilt = level === 0 ? 0.66 + 0.3 * random() : 0.3 + 0.42 * random();
      const fork = c === 0 && level > 0 ? at : points[level === 0 ? BENDS - (c % 2) : BENDS - (c % 3)];
      extend(
        id,
        fork,
        around(dir, c === 0 && level > 0 ? tilt * 0.45 : tilt, phase + (c / children) * Math.PI * 2 + random() * (level === 0 ? 0.25 : 0.6)),
        length * (level === 0 ? 1.12 : 0.7 + 0.14 * random()),
        wide * (level === 0 ? 0.5 : 0.62),
        level + 1,
        end,
      );
    }
  };
  extend(-1, new THREE.Vector3(0, -4, 0), up, 150, 15, 0, 0);
  return branches;
}

const leafVertex = /* glsl */ `
attribute float fate;
uniform float uFree, uLift, uGlow, uTime, uHeight, uSway, uMany, uOut;
uniform vec3 uCentre, uBack;
uniform vec4 uStand;
varying vec3 vColour;
// Integers, because a sine hash of a million neighbours lines the stars up in rows.
float hash(float key) {
  uint n = uint(gl_VertexID) * 747796405u + uint(key * 16.0 + 0.5) * 2891336453u;
  n = ((n >> ((n >> 28u) + 4u)) ^ n) * 277803737u;
  return float((n >> 22u) ^ n) / 4294967295.0;
}
void main() {
  float reach = fate, seed = hash(0.0) * 100.0;
  vec3 p = uStand.xyz + position * uStand.w;
  p += vec3(sin(uTime * 0.7 + seed * 40.0), sin(uTime * 0.9 + seed * 71.0), cos(uTime * 0.6 + seed * 23.0)) * 0.35 * uSway;
  // A star's direction: the whole sky above the horizon, crowded into one leaning band.
  float a = hash(1.0) * 6.2831853, band = step(hash(2.0), 0.6);
  float off = (hash(3.0) + hash(4.0) + hash(5.0) - 1.5) * 0.5;
  vec3 free = vec3(cos(a) * sqrt(1.0 - pow(hash(6.0), 2.0)), hash(6.0), sin(a) * sqrt(1.0 - pow(hash(6.0), 2.0)));
  vec3 along = normalize(vec3(0.62, 0.70, -0.36)), over = normalize(cross(along, vec3(0.5, -0.1, 1.0))), pole = cross(along, over);
  vec3 milky = normalize(along * cos(a) + over * sin(a) + pole * off);
  milky.y = abs(milky.y);
  vec3 star = uCentre + mix(free, milky, band) * 3000.0;
  float late = hash(7.0) * 0.45 + 0.25 * (1.0 - clamp(position.y / 560.0, 0.0, 1.0));
  float k = clamp((uLift * 1.7 - late), 0.0, 1.0);
  k = k * k * (3.0 - 2.0 * k);
  vec3 from = p - uStand.xyz;
  vec3 rise = p + (vec3(0.0, 260.0 * k, 0.0) + normalize(vec3(from.x, 60.0, from.z)) * 160.0 * k) * uStand.w;
  // On their way between the sky and the tree they wheel about its trunk.
  float wheel = 2.6 * k * k, wc = cos(wheel), ws = sin(wheel);
  rise.xz = uStand.xz + mat2(wc, ws, -ws, wc) * (rise.xz - uStand.xz);
  p = mix(rise, star, k * k * k);
  float gone = hash(13.0) * 0.72 + 0.24 * (1.0 - clamp(position.y / 700.0, 0.0, 1.0));
  float still = 1.0 - smoothstep(gone, gone + 0.04, uOut);
  float gutter = 1.6 * smoothstep(gone - 0.05, gone, uOut) * still;
  // The ring that lights them again runs over the water and up.
  float far = distance(p.xz, uBack.xy) + p.y * 0.5 + 60.0 * hash(14.0);
  float again = step(0.001, uBack.z) * smoothstep(far, far + 40.0, uBack.z);
  float alive = max(still, again) + gutter + 3.0 * again * exp(-max(0.0, uBack.z - far) / 90.0);
  vec4 view = viewMatrix * vec4(p, 1.0);
  float away = max(-view.z, 0.1);
  float metre = uHeight * projectionMatrix[1][1] * 0.5 / away;
  float size = mix(0.5 + 0.75 * hash(8.0), 4.2, k * k);
  float px = size * metre;
  gl_PointSize = clamp(px, 1.6, 42.0);
  float lit = smoothstep(reach - 0.02, reach + 0.10, uFree * 1.14);
  float front = exp(-pow((uFree * 1.14 - reach - 0.05) * 13.0, 2.0)) * step(0.001, uFree) * (1.0 - step(0.999, uFree));
  vec3 cold = mix(vec3(0.20, 0.30, 0.62), vec3(0.55, 0.60, 0.80), hash(9.0));
  float hue = hash(10.0);
  vec3 warm = mix(vec3(1.0, 0.50, 0.16), vec3(1.0, 0.82, 0.55), hue);
  warm = mix(warm, hue > 0.93 ? vec3(1.0, 0.30, 0.24) : hue < 0.05 ? vec3(0.45, 0.75, 1.0) : warm, 0.8);
  float bright = 0.35 + 1.5 * pow(hash(11.0), 5.0);
  vec3 leaf = mix(cold * 0.62, warm * 0.7, lit) * bright + warm * front * 0.6;
  float magnitude = pow(hash(12.0), 30.0) * 9.0 + 0.026 * band + 0.007;
  float haze = smoothstep(0.0, 0.10, normalize(star - uCentre).y);
  vec3 sky = mix(vec3(0.62, 0.74, 1.0), vec3(1.0, 0.86, 0.68), hue) * magnitude * haze;
  // A point smaller than a pixel is drawn at one and dimmed, so distance never flickers.
  float cover = min(1.0, (px * px) / (1.6 * 1.6));
  vColour = mix(leaf * min(1.0, cover * 1.5), sky, k * k) * uGlow * uMany * alive * smoothstep(0.5, 2.5, away);
  gl_Position = projectionMatrix * view;
}`;
const leafFragment = /* glsl */ `
varying vec3 vColour;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = exp(-d * d * 3.6) - 0.027;
  if (a <= 0.0) discard;
  gl_FragColor = vec4(vColour * a, 1.0);
}`;

/** A tree whose leaves are endings. Its trunk stands at the origin on the water. */
export function* treeInTurns(leavesPerTip = LEAVES) {
  const random = seeded(SEED);
  const branches = grow(random);
  yield;
  const longest = Math.max(...branches.map((b) => b.end)) + 26;
  const tips = branches.filter((b) => b.level === LEVELS);
  // The ending the act opens on hangs in the front of the crown, a little above the middle.
  const wish = new THREE.Vector3(24, 400, 900);
  const chosen = tips.reduce((best, b) => (b.points[BENDS].distanceTo(wish) < best.points[BENDS].distanceTo(wish) ? b : best));
  const onPath = new Set<Branch>();
  for (let b: Branch | undefined = chosen; b; b = branches[b.parent]) onPath.add(b);

  const places = new Float32Array(tips.length * leavesPerTip * 3);
  const fates = new Float32Array(tips.length * leavesPerTip);
  const hero = chosen.points[BENDS].clone().add(new THREE.Vector3(1.5, 1, 9));
  const twigs: { points: THREE.Vector3[]; start: number }[] = [];
  let n = 0;
  const p = new THREE.Vector3();
  for (const [index, tip] of tips.entries()) {
    if (index % 32 === 0) yield;
    let leaf = 0;
    for (let t = 0; t < TWIGS; t++) {
      const at = tip.points[1 + (t % BENDS)];
      const dir = new THREE.Vector3(random() - 0.5, random() - 0.35, random() - 0.5).normalize();
      const length = 9 + 15 * random();
      const middle = at
        .clone()
        .addScaledVector(dir, length * 0.5)
        .add(new THREE.Vector3(0, -length * 0.06, 0));
      const end = at.clone().addScaledVector(dir, length);
      twigs.push({ points: [at, middle, end], start: tip.end });
      const share = Math.floor(leavesPerTip / TWIGS) + (t < leavesPerTip % TWIGS ? 1 : 0);
      for (let l = 0; l < share; l++) {
        const k = 0.2 + 0.85 * Math.sqrt(random());
        const loose = 0.7 + 2.6 * k;
        p.lerpVectors(at, end, k).add(new THREE.Vector3(random() - 0.5, random() - 0.5, random() - 0.5).multiplyScalar(loose * 2));
        // Keep the first close-up to one light.
        if (p.distanceTo(hero) < 3.2)
          p.sub(hero)
            .setLength(3.2 + 2 * random())
            .add(hero);
        // Dealt out one per tip at a time, so any first part of the list is a thinner whole tree.
        const slot = leaf++ * tips.length + index;
        p.toArray(places, slot * 3);
        fates[slot] = (tip.end + 24 * k) / longest;
        n++;
      }
    }
  }
  const leaves = new THREE.BufferGeometry();
  leaves.setAttribute('position', new THREE.BufferAttribute(places, 3));
  leaves.setAttribute('fate', new THREE.BufferAttribute(fates, 1));

  yield;
  // Limbs are ribbons that face the camera; `along` is the direction they run.
  const strips: { a: THREE.Vector3; b: THREE.Vector3; wa: number; wb: number; ga: number; gb: number; path: number }[] = [];
  for (const branch of branches)
    for (let k = 0; k < BENDS; k++) {
      const at = (i: number) => (branch.start + ((branch.end - branch.start) * i) / BENDS) / longest;
      const width = (i: number) => branch.wide * (1 - (0.38 * i) / BENDS) + (branch.level === 0 ? 14 * Math.exp(-i * 1.7) : 0);
      strips.push({ a: branch.points[k], b: branch.points[k + 1], wa: width(k), wb: width(k + 1), ga: at(k), gb: at(k + 1), path: onPath.has(branch) ? 1 : 0 });
    }
  // A tree seen from far away does without its twigs.
  for (const twig of leavesPerTip === LEAVES ? twigs : [])
    for (let k = 0; k < 2; k++) strips.push({ a: twig.points[k], b: twig.points[k + 1], wa: 0.16 - k * 0.07, wb: 0.09 - k * 0.07, ga: (twig.start + k * 12) / longest, gb: (twig.start + k * 12 + 12) / longest, path: 0 });
  const last = chosen.points[BENDS];
  strips.push({ a: last, b: hero.clone().add(new THREE.Vector3(0, 0.32, -0.1)), wa: 0.5, wb: 0.02, ga: chosen.end / longest, gb: 1, path: 1 });
  yield;
  const ends = new Float32Array(strips.length * 8);
  const nature = new Float32Array(strips.length * 3);
  strips.forEach((s, i) => {
    ends.set([s.a.x, s.a.y, s.a.z, s.wa, s.b.x, s.b.y, s.b.z, s.wb], i * 8);
    nature.set([s.ga, s.gb, s.path], i * 3);
  });
  const limbs = new THREE.InstancedBufferGeometry();
  limbs.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0]), 3));
  limbs.setIndex([0, 1, 2, 2, 1, 3]);
  const buffer = new THREE.InstancedInterleavedBuffer(ends, 8);
  limbs.setAttribute('from', new THREE.InterleavedBufferAttribute(buffer, 4, 0));
  limbs.setAttribute('to', new THREE.InterleavedBufferAttribute(buffer, 4, 4));
  limbs.setAttribute('nature', new THREE.InstancedBufferAttribute(nature, 3));
  limbs.instanceCount = strips.length;

  const uniforms = {
    uStand: { value: new THREE.Vector4(0, 0, 0, 1) },
    uOut: { value: 0 },
    uBack: { value: new THREE.Vector3() },
    uGrows: { value: 0 },
    uFree: { value: 0 },
    uPath: { value: 0 },
    uLift: { value: 0 },
    uGlow: { value: 1 },
    uMany: { value: 1 },
    uTime: { value: 0 },
    uHeight: { value: 720 },
    uSway: { value: 1 },
    uCentre: { value: new THREE.Vector3() },
  };
  const additive = { uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending } as const;
  const crown = new THREE.Points(leaves, new THREE.ShaderMaterial({ ...additive, vertexShader: leafVertex, fragmentShader: leafFragment }));
  const wood = new THREE.Mesh(
    limbs,
    new THREE.ShaderMaterial({
      ...additive,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
attribute vec4 from, to;
attribute vec3 nature;
uniform float uHeight;
uniform vec3 uBack;
uniform vec4 uStand;
varying float vAcross, vReach, vPath, vThin, vRun, vNear, vAgain;
void main() {
  vec3 p = uStand.xyz + mix(from.xyz, to.xyz, position.y) * uStand.w;
  float wide = mix(from.w, to.w, position.y) * uStand.w;
  vec3 side = normalize(cross(to.xyz - from.xyz, cameraPosition - p) + 1e-6);
  // A limb is light and not wood, and nobody is ever poked in the eye by one.
  vNear = smoothstep(1.5, 9.0, distance(p, cameraPosition));
  float far = distance(p.xz, uBack.xy) + p.y * 0.5;
  vAgain = step(0.001, uBack.z) * smoothstep(far, far + 40.0, uBack.z) * (1.0 + 2.0 * exp(-max(0.0, uBack.z - far) / 90.0));
  float metre = uHeight * projectionMatrix[1][1] * 0.5 / max(-(viewMatrix * vec4(p, 1.0)).z, 0.1);
  float path = nature.z;
  float shown = max(wide * mix(1.0, 1.15, path), mix(1.3, 3.0, path) / metre);
  vThin = wide / shown;
  vAcross = position.x; vReach = mix(nature.x, nature.y, position.y); vPath = path; vRun = mix(from.y, to.y, position.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(p + side * position.x * shown * 0.5, 1.0);
}`,
      fragmentShader: /* glsl */ `
varying float vAcross, vReach, vPath, vThin, vRun, vNear, vAgain;
uniform float uFree, uPath, uLift, uGlow, uTime, uGrows, uOut;
void main() {
  float lit = smoothstep(vReach - 0.02, vReach + 0.10, uFree * 1.14);
  float front = exp(-pow((uFree * 1.14 - vReach - 0.03) * 15.0, 2.0)) * step(0.001, uFree) * (1.0 - step(0.999, uFree));
  float x = abs(vAcross);
  float edge = pow(x, 3.0) * 0.85 + 0.16;
  // Threads of light that wind up inside it, and each a little brighter where something runs along it.
  float bark = 0.0;
  for (int i = 0; i < 4; i++) {
    float wind = sin(vRun * (0.031 + 0.013 * float(i)) + float(i) * 1.9) * 0.78;
    float run = 0.5 + 0.5 * sin(vRun * 0.11 - uTime * (2.2 + 0.6 * float(i)) + float(i) * 2.4);
    bark += exp(-pow((vAcross - wind) * 11.0, 2.0)) * (0.45 + 1.3 * run * run * run);
  }
  bark = 0.3 + mix(0.45, bark, smoothstep(0.15, 0.7, vThin));
  vec3 c = mix(vec3(0.09, 0.14, 0.32), vec3(0.95, 0.46, 0.15), lit) * edge * bark * (1.0 - smoothstep(0.86, 1.0, x));
  c += vec3(1.0, 0.55, 0.2) * front * 0.55;
  c *= mix(0.10, 0.85, vThin);
  float gold = vPath * smoothstep(vReach - 0.02, vReach + 0.03, uPath * 1.05);
  float pulse = 0.8 + 0.5 * exp(-pow(fract(vReach * 2.0 - uTime * 0.6) * 6.0, 2.0));
  c += vec3(1.0, 0.70, 0.30) * gold * exp(-x * x * 7.0) * 1.9 * pulse;
  c *= mix(1.0, lit, uGrows) * vNear * max(1.0 - smoothstep(0.1, 0.8, uOut), vAgain);
  gl_FragColor = vec4(c * uGlow * (1.0 - smoothstep(0.05, 0.75, uLift)), 1.0);
}`,
    }),
  );
  const group = new THREE.Group();
  group.add(wood, crown);
  for (const part of [wood, crown]) {
    part.frustumCulled = false;
    part.onBeforeRender = (renderer, _scene, camera) => {
      const target = renderer.getRenderTarget();
      uniforms.uHeight.value = target ? target.viewport.w : renderer.domElement.height;
      uniforms.uCentre.value.setFromMatrixPosition(camera.matrixWorld).setY(0);
      (part.material as THREE.ShaderMaterial).uniformsNeedUpdate = true;
    };
  }
  return {
    group,
    /** Where the opening's single ending hangs. */
    hero,
    count: n,
    /** The ends of some of its twigs, for whatever hangs in it. */
    perches: tips.filter((_, i) => i % 41 === 0).map((tip) => tip.points[BENDS].clone()),
    /** Stands it somewhere else, as so many times its size. */
    stand(x: number, y: number, z: number, size: number) {
      uniforms.uStand.value.set(x, y, z, size);
    },
    /** Draw a quarter of the leaves, each brighter, for a reflection too soft to tell. */
    thin(on: boolean) {
      leaves.setDrawRange(0, on ? Math.floor(n / 4) : Infinity);
      uniforms.uMany.value = on ? 1.7 : 1;
    },
    update(pose: TreePose) {
      uniforms.uFree.value = pose.free;
      uniforms.uPath.value = pose.path;
      uniforms.uLift.value = pose.lift;
      uniforms.uGlow.value = pose.glow;
      uniforms.uTime.value = pose.time;
      uniforms.uSway.value = pose.soft ? 0 : 1;
      uniforms.uGrows.value = pose.grows ? 1 : 0;
      uniforms.uOut.value = pose.out ?? 0;
      uniforms.uBack.value.set(pose.back?.x ?? 0, pose.back?.z ?? 0, pose.back?.radius ?? 0);
      wood.visible = pose.lift < 0.76;
    },
    dispose() {
      for (const item of [leaves, limbs, crown.material, wood.material]) item.dispose();
    },
  };
}
export const makeTree = (leavesPerTip?: number) => atOnce(treeInTurns(leavesPerTip));
