import * as THREE from 'three';
import { droidLods } from '../../concert/crowd/droid';
import { seeded } from '../../whitepill/stage/kit';
import { droidMaterial, wardrobe } from './droid';
import { instanced, linear, material, solid, type Atmosphere } from './gloss';
import { BROAD, limits } from './meters';
import { bowOf, perch, TIED } from './bow';
import { TURNS, type Way } from './way';

/** Beats of the act on which the first and the last of them leave, and when they have all turned to light. */
export const CASCADE = { from: TURNS.edge - 2, until: 24 } as const;
export const SEA = -40;
const PILES = 4;
const DEEP = 13;
/** The headliner goes first, then the pack: two piles of thirteen either side of the way out. */
export const LANES = PILES * DEEP + 1;
const SIZE = 4.6;
const RISER = 1.22 * SIZE;
/** Metres per beat per beat. With one gravity for everybody, a two-beat bounce is always 80 m high and a one-beat bounce 20. */
const GRAVITY = 160;
const HOPS = [
  [2, 1, 2, 1, 1],
  [1, 2, 1, 2, 1],
  [2, 2, 1, 1, 1],
  [1, 1, 2, 1, 2],
] as const;

type Hop = { from: number; until: number; y: number; up: number };
export type Lane = { leaves: number; start: THREE.Vector3; drift: THREE.Vector3; hops: readonly Hop[]; color: string; style: number; yaw: number };

/** Down to the water on a beat, then from beat to beat. */
function bounces(leaves: number, height: number, beats: readonly number[]): Hop[] {
  let at = Math.ceil(leaves + 1.2);
  const fall = at - leaves;
  const hops: Hop[] = [{ from: leaves, until: at, y: height, up: (SEA - height + 0.5 * GRAVITY * fall * fall) / fall }];
  for (const long of [...beats, 1, 1, 1, 1]) {
    hops.push({ from: at, until: at + long, y: SEA, up: 0.5 * GRAVITY * long });
    at += long;
  }
  return hops;
}

/** Two in the first beat, then four, then eight, then ten. */
function departures(): number[] {
  const out: number[] = [];
  for (const [from, each] of [
    [14, 2],
    [15, 4],
    [16, 8],
    [17, 8],
    [18, 10],
    [19, 10],
    [20, 10],
  ] as const)
    for (let i = 0; i < each; i++) out.push(from + i / each);
  return out;
}

export function lanes(workers: readonly { color: string }[], way: Way): Lane[] {
  const random = seeded(52);
  const colors = wardrobe(workers);
  const { edge } = limits(way);
  const pack = departures().map((leaves, i): Lane => {
    const pile = i % PILES;
    const side = pile % 2 ? 1 : -1;
    const left = DEEP - 1 - Math.floor(i / PILES);
    const start = new THREE.Vector3(side * (pile < 2 ? 19 : 33), left * RISER, edge + 5);
    // The golden angle over their own side of the sea: neighbours in time never fly side by side, and nobody crosses the way.
    const spread = side * (0.1 + 1.25 * ((i * 0.618034 + 0.31) % 1) ** 1.3);
    const speed = (24 + 22 * random() + 2.4 * (leaves - CASCADE.from)) * way.scale;
    const drift = new THREE.Vector3(Math.sin(spread) * speed, 0, -Math.cos(spread) * speed);
    return { leaves, start, drift, hops: bounces(leaves, start.y, HOPS[i % HOPS.length]), color: colors[(i * 5 + pile) % colors.length], style: random(), yaw: Math.atan2(drift.x, drift.z) };
  });
  // Beside the stairs, never over them: a trail is as solid to look at as a wall.
  const first = new THREE.Vector3(-17, 0, edge + 3);
  return [{ leaves: CASCADE.from, start: first, drift: new THREE.Vector3(-1.5, 0, -27 * way.scale), hops: bounces(CASCADE.from, 0, [2, 2, 2, 1]), color: '#fff04a', style: 0.5, yaw: Math.PI }, ...pack];
}

/** Where a lane's droid is, soles down. Exact at any beat after it leaves. */
export function flown(lane: Lane, beat: number, out: THREE.Vector3): THREE.Vector3 {
  const { hops, start, drift, leaves } = lane;
  const since = Math.max(0, beat - leaves);
  out.copy(start).addScaledVector(drift, since);
  let i = 0;
  while (i < hops.length - 1 && beat >= hops[i].until) i++;
  const x = Math.max(0, beat - hops[i].from);
  out.y = hops[i].y + hops[i].up * x - 0.5 * GRAVITY * x * x;
  return out;
}
/** How far into a leap it is: 0 on the water, 1 at the top. */
function aloft(lane: Lane, beat: number): number {
  const hop = lane.hops.find(({ until }) => beat < until) ?? lane.hops[lane.hops.length - 1];
  const x = THREE.MathUtils.clamp((beat - hop.from) / (hop.until - hop.from), 0, 1);
  return THREE.MathUtils.smoothstep(4 * x * (1 - x), 0, 0.8);
}

