import * as THREE from 'three';
import type { Solid } from '../../concert/venue';
import { roundedBox } from '../../toon';
import { PICTURE } from '../desk/spring';
import { CUSHION, MONITOR, SHELL } from './way';

type Shared = Record<string, THREE.IUniform>;

const { left: WALL, right: RIGHT, back: BACK, front: FRONT, top: TOP } = SHELL;
const PANE = { y: [1.25, 2.35], z: [-2.7, -1.3] } as const;
const DESK = { x: 2.9, z: 0.9 } as const;
const CHAIR = { x: 2.3, z: 1.85 } as const;
export const FURNITURE: readonly Solid[] = [
  { x: DESK.x, z: DESK.z, half: [0.8, 0.42], top: 0.76, yaw: 0.25 },
  { x: CHAIR.x, z: CHAIR.z, radius: 0.3, top: 0.5 },
  { x: WALL - 0.2, z: 4, half: [0.2, 9], top: 9 },
  { x: RIGHT + 0.2, z: 4, half: [0.2, 9], top: 9 },
  { x: 0, z: BACK + 0.2, half: [9, 0.2], top: 9 },
];

/** For every metre in from the window the moonlight has come down this much, and this much towards the owner: on to him, and on to the cushion next to him. */
const FALLS = [0.5, 0.7] as const;
const MOON = new THREE.Vector3(-1, FALLS[0], -FALLS[1]).normalize();
const MIDDLE = [(PANE.y[0] + PANE.y[1]) / 2, (PANE.z[0] + PANE.z[1]) / 2] as const;
const LANDS = new THREE.Vector3(WALL + MIDDLE[0] / FALLS[0], 0, MIDDLE[1] + (MIDDLE[0] / FALLS[0]) * FALLS[1]);
const vec = (v: THREE.Vector3) =>
  `vec3(${v
    .toArray()
    .map((n) => n.toFixed(4))
    .join(', ')})`;
/** Which part of the window the moonlight at a point has come through. */
const THROUGH = /* glsl */ `
vec2 through(vec3 p) { float t = p.x - (${WALL.toFixed(2)}); return vec2(p.y + ${FALLS[0].toFixed(2)} * t, p.z - ${FALLS[1].toFixed(2)} * t); }`;

/** Where a ray from p along d meets the glass, as a place in the picture and the distance to it. */
export const ONTO = /* glsl */ `
uniform vec4 glass;
vec3 onto(vec3 p, vec3 d) { float t = (glass.w - p.z) / d.z; vec3 q = p + d * t; return vec3(q.x / glass.x + 0.5, (q.y - glass.z) / glass.y + 0.5, t); }`;

/** Stars, the same ones through the window and the door. */
const STARS = /* glsl */ `
float stars(vec3 d) {
  vec2 p = vec2(atan(d.z, d.x) * 26.0, d.y * 30.0);
  vec2 cell = floor(p);
  vec3 h = fract(sin(vec3(dot(cell, vec2(127.1, 311.7)), dot(cell, vec2(269.5, 183.3)), dot(cell, vec2(419.2, 371.9)))) * 43758.5453);
  return step(0.62, h.z) * smoothstep(0.075, 0.02, length(fract(p) - 0.15 - 0.7 * h.xy)) * (0.3 + h.x);
}`;

