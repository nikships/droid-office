import * as THREE from 'three';
import { instanced, linear, material, solid, type Atmosphere } from './gloss';
import { turned } from './pipes';
import { TURNS, type Way } from './way';

/** Inside width of the flume, from the middle to the wall. */
export const BORE = 5;
/** From the soles to the middle of somebody. The middle of the flume is this far over the way. */
export const WAIST = 0.9;
/** The metres over which its mouth and its end open out. */
const BELL = 4;
const RINGS = 190;
/** Three times round, the sugar and the glass between it: where each stretch ends, how many facets it has, and whether it is sugar. */
const TWIST = 38;
const STRETCHES = [
  [0.25, 4, true],
  [0.3, 1, false],
  [0.38, 2, true],
  [0.43, 1, false],
  [0.47, 1, true],
  [1.04, 10, false],
] as const;
/** Every edge between two facets, in thirds of the way round, and what is on the far side of it. */
const FACETS = [0, 1, 2].flatMap((turn) => {
  let from = 0.04;
  return STRETCHES.flatMap(([until, count, sugar]) => {
    const start = from;
    from = until;
    return Array.from({ length: count }, (_, i) => ({ u: turn + start + ((until - start) * i) / count, sugar }));
  });
});

type Frame = { at: THREE.Vector3; dir: THREE.Vector3; up: THREE.Vector3; side: THREE.Vector3 };
/** The flume's middle on a beat, and the way it runs there. */
export function bore(way: Way, beat: number, out: Frame): Frame {
  way.at(beat, out.at).y += WAIST;
  way.speed(beat, out.dir).normalize();
  out.side.crossVectors(out.dir, UP).normalize();
  out.up.crossVectors(out.side, out.dir);
  return out;
}
const UP = new THREE.Vector3(0, 1, 0);
export const newFrame = (): Frame => ({ at: new THREE.Vector3(), dir: new THREE.Vector3(), up: new THREE.Vector3(), side: new THREE.Vector3() });

/** Sweets floating in the flume: where they hang, and on which beat somebody riding it goes by. */
export type Sweet = { beat: number; at: THREE.Vector3; color: string };
const SWEETS = ['#ff5f8f', '#fff04a', '#7fe3f5', '#b4e33f', '#fbfdff'];
export function sweets(way: Way): Sweet[] {
  const frame = newFrame();
  return Array.from({ length: 22 }, (_, i) => {
    const beat = TURNS.swallowed + 0.7 + i * 0.17;
    const { at, side, up } = bore(way, beat, frame);
    // They wind up one wall and then the other, so following them is a slalom.
    const a = -Math.PI / 2 + 1.15 * Math.sin((beat - TURNS.swallowed) * 1.9);
    return {
      beat,
      at: at
        .clone()
        .addScaledVector(side, Math.cos(a) * (BORE - 1.5))
        .addScaledVector(up, Math.sin(a) * (BORE - 1.5)),
      color: SWEETS[Math.floor(i / 3) % SWEETS.length],
    };
  });
}
/** How near somebody has to pass to take one. */
export const REACH = 2;