export function cascade(air: Atmosphere, workers: readonly { color: string }[], way: Way) {
  const bow = bowOf(way);
  /** Against the size the bow was drawn at, the jumps of whoever stands on it. */
  const own = bow.size / 1.28;
  const crowd = 2.7 * own;
  /** The pack comes down on the loops as they are tied, is thrown up when they snap tight, and goes with them when they part. */
  function cheering(i: number, beat: number, out: THREE.Vector3): { air: number; turn: number } {
    const side = i % 2 ? 1 : -1;
    const k = Math.floor(i / 2) / 25;
    const lands = 26.7 + 1.1 * k;
    perch(bow, side, 0.06 + 0.42 * k, beat, out);
    if (beat < lands) {
      const above = lands - beat;
      out.y += own * (above > 0.9 ? 1400 : 190 * above);
      return { air: 1, turn: 0 };
    }
    if (beat < TIED.tight) return { air: 0, turn: 0 };
    const x = beat - Math.floor(beat);
    const high = 4 * x * (1 - x);
    if (beat < TIED.open) out.y += own * high * (beat < TIED.tight + 1 ? 44 : 26);
    else {
      const t = beat - TIED.open;
      out.y += own * (70 * t - 95 * t * t);
    }
    return { air: beat < TIED.open ? THREE.MathUtils.smoothstep(high, 0, 0.8) : 1, turn: side * 0.25 };
  }
  const { near: opens, edge } = limits(way);
  const plan = lanes(workers, way);
  const group = new THREE.Group();
  const uniforms = { uBeat: { value: 0 }, uKick: { value: 0 }, uGone: { value: 0 } };
  const lods = droidLods();
  const skins = plan.map(({ color }) => linear(color));

  // Every copy in every trail, with the pose it was in, laid out once. Playback only decides how many have happened.
  type Copy = { lane: number; born: number; at: THREE.Vector3; air: number; near: number };
  const copies: Copy[] = [];
  const at = new THREE.Vector3();
  const last = new THREE.Vector3();
  const lens = Array.from({ length: 49 }, (_, i) => ({ beat: CASCADE.from + i * 0.25, at: way.at(CASCADE.from + i * 0.25, new THREE.Vector3()) }));
  plan.forEach((lane, l) => {
    flown(lane, lane.leaves, last);
    for (let beat = lane.leaves; beat < CASCADE.until + 0.5; beat += 1 / 240) {
      flown(lane, beat, at);
      const steep = Math.abs(at.y - last.y);
      const flat = Math.hypot(at.x - last.x, at.z - last.z);
      if (Math.hypot(steep / 3.6, flat / 1.75) < 1) continue;
      last.copy(at);
      let near = Infinity;
      for (const { beat: when, at: from } of lens) if (when >= beat) near = Math.min(near, from.distanceTo(at));
      copies.push({ lane: l, born: beat, at: at.clone(), air: aloft(lane, beat), near });
    }
  });
  copies.sort((a, b) => a.born - b.born);
  const trail = droidMaterial(
    air,
    uniforms,
    /* glsl */ `attribute vec4 aAt, aPose; attribute vec3 aSkin; uniform float uGone, uBeat;`,
    /* glsl */ `vec3 p = position, n = normal;
  dance(p, n, aJoint.x, aAt.w, aPose.x, aPose.y);
  mat3 facing = ry(aPose.z);
  // Below zero it is the size of somebody in the crowd, who is not going anywhere.
  float own = max(aPose.w, 0.0), big = aPose.w < 0.0 ? -aPose.w : 1.0;
  float gone = aPose.w < 0.0 ? 0.0 : smoothstep(0.0, 1.0, uGone * 2.2 - (uBeat - aAt.w) * 0.14);
  vN = facing * n;
  vP = facing * (p * vec3(1.0 - gone, 1.0, 1.0 - gone) + vec3(0.0, -0.7 * gone * p.y, 0.0)) * ${SIZE.toFixed(2)} * big + aAt.xyz;
  shell(aSkin * (1.0 + 1.6 * exp(-5.0 * max(uBeat - aAt.w, 0.0)) * own));
  // A copy sets like boiled sugar: the longer it hangs there, the more of it is one colour.
  vShell = mix(vShell, aSkin, 0.92 * own * smoothstep(0.1, 1.0, uBeat - aAt.w));
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);`,
    0.42,
  );
  const tiers = [
    { level: 2, pick: (c: Copy) => c.near < 30 },
    { level: 3, pick: (c: Copy) => c.near >= 30 && c.near < 64 },
    { level: 4, pick: (c: Copy) => c.near >= 64 },
  ].map(({ level, pick }) => {
    const list = copies.filter(pick);
    const geometry = instanced(lods[level], list.length, {
      aAt: [new Float32Array(list.flatMap((c) => [c.at.x, c.at.y, c.at.z, c.born])), 4],
      aPose: [new Float32Array(list.flatMap((c) => [plan[c.lane].style, c.air, plan[c.lane].yaw, 1])), 4],
      aSkin: [new Float32Array(list.flatMap((c) => skins[c.lane])), 3],
    });
    const mesh = solid(geometry, trail);
    group.add(mesh);
    return { geometry, mesh, births: Float32Array.from(list, (c) => c.born) };
  });

  // The ones still waiting in their piles, and the ones leading a trail.
  const live = instanced(lods[1], LANES, { aAt: [new Float32Array(LANES * 4), 4], aPose: [new Float32Array(LANES * 4), 4], aSkin: [new Float32Array(skins.flat()), 3] });
  const actors = solid(live, trail);
  group.add(actors);

  // Rings on the water, one for each landing.
  const landings = plan.flatMap((lane, l) => lane.hops.filter(({ from, y }) => y === SEA && from <= CASCADE.until + 1).map(({ from }) => ({ from, l, at: flown(lane, from + 1e-4, new THREE.Vector3()) })));
  landings.sort((a, b) => a.from - b.from);
  const rings = solid(
    instanced(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), landings.length, {
      aAt: [new Float32Array(landings.flatMap(({ at, from }) => [at.x, SEA + 0.12, at.z, from])), 4],
      aSkin: [new Float32Array(landings.flatMap(({ l }) => skins[l])), 3],
    }),
    material(
      air,
      uniforms,
      /* glsl */ `attribute vec4 aAt; attribute vec3 aSkin; uniform float uBeat; varying vec2 vAt; varying vec4 vRing;
void main() {
  float age = uBeat - aAt.w;
  float size = 60.0 * (1.0 - exp(-1.1 * max(age, 0.0)));
  vAt = position.xz;
  vRing = vec4(aSkin, exp(-1.3 * age));
  gl_Position = age < 0.0 || age > 4.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(aAt.xyz + position * size, 1.0);
}`,
      /* glsl */ `varying vec2 vAt; varying vec4 vRing;
void main() {
  float r = length(vAt);
  float w = smoothstep(0.1, 0.0, abs(r - 0.9)) + 0.5 * smoothstep(0.07, 0.0, abs(r - 0.66)) + 0.25 * smoothstep(0.05, 0.0, abs(r - 0.45));
  gl_FragColor = vec4((vRing.rgb * 0.8 + 0.6) * w * vRing.a * 1.3, 1.0);
}`,
      { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false },
    ),
  );
  group.add(rings);

  // The sky's own mirror, and the end of the city standing in it.
  const water = solid(
    new THREE.PlaneGeometry(3600, 3600).rotateX(-Math.PI / 2).translate(0, SEA, edge),
    material(
      air,
      uniforms,
      'varying vec3 vP; void main() { vP = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }',
      /* glsl */ `varying vec3 vP; uniform float uBeat, uKick;
void main() {
  vec3 toEye = cameraPosition - vP;
  vec3 v = normalize(toEye);
  vec2 q = vP.xz;
  float far = exp(-length(toEye) / 260.0);
  vec2 wave = 0.035 * far * vec2(sin(q.x * 0.31 + q.y * 0.17 + uBeat * 1.3) + 0.6 * sin(q.x * 0.73 - q.y * 0.41 - uBeat * 1.9), sin(q.y * 0.37 - q.x * 0.11 + uBeat * 1.1) + 0.6 * sin(q.y * 0.9 + q.x * 0.52 + uBeat * 1.7));
  vec3 n = normalize(vec3(wave.x, 1.0, wave.y));
  vec3 r = reflect(-v, n);
  float f = 0.06 + 0.94 * pow(1.0 - max(dot(n, v), 0.0), 4.0);
  vec3 c = mix(uNadir * 0.35, heaven(vec3(r.x, abs(r.y), r.z)), f * 0.92);
  // The city's lights, smeared down the water in front of it.
  float shore = exp(-max(${(edge + 8).toFixed(1)} - q.y, 0.0) / 95.0) * smoothstep(210.0, 60.0, abs(q.x)) * step(q.y, ${(edge + 8).toFixed(1)});
  float bars = smoothstep(-22.0, 22.0, q.x + 30.0 * wave.x);
  c += mix(vec3(0.25, 0.8, 0.12), vec3(0.02, 0.4, 1.0), bars) * shore * (0.22 + 0.2 * uKick) * (0.45 + 0.55 * pow(0.5 + 0.5 * sin(q.x * 0.5712 + wave.x * 40.0), 2.0));
  gl_FragColor = vec4(distant(c, toEye), 1.0);
}`,
    ),
  );
  const cliff = solid(
    new THREE.BoxGeometry(2 * BROAD, -SEA, opens - edge + 8).translate(0, SEA / 2 - 0.02, (opens + edge) / 2 + 4),
    material(
      air,
      uniforms,
      'varying vec3 vN, vP; void main() { vN = normal; vP = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }',
      /* glsl */ `varying vec3 vN, vP; uniform float uBeat, uKick;
void main() {
  vec3 toEye = cameraPosition - vP;
  vec3 v = normalize(toEye);
  vec2 cell = vec2((abs(vN.x) > 0.5 ? vP.z : vP.x) / 11.0, vP.y / 5.0);
  vec2 q = abs(fract(cell) - 0.5);
  vec2 id = floor(cell);
  float seam = max(smoothstep(0.47, 0.485, q.x), smoothstep(0.44, 0.47, q.y));
  vec3 n = normalize(vN + vec3(-(fract(cell.x) - 0.5) * 0.35, (fract(cell.y) - 0.5) * 0.35, 0.0));
  vec3 c = candy(vec3(0.03, 0.14, 0.62), n, v, 0.0);
  // Light spills over the edge and runs down it, a drop per column per beat.
  float falls = fract(-vP.y / 40.0 - uBeat * 0.5 + fract(id.x * 0.618));
  c += mix(vec3(0.05, 0.5, 1.0), vec3(0.6, 0.95, 1.0), falls) * pow(1.0 - falls, 3.0) * smoothstep(0.1, 0.02, q.x) * (1.0 + 1.6 * uKick);
  c = mix(c, uNadir * 0.25, seam);
  c += vec3(0.7, 0.95, 1.0) * smoothstep(-1.1, -0.7, vP.y) * 1.4;
  gl_FragColor = vec4(distant(c, toEye), 1.0);
}`,
    ),
  );
  group.add(water, cliff);

  const count = (births: Float32Array, beat: number) => {
    let low = 0;
    let high = births.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (births[middle] <= beat) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  return {
    group,
    plan,
    update(beat: number, kick: number) {
      uniforms.uBeat.value = beat;
      uniforms.uKick.value = kick;
      const gone = THREE.MathUtils.clamp((beat - CASCADE.until) / 1.6, 0, 1);
      uniforms.uGone.value = gone;
      for (const { geometry, mesh, births } of tiers) {
        // The youngest dissolve first, so the ones already gone are the end of the list.
        geometry.instanceCount = count(births, beat - Math.max(0, (gone * 2.2 - 1) / 0.14));
        mesh.visible = gone < 1 && geometry.instanceCount > 0;
      }
      const crowding = beat > TIED.tight - 2;
      actors.visible = gone < 0.5 || crowding;
      const { aAt, aPose } = live.attributes;
      plan.forEach((lane, l) => {
        if (!l) return void aAt.setXYZW(l, 0, -500, 0, beat);
        if (crowding) {
          const { air, turn } = cheering(l - 1, beat, at);
          aAt.setXYZW(l, at.x, at.y, at.z, beat + (l % 2));
          aPose.setXYZW(l, lane.style, air, turn, -crowd);
          return;
        }
        const waiting = beat < lane.leaves;
        flown(lane, beat, at);
        // A pile settles when the one on top of it goes.
        if (waiting) at.y += 0.5 * Math.abs(Math.sin(Math.PI * beat)) * (1 - lane.start.y / (DEEP * RISER)) * 0.6;
        aAt.setXYZW(l, at.x, at.y, at.z, beat + (waiting ? l % PILES : 0));
        aPose.setXYZW(l, lane.style, waiting ? 0 : aloft(lane, beat), waiting ? Math.PI : lane.yaw, 0);
      });
      aAt.needsUpdate = aPose.needsUpdate = true;
    },
  };
}
