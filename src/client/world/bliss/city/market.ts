import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { GLOBE_GLSL } from './globe';
import { AWNING, CANAL, CAR, CARS, MARKET, STALLS, STREET } from './way';

/** What a part of a stall is made of, for the shader. */
const PART = { cloth: 0, wood: 1, bulb: 2, goods: 3 } as const;
const painted = (geometry: THREE.BufferGeometry, part: number) => {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  flat.deleteAttribute('uv');
  flat.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(flat.getAttribute('position').count).fill(part), 1));
  return flat;
};
const box = (w: number, h: number, d: number, x: number, y: number, z: number, part: number) => painted(new THREE.BoxGeometry(w, h, d).translate(x, y, z), part);

/** One stall: a cloth with a sag and a scalloped edge, four posts, a counter with fruit on it and a string of bulbs. */
function stall(): THREE.BufferGeometry {
  const [hx, hz] = AWNING.half;
  const cloth = new THREE.PlaneGeometry(hx * 2, hz * 2, 14, 12).rotateX(-Math.PI / 2);
  const at = cloth.getAttribute('position');
  for (let i = 0; i < at.count; i++) {
    const [u, v] = [at.getX(i) / hx, at.getZ(i) / hz];
    at.setY(i, AWNING.top - 0.16 * (1 - u * u) * (1 - v * v) - 0.05);
  }
  cloth.computeVertexNormals();
  const parts = [painted(cloth, PART.cloth)];
  const flaps = 14;
  for (const [long, out, turn] of [
    [hx * 2, hz, 0],
    [hx * 2, hz, Math.PI],
    [hz * 2, hx, Math.PI / 2],
    [hz * 2, hx, -Math.PI / 2],
  ])
    for (let i = 0; i < flaps; i++) {
      const wide = long / flaps;
      const flap = new THREE.CircleGeometry(wide / 2, 8, Math.PI, Math.PI).scale(1, 1.5, 1).translate(-long / 2 + (i + 0.5) * wide, AWNING.top - 0.05, out);
      parts.push(painted(flap.rotateY(turn), PART.cloth));
    }
  for (const x of [-1, 1]) for (const z of [-1, 1]) parts.push(box(0.09, AWNING.top, 0.09, x * (hx - 0.12), AWNING.top / 2, z * (hz - 0.12), PART.wood));
  parts.push(box(hx * 1.5, 0.08, 1.1, 0, 0.98, -0.6, PART.wood), box(hx * 1.4, 0.94, 0.9, 0, 0.47, -0.6, PART.wood));
  for (let i = 0; i < 26; i++) {
    const [column, row] = [i % 13, Math.floor(i / 13)];
    parts.push(painted(new THREE.IcosahedronGeometry(0.13, 1).translate(-1.86 + column * 0.31, 1.13, -0.42 - row * 0.32), PART.goods));
  }
  for (let i = 0; i < 9; i++) {
    const u = i / 4 - 1;
    parts.push(painted(new THREE.IcosahedronGeometry(0.075, 1).translate(u * (hx - 0.3), AWNING.top - 0.55 - 0.22 * (1 - u * u), hz - 0.1), PART.bulb));
  }
  const whole = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return whole;
}

/** A small round car of the time, bonnet to +z. */
function car(): THREE.BufferGeometry {
  const [hx, hz] = CAR.half;
  const outline = new THREE.Shape();
  outline.moveTo(-hz, 0.32);
  outline.bezierCurveTo(-hz - 0.02, 0.8, -hz + 0.25, 0.88, -1.15, 0.92);
  outline.bezierCurveTo(-0.85, CAR.roof + 0.08, 0.35, CAR.roof + 0.1, 0.75, 0.94);
  outline.bezierCurveTo(1.5, 0.88, hz, 0.78, hz, 0.32);
  outline.closePath();
  const shell = new THREE.ExtrudeGeometry(outline, { depth: hx * 2 - 0.3, bevelEnabled: true, bevelSize: 0.12, bevelThickness: 0.15, bevelSegments: 3, curveSegments: 10 });
  shell.translate(0, 0, -hx + 0.15).rotateY(-Math.PI / 2);
  const parts = [painted(shell, PART.cloth)];
  for (const x of [-1, 1]) {
    for (const z of [-1.3, 1.3]) parts.push(painted(new THREE.CylinderGeometry(0.34, 0.34, 0.2, 18).rotateZ(Math.PI / 2).translate(x * (hx - 0.04), 0.34, z), PART.wood));
    parts.push(painted(new THREE.SphereGeometry(0.12, 12, 8).scale(1, 1, 0.5).translate(x * 0.6, 0.62, hz + 0.05), PART.bulb));
  }
  const whole = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return whole;
}

// Red is for things that end, and only the headliner is orange.
const STRIPES = ['#3f8fe8', '#3c9f38', '#d8456b', '#f2c21f', '#22a7b8', '#7b5bd6'].map((c) => new THREE.Color(c));

