import * as THREE from 'three';
import { BOW, drawn, sprung } from './bow';
import { CASCADE, flown, SEA, type Lane } from './cascade';
import { instanced, linear, material, solid, type Atmosphere } from './gloss';

const FROM = CASCADE.from;
const TURN = CASCADE.until;
const UNTIL = 33;
const RATE = 48;
/** The space the ribbons bounce about in. */
const ROOM = { min: new THREE.Vector3(-185, SEA + 4, -850), max: new THREE.Vector3(185, 170, -640) };
const FAMILIES = 6;

/** A triangle wave with its corners just taken off: 1 at x = 0. */
const reflected = (x: number) => Math.asin(0.965 * Math.cos(2 * Math.PI * x)) / Math.asin(0.965);
const WAYS = [
  { x: [4, 0], y: [6, 1], z: [10, 3] },
  { x: [6, 2], y: [4, 0], z: [8, 1] },
  { x: [8, 1], y: [4, 1], z: [6, 4] },
  { x: [4, 1], y: [8, 3], z: [12, 0] },
  { x: [6, 5], y: [4, 2], z: [8, 6] },
  { x: [8, 4], y: [6, 4], z: [4, 1] },
] as const;
function bouncing(family: number, beat: number, out: THREE.Vector3): THREE.Vector3 {
  const way = WAYS[family];
  const read = ([period, first]: readonly [number, number], axis: 'x' | 'y' | 'z') => THREE.MathUtils.lerp(ROOM.min[axis], ROOM.max[axis], 0.5 + 0.5 * reflected((beat - first) / period));
  return out.set(read(way.x, 'x'), read(way.y, 'y'), read(way.z, 'z'));
}

