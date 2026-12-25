import * as THREE from 'three';
import { droidLods } from '../../concert/crowd/droid';
import { seeded } from '../../whitepill/stage/kit';
import { droidMaterial, wardrobe } from './droid';
import { instanced, linear, material, solid, type Atmosphere } from './gloss';
import { HEARD, type Soundtrack } from './sound';
import { TURNS, type Way } from './way';

/** The city runs down -z either side of an avenue along x = 0. */
export const CITY = { avenue: 13, pitch: 11, columns: 17 } as const;
/** Half as wide as the city is. */
export const BROAD = CITY.avenue + CITY.columns * CITY.pitch;
/** Where it starts, behind the mouth of the flume, and where it stops at the edge of the world. */
export function limits(way: Way) {
  const near = way.at(TURNS.out - 0.9, new THREE.Vector3()).z;
  const edge = way.at(TURNS.edge, new THREE.Vector3()).z - 2;
  return { near, edge, rows: Math.floor((near - edge - 6) / CITY.pitch) };
}
/** Somebody throws the street up: which side of it, on which beat, and from where along it. Side 0 is both. */
export type Call = { beat: number; side: number; z: number };
/** The most calls that can still be ringing at once. */
export const CALLS = 6;

/** Columns either side of the avenue that are built of real glass blocks. */
const BUILT = 6;
const BLOCK = { width: 6, height: 1.72, pitch: 2.15 } as const;
const fullHeight = (column: number) => Math.round((13 + 5.2 * column ** 1.12) / BLOCK.pitch) * BLOCK.pitch;

/** A box with its edges taken off: 44 triangles, and normals that round it. */
export function bevelled(w: number, h: number, d: number, r: number): THREE.BufferGeometry {
  const at: number[] = [];
  const normal: number[] = [];
  const index: number[] = [];
  const half = [w / 2, h / 2, d / 2];
  const id = (sx: number, sy: number, sz: number, axis: number) => ((sx > 0 ? 1 : 0) + (sy > 0 ? 2 : 0) + (sz > 0 ? 4 : 0)) * 3 + axis;
  for (const sz of [-1, 1])
    for (const sy of [-1, 1])
      for (const sx of [-1, 1])
        for (let axis = 0; axis < 3; axis++) {
          const s = [sx, sy, sz];
          at.push(...s.map((v, i) => v * (half[i] - (i === axis ? 0 : r))));
          normal.push(...s.map((v, i) => (i === axis ? v : 0)));
        }
  const p = (i: number) => new THREE.Vector3().fromArray(at, i * 3);
  const face = (...ids: number[]) => {
    for (let i = 1; i < ids.length - 1; i++) {
      const [a, b, c] = [p(ids[0]), p(ids[i]), p(ids[i + 1])];
      const out = b.clone().sub(a).cross(c.clone().sub(a)).dot(a.add(b).add(c)) > 0;
      index.push(ids[0], out ? ids[i] : ids[i + 1], out ? ids[i + 1] : ids[i]);
    }
  };
  const signs = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ] as const;
  for (let axis = 0; axis < 3; axis++) {
    const put = (s: number, a: number, b: number): [number, number, number] => {
      const out = [0, 0, 0];
      out[axis] = s;
      out[(axis + 1) % 3] = a;
      out[(axis + 2) % 3] = b;
      return out as [number, number, number];
    };
    for (const s of [-1, 1]) face(...signs.map(([a, b]) => id(...put(s, a, b), axis)));
    for (const [a, b] of signs) face(id(...put(-1, a, b), (axis + 1) % 3), id(...put(1, a, b), (axis + 1) % 3), id(...put(1, a, b), (axis + 2) % 3), id(...put(-1, a, b), (axis + 2) % 3));
  }
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) face(id(sx, sy, sz, 0), id(sx, sy, sz, 1), id(sx, sy, sz, 2));
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setIndex(index);
  return geometry;
}