/** The one pipe wide enough to ride: sugar stripes wound round clear walls, laid along the way itself. */
export function tunnel(way: Way, air: Atmosphere) {
  const clock = { uBeat: { value: 0 }, uKick: { value: 0 }, uShut: { value: 1 }, uMouth: { value: 1 } };
  const at: number[] = [];
  const normal: number[] = [];
  const along: number[] = [];
  const sugary: number[] = [];
  const clear: number[] = [];
  const frames: Frame[] = [];
  const metres: number[] = [];
  for (let i = 0; i <= RINGS; i++) {
    frames.push(bore(way, THREE.MathUtils.lerp(TURNS.swallowed, TURNS.out, i / RINGS), newFrame()));
    metres.push(i ? metres[i - 1] + frames[i].at.distanceTo(frames[i - 1].at) : 0);
  }
  const whole = metres[RINGS];
  const wide = (m: number) => BORE * (1 + 0.42 * Math.exp(-m / BELL) + 0.3 * Math.exp(-(whole - m) / BELL));
  frames.forEach(({ at: here, side, up }, i) => {
    for (let k = 0; k <= FACETS.length; k++) {
      const round = ((k < FACETS.length ? FACETS[k].u : FACETS[0].u + 3) - metres[i] / TWIST) / 3;
      const a = round * Math.PI * 2;
      const n = side.clone().multiplyScalar(Math.cos(a)).addScaledVector(up, Math.sin(a));
      at.push(...here.clone().addScaledVector(n, wide(metres[i])).toArray());
      normal.push(n.x, n.y, n.z);
      along.push(metres[i], round, i / RINGS);
      if (i < RINGS && k < FACETS.length) {
        const next = FACETS.length + 1;
        const v = i * next + k;
        (FACETS[k].sugar ? sugary : clear).push(v, v + next, v + 1, v + 1, v + next, v + next + 1);
      }
    }
  });
  const attributes = { position: new THREE.Float32BufferAttribute(at, 3), normal: new THREE.Float32BufferAttribute(normal, 3), aAlong: new THREE.Float32BufferAttribute(along, 3) };
  const walls = (index: number[]) => {
    const geometry = new THREE.BufferGeometry();
    for (const [name, attribute] of Object.entries(attributes)) geometry.setAttribute(name, attribute);
    return geometry.setIndex(index);
  };
  const glass = walls(clear);

  const vertex = /* glsl */ `attribute vec3 aAlong; varying vec3 vN, vP, vAlong;
void main() { vN = normal; vP = position; vAlong = aAlong; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`;
  const WALL = /* glsl */ `varying vec3 vN, vP, vAlong; uniform float uBeat, uKick, uShut;
float band(float at, float from, float until, float w) { return smoothstep(from - w, from + w, at) * smoothstep(until + w, until - w, at); }
vec3 rock() {
  float wound = fract(vAlong.y * 3.0 + vAlong.x / ${TWIST.toFixed(1)});
  float w = max(fwidth(vAlong.y * 3.0 + vAlong.x / ${TWIST.toFixed(1)}), 1e-4) * 0.8;
  float a = band(wound, 0.04, 0.25, w), b = band(wound, 0.3, 0.38, w), c = band(wound, 0.43, 0.47, w);
  vec3 base = vec3(0.9, 0.95, 1.0);
  base = mix(base, vec3(1.0, 0.07, 0.34), a);
  base = mix(base, vec3(0.02, 0.45, 1.0), b);
  return mix(base, vec3(0.45, 0.85, 0.05), c);
}
// Hoops of light run ahead of whoever is in it, one to a half beat, and flare on the kick.
vec3 hoops(vec3 base, float away) {
  float hoop = fract(vAlong.x / 17.0 - uBeat * 2.0);
  // It dims as it passes the lens, or it would fill the frame with white.
  float passing = smoothstep(5.0, 26.0, away);
  float lamp = passing * smoothstep(0.86, 0.97, hoop) * smoothstep(1.0, 0.985, hoop);
  float spread = exp(-abs(hoop - 0.95) * 9.0);
  return base * spread * (0.2 + (0.35 + 0.7 * uKick) * passing) + vec3(0.75, 0.94, 1.0) * lamp * 2.4;
}
// Water runs down the bottom of it, faster than the rider.
float water() {
  float low = vN.y;
  float edge = -0.62 + 0.1 * sin(vAlong.x * 0.4 - uBeat * 6.0) + 0.05 * sin(vAlong.x * 1.1 + uBeat * 5.0);
  return smoothstep(edge + 0.05, edge - 0.05, low);
}
float streaks() {
  float lane = mod(floor(vAlong.y * 150.0), 150.0);
  float r = fract(sin(lane * 91.7) * 4375.5);
  float s = fract(vAlong.x / (9.0 + 9.0 * r) - uBeat * (1.6 + r) + r * 7.0);
  float across = abs(fract(vAlong.y * 150.0) - 0.5) * 2.0;
  return smoothstep(0.55, 1.0, s) * smoothstep(1.0, 0.98, s) * smoothstep(1.0, 0.3, across);
}
// Sprinkles set in the wall, wound the other way from its stripes: the colour of one, and how much of it is here.
// They are only there for whoever has their face up against it, where a stripe is wider than the picture.
vec4 sprinkle(float away) {
  float at = vAlong.y * 27.0 - vAlong.x / 26.0, lane = mod(floor(at), 27.0);
  float w = max(fwidth(vAlong.x) + fwidth(at), 1e-3) * 0.5;
  if (away > 9.0) return vec4(0.0);
  float r = fract(sin(lane * 57.3 + 1.0) * 4375.5), s = vAlong.x / 9.0 + r;
  float kind = fract(sin(lane * 12.7 + floor(s) * 78.2) * 4375.5);
  // In metres, from the line down its middle.
  vec2 q = vec2(max(abs(fract(s) - 0.5) * 9.0 - 1.5 - kind, 0.0), (fract(at) - 0.5) * 1.16);
  float d = length(q) - 0.17;
  vec3 c = kind < 0.3 ? vec3(1.0, 0.1, 0.36) : kind < 0.55 ? vec3(0.03, 0.48, 1.0) : kind < 0.78 ? vec3(0.48, 0.86, 0.06) : vec3(1.0, 0.76, 0.1);
  // Lit from above, like everything else that is sweet.
  c = c * (0.78 + 0.4 * smoothstep(0.17, -0.12, q.y * sign(vN.y + 0.01))) + 0.5 * smoothstep(0.05, 0.02, abs(q.y + 0.07)) * step(q.x, 0.02);
  return vec4(c, smoothstep(w, -w, d) * smoothstep(9.0, 6.0, away));
}`;
  const group = new THREE.Group();
  const sugar = solid(
    walls(sugary),
    material(
      air,
      clock,
      vertex,
      /* glsl */ `${WALL}
void main() {
  vec3 wall = rock();
  vec3 toEye = cameraPosition - vP;
  vec3 v = normalize(toEye);
  bool inside = dot(vN, v) < 0.0;
  vec3 n = normalize(inside ? -vN : vN);
  if (!inside) { gl_FragColor = vec4(distant(candy(wall, n, v, 0.0), toEye), 1.0); return; }
  // Daylight comes through the roof of it.
  vec3 c = wall * (0.62 + 0.24 * abs(n.y));
  vec3 r = reflect(-v, n);
  float f = 0.06 + 0.94 * pow(1.0 - max(dot(n, v), 0.0), 5.0);
  c += hoops(wall, length(toEye)) + studio(vec3(r.x, abs(r.y), r.z)) * f * 0.55;
  vec4 sweet = sprinkle(length(toEye));
  c = mix(c, vec3(0.95, 0.96, 1.0) * (0.75 + 0.25 * dot(sweet.rgb, vec3(0.6))), sweet.a);
  float wet = water();
  c = mix(c, c * vec3(0.72, 0.86, 1.0) + vec3(0.6, 0.85, 1.0) * streaks() * 0.8, wet);
  gl_FragColor = vec4(c, 1.0);
}`,
      { side: THREE.DoubleSide },
    ),
  );
  const GLASS = /* glsl */ `${WALL}
void main() {
  vec3 toEye = cameraPosition - vP;
  vec3 v = normalize(toEye);
  bool inside = dot(vN, v) < 0.0;
  vec3 n = normalize(inside ? -vN : vN);
  vec3 r = reflect(-v, n);
  float nv = max(dot(n, v), 0.0);
  float f = 0.05 + 0.95 * pow(1.0 - nv, 4.0);
  vec3 tint = mix(vec3(0.46, 0.84, 1.0), vec3(1.0, 0.62, 0.84), 0.5 + 0.5 * sin(vAlong.x * 0.09));
  vec3 milk = mix(tint, vec3(1.0), 0.28) * (0.7 + 0.24 * abs(n.y));
  vec3 c = mix(tint * 0.55, milk, uShut) + studio(inside ? vec3(r.x, abs(r.y), r.z) : r) * f * 0.7;
  float thick = mix(0.16, 1.0, uShut);
  if (inside) {
    c += hoops(tint, length(toEye)) * 0.8;
    vec4 sweet = sprinkle(length(toEye));
    c = mix(c, sweet.rgb, sweet.a);
    thick = max(thick, sweet.a);
    float wet = water();
    c = mix(c, vec3(0.25, 0.62, 0.95) + vec3(0.7, 0.92, 1.0) * streaks() * 1.1 + studio(vec3(r.x, abs(r.y), r.z)) * f * 0.4, wet * 0.85);
    thick = mix(thick, max(thick, 0.8), wet);
  } else thick = max(thick, 0.45);
  gl_FragColor = vec4(c, clamp(thick + f * 0.5, 0.0, 1.0));
}`;
  const pane = solid(glass, material(air, clock, vertex, GLASS, { side: THREE.DoubleSide, transparent: true, depthWrite: false }));
  // Milky, it is a plain wall, and nothing behind it costs anything.
  const milky = solid(glass, material(air, clock, vertex, GLASS, { side: THREE.DoubleSide }));
  pane.renderOrder = 5;
  group.add(sugar, pane, milky);

  // Chrome, where it starts, at every joint, and where it lets go.
  const rim = turned(
    [
      [-0.24, 1],
      [-0.24, 1.07],
      [-0.16, 1.13],
      [0.16, 1.13],
      [0.24, 1.07],
      [0.24, 1],
      [-0.24, 1],
    ],
    64,
  );
  const joints = Array.from({ length: 9 }, (_, i) => (i / 8) * RINGS).map((ring) => {
    const i = Math.round(ring);
    const { at: here, dir, up, side } = frames[i];
    // Clear of the wall, whose facets would otherwise let it through in teeth on a bend.
    const r = wide(metres[i]) * 1.012;
    return new THREE.Matrix4()
      .makeBasis(dir.clone(), up, side.clone())
      .scale(new THREE.Vector3(r * 0.7, r, r))
      .setPosition(here);
  });
  const rows = [0, 1, 2].map((r) => new Float32Array(joints.flatMap(({ elements: e }) => [e[r], e[r + 4], e[r + 8], e[r + 12]])));
  group.add(
    solid(
      instanced(rim, joints.length, { aX: [rows[0], 4], aY: [rows[1], 4], aZ: [rows[2], 4] }),
      material(
        air,
        clock,
        /* glsl */ `attribute vec4 aX, aY, aZ; varying vec3 vN, vP;
void main() {
  vec4 p = vec4(position, 1.0);
  vP = vec3(dot(aX, p), dot(aY, p), dot(aZ, p));
  vN = normalize(vec3(dot(aX.xyz, normal), dot(aY.xyz, normal), dot(aZ.xyz, normal)));
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
}`,
        /* glsl */ `varying vec3 vN, vP;
void main() {
  vec3 toEye = cameraPosition - vP;
  vec3 v = normalize(toEye), n = normalize(vN);
  gl_FragColor = vec4(distant(candy(vec3(0.86, 0.9, 0.96), dot(n, v) < 0.0 ? -n : n, v, 1.0), toEye), 1.0);
}`,
        { side: THREE.DoubleSide },
      ),
    ),
  );

  const candies = sweets(way);
  const taken = new THREE.InstancedBufferAttribute(new Float32Array(candies.length).fill(99), 1);
  const beads = instanced(new THREE.IcosahedronGeometry(1, 3), candies.length, {
    aAt: [new Float32Array(candies.flatMap(({ at: here, beat }) => [...here.toArray(), beat])), 4],
    aColor: [new Float32Array(candies.flatMap(({ color }) => linear(color))), 3],
  });
  beads.setAttribute('aTaken', taken);
  group.add(
    solid(
      beads,
      material(
        air,
        clock,
        /* glsl */ `attribute vec4 aAt; attribute vec3 aColor; attribute float aTaken; uniform float uBeat, uKick;
varying vec3 vN, vP, vColor; varying float vGone;
void main() {
  vGone = aTaken < 0.0 ? 0.0 : clamp(aTaken * 2.6, 0.0, 1.0);
  float pulse = 1.0 + 0.16 * uKick;
  vN = position; vColor = aColor;
  // Taken, it bursts into a shell that is thinner the wider it gets.
  vP = aAt.xyz + position * mix(0.46 * pulse, 2.6, vGone);
  gl_Position = vGone >= 1.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(vP, 1.0);
}`,
        /* glsl */ `varying vec3 vN, vP, vColor; varying float vGone;
void main() {
  vec3 toEye = cameraPosition - vP, v = normalize(toEye), n = normalize(vN);
  float edge = 1.0 - max(dot(n, v), 0.0);
  if (vGone > 0.0 && fract(sin(dot(floor(n * 9.0), vec3(12.99, 78.23, 37.7))) * 43758.5) < vGone * 1.1) discard;
  vec3 c = candy(vColor, n, v, 0.0) + vColor * (0.35 + 0.5 * edge) + vGone * vColor * 1.6;
  gl_FragColor = vec4(c, 1.0);
}`,
      ),
    ),
  );
  return {
    group,
    sweets: candies,
    /** `shut` is how milky its glass is: 1 hides everything outside. `taken` gives the seconds since a sweet was caught, or -1. */
    update(beat: number, kick: number, shut: number, when: (sweet: Sweet) => number) {
      clock.uBeat.value = beat;
      clock.uKick.value = kick;
      clock.uShut.value = shut;
      milky.visible = shut === 1;
      pane.visible = shut < 1;
      candies.forEach((sweet, i) => taken.setX(i, when(sweet)));
      taken.needsUpdate = true;
    },
  };
}