// The light of a wall of picture comes from what is near, not from all its thirteen metres.
const SPAN = '#define SPAN vec2(6.0, 4.5)';
/** Everything flat in the room is lit by the picture alone, taken as nine lamps, and keeps the shadows of the two who sit in front of it. */
const LIT = /* glsl */ `
${SPAN}
// Only the light of the spring gets as far as the ceiling.
#define DARK smoothstep(4.3, 2.2, vAt.y)
varying vec3 vAt;
flat varying vec4 vLamp[9];
uniform vec3 globe, body, head, trunk;
uniform float bright, moon, beam;
uniform vec4 wave, star, stirred[4];
uniform vec3 fresh;
${ONTO}
${PICTURE}
${STARS}
${THROUGH}
float past(vec3 p, vec3 d, vec3 c, vec3 r, float soft) {
  vec3 a = (p - c) / r, b = d / r;
  float t = max(0.0, -dot(a, b) / dot(b, b));
  return smoothstep(1.0 - soft, 1.0 + soft, length(a + b * t));
}
float open(vec3 p, vec3 d, float soft) {
  return past(p, d, globe, vec3(0.27), soft) * past(p, d, body, vec3(0.27, 0.42, 0.30), soft) * past(p, d, head, vec3(0.17, 0.2, 0.17), soft) * past(p, d, trunk, vec3(0.25, 0.42, 0.2), soft);
}
/** The spring as light on whatever is round the glass: its rings, further out with every strip, and the crest of the newest. */
vec3 poured(vec3 p) {
  if (wave.w <= 0.0) return vec3(0.0);
  vec2 off = vec2(p.x, p.z - ${MONITOR.z.toFixed(2)});
  float r = length(off) + 0.85 * max(0.0, p.y);
  float a = atan(off.x, off.y);
  float bump = 0.0, glint = 0.0;
  for (int i = 0; i < 4; i++) {
    float d = distance(p, stirred[i].xyz), t = stirred[i].w;
    if (t < 0.0 || t > 4.0) continue;
    float w = d - 3.4 * t;
    float on = smoothstep(4.0, 3.0, t) * exp(-t * 0.9) / (1.0 + 0.1 * d);
    bump += on * sin(w * 9.0) * exp(-w * w * 3.0);
    glint += on * (exp(-w * w * 60.0) + 0.6 * exp(-(w + 0.4) * (w + 0.4) * 90.0) + 0.35 * exp(-(w + 0.75) * (w + 0.75) * 120.0));
  }
  float thread = texture2D(grain, vec2(a * 0.42, r * 0.05 - clock * 0.004)).r + 0.5 * texture2D(grain, vec2(a * 1.3 + 0.3, r * 0.13 + clock * 0.006)).g - 0.75;
  // Every strip moves the shores of it further out.
  float shore = r * mix(1.55, 0.72, wave.z / 11.5) + 1.3 * thread * smoothstep(0.8, 3.0, r) + 0.45 * bump;
  vec3 c = mix(vec3(0.02, 0.10, 0.60), vec3(0.03, 0.36, 0.86), smoothstep(0.5, 1.5, shore));
  c = mix(c, vec3(0.06, 0.66, 0.62), smoothstep(1.5, 2.1, shore));
  c = mix(c, vec3(0.86, 0.66, 0.10), smoothstep(2.1, 2.7, shore));
  c = mix(c, vec3(1.0, 0.34, 0.04), smoothstep(2.8, 3.9, shore));
  c = mix(c, vec3(0.74, 0.08, 0.05), smoothstep(4.2, 6.5, shore));
  // Light that has come through water moves, and is brightest in thin lines.
  float ripple = abs(texture2D(grain, off * 0.21 + vec2(clock * 0.021, -clock * 0.013) + 0.06 * bump).r - texture2D(grain, off * 0.19 - vec2(clock * 0.016, clock * 0.022) + p.y * 0.17).g);
  float lines = pow(1.0 - smoothstep(0.0, 0.20, ripple), 3.0);
  // Past where it has got to there is a glimmer of it from the first wave on, for whoever is looking that way.
  float stays = wave.w * mix(0.34, 1.0, smoothstep(0.7, -0.7, r - wave.z)) * (0.36 + 1.7 * lines + 0.5 * wave.y) / (1.0 + 0.012 * r * r);
  float crest = wave.y * exp(-3.2 * (r - wave.x) * (r - wave.x)) * step(0.001, wave.y);
  return c * stays * (1.0 + 2.2 * glint) + (c + vec3(0.40, 0.34, 0.26)) * 1.7 * glint * step(0.001, wave.w) + (fresh * 1.2 + 0.1) * crest * (0.8 + 0.9 * lines);
}
vec3 lit(vec3 p, vec3 n, float soft) {
  vec3 c = vec3(0.0);
  float dark = DARK;
  vec3 spring = poured(p) * 0.75;
  if (dark <= 0.0) return spring;
  vec2 span = min(glass.xy, SPAN);
  // As small as the monitor the corners and the middle do for all nine. The rest come in as it grows.
  float rest = smoothstep(1.4, 2.6, glass.x);
  for (int i = 0; i < 9; i++) {
    float share = (i & 1) == 1 ? rest : (9.0 - 4.0 * rest) / 5.0;
    if (share <= 0.0) continue;
    vec3 to = vec3((float(i % 3) - 1.0) / 3.0 * span.x, vLamp[i].w, glass.w) - p;
    float l = length(to);
    to /= l;
    c += share * vLamp[i].rgb * max(0.0, dot(to, n)) * max(0.0, -to.z) * span.x * span.y / 12.0 / (0.35 + l * l) * open(p, to, soft);
  }
  // Most of it comes from the middle, so whoever sits there throws a shadow with an edge to it.
  vec3 middle = normalize(vec3(0.0, min(glass.z, 1.5), glass.w) - p);
  // The moon's patch on the boards lights the rest of the room a very little.
  vec3 patch_ = ${vec(LANDS)} - p;
  float off = length(patch_);
  vec3 moonlit = vec3(0.045, 0.080, 0.170) * moon * beam * (0.25 + 0.75 * max(0.0, dot(patch_ / off, n))) / (1.5 + off * off);
  vec3 up = star.xyz - p;
  float near = dot(up, up);
  vec3 ember = vec3(1.0, 0.50, 0.16) * star.w * max(0.0, 0.8 * dot(up, n) / sqrt(near) + 0.2) / (0.5 + near);
  float shade = open(p, middle, soft * 0.6);
  return spring * mix(0.4, 1.0, shade) + dark * (moonlit + ember + c * bright * mix(vec3(1.0), vec3(1.45, 1.0, 0.66), smoothstep(2.0, 10.0, glass.x)) * mix(0.3, 1.0, shade));
}`;
// The colour and the height of each of the nine, once for a whole wall.
const vertexShader = /* glsl */ `
${SPAN}
varying vec3 vAt;
flat varying vec4 vLamp[9];
uniform vec4 glass;
${PICTURE}
void main() {
  vec2 span = min(glass.xy, SPAN);
  for (int i = 0; i < 9; i++) {
    vec2 at = (vec2(float(i % 3), float(i / 3)) - 1.0) / 3.0 * span;
    float y = max(0.15, glass.z + at.y);
    vLamp[i] = vec4(picture(vec2(at.x / glass.x, (y - glass.z) / glass.y) + 0.5, 7.0), y);
  }
  vec4 p = modelMatrix * vec4(position, 1.0);
  vAt = p.xyz;
  gl_Position = projectionMatrix * viewMatrix * p;
}`;