// Bass, mid and air take turns down the avenue, and every sound starts there and runs outward.
const METER = /* glsl */ `
${HEARD}
uniform float uFull, uUp, uNow;
// Beat, side and place along the street of each call.
uniform vec3 uCalls[${CALLS}];
// How far one side of the street has thrown itself up to answer (x), and how far the other holds its breath (y).
vec2 answer(vec2 at, float late, int row) {
  vec2 heard = vec2(0.0);
  for (int i = 0; i < ${CALLS}; i++) {
    vec3 c = uCalls[i];
    float age = uNow - c.x - late * ${(130 / 60).toFixed(4)} - abs(at.y - c.z) / 150.0;
    float swell = smoothstep(0.0, 0.14, age) * exp(-(row == 1 ? 1.7 : 2.6) * max(age - 0.3, 0.0));
    float asked = c.y == 0.0 ? 1.0 : step(0.0, c.y * at.x);
    heard = max(heard, swell * vec2(asked, 1.0 - asked));
  }
  return heard;
}
float meter(vec4 tower, int row, vec2 at) {
  float s = tower.x;
  vec3 share = vec3(1.0 - smoothstep(0.2, 0.42, s) + smoothstep(0.9, 1.0, s), 0.0, smoothstep(0.55, 0.72, s) * (1.0 - smoothstep(0.9, 1.0, s)));
  share.y = 1.0 - share.x - share.z;
  float loud = dot(heard(tower.y, row), share) * tower.z;
  vec2 called = answer(at, tower.y, row);
  loud = mix(loud * (1.0 - 0.72 * called.y), 1.0, called.x);
  return mix(clamp(loud, 0.04, 1.0), 1.0, uFull) * uUp;
}
vec3 rung(float h, float hue) {
  vec3 a = mix(vec3(0.16, 0.62, 0.02), vec3(0.96, 0.9, 0.05), smoothstep(0.3, 0.6, h));
  // A hard step: anything between lemon and pink is the headliner's orange.
  a = mix(a, vec3(1.0, 0.07, 0.34), step(0.8, h));
  vec3 b = mix(vec3(0.01, 0.12, 0.95), vec3(0.02, 0.5, 1.0), smoothstep(0.15, 0.7, h));
  b = mix(b, vec3(0.85, 0.98, 1.0), smoothstep(0.7, 0.95, h));
  return mix(a, b, hue);
}`;