export type Market = {
  group: THREE.Group;
  /** `uDents` are the last places somebody landed on: x, z, seconds ago and how hard. `uSlap` is where the giant's hand came down, and how many seconds ago. */
  uniforms: { uFold: THREE.IUniform<number>; uDents: THREE.IUniform<THREE.Vector4[]>; uSlap: THREE.IUniform<THREE.Vector3>; uBulbs: THREE.IUniform<number> };
};
export const DENTS = 6;

/** The square built out over the canal, its stalls, and the cars along the quays. */
export function buildMarket(shared: Record<string, THREE.IUniform>): Market {
  const own = {
    /** 0 while the stalls are up, 1 when they are folded away into the deck. */
    uFold: { value: 0 },
    uDents: { value: Array.from({ length: DENTS }, () => new THREE.Vector4(0, 0, 9, 0)) },
    uSlap: { value: new THREE.Vector3(0, 0, 9) },
    uBulbs: { value: 1 },
  };
  const material = (folds: boolean) =>
    new THREE.ShaderMaterial({
      uniforms: { ...shared, ...own },
      defines: folds ? { FOLDS: 1 } : {},
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
attribute float aPart;
attribute vec3 aTint;
uniform float uFold;
uniform vec2 uFrom;
uniform vec4 uDents[${DENTS}];
varying vec3 vAt, vN, vTint, vIn;
varying float vPart;
void main() {
  vPart = aPart; vTint = aTint; vIn = position;
  vec3 p = position;
  #ifdef FOLDS
  float back = smoothstep(0.0, 0.6, clamp(uFold * 2.2 - min(1.0, distance(instanceMatrix[3].xz, uFrom) / 60.0) * 1.2, 0.0, 1.0));
  if (aPart < 0.5 || (aPart > 1.5 && aPart < 2.5)) p.z = mix(p.z, ${(-AWNING.half[1] + 0.2).toFixed(2)} + p.z * 0.05, back);
  #endif
  vec4 w = instanceMatrix * vec4(p, 1.0);
  #ifdef FOLDS
  // Shut up like shops at closing time, theirs first: the cloth runs back over its counter, and then all of it goes into the deck.
  float late = min(1.0, distance(instanceMatrix[3].xz, uFrom) / 60.0);
  float shutting = clamp(uFold * 2.2 - late * 1.2, 0.0, 1.0);
  float gone = smoothstep(0.55, 1.0, shutting);
  if (aPart < 0.5)
    for (int i = 0; i < ${DENTS}; i++) {
      vec4 dent = uDents[i];
      float d = length(w.xz - dent.xy);
      w.y -= dent.w * exp(-d * d * 0.28) * exp(-dent.z * 3.2) * cos(dent.z * 17.0);
    }
  w.y -= gone * ${(AWNING.top + 0.6).toFixed(2)};
  #endif
  vAt = w.xyz;
  vN = normalize(mat3(instanceMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}`,
      fragmentShader: /* glsl */ `
varying vec3 vAt, vN, vTint, vIn;
varying float vPart;
uniform vec3 uAir, uHigh;
uniform float uTown, uStars, uBulbs, uKick;
${GLOBE_GLSL}
void main() {
  if (vAt.y < ${(STREET - 0.02).toFixed(2)}) discard;
  vec3 to = cameraPosition - vAt;
  float far = length(to);
  vec3 n = normalize(vN) * (gl_FrontFacing ? 1.0 : -1.0);
  float warm = uBulbs * (0.85 + 0.3 * uKick);
  vec3 light = uHigh * (1.4 + n.y) + uAir * 0.75 + vec3(1.0, 0.7, 0.4) * 0.22 * uTown + vec3(0.07, 0.1, 0.16) * uStars + dayOn(vAt, n);
  vec3 c;
  if (vPart < 0.5) {
    #ifdef FOLDS
    float stripe = fract(vIn.x / 1.4 + 0.25);
    float edge = fwidth(vIn.x) / 1.4;
    c = mix(vTint, vec3(0.92, 0.9, 0.86), smoothstep(0.5 - edge, 0.5 + edge, stripe));
    // The bulbs hang under the cloth, and shine through it.
    light += vec3(1.0, 0.68, 0.36) * warm * (n.y < 0.0 ? 0.95 : 0.34);
    #else
    float glass = smoothstep(0.9, 0.96, vIn.y) * (1.0 - smoothstep(${(CAR.roof - 0.1).toFixed(2)}, ${(CAR.roof - 0.02).toFixed(2)}, vIn.y));
    c = mix(vTint, vec3(0.03, 0.04, 0.06), glass);
    float shine = pow(1.0 - max(0.0, dot(n, to / far)), 4.0);
    light += (uAir * 2.0 + vec3(1.0, 0.72, 0.42) * 0.5 * uTown) * shine / max(0.08, dot(c, vec3(0.33)));
    #endif
  } else if (vPart < 1.5) c = vec3(0.16, 0.12, 0.1);
  else if (vPart < 2.5) {
    gl_FragColor = vec4(mix(vec3(0.2, 0.18, 0.16), vec3(1.0, 0.82, 0.52) * 3.4, warm * 0.8), 1.0);
    return;
  } else {
    float pick = fract(floor(vIn.x / 0.31 + 0.5) * 0.37);
    c = pick < 0.35 ? vec3(0.55, 0.75, 0.15) : pick < 0.7 ? vec3(0.8, 0.14, 0.18) : vec3(0.92, 0.76, 0.16);
    light += vec3(1.0, 0.7, 0.4) * 0.7 * warm;
  }
  c *= light;
  c = mix(c, uAir * 0.9, 0.7 * (1.0 - exp(-max(0.0, far - 60.0) / 420.0)));
  gl_FragColor = vec4(c, 1.0);
}`,
    });
  const tinted = (geometry: THREE.BufferGeometry, count: number, shift: number) =>
    geometry.setAttribute('aTint', new THREE.InstancedBufferAttribute(new Float32Array(Array.from({ length: count }, (_, i) => STRIPES[(i * 7 + shift) % STRIPES.length].toArray()).flat()), 3));
  const m = new THREE.Matrix4();
  const stalls = new THREE.InstancedMesh(tinted(stall(), STALLS.length, 0), material(true), STALLS.length);
  STALLS.forEach(({ x, z }, i) => void stalls.setMatrixAt(i, m.makeTranslation(x, STREET, z)));
  const cars = new THREE.InstancedMesh(tinted(car(), CARS.length, 2), material(false), CARS.length);
  CARS.forEach(({ x, z, yaw }, i) => void cars.setMatrixAt(i, m.makeRotationY(yaw + (x > 0 ? Math.PI : 0)).setPosition(x, STREET, z)));

  const long = MARKET.from - MARKET.to;
  const deck = new THREE.Mesh(
    new THREE.BoxGeometry(CANAL.half * 2 + 1.4, 0.4, long, 12, 1, 60).translate(0, STREET - 0.19, (MARKET.from + MARKET.to) / 2),
    new THREE.ShaderMaterial({
      uniforms: { ...shared, ...own },
      vertexShader: /* glsl */ `
varying vec3 vAt, vN;
uniform vec3 uSlap;
void main() {
  vAt = position; vN = normal;
  // The planks buck in a ring when the hand comes down on them.
  float d = distance(position.xz, uSlap.xy), late = uSlap.z - d / 70.0;
  if (late > 0.0) vAt.y += 1.1 * exp(-d * 0.028) * exp(-late * 5.0) * sin(late * 15.0) * smoothstep(${(CANAL.half + 0.7).toFixed(1)}, ${(CANAL.half - 3).toFixed(1)}, abs(position.x));
  gl_Position = projectionMatrix * modelViewMatrix * vec4(vAt, 1.0);
}`,
      fragmentShader: /* glsl */ `
varying vec3 vAt, vN;
uniform vec3 uAir, uHigh;
uniform float uTown, uStars, uBulbs, uKick;
${GLOBE_GLSL}
float hash2(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
void main() {
  float far = distance(vAt, cameraPosition), fine = 1.0 - smoothstep(14.0, 60.0, far);
  vec2 plank = vec2(vAt.x / 3.2 + 0.5 * mod(floor(vAt.z / 0.22), 2.0), vAt.z / 0.22);
  vec2 in1 = abs(fract(plank) - 0.5);
  float gap = max(smoothstep(0.44, 0.5, in1.y), smoothstep(0.49, 0.5, in1.x)) * fine;
  vec3 c = mix(vec3(0.2, 0.15, 0.12), vec3(0.32, 0.25, 0.2), hash2(floor(plank))) * (1.0 - 0.7 * gap) * (0.9 + 0.2 * fine * hash2(floor(vAt.xz * vec2(9.0, 60.0))));
  // Every stall stands in its own pool of light.
  vec2 near = vec2((fract(vAt.x / 6.0 + 0.5) - 0.5) * 6.0, (fract((vAt.z - ${STALLS[0].z.toFixed(1)}) / 9.5 + 0.5) - 0.5) * 9.5 - 2.0);
  vec3 light = uHigh * 1.8 + uAir * 0.6 + vec3(1.0, 0.7, 0.4) * 0.1 * uTown + vec3(0.07, 0.1, 0.16) * uStars;
  light += vec3(1.0, 0.68, 0.36) * uBulbs * (0.85 + 0.3 * uKick) * 1.1 / (1.0 + 0.22 * dot(near, near));
  c *= (light + dayOn(vAt, vN)) * (vN.y > 0.5 ? 1.0 : 0.4);
  // Hosed down for the night. Every plank lies a little differently.
  vec2 lie = vec2(hash2(floor(plank) + 3.0) - 0.5, hash2(floor(plank) + 7.0) - 0.5) * vec2(0.05, 0.02) + (hash2(floor(vAt.xz * 11.0)) - 0.5) * 0.02 * fine;
  c += wetAt(vAt, (vAt - cameraPosition) / far, lie) * (1.0 - 0.8 * gap) * 0.62;
  gl_FragColor = vec4(mix(c, uAir * 0.9, 0.7 * (1.0 - exp(-max(0.0, far - 60.0) / 420.0))), 1.0);
}`,
    }),
  );
  const group = new THREE.Group();
  group.add(deck, stalls, cars);
  for (const mesh of [stalls, cars]) mesh.frustumCulled = false;
  return { group, uniforms: own };
}