/** A cushion somebody has sat on before. */
function cushion(color: string) {
  const geometry = new THREE.SphereGeometry(1, 48, 24);
  const at = geometry.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < at.count; i++) {
    const [x, y, z] = [at.getX(i), at.getY(i), at.getZ(i)];
    const square = 1 / Math.max(1e-4, (Math.abs(x) ** 5 + Math.abs(z) ** 5) ** 0.2 / Math.max(1e-4, Math.hypot(x, z)));
    const dent = Math.exp(-(x * x + z * z) * 5) * 0.3;
    at.setXYZ(i, x * square * 0.3, (Math.sign(y) * Math.abs(y) ** 0.7 * (1 - dent) + 1) * CUSHION * 0.62, z * square * 0.3);
  }
  geometry.computeVertexNormals();
  return new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness: 0.95 }));
}

export function buildRoom(shared: Shared, glass: THREE.IUniform<THREE.Vector4>) {
  const uniforms = {
    ...shared,
    glass,
    globe: { value: new THREE.Vector3() },
    body: { value: new THREE.Vector3() },
    head: { value: new THREE.Vector3() },
    trunk: { value: new THREE.Vector3() },
    bright: { value: 1 },
    moon: { value: 2.2 },
    /** What every strip throws into the room: `thrown` in `way.ts`, and the colour of the newest. */
    wave: { value: new THREE.Vector4() },
    fresh: { value: new THREE.Color() },
    /** The star on its way to the glass, and how strong. */
    star: { value: new THREE.Vector4() },
    /** Where the owner has put a hand or a foot in the light, and how many seconds ago. */
    stirred: { value: Array.from({ length: 4 }, () => new THREE.Vector4(0, 0, 0, -1)) },
    /** How much of the moonlight gets past the picture. */
    beam: { value: 1 },
  };
  const surface = (geometry: THREE.BufferGeometry, main: string) =>
    new THREE.Mesh(
      geometry,
      new THREE.ShaderMaterial({
        uniforms,
        vertexShader,
        fragmentShader: `${LIT}\nvoid main() {\n// Behind the picture once it is wider than the room, where nobody sees it.\nif (glass.x > 11.0 && vAt.z < glass.w - 0.02) discard;\n${main}}`,
      }),
    );
  const within = ([from, to]: readonly [number, number], at: string) => `smoothstep(${from.toFixed(3)}, ${(from + 0.03).toFixed(3)}, ${at}) * smoothstep(${to.toFixed(3)}, ${(to - 0.03).toFixed(3)}, ${at})`;
  const beside = ([from, to]: readonly [number, number], at: string) => `smoothstep(0.02, 0.04, abs(${at} - ${((from + to) / 2).toFixed(3)}))`;
  const pane = `${within(PANE.y, 'w.x')} * ${within(PANE.z, 'w.y')}`;
  const bars = `${beside(PANE.y, 'w.x')} * ${beside(PANE.z, 'w.y')}`;

  // Boards, polished by socks, that hold the picture and lose it round whoever sits in front.
  const floor = surface(
    new THREE.PlaneGeometry(60, 60).rotateX(-Math.PI / 2),
    /* glsl */ `
    vec3 eye = normalize(vAt - cameraPosition);
    float worn = texture2D(grain, vAt.xz * 0.31).r;
    float board = vAt.x / 0.17;
    float along = vAt.z * 0.05 + floor(board) * 0.37;
    float wood = texture2D(grain, vec2(vAt.x * 1.9, along)).g;
    float close = smoothstep(9.0, 3.0, length(vAt - cameraPosition));
    float thin = fwidth(board);
    float gap = mix(1.0, smoothstep(0.0, 0.035 + thin, min(fract(board), 1.0 - fract(board))), close * smoothstep(0.35, 0.08, thin));
    vec3 n = normalize(vec3((texture2D(grain, vAt.xz * 0.83).rg - 0.5) * 0.03 + vec2((fract(board) - 0.5) * 0.02, 0.0), 1.0)).xzy;
    vec3 d = reflect(eye, n);
    vec3 c = vec3(0.0);
    if (d.z < -0.001) {
      vec3 hit = onto(vAt, d);
      float fresnel = 0.03 + 0.7 * pow(1.0 - max(0.0, -eye.y), 5.0);
      // The further its light has come, the softer the edge of it.
      vec2 rim = smoothstep(vec2(0.0), vec2(0.02 + 0.07 * hit.z), min(hit.xy, 1.0 - hit.xy) * glass.xy);
      c += picture(hit.xy, clamp(2.5 + 1.6 * hit.z, 0.0, 7.0)) * rim.x * rim.y * fresnel * open(vAt, d, 0.12) * (0.5 + 0.6 * worn) * gap;
    }
    c += lit(vAt, vec3(0.0, 1.0, 0.0), 0.25) * mix(vec3(0.34, 0.22, 0.15), vec3(0.62, 0.45, 0.32), wood) * gap;
    // The moon, through the window and down across the boards.
    vec2 w = through(vAt);
    c += vec3(0.040, 0.068, 0.135) * ${pane} * ${bars} * (0.4 + wood) * gap * moon * beam * open(vAt, ${vec(MOON)}, 0.10);
    gl_FragColor = vec4(c, 1.0);`,
  );
  const left = surface(
    new THREE.PlaneGeometry(13, TOP).rotateY(Math.PI / 2).translate(WALL, TOP / 2, 1.5),
    /* glsl */ `
    vec2 w = vAt.yz;
    float opening = ${pane};
    float sash = ${bars};
    vec3 night = mix(vec3(0.022, 0.044, 0.115), vec3(0.008, 0.017, 0.055), smoothstep(${PANE.y[0].toFixed(3)}, ${PANE.y[1].toFixed(3)}, w.x));
    vec3 to = normalize(vAt - cameraPosition);
    float disc = dot(to, ${vec(MOON)});
    night += vec3(0.85, 0.90, 1.0) * smoothstep(0.9990, 0.9993, disc) + vec3(0.05, 0.08, 0.16) * pow(max(0.0, disc), 60.0);
    night += vec3(0.45, 0.55, 0.8) * stars(to);
    vec3 c = lit(vAt, vec3(1.0, 0.0, 0.0), 0.35) * 0.30 * (0.8 + 0.3 * texture2D(grain, vAt.zy * 0.4).r);
    c = mix(c, mix(vec3(0.003, 0.004, 0.008), night * moon, sash), opening);
    gl_FragColor = vec4(c, 1.0);`,
  );
  const right = surface(new THREE.PlaneGeometry(13, TOP).rotateY(-Math.PI / 2).translate(RIGHT, TOP / 2, 1.5), 'gl_FragColor = vec4(lit(vAt, vec3(-1.0, 0.0, 0.0), 0.35) * 0.30 * (0.8 + 0.3 * texture2D(grain, vAt.zy * 0.4 + 0.5).r), 1.0);');
  const back = surface(
    new THREE.PlaneGeometry(RIGHT - WALL, TOP).rotateY(Math.PI).translate((RIGHT + WALL) / 2, TOP / 2, BACK),
    /* glsl */ `
    float door = step(abs(vAt.x - 0.15), 0.5) * step(vAt.y, 2.1);
    float trim = step(abs(vAt.x - 0.15), 0.58) * step(vAt.y, 2.18) - door;
    vec3 c = lit(vAt, vec3(0.0, 0.0, -1.0), 0.2) * (0.75 + 0.25 * trim) * (0.85 + 0.3 * texture2D(grain, vAt.xy * 0.4).r);
    c = mix(c, (vec3(0.006, 0.013, 0.040) * (0.6 + 0.3 * vAt.y) + vec3(0.45, 0.55, 0.8) * stars(normalize(vAt - cameraPosition))) * moon, door);
    gl_FragColor = vec4(c, 1.0);`,
  );

  const front = surface(
    new THREE.PlaneGeometry(RIGHT - WALL, TOP).translate((RIGHT + WALL) / 2, TOP / 2, FRONT),
    'gl_FragColor = vec4(lit(vAt, vec3(0.0, 0.0, 1.0), 0.35) * 0.42 * (0.8 + 0.3 * texture2D(grain, vAt.xy * 0.4 + 0.2).r), 1.0);',
  );

  const ceiling = surface(
    new THREE.PlaneGeometry(RIGHT - WALL, BACK - FRONT).rotateX(Math.PI / 2).translate((RIGHT + WALL) / 2, TOP, (BACK + FRONT) / 2),
    'gl_FragColor = vec4(lit(vAt, vec3(0.0, -1.0, 0.0), 0.35) * 0.30 * (0.8 + 0.3 * texture2D(grain, vAt.xz * 0.4).r), 1.0);',
  );

  const group = new THREE.Group();
  group.add(floor, left, right, back, front, ceiling);
  const wood = new THREE.MeshStandardMaterial({ color: '#8a5f3f', roughness: 0.5 });
  const cloth = new THREE.MeshStandardMaterial({ color: '#3f5c8c', roughness: 0.9 });
  const metal = new THREE.MeshStandardMaterial({ color: '#70757e', roughness: 0.35, metalness: 0.6 });
  const put = (geometry: THREE.BufferGeometry, material: THREE.Material, parent: THREE.Object3D, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  };
  const desk = new THREE.Group();
  desk.position.set(DESK.x, 0, DESK.z);
  desk.rotation.y = 0.25;
  put(roundedBox(1.6, 0.05, 0.8, 0.02), wood, desk, 0, 0.73, 0);
  for (const [x, z] of [
    [-0.72, -0.32],
    [0.72, -0.32],
    [-0.72, 0.32],
    [0.72, 0.32],
  ])
    put(roundedBox(0.06, 0.71, 0.06, 0.015), wood, desk, x, 0.355, z);
  const chair = new THREE.Group();
  chair.position.set(CHAIR.x, 0, CHAIR.z);
  chair.rotation.y = 2.5;
  put(roundedBox(0.48, 0.09, 0.46, 0.04), cloth, chair, 0, 0.48, 0);
  put(roundedBox(0.44, 0.5, 0.08, 0.04), cloth, chair, 0, 0.84, -0.24).rotation.x = -0.12;
  put(new THREE.CylinderGeometry(0.025, 0.025, 0.42, 12), metal, chair, 0, 0.25, 0);
  for (let i = 0; i < 5; i++) {
    const foot = put(roundedBox(0.04, 0.035, 0.28, 0.012), metal, chair, 0.13 * Math.sin(i * 1.2566), 0.05, 0.13 * Math.cos(i * 1.2566));
    foot.rotation.y = i * 1.2566;
  }
  // The monitor was carried down from the desk, as far as its cable goes.
  const run = [
    [2.5, 0.72, 0.52],
    [2.42, 0.02, 0.42],
    [1.7, 0.014, 0.75],
    [1.5, 0.014, -0.2],
    [1.1, 0.014, -1.0],
    [0.5, 0.05, -2.0],
  ].map(([x, y, z]) => new THREE.Vector3(x, y, z));
  put(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(run), 90, 0.013, 8), new THREE.MeshStandardMaterial({ color: '#23262e', roughness: 0.5 }), group, 0, 0, 0);
  const cushions = { its: cushion('#3f78d8'), ours: cushion('#e8b23a') };
  group.add(desk, chair, cushions.its, cushions.ours);

  // The same light on everybody who sits in it.
  const lamp = new THREE.SpotLight('#9dbcff', 0, 0, 0.13, 0.5, 0);
  lamp.position.copy(LANDS).addScaledVector(MOON, 7);
  lamp.target.position.copy(LANDS);
  // And in the air on its way there. It is as bright as it is deep from here.
  const corners = new THREE.BoxGeometry(1, 1, 1).translate(0.5, 0, 0);
  const corner = corners.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < corner.count; i++) {
    const y = PANE.y[corner.getY(i) > 0 ? 1 : 0];
    const z = PANE.z[corner.getZ(i) > 0 ? 1 : 0];
    const t = corner.getX(i) * (y / FALLS[0]);
    corner.setXYZ(i, WALL + t, y - t * FALLS[0], z + t * FALLS[1]);
  }
  const shaft = new THREE.Mesh(
    corners,
    new THREE.ShaderMaterial({
      uniforms,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
      vertexShader: 'varying vec3 vAt; void main() { vec4 p = modelMatrix * vec4(position, 1.0); vAt = p.xyz; gl_Position = projectionMatrix * viewMatrix * p; }',
      fragmentShader: /* glsl */ `
      varying vec3 vAt;
      uniform sampler2D grain;
      uniform float clock, moon, beam;
      ${THROUGH}
      void main() {
        vec3 d = normalize(vAt - cameraPosition);
        vec2 from = through(cameraPosition), way = through(cameraPosition + d) - from;
        way += step(abs(way), vec2(1e-5)) * 1e-5;
        vec2 a = (vec2(${PANE.y[0].toFixed(3)}, ${PANE.z[0].toFixed(3)}) - from) / way, b = (vec2(${PANE.y[1].toFixed(3)}, ${PANE.z[1].toFixed(3)}) - from) / way;
        vec2 near = min(a, b), far = max(a, b);
        float begins = max(0.0, max(near.x, near.y)), ends = min(length(vAt - cameraPosition), min(far.x, far.y));
        float deep = max(0.0, ends - begins);
        vec3 mid = cameraPosition + d * (begins + ends) * 0.5;
        float drift = texture2D(grain, through(mid) * 0.35 + vec2(clock * 0.006, -clock * 0.004)).r;
        gl_FragColor = vec4(vec3(0.030, 0.050, 0.100) * (1.0 - exp(-deep * 0.7)) * (0.4 + 1.1 * drift) * moon * beam, 1.0);
      }`,
    }),
  );
  shaft.renderOrder = 5;
  group.add(lamp, lamp.target, shaft);

  // Dust, only where there is light to see it by.
  const motes = 420;
  const seeds = Float32Array.from({ length: motes * 3 }, (_, i) => Math.abs((Math.sin((i + 1) * 78.233) * 43758.5453) % 1));
  const dusty = new THREE.BufferGeometry();
  dusty.setAttribute('position', new THREE.BufferAttribute(seeds, 3));
  const dust = new THREE.Points(
    dusty,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
      varying vec3 vC;
      uniform float moon, beam;
      uniform vec4 wave, star;
      uniform vec3 fresh;
      ${ONTO}
      ${PICTURE}
      ${THROUGH}
      void main() {
        vec3 p = vec3((position.x - 0.5) * 5.0, position.y * 2.4, -1.2 + position.z * 6.0);
        p += 0.12 * vec3(sin(clock * 0.21 + position.y * 40.0), sin(clock * 0.17 + position.z * 50.0), cos(clock * 0.19 + position.x * 60.0));
        vec3 to = p - vec3(0.0, glass.z, glass.w);
        float l = length(to);
        vC = picture(vec2(0.5, 0.45), 7.0) * smoothstep(0.35, 0.95, to.z / l) / (0.5 + l * l) * 0.9;
        float crest = l - wave.x;
        vC += (fresh * 0.5 + 0.1) * wave.y * exp(-2.0 * crest * crest) + vec3(0.30, 0.17, 0.07) * wave.w * smoothstep(0.7, -0.7, l - wave.z);
        vec3 up = star.xyz - p;
        vC += vec3(1.0, 0.5, 0.16) * star.w * 0.5 / (0.3 + dot(up, up));
        vec2 w = through(p);
        vC += vec3(0.16, 0.24, 0.42) * moon * beam * ${pane};
        vec4 view = viewMatrix * vec4(p, 1.0);
        vC *= smoothstep(0.25, 0.8, -view.z) * step(glass.w, p.z);
        gl_Position = projectionMatrix * view;
        gl_PointSize = clamp(projectionMatrix[1][1] * 4.6 / -view.z, 1.5, 9.0);
      }`,
      fragmentShader: 'varying vec3 vC; void main() { float r = length(gl_PointCoord - 0.5); gl_FragColor = vec4(vC * smoothstep(0.5, 0.1, r), 1.0); }',
    }),
  );
  dust.frustumCulled = false;
  dust.renderOrder = 7;
  group.add(dust);
  return {
    group,
    uniforms,
    cushions,
    /** The picture grows up through it, once there is no light left on it to see it by. */
    ceiling,
    /** The window is behind the picture once that is wider than the room, and then the moon is shut out. */
    moonlight(share: number) {
      uniforms.beam.value = share;
      lamp.intensity = 2.2 * share;
      shaft.visible = share > 0;
    },
  };
}