export function meters(air: Atmosphere, sound: Soundtrack, workers: readonly { color: string }[], way: Way) {
  const random = seeded(130);
  const { near: opens, edge, rows: long } = limits(way);
  const uniforms = { ...sound.uniforms, uFull: { value: 0 }, uUp: { value: 1 }, uKick: { value: 0 }, uBeat: { value: 0 }, uNow: { value: 0 }, uCalls: { value: Array.from({ length: CALLS }, () => new THREE.Vector3(-100, 0, 0)) } };
  type Tower = { x: number; z: number; full: number; share: number; late: number; gain: number; hue: number; column: number };
  const towers: Tower[] = [];
  for (let row = 0; row < long; row++)
    for (let column = 0; column < CITY.columns; column++)
      for (const side of [-1, 1]) {
        const share = (((row * 0.31 + column * 0.17 + (side > 0 ? 0.33 : 0)) % 1) + 1) % 1;
        towers.push({
          x: side * (CITY.avenue + column * CITY.pitch),
          z: opens - 8 - row * CITY.pitch,
          full: fullHeight(column),
          share,
          late: column * 0.034,
          gain: 0.86 + 0.3 * random(),
          hue: (Math.floor(row / 4) + (side > 0 ? 1 : 0)) % 2,
          column,
        });
      }
  const rows = (list: readonly Tower[]) => ({
    aFoot: [new Float32Array(list.flatMap((t) => [t.x, 0, t.z, t.full])), 4] as const,
    aTower: [new Float32Array(list.flatMap((t) => [t.share, t.late, t.gain, t.hue])), 4] as const,
  });
  const group = new THREE.Group();
  const near = towers.filter((t) => t.column <= BUILT);
  const far = towers.filter((t) => t.column > BUILT);

  const blocks = near.flatMap((t) => Array.from({ length: Math.round(t.full / BLOCK.pitch) }, (_, i) => ({ t, i })));
  const glass = /* glsl */ `
vec3 lamp(vec3 colour, float lit, vec3 n, vec3 v, float kick) {
  vec3 dead = candy(vec3(0.05, 0.13, 0.42) + colour * 0.05, n, v, 0.0);
  float nv = max(dot(n, v), 0.0);
  vec3 live = colour * (0.34 + 0.62 * nv + 0.3 * kick) + studio(reflect(-v, n)) * (0.05 + 0.5 * pow(1.0 - nv, 4.0)) + candy(colour, n, v, 0.0) * 0.3;
  return mix(dead, live, lit);
}`;
  const built = solid(
    instanced(bevelled(BLOCK.width, BLOCK.height, BLOCK.width, 0.22), blocks.length, {
      ...rows(blocks.map(({ t }) => t)),
      aRung: [new Float32Array(blocks.map(({ i }) => i)), 1],
    }),
    material(
      air,
      uniforms,
      /* glsl */ `attribute vec4 aFoot, aTower; attribute float aRung;
varying vec3 vN, vP, vColour, vAt; varying float vLit;
${METER}
void main() {
  float count = aFoot.w / ${BLOCK.pitch.toFixed(2)};
  float reach = meter(aTower, 0, aFoot.xz) * count;
  vLit = clamp(reach - aRung + 0.5, 0.0, 1.0);
  vColour = rung((aRung + 0.5) / count, aTower.w);
  vN = normal; vAt = position;
  vP = position * vec3(0.8 + 0.2 * vLit, vLit, 0.8 + 0.2 * vLit) + aFoot.xyz + vec3(0.0, (aRung + 0.5) * ${BLOCK.pitch.toFixed(2)}, 0.0);
  gl_Position = vLit <= 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(vP, 1.0);
}`,
      /* glsl */ `varying vec3 vN, vP, vColour, vAt; varying float vLit; uniform float uKick;
${glass}
void main() {
  vec3 toEye = cameraPosition - vP;
  vec3 c = lamp(vColour, vLit, normalize(vN), normalize(toEye), uKick);
  // From close by, the little lamps behind the glass.
  float near = smoothstep(16.0, 4.0, length(toEye)) * step(abs(vN.y), 0.5) * vLit;
  if (near > 0.0) {
    vec2 bulb = fract(vec2(abs(vN.x) > abs(vN.z) ? vAt.z : vAt.x, vAt.y) * 3.0) - 0.5;
    float r = length(bulb);
    c = mix(c, c * 0.62 + (vColour * 0.9 + 0.12) * smoothstep(0.36, 0.2, r) * (0.55 + 0.75 * uKick) + 0.3 * smoothstep(0.16, 0.0, r), near);
  }
  gl_FragColor = vec4(distant(c, toEye), 1.0);
}`,
    ),
  );
  group.add(built);

  const slab = new THREE.BoxGeometry(BLOCK.width, 1, BLOCK.width).translate(0, 0.5, 0);
  const towering = material(
    air,
    uniforms,
    /* glsl */ `attribute vec4 aFoot, aTower;
varying vec3 vN, vP; varying vec4 vRise;
${METER}
void main() {
  vN = normal;
  float reach = meter(aTower, 0, aFoot.xz);
  vP = position * vec3(1.0, aFoot.w * reach, 1.0) + aFoot.xyz;
  vRise = vec4(position.y * aFoot.w * reach, aFoot.w, reach, aTower.w);
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
}`,
    /* glsl */ `varying vec3 vN, vP; varying vec4 vRise; uniform float uKick;
${METER}
${glass}
void main() {
  vec3 toEye = cameraPosition - vP;
  float r = vRise.x / ${BLOCK.pitch.toFixed(2)}, count = vRise.y / ${BLOCK.pitch.toFixed(2)};
  float index = floor(min(r, count - 0.5));
  float w = clamp(fwidth(r), 0.0, 0.5);
  float gap = mix(smoothstep(0.78 - w, 0.78 + w, fract(r)), 0.22, smoothstep(0.25, 0.5, w));
  vec3 c = lamp(rung((index + 0.5) / count, vRise.w), 1.0, normalize(vN), normalize(toEye), uKick);
  c = mix(c, uNadir * 0.12, gap * step(abs(vN.y), 0.5));
  gl_FragColor = vec4(distant(c, toEye), 1.0);
}`,
  );
  // From out over the water nobody can tell a tower of blocks from a painted one.
  const painted = solid(instanced(slab.clone(), near.length, rows(near)), towering);
  group.add(solid(instanced(slab, far.length, rows(far)), towering), painted);

  group.add(
    solid(
      instanced(bevelled(BLOCK.width * 1.08, 0.62, BLOCK.width * 1.08, 0.2), towers.length, rows(towers)),
      material(
        air,
        uniforms,
        /* glsl */ `attribute vec4 aFoot, aTower; varying vec3 vN, vP;
${METER}
void main() {
  vN = normal;
  vP = position + aFoot.xyz + vec3(0.0, meter(aTower, 1, aFoot.xz) * aFoot.w + 0.5, 0.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
}`,
        /* glsl */ `varying vec3 vN, vP; uniform float uKick;
void main() {
  vec3 toEye = cameraPosition - vP;
  gl_FragColor = vec4(distant(candy(vec3(0.95, 0.97, 1.0), normalize(vN), normalize(toEye), 0.35) * 1.15, toEye), 1.0);
}`,
      ),
    ),
  );

  // The owner's workers ride the caps: thrown up by the beat, then falling with the peak.
  const lods = droidLods();
  const riders = near.filter((t) => t.column < 5);
  const sizes = riders.map(() => 2.3 + 0.7 * random());
  const colors = wardrobe(workers);
  const paints = riders.map(() => linear(colors[Math.floor(random() * colors.length)]));
  const styles = riders.map(() => [random(), random(), random()]);
  const dancing = droidMaterial(
    air,
    uniforms,
    /* glsl */ `attribute vec4 aFoot, aTower, aWho; attribute vec3 aSkin; uniform float uBeat;
${METER}`,
    /* glsl */ `vec3 p = position, n = normal;
  float now = meter(aTower, 1, aFoot.xz), before = meter(aTower + vec4(0.0, 0.1, 0.0, 0.0), 1, aFoot.xz);
  float leap = clamp((now - before) * 3.0, 0.0, 1.0);
  dance(p, n, aJoint.x, uBeat - aTower.y * 2.0 + floor(aWho.y * 2.0), aWho.z, leap);
  mat3 facing = ry(aWho.y * 6.2831853 + sign(aFoot.x) * -0.6);
  vN = facing * n;
  vP = facing * p * aWho.x + aFoot.xyz + vec3(0.0, now * aFoot.w + 0.82 + leap * leap * 1.6, 0.0);
  shell(aSkin);
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);`,
  );
  const riding = [new THREE.Group(), new THREE.Group()] as const;
  group.add(...riding);
  const cast = (level: number, pick: (t: Tower) => boolean, into: THREE.Group) => {
    const chosen = riders.map((t, i) => ({ t, i })).filter(({ t }) => pick(t));
    into.add(
      solid(
        instanced(lods[level], chosen.length, {
          ...rows(chosen.map(({ t }) => t)),
          aWho: [new Float32Array(chosen.flatMap(({ i }) => [sizes[i], ...styles[i]])), 4],
          aSkin: [new Float32Array(chosen.flatMap(({ i }) => paints[i])), 3],
        }),
        dancing,
      ),
    );
  };
  cast(1, (t) => t.column === 0, riding[0]);
  cast(2, (t) => t.column === 1 || t.column === 2, riding[0]);
  cast(3, (t) => t.column > 2, riding[0]);
  // Once the camera is out over the water they are a few pixels tall.
  cast(4, () => true, riding[1]);

  // The floor under them is polished, so each tower stands in a pool of its own light.
  const ground = new THREE.PlaneGeometry(2 * BROAD, opens - edge + 8).rotateX(-Math.PI / 2).translate(0, 0, (opens + edge) / 2 + 4);
  group.add(
    solid(
      ground,
      material(
        air,
        uniforms,
        'varying vec3 vP; void main() { vP = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }',
        /* glsl */ `varying vec3 vP; uniform float uKick, uBeat;
${METER}
vec3 pool(vec2 p, vec3 v) {
  float side = p.x < 0.0 ? -1.0 : 1.0;
  float column = max(0.0, floor((abs(p.x) - ${CITY.avenue}.0) / ${CITY.pitch}.0 + 0.5));
  float row = floor((${(opens - 8).toFixed(2)} - p.y) / ${CITY.pitch}.0 + 0.5);
  vec2 middle = vec2(side * (${CITY.avenue}.0 + column * ${CITY.pitch}.0), ${(opens - 8).toFixed(2)} - row * ${CITY.pitch}.0);
  float share = fract(row * 0.31 + column * 0.17 + (side > 0.0 ? 0.33 : 0.0));
  float hue = mod(floor(row / 4.0) + (side > 0.0 ? 1.0 : 0.0), 2.0);
  float loud = meter(vec4(share, column * 0.034, 1.0, hue), 0, middle) * step(-0.5, row) * step(row, ${long - 1}.5);
  vec2 q = max(abs(p - middle) - ${(BLOCK.width / 2).toFixed(1)}, 0.0);
  float d = length(q);
  vec2 cell = abs(p - middle) / 5.5;
  float within = smoothstep(1.0, 0.72, cell.y) * (column > 0.5 ? smoothstep(1.0, 0.72, cell.x) : smoothstep(2.3, 1.0, cell.x));
  return rung(0.12 + 0.5 * loud * exp(-d * 0.25), hue) * exp(-d * 0.42) * (0.25 + 1.1 * loud) * within;
}
void main() {
  vec3 toEye = cameraPosition - vP;
  vec3 v = normalize(toEye);
  float f = 0.05 + 0.95 * pow(1.0 - max(v.y, 0.0), 5.0);
  vec3 c = vec3(0.012, 0.035, 0.14) + heaven(reflect(-v, vec3(0.0, 1.0, 0.0))) * f * 0.7 + pool(vP.xz, v) * 0.9;
  float lane = abs(abs(vP.x) - 6.4);
  float dash = smoothstep(0.62, 0.6, fract(vP.z / 9.0 + uBeat * 0.5));
  c += vec3(0.6, 0.95, 1.0) * smoothstep(0.24, 0.14, lane) * dash * (0.9 + 1.4 * uKick);
  gl_FragColor = vec4(distant(c, toEye), 1.0);
}`,
      ),
    ),
  );
  return {
    group,
    /** `up` raises the whole city out of the floor, `full` pins every meter at the top. */
    update(time: number, beat: number, kick: number, up: number, full: number, calls: readonly Call[]) {
      uniforms.uCalls.value.forEach((slot, i) => (calls[i] ? slot.set(calls[i].beat, calls[i].side, calls[i].z) : slot.set(-100, 0, 0)));
      uniforms.uHeard.value = time - sound.start;
      uniforms.uBeat.value = uniforms.uNow.value = beat;
      uniforms.uKick.value = kick;
      uniforms.uUp.value = up;
      uniforms.uFull.value = full;
      riding[0].visible = beat < 18.4;
      riding[1].visible = !riding[0].visible;
      built.visible = beat < 19.5;
      painted.visible = !built.visible;
    },
  };
}