/** Every trail in the sky turns to light, bounces off the edges of space, and ties itself into one bow. */
export function ribbons(air: Atmosphere, plan: readonly Lane[]) {
  const columns = Math.ceil((UNTIL - FROM) * RATE);
  const at = new THREE.Vector3();
  const table = (rows: number, read: (row: number, beat: number) => THREE.Vector3) => {
    const data = new Float32Array(columns * rows * 4);
    for (let r = 0; r < rows; r++) for (let c = 0; c < columns; c++) read(r, FROM + c / RATE).toArray(data, (r * columns + c) * 4);
    const texture = new THREE.DataTexture(data, columns, rows, THREE.RGBAFormat, THREE.FloatType);
    texture.needsUpdate = true;
    return texture;
  };
  const paths = table(plan.length, (r, beat) => {
    flown(plan[r], beat, at);
    at.y += 3;
    return at;
  });
  const kin = table(FAMILIES, (r, beat) => bouncing(r, beat, at));
  const uniforms = {
    tPaths: { value: paths },
    tKin: { value: kin },
    uBeat: { value: 0 },
    uKick: { value: 0 },
    uTie: { value: 0 },
    uPull: { value: 0 },
    uOpen: { value: 0 },
    uTurned: { value: 0 },
    uShown: { value: 0 },
  };

  // The bow is one wide ribbon with a stripe for each of them, light stripes and dark side by side.
  const hsl = { h: 0, s: 0, l: 0 };
  const stripes = plan
    .map((lane, i) => ({ i, lane, key: new THREE.Color(lane.color).getHSL(hsl).h + (hsl.s < 0.25 ? 2 : 0) }))
    .slice(1)
    .sort((a, b) => a.key - b.key);
  const rowsOf = [...stripes.map((stripe, k) => ({ row: stripe.i, s: (k / (stripes.length - 1)) * 2 - 1, k, knot: 0 })), ...Array.from({ length: 24 }, (_, k) => ({ row: 0, s: (k / 23) * 2 - 1, k, knot: 1 }))];
  const long = 260;
  const strip = new THREE.PlaneGeometry(1, 1, long, 2);
  strip.translate(0.5, 0, 0);
  const strand = new Float32Array(rowsOf.flatMap(({ row, s, k, knot }) => [row, s, k % FAMILIES, knot]));
  const place = new Float32Array(rowsOf.map(({ k }) => Math.floor(k / FAMILIES) - 4));
  const skins = new Float32Array(rowsOf.flatMap(({ row, knot }) => linear(knot ? '#fff3b0' : plan[row].color)));

  // Undone, the knot turns out to be made of the same stripes as the rest.
  const lining = new Float32Array(rowsOf.flatMap(({ row, s, knot }) => linear(plan[knot ? stripes[Math.round((s * 0.5 + 0.5) * (stripes.length - 1))].i : row].color)));

  const mesh = solid(
    instanced(strip, rowsOf.length, { aStrand: [strand, 4], aPlace: [place, 1], aSkin: [skins, 3], aLining: [lining, 3] }),
    material(
      air,
      uniforms,
      /* glsl */ `attribute vec4 aStrand; attribute float aPlace; attribute vec3 aSkin, aLining;
uniform highp sampler2D tPaths, tKin;
uniform float uBeat, uTie, uPull, uShown, uOpen, uTurned;
varying vec3 vN, vP, vSkin; varying vec4 vAt; varying float vCut;
float gAlong;
const float PI1 = 3.14159265;
vec3 read(highp sampler2D t, float beat, int row) {
  float x = clamp((beat - ${FROM}.0) * ${RATE}.0, 0.0, ${columns - 2}.0);
  int i = int(x);
  return mix(texelFetch(t, ivec2(i, row), 0).xyz, texelFetch(t, ivec2(i + 1, row), 0).xyz, x - float(i));
}
vec3 flying(float beat) {
  return mix(read(tPaths, beat, int(aStrand.x)), read(tKin, beat, int(aStrand.z)), smoothstep(${TURN}.0, ${TURN + 0.9}, beat));
}
// Where the middle of the ribbon runs, in the bow's own space: x right, y up, z toward the camera. w is how gathered it is.
vec4 bow(float u, float s, out vec3 across) {
  if (aStrand.w > 0.5) {
    float a = (u - 0.5) * 2.0 * PI1 * 1.04;
    // Satin pulled round tight: it bunches into folds, and is narrowest where it goes over the top.
    float loose = smoothstep(0.0, 0.25, uOpen);
    float folds = cos(s * 7.5 + 1.3 * sin(a)) * (1.0 - loose);
    float bulge = (1.0 - 0.4 * s * s * s * s * (1.0 - loose)) * (1.0 + 0.1 * folds) * (1.0 + 6.4 * uOpen) * (1.0 + 0.25 * (1.0 - uPull));
    // Let go, it falls flat into a hoop that faces the camera.
    across = normalize(mix(vec3(1.0, 0.2 * cos(a), 0.0), vec3(0.0, sin(a), cos(a)), loose));
    vec3 k = vec3(3.5 * sin(a), 20.0 * sin(a) * bulge, 19.0 * cos(a) * bulge + 4.0 * (1.0 - uOpen));
    float c1 = cos(uTurned), s1 = sin(uTurned);
    across = vec3(across.x * c1 + across.z * s1, across.y, -across.x * s1 + across.z * c1);
    return vec4(k.x * c1 + k.z * s1, k.y, -k.x * s1 + k.z * c1, 0.5 - 0.14 * abs(sin(a)));
  }
  float side = u < 0.5 ? -1.0 : 1.0;
  float q = u < 0.5 ? 1.0 - u * 2.0 : u * 2.0 - 1.0;
  float puff = uPull;
  if (q < 0.62) {
    float p = q / 0.62;
    float around = 2.0 * PI1 * p;
    float reach = pow(sin(PI1 * p), 0.72);
    across = normalize(vec3(-side * 0.18, 0.84, 0.5 * cos(around * 0.5)));
    vec3 c = vec3(side * 158.0 * reach, 44.0 * sin(around) * (0.35 + 0.65 * reach) + 24.0 * reach, 30.0 * -sin(around) + 6.0);
    c *= vec3(mix(0.55, 1.0, puff), mix(1.5, 1.0, puff), 1.0);
    return vec4(c, mix(0.2, 1.0, pow(reach, 1.35)));
  }
  float t = (q - 0.62) / 0.38 * (1.0 - 0.17 * (1.0 - abs(s)));
  across = normalize(vec3(0.8, 0.42 * side, 0.42 * cos(t * 5.0)));
  vec3 c = vec3(side * (6.0 + 92.0 * pow(t, 0.9)), -8.0 - 84.0 * pow(t, 1.15) + 7.0 * sin(t * 6.0 - uBeat * PI1 * 0.5), -6.0 + 18.0 * t + 14.0 * t * sin(t * 5.2 - uBeat * PI1 * 0.5));
  return vec4(c, mix(0.2, 0.62, smoothstep(0.0, 0.55, t)));
}
vec3 laid(float u, out vec3 across, out float wide, out float tied) {
  float spread = mix(8.6, 2.5, smoothstep(${TURN}.2, ${TURN + 1.7}, uBeat));
  float beat = uBeat - u * min(spread, max(uBeat - ${FROM}.0, 0.0));
  vec3 free = flying(beat);
  // The ribbon runs into the bow along its own length, so the bow is written in one stroke.
  float w = aStrand.w > 0.5 ? (uTie * 5.0 - 4.0) - (1.0 - u) : uTie * 1.32 - 0.05 * abs(aStrand.y) - u;
  float lead = aStrand.w > 0.5 ? 0.2 : 0.3;
  tied = smoothstep(-lead, 0.0, w);
  vec3 out1;
  vec4 b = bow(clamp(w, 0.0, aStrand.w > 0.5 ? u : 1.0 - u), aStrand.y, out1);
  vec3 center = vec3(${BOW.center.x.toFixed(1)}, ${BOW.center.y.toFixed(1)}, ${BOW.center.z.toFixed(1)});
  vec3 there = center + vec3(-b.x, b.y, -b.z) * ${BOW.size};
  gAlong = clamp(w, 0.0, aStrand.w > 0.5 ? 1.0 : 1.0 - u);
  if (aStrand.w < 0.5) {
    // Drawn aside like a pair of curtains, the hem trailing behind.
    float side = gAlong < 0.5 ? 1.0 : -1.0;
    float low = clamp((center.y + 60.0 - there.y) / 200.0, 0.0, 1.0);
    there.x += side * 330.0 * uOpen * (1.0 - 0.25 * low);
    there.y += uOpen * 40.0 * (0.5 - low);
    there.z -= 22.0 * uOpen * sin(there.y * 0.06 + uBeat * 5.0 + aStrand.y * 2.0);
  }
  out1 = vec3(-out1.x, out1.y, -out1.z);
  across = out1;
  wide = b.w;
  // Pleats: where it is gathered the stripes fold over each other instead of thinning.
  there += vec3(0.0, 0.0, -1.0) * sin(aStrand.y * 15.0) * 6.0 * (1.0 - b.w) * (1.0 - aStrand.w);
  return mix(free, there, tied);
}
void main() {
  float u = position.x;
  vec3 out1, out2; float wide, tied, w2, t2;
  vec3 c = laid(u, out1, wide, tied);
  vCut = aStrand.w > 0.5 ? 1.0 : abs(gAlong - 0.5);
  vec3 e = laid(min(u + 0.004, 1.0), out2, w2, t2);
  vec3 f = laid(max(u - 0.004, 0.0), out2, w2, t2);
  vec3 along = normalize(e - f + 1e-5);
  vec3 eye = normalize(cameraPosition - c);
  float twist = 0.75 * sin(uBeat * 0.6 - u * 5.0 + aStrand.z * 1.7);
  vec3 flat1 = normalize(cross(along, eye) + 1e-4);
  flat1 = flat1 * cos(twist) + cross(along, flat1) * sin(twist);
  float beatHere = uBeat - u * 4.0;
  float together = smoothstep(${TURN}.0, ${TURN + 1.4}, uBeat);
  float half1 = mix(mix(0.8, 1.9, together) * smoothstep(12.0, 70.0, length(cameraPosition - c)), 31.0 * ${BOW.size} * wide * mix(0.036, mix(0.07, 0.0436, smoothstep(0.0, 0.25, uOpen)), aStrand.w), tied);
  vec3 across = normalize(mix(flat1 * (dot(flat1, out1) < 0.0 ? -1.0 : 1.0), out1, tied));
  float lateral = mix(aPlace * 3.0 * together, aStrand.y * 31.0 * ${BOW.size} * wide, tied);
  vP = c + across * (lateral + position.y * 2.0 * half1);
  float fold = cos(aStrand.y * 15.0) * (1.0 - wide) * (1.0 - aStrand.w) * 0.55 + aStrand.w * (aStrand.y * 0.6 + 1.15 * sin(aStrand.y * 7.5 + 1.3 * sin((u - 0.5) * 6.53)) * (1.0 - smoothstep(0.0, 0.25, uOpen))) + 0.22 * cos(aStrand.y * 6.0 + u * 5.0);
  vN = normalize(cross(along, across) + across * mix(position.y * 0.5, fold, tied));
  vSkin = mix(aSkin, aLining, smoothstep(0.0, 0.12, uOpen));
  vAt = vec4(u, position.y * 2.0, tied, aStrand.w);
  gl_Position = uShown <= 0.0 || (aStrand.w > 0.5 && abs(aStrand.y) > 0.05 && tied < 0.02) ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(vP, 1.0);
}`,
      /* glsl */ `varying vec3 vN, vP, vSkin; varying vec4 vAt; varying float vCut; uniform float uBeat, uKick, uShown, uOpen;
void main() {
  // Undone, it is two ribbons.
  if (vCut < 0.005 * step(0.001, uOpen)) discard;
  float loose = smoothstep(0.0, 0.25, uOpen);
  vec3 toEye = cameraPosition - vP;
  vec3 v = normalize(toEye);
  vec3 n = normalize(vN);
  bool back = dot(n, v) < 0.0;
  if (back) n = -n;
  float tail = mix(smoothstep(1.0, 0.72, vAt.x), 1.0, vAt.z);
  if (tail * uShown < 0.02) discard;
  float run = fract(vAt.x * 2.0 - uBeat * 0.5);
  float pulse = exp(-pow((run - 0.5) * 7.0, 2.0));
  float sheen = pow(1.0 - abs(dot(n, normalize(v + uSunAt))), 2.0);
  vec3 c = candy(vSkin, n, v, 0.12) * 0.8 + vSkin * (0.3 + 0.6 * pulse + 0.25 * uKick) + (vSkin * 0.5 + 0.5) * sheen * 0.14;
  if (back) c *= mix(1.0, 0.62, vAt.z * (1.0 - vAt.w));
  // The knot is the plainest thing in the sky, so its folds are drawn by the light alone.
  if (vAt.w > 0.5) c = mix(c, candy(vSkin, n, v, 0.0) * (0.95 + 0.75 * max(dot(n, normalize(vec3(-0.4, 0.8, -0.5))), 0.0)) + vec3(1.0) * pow(max(dot(n, normalize(v + vec3(-0.35, 0.8, -0.3))), 0.0), 26.0) * 0.55 * (1.0 - loose), vAt.z);
  gl_FragColor = vec4(mix(heaven(-v), distant(c, toEye * 0.35), tail * uShown), 1.0);
}`,
      { side: THREE.DoubleSide },
    ),
  );

  // Where a ribbon meets the edge of space, the edge rings.
  type Hit = { at: THREE.Vector3; axis: number; beat: number; family: number };
  const hits: Hit[] = [];
  WAYS.forEach((way, family) => {
    (['x', 'y', 'z'] as const).forEach((axis, k) => {
      const [period, first] = way[axis];
      for (let beat = first; beat < BOW.tight; beat += period / 2) if (beat >= TURN + 1) hits.push({ at: bouncing(family, beat, new THREE.Vector3()), axis: k, beat, family });
    });
  });
  const edges = solid(
    instanced(new THREE.PlaneGeometry(2, 2), hits.length, {
      aAt: [new Float32Array(hits.flatMap(({ at: p, beat }) => [...p.toArray(), beat])), 4],
      aAxis: [new Float32Array(hits.map(({ axis }) => axis)), 1],
    }),
    material(
      air,
      uniforms,
      /* glsl */ `attribute vec4 aAt; attribute float aAxis; uniform float uBeat; varying vec3 vRing;
void main() {
  float age = uBeat - aAt.w;
  vec3 p = aAxis < 0.5 ? vec3(0.0, position.y, position.x) : aAxis < 1.5 ? vec3(position.x, 0.0, position.y) : position;
  vRing = vec3(position.xy, exp(-1.5 * age));
  gl_Position = age < 0.0 || age > 3.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(aAt.xyz + p * 70.0 * (1.0 - exp(-1.6 * age)), 1.0);
}`,
      /* glsl */ `varying vec3 vRing;
void main() {
  float r = length(vRing.xy);
  float w = smoothstep(0.05, 0.0, abs(r - 0.94)) + 0.5 * smoothstep(0.035, 0.0, abs(r - 0.72)) + 0.3 * smoothstep(0.03, 0.0, abs(r - 0.5)) + 0.12 * smoothstep(0.94, 0.0, r);
  gl_FragColor = vec4(vec3(0.55, 0.88, 1.0) * w * vRing.z, 1.0);
}`,
      { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide },
    ),
  );
  const group = new THREE.Group().add(mesh, edges);
  return {
    group,
    update(beat: number, kick: number) {
      uniforms.uBeat.value = beat;
      uniforms.uKick.value = kick;
      uniforms.uShown.value = THREE.MathUtils.smoothstep(beat, TURN - 0.3, TURN + 0.7);
      // Tied loop by loop: the first on one beat, the second on the next, the knot on the downbeat.
      const { smoothstep } = THREE.MathUtils;
      uniforms.uTie.value = 0.4 * smoothstep(beat, BOW.gather, 26) + 0.28 * smoothstep(beat, 26.15, 27) + 0.32 * smoothstep(beat, 27.1, BOW.tight);
      uniforms.uPull.value = sprung(beat);
      uniforms.uOpen.value = drawn(beat);
      uniforms.uTurned.value = (Math.PI / 2) * smoothstep(beat, BOW.open, BOW.open + 1.3);
      group.visible = beat > TURN - 0.4;
    },
    dispose() {
      paths.dispose();
      kin.dispose();
    },
  };
}
