import * as THREE from 'three';
import { painted, seeded } from '../../whitepill/stage/kit';
import { bevelled } from '../saver/meters';
import { holed, instanced, material, solid, type Atmosphere } from '../saver/gloss';
import { at, forge, lathe, sweep, TICK } from './forge';
import { scoreboard } from './board';
import { gates, rails } from './gates';
import { wires } from './wires';
import { CREST, lane, props } from './lanes';
import { BALL, DOOR, DRAIN, FLIP, FLIPPER, FORK, HITS, JACKPOT, LAUNCH, LOOP, opened, PLAYER, RAMP, ringing, rolled, SLING, TARGETS, TOWERS } from './path';
import { breathe } from '../../concert/turns';

/** The table's playfield in metres. It runs from the library down to the flippers at +z. */
export const FIELD = { x: 64, from: -34, until: 172, corner: 16 } as const;
const WIDE = FIELD.x * 2;
const LONG = FIELD.until - FIELD.from;
/** Pixels to a metre of paint. The lamps are read from a metre up, so they get more. */
const PX = 12;
const LAMPS = 20;

const PARK = /* glsl */ `
uniform sampler2D tPool; uniform float uRing[${TOWERS.length}]; uniform float uWave, uWin, uKick, uBeat; uniform vec3 uBall;
const vec4 TOWER[${TOWERS.length}] = vec4[${TOWERS.length}](${TOWERS.map(({ x, z, r, h }) => `vec4(${[x, z, r, h].map((n) => n.toFixed(2)).join(', ')})`).join(', ')});
vec3 neon(int i) { return i == 1 ? vec3(0.1, 0.85, 1.0) : i == 2 ? vec3(1.0, 0.16, 0.5) : i == 3 ? vec3(1.0, 0.86, 0.12) : i == 4 ? vec3(0.55, 0.3, 1.0) : vec3(0.36, 1.0, 0.16); }
vec2 mapped(vec2 p) { return vec2((p.x + ${FIELD.x.toFixed(1)}) / ${WIDE.toFixed(1)}, (p.y - ${FIELD.from.toFixed(1)}) / ${LONG.toFixed(1)}); }
/** The lights come on outward from the library. */
float awake(vec2 p) { return smoothstep(0.0, 9.0, uWave - length(p)); }
/** The jackpot goes out the same way, in green. */
float won(vec2 p) { float d = uWin - length(p); return step(0.0, d) * exp(-max(d, 0.0) / 60.0); }
vec3 lamps(vec3 p) {
  vec3 c = vec3(1.0, 0.8, 0.45) * texture2D(tPool, mapped(p.xz)).r * awake(p.xz) * (1.7 + 2.6 * exp(-length(p.xz - uBall.xz) / 15.0)) * exp(-max(p.y, 0.0) / 6.0);
  for (int i = 0; i < ${TOWERS.length}; i++) {
    float d = max(length(p.xz - TOWER[i].xy) - TOWER[i].z, 0.0);
    c += neon(i) * (0.3 * awake(TOWER[i].xy) + uRing[i] * 1.5) / (1.0 + d * d / 42.0) * exp(-max(p.y - TOWER[i].w, 0.0) / 10.0);
  }
  return c + vec3(0.2, 0.9, 0.16) * won(p.xz) * 0.45;
}
vec3 park(vec3 base, vec3 n, vec3 p, vec3 v, float metal) {
  vec3 fill = mix(uNadir * 0.55 + vec3(0.03, 0.04, 0.05), uAzure * 0.55 + uHaze * 0.42, n.y * 0.5 + 0.5);
  fill = mix(fill, vec3(dot(fill, vec3(0.3, 0.5, 0.2))) * vec3(0.92, 1.0, 1.12), 0.6);
  vec3 body = base * (fill * 0.62 + lamps(p) + uSun * 0.16 * max(dot(n, uSunAt), 0.0));
  float f = pow(1.0 - max(dot(n, v), 0.0), 5.0);
  vec3 seen = studio(reflect(-v, n));
  return mix(body + seen * (0.03 + 0.42 * f), seen * mix(base, vec3(1.0), f) + base * lamps(p) * 0.5, metal);
}`;

const PLACED = /* glsl */ `attribute vec4 aPaint; varying vec3 vN, vP; varying vec4 vPaint;
void main() {
  vec4 p = modelMatrix * vec4(position, 1.0);
  vP = p.xyz; vN = mat3(modelMatrix) * normal; vPaint = aPaint;
  gl_Position = projectionMatrix * viewMatrix * p;
}`;

type Spot = { x: number; z: number; clear: number };

/** Ground that nothing rolls over, with how much room there is around it. */
function plots(step: number, random: () => number): Spot[] {
  const track: THREE.Vector3[] = [];
  for (const branch of ['loop', 'leap'] as const) for (let beat = LAUNCH + 0.3; beat < DRAIN; beat += 1 / 24) track.push(rolled(beat, new THREE.Vector3(), branch));
  const out: Spot[] = [];
  for (let x = -FIELD.x + 4; x < FIELD.x - 3; x += step)
    for (let z = FIELD.from + 4; z < FIELD.until - 22; z += step) {
      const p = { x: x + (random() - 0.5) * step * 0.5, z: z + (random() - 0.5) * step * 0.5 };
      let clear = Math.min(FIELD.x - 1 - Math.abs(p.x), p.z - FIELD.from - 1);
      for (const t of track) clear = Math.min(clear, Math.hypot(t.x - p.x, t.z - p.z) - 4.5);
      for (const t of TOWERS) clear = Math.min(clear, Math.hypot(t.x - p.x, t.z - p.z) - t.r * 1.2 - 3);
      clear = Math.min(clear, Math.hypot(Math.max(0, Math.abs(p.x - TARGETS.x) - 2), Math.max(0, Math.abs(p.z - TARGETS.z[2]) - 15)) - 1);
      clear = Math.min(clear, Math.hypot(Math.max(0, Math.abs(p.x - SLING.x) - 9.6), Math.max(0, Math.abs(p.z - SLING.z) - 13)) - 1);
      if (p.z > 112) clear = Math.min(clear, Math.abs(p.x) - 42);
      if (clear > 1.2) out.push({ ...p, clear });
    }
  return out;
}

function maps(lampposts: readonly Spot[], blocks: readonly { x: number; z: number; hx: number; hz: number }[]) {
  const path: THREE.Vector3[] = [];
  for (let beat = LAUNCH + 0.4; beat <= FLIP; beat += 1 / 32) if (beat < FORK.from || beat > FORK.until) path.push(rolled(beat, new THREE.Vector3()));
  const world = (c: CanvasRenderingContext2D, scale: number) => c.setTransform(scale, 0, 0, scale, FIELD.x * scale, -FIELD.from * scale);
  const road = (c: CanvasRenderingContext2D) => {
    c.beginPath();
    c.moveTo(0, 0);
    for (const { x, z } of path) c.lineTo(x, z);
  };
  const random = seeded(9);
  const ground = painted(WIDE * PX, LONG * PX, (c) => {
    world(c, PX);
    c.fillStyle = '#2f8a3c';
    c.fillRect(-FIELD.x, FIELD.from, WIDE, LONG);
    // Mown in stripes.
    c.fillStyle = 'rgba(150, 220, 80, 0.16)';
    for (let z = FIELD.from; z < FIELD.until; z += 9) c.fillRect(-FIELD.x, z, WIDE, 4.5);
    c.lineJoin = c.lineCap = 'round';
    for (const { x, z, hx, hz } of blocks) {
      c.fillStyle = '#93a7bd';
      c.beginPath();
      c.roundRect(x - hx - 1.6, z - hz - 1.6, hx * 2 + 3.2, hz * 2 + 3.2, 2);
      c.fill();
    }
    const rings = (width: number, style: string) => {
      c.strokeStyle = style;
      c.lineWidth = width;
      for (const { x, z, r } of TOWERS) {
        c.beginPath();
        c.arc(x, z, r * 1.16 + 2.6, 0, Math.PI * 2);
        c.stroke();
      }
      road(c);
      c.stroke();
    };
    rings(10.4, '#e8eff7');
    rings(9.2, '#29406f');
    c.setLineDash([2.4, 2.6]);
    c.strokeStyle = '#f4f8ff';
    c.lineWidth = 0.34;
    road(c);
    c.stroke();
    c.setLineDash([]);
    // A plaza in front of the flippers.
    c.fillStyle = '#29406f';
    c.beginPath();
    c.moveTo(-42, 126);
    c.lineTo(42, 126);
    c.lineTo(42, 150);
    c.lineTo(9, 172);
    c.lineTo(-9, 172);
    c.lineTo(-42, 150);
    c.fill();
    c.fillStyle = '#0a1740';
    c.beginPath();
    c.ellipse(0, 172, 9, 12, 0, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = 'rgba(244, 248, 255, 0.75)';
    c.lineWidth = 0.28;
    for (let i = 0; i < 9; i++) {
      c.strokeRect(50, 34 + i * 5, 9, 5);
      if (random() > 0.4) {
        c.fillStyle = ['#7fe3f5', '#f4f7fb', '#2459d6', '#ffd23e'][i % 4];
        c.beginPath();
        c.roundRect(51.2, 35.2 + i * 5, 6.4, 2.6, 0.9);
        c.fill();
      }
    }
  });
  const glow = painted(WIDE * LAMPS, LONG * LAMPS, (c) => {
    c.fillStyle = '#000';
    c.fillRect(0, 0, WIDE * LAMPS, LONG * LAMPS);
    world(c, LAMPS);
    const tints = ['#ffe64a', '#7fe3f5', '#c4f04a', '#ffffff'];
    // Arrows down the road to every hit.
    for (let beat = LAUNCH + 0.5; beat < FLIP - 0.05; beat += 0.1) {
      if ((beat > FORK.from && beat < FORK.until) || HITS.some((hit) => Math.abs(hit.beat - beat) < 0.08)) continue;
      const a = rolled(beat, new THREE.Vector3());
      const b = rolled(beat + 0.01, new THREE.Vector3());
      c.save();
      c.translate(a.x, a.z);
      c.rotate(Math.atan2(b.z - a.z, b.x - a.x));
      c.fillStyle = tints[Math.floor(beat * 2) % 3];
      c.beginPath();
      c.moveTo(-1.3, -2.1);
      c.lineTo(0.5, -2.1);
      c.lineTo(1.9, 0);
      c.lineTo(0.5, 2.1);
      c.lineTo(-1.3, 2.1);
      c.lineTo(0.1, 0);
      c.fill();
      c.restore();
    }
    for (const { x, z, r } of TOWERS)
      for (let i = 0; i < 20; i++) {
        const a = (i / 20) * Math.PI * 2;
        c.fillStyle = tints[i % 2 ? 3 : 2];
        c.beginPath();
        c.arc(x + Math.cos(a) * (r * 1.16 + 6.6), z + Math.sin(a) * (r * 1.16 + 6.6), 0.72, 0, Math.PI * 2);
        c.fill();
      }
    // Rows of lamps down both sides, and a bullseye in front of the library.
    for (let i = 0; i < 26; i++)
      for (const side of [-1, 1]) {
        c.fillStyle = ['#ff5f9a', '#7fe3f5', '#ffe64a', '#a07bff'][i % 4];
        c.beginPath();
        c.roundRect(side * 60.6 - 0.8, -22 + i * 6.4, 1.6, 4, 0.8);
        c.fill();
      }
    for (const [i, r] of [15.5, 18, 20.5].entries()) {
      c.strokeStyle = ['#7fe3f5', '#ff5f9a', '#ffe64a'][i];
      c.lineWidth = 0.9;
      c.setLineDash([3.2, 2.1]);
      c.beginPath();
      c.arc(0, 0, r, 0, Math.PI * 2);
      c.stroke();
    }
    c.setLineDash([]);
    // A fan of lamps over the flippers.
    for (let row = 0; row < 3; row++)
      for (let i = -row - 2; i <= row + 2; i++) {
        c.fillStyle = tints[row];
        c.beginPath();
        c.arc(i * 4.6, 156 + row * 4.4 - Math.abs(i) * 0.7, 1.35, 0, Math.PI * 2);
        c.fill();
      }
  });
  const pool = painted(
    WIDE * 4,
    LONG * 4,
    (c) => {
      c.fillStyle = '#000';
      c.fillRect(0, 0, WIDE * 4, LONG * 4);
      world(c, 4);
      c.globalCompositeOperation = 'lighter';
      const light = (x: number, z: number, r: number, k: number) => {
        const g = c.createRadialGradient(x, z, 0, x, z, r);
        g.addColorStop(0, `rgba(255, 255, 255, ${k})`);
        g.addColorStop(0.35, `rgba(255, 255, 255, ${k * 0.42})`);
        g.addColorStop(1, 'rgba(255, 255, 255, 0)');
        c.fillStyle = g;
        c.fillRect(x - r, z - r, r * 2, r * 2);
      };
      for (const { x, z } of lampposts) light(x, z, 11, 0.8);
      for (const { x, z, hx, hz } of blocks) light(x, z, Math.hypot(hx, hz) + 6, 0.35);
      for (let x = -30; x <= 30; x += 12) light(x, 146, 20, 0.5);
    },
    false,
  );
  for (const texture of [ground, glow, pool]) {
    texture.flipY = false;
    texture.anisotropy = 8;
    texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.needsUpdate = true;
  }
  return { ground, glow, pool };
}

/** A block with round corners, one unit in every direction, stretched in the shader so the corners stay round. */
function block(): THREE.BufferGeometry {
  const steps = 4;
  const rim = Array.from({ length: 4 * (steps + 1) }, (_, i) => {
    const corner = Math.floor(i / (steps + 1));
    const a = ((corner + (i % (steps + 1)) / steps) * Math.PI) / 2;
    const signs = [
      [1, 1],
      [-1, 1],
      [-1, -1],
      [1, -1],
    ][corner];
    return { sx: signs[0], sz: signs[1], dx: Math.cos(a), dz: Math.sin(a) };
  });
  const corner: number[] = [];
  const position: number[] = [];
  const normal: number[] = [];
  const index: number[] = [];
  const n = rim.length;
  const ring = (y: number, inset: number, up: number) => {
    for (const { sx, sz, dx, dz } of rim) {
      corner.push(sx, sz);
      position.push(dx, y, dz);
      normal.push(dx * (1 - up), up, dz * (1 - up));
      corner.push(inset);
    }
  };
  ring(0, 0, 0);
  ring(1, 0, 0);
  ring(1, 0, 1);
  ring(1, 0.9, 1);
  ring(0.94, 0.9, 1);
  for (const row of [0, 2])
    for (let i = 0; i < n; i++) {
      const [a, b] = [row * n + i, row * n + ((i + 1) % n)];
      index.push(a, a + n, b, b, a + n, b + n);
    }
  for (let i = 1; i < n - 1; i++) index.push(4 * n, 4 * n + i + 1, 4 * n + i);
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  out.setAttribute('aCorner', new THREE.Float32BufferAttribute(corner, 3));
  out.setIndex(index);
  return out;
}

export async function table(air: Atmosphere) {
  const random = seeded(41);
  const group = new THREE.Group();
  const rings = new Float32Array(TOWERS.length);

  const blocks: { x: number; z: number; hx: number; hz: number; h: number; r: number; seed: number }[] = [];
  for (const { x, z, clear } of plots(5, random).sort((a, b) => b.clear - a.clear)) {
    if (clear < 4.2) break;
    const hx = Math.min(8.5, clear * (0.62 + 0.2 * random()));
    const hz = Math.min(8.5, clear * (0.62 + 0.2 * random()));
    if (blocks.some((b) => Math.abs(b.x - x) < b.hx + hx + 2.6 && Math.abs(b.z - z) < b.hz + hz + 2.6)) continue;
    const edge = Math.max(Math.abs(x) / FIELD.x, z < 24 ? 0.8 : 0);
    blocks.push({ x, z, hx, hz, h: 3.2 + (edge > 0.72 ? 15 : 3) * random() * edge ** 2 + 2.4 * random(), r: 1 + 1.6 * random(), seed: random() });
  }
  await breathe();
  const free = (list: readonly Spot[], gap: number) => list.filter(({ x, z }) => blocks.every((b) => Math.abs(b.x - x) > b.hx + gap || Math.abs(b.z - z) > b.hz + gap));
  const lampposts = free(plots(11, random), 1.4)
    .filter(({ clear }) => clear < 9)
    .slice(0, 110);
  const trees = free(plots(3.7, random), 1.7).filter(({ x, z, clear }) => clear > 3.4 && random() < 0.7 && lampposts.every((l) => Math.hypot(l.x - x, l.z - z) > 2));

  await breathe();
  const { ground, glow, pool } = maps(lampposts, blocks);
  const uniforms = {
    tPool: { value: pool },
    tGround: { value: ground },
    tGlow: { value: glow },
    uRing: { value: rings },
    uWave: { value: 0 },
    uWin: { value: -1 },
    uKick: { value: 0 },
    uBeat: { value: 0 },
    uBall: { value: new THREE.Vector3() },
    uGirth: { value: BALL },
    uOpen: { value: 0 },
  };
  const FLOOR = /* glsl */ `
uniform sampler2D tGround, tGlow;
vec3 lawn(vec2 p) {
  vec2 at = mapped(p);
  vec3 c = texture2D(tGround, at).rgb;
  vec3 lit = c * (uAzure * 0.3 + uHaze * 0.24 + lamps(vec3(p.x, 0.0, p.y)));
  float near = exp(-length(p - uBall.xz) / 17.0) * smoothstep(40.0, 6.0, uBall.y);
  float chase = pow(0.5 + 0.5 * sin(p.y * 0.16 - uBeat * 6.28318531), 3.0);
  return lit + texture2D(tGlow, at).rgb * awake(p) * (0.5 + 0.8 * chase + 3.2 * near + 1.6 * won(p) + 0.35 * uKick);
}`;

  // Cut to shape, with a hole where the library has a floor of its own.
  await breathe();
  const outline = new THREE.Shape();
  const { corner } = FIELD;
  for (const [i, [x, z]] of [
    [FIELD.x - corner, FIELD.from + corner],
    [corner - FIELD.x, FIELD.from + corner],
    [corner - FIELD.x, FIELD.until - corner],
    [FIELD.x - corner, FIELD.until - corner],
  ].entries())
    outline.absarc(x, -z, corner, (i * Math.PI) / 2, ((i + 1) * Math.PI) / 2, false);
  outline.holes.push(new THREE.Path().absarc(0, 0, 10, 0, Math.PI * 2, true));
  const field = solid(
    new THREE.ShapeGeometry(outline, 32).rotateX(-Math.PI / 2),
    material(
      air,
      uniforms,
      'varying vec3 vP; void main() { vP = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }',
      /* glsl */ `varying vec3 vP; uniform float uGirth;
${PARK}${FLOOR}
void main() {
  vec3 toEye = cameraPosition - vP;
  vec3 v = normalize(toEye);
  vec3 c = lawn(vP.xz);
  float under = length(vP.xz - uBall.xz) / uGirth;
  c *= 1.0 - 0.75 * exp(-under * under * 0.7) * smoothstep(9.0, 0.0, uBall.y - uGirth);
  // Lacquer over the paint.
  float f = 0.085 + 0.75 * pow(1.0 - max(v.y, 0.0), 4.0);
  c += heaven(reflect(-v, vec3(0.0, 1.0, 0.0))) * f;
  // The bumpers' tubes, upside down in the gloss.
  vec3 r = reflect(-v, vec3(0.0, 1.0, 0.0));
  for (int i = 0; i < ${TOWERS.length}; i++) {
    vec2 to = TOWER[i].xy - vP.xz;
    float along = dot(to, normalize(r.xz));
    float miss = abs(dot(to, vec2(-r.z, r.x)) / length(r.xz));
    float high = r.y / length(r.xz) * (along - TOWER[i].z);
    c += neon(i) * smoothstep(TOWER[i].z * 1.1, TOWER[i].z * 0.7, miss) * step(TOWER[i].z, along) * exp(-pow((high - 3.6) * 0.5, 2.0)) * awake(TOWER[i].xy) * (0.22 + 0.7 * uRing[i]);
  }
  gl_FragColor = vec4(distant(c, toEye), 1.0);
}`,
    ),
  );
  group.add(field);

  await breathe();
  const towers = forge();
  // The first is the library, and the only one with a door in it.
  const home = forge();
  TOWERS.forEach(({ x, z, r, h }, id) => {
    const part = (n: number, profile: readonly (readonly [number, number])[]) => (id ? towers : home).add(lathe(profile, 72), at(x, 0, z), new THREE.Color().setRGB(id, n, h));
    part(0, [
      [r, 0],
      [r * 1.1, 0.5],
      [r * 1.16, 1.2],
      [r * 1.16, 2.4],
      [r * 1.1, 3.1],
      [r, 3.4],
    ]);
    for (const y of [3.7, h - 1.9])
      part(
        3,
        Array.from({ length: 9 }, (_, i) => [r + 0.35 + 0.42 * Math.cos((i / 8) * Math.PI * 2), y + 0.42 * Math.sin((i / 8) * Math.PI * 2)] as const),
      );
    part(1, [
      [r, 3.4],
      [r, h - 1.4],
    ]);
    const lid: [number, number][] = [
      [r, h - 1.4],
      [r * 1.13, h - 1.2],
      [r * 1.18, h - 0.7],
      [r * 1.18, h - 0.1],
      [r * 1.12, h + 0.4],
      [r * 0.95, h + 0.75],
    ];
    part(2, id ? [...lid, [r * 0.5, h + 1.15], [0, h + 1.25]] : [...lid, [r * 0.6, h + 0.95], [3.3, h + 1], [3, h + 0.9], [3, h - 1.5]]);
  });
  const drums = material(
    air,
    uniforms,
    PLACED,
    /* glsl */ `varying vec3 vN, vP; varying vec4 vPaint;
${PARK}${TICK}
uniform float uOpen;
void main() {
  int id = int(vPaint.x + 0.5);
  vec4 tower = TOWER[id];
  float ring = uRing[id];
  vec3 toEye = cameraPosition - vP;
  vec3 v = normalize(toEye), n = normalize(vN);
  n = dot(n, v) < 0.0 ? -n : n;
  vec2 q = vP.xz - tower.xy;
  float on = awake(tower.xy + normalize(tower.xy + 1e-3) * tower.z);
#ifdef HOLED
  if (q.y > 0.0 && abs(q.x) < ${DOOR.half.toFixed(2)} * uOpen && vP.y < ${DOOR.high.toFixed(2)}) discard;
#endif
  vec3 c;
  if (vPaint.y > 2.5) {
    c = neon(id) * (0.12 + on * (0.95 + 1.2 * ring)) + vec3(0.25) * on * pow(max(dot(n, v), 0.0), 3.0);
  } else if (vPaint.y < 0.5) {
    c = park(mix(vec3(0.9), neon(id), 0.8) * 0.75, n, vP, v, 0.0) + neon(id) * (0.14 * on + 0.8 * ring);
  } else if (vPaint.y < 1.5) {
    float floors = max(2.0, floor((tower.w - 4.8) / 2.6));
    float y = (vP.y - 3.4) / (tower.w - 4.8) * floors;
    float x = (atan(q.x, q.y) / 6.28318531 + 0.5) * floor(tower.z * 2.6);
    vec2 f = fract(vec2(x, y));
    float glass = smoothstep(0.08, 0.12, f.x) * smoothstep(0.92, 0.88, f.x) * smoothstep(0.16, 0.2, f.y) * smoothstep(0.84, 0.8, f.y);
    c = park(vec3(0.74, 0.82, 0.92), n, vP, v, 0.0);
    // The hit runs up the building floor by floor.
    float climb = ring * smoothstep(0.35, 0.0, abs(y / floors - (1.0 - ring) * 1.4));
    vec3 inside = mix(vec3(1.0, 0.86, 0.5), vec3(0.35, 1.0, 0.22), step(0.5, fract(floor(y) * 0.5)) * 0.85) * (0.55 + 0.4 * fract(sin(floor(x) * 12.9 + floor(y) * 78.2) * 437.5));
    c = mix(c, inside * on * (0.62 + 0.4 * ring + 1.1 * climb) + studio(reflect(-v, n)) * 0.1, glass);
  } else {
    float r = length(q) / tower.z;
    c = park(vec3(0.88, 0.93, 0.98), n, vP, v, 0.0) / (1.0 + 0.9 * ring);
    float edge = smoothstep(0.03, 0.015, abs(r - 0.92)) + smoothstep(0.02, 0.01, abs(r - 0.84)) * 0.6;
    if (id == 0) {
      float rib = abs(fract(atan(q.x, q.y) / 6.28318531 * 16.0) - 0.5) * r * 4.24;
      c = mix(c, park(vec3(0.05, 0.2, 0.56), n, vP, v, 0.0), smoothstep(0.13, 0.1, rib) * step(0.34, r) * step(r, 0.78));
      c += vec3(1.0, 0.85, 0.5) * smoothstep(0.32, 0.12, length(vec2((fract(atan(q.x, q.y) / 6.28318531 * 32.0) - 0.5) * r * 2.12, (r - 0.88) * 10.8))) * on;
    }
    float mark = id == 0 ? 0.0 : smoothstep(0.012, -0.012, tick(vec2(-q.x, q.y) / tower.z / 1.25) * 1.25) * step(0.0, n.y);
    c = mix(c, park(vec3(0.03, 0.42, 0.05), n, vP, v, 0.0), mark);
    c += (edge * vec3(0.4, 1.0, 0.2) + mark * vec3(0.1, 0.85, 0.08)) * on * (0.3 + 0.95 * ring);
    if (id == 0 && r < 0.29) c = vec3(0.4, 1.0, 0.3) * (0.6 + 0.9 * ring);
  }
  gl_FragColor = vec4(distant(c, toEye), 1.0);
}`,
    { side: THREE.DoubleSide },
  );
  await breathe();
  group.add(solid(towers.done(), drums), solid(home.done(), holed(drums)));
  await breathe();

  group.add(
    solid(
      instanced(block(), blocks.length, {
        aBox: [new Float32Array(blocks.flatMap((b) => [b.x, b.z, b.hx, b.hz])), 4],
        aTall: [new Float32Array(blocks.flatMap((b) => [b.h, b.r, b.seed])), 3],
      }),
      material(
        air,
        uniforms,
        /* glsl */ `attribute vec3 aCorner, aTall; attribute vec4 aBox; varying vec3 vN, vP, vTall;
void main() {
  float r = max(aTall.y - aCorner.z * 0.6, 0.2);
  vec2 q = aCorner.xy * (aBox.zw - aTall.y) + position.xz * r;
  vP = vec3(aBox.x + q.x, position.y * aTall.x, aBox.y + q.y);
  vN = normal; vTall = aTall;
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
}`,
        /* glsl */ `varying vec3 vN, vP, vTall;
${PARK}
void main() {
  vec3 toEye = cameraPosition - vP;
  vec3 v = normalize(toEye), n = normalize(vN);
  float side = step(abs(n.y), 0.5);
  float paint = floor(vTall.z * 6.0);
  vec3 shell = paint < 1.0 ? vec3(0.8, 0.87, 0.95) : paint < 2.0 ? vec3(0.1, 0.32, 0.86) : paint < 3.0 ? vec3(0.05, 0.62, 0.9) : paint < 4.0 ? vec3(1.0, 0.76, 0.1) : paint < 5.0 ? vec3(0.98, 0.16, 0.44) : vec3(0.34, 0.8, 0.08);
  vec3 c = park(shell, n, vP, v, 0.0);
  float floors = floor(vTall.x / 1.9);
  float y = vP.y / vTall.x * floors;
  float x = (abs(n.x) > abs(n.z) ? vP.z : vP.x) / 1.5 + vTall.z * 9.0;
  float band = smoothstep(0.24, 0.29, fract(y)) * smoothstep(0.86, 0.81, fract(y)) * side;
  float bar = smoothstep(0.03, 0.07, abs(fract(x) - 0.5) * 2.0 - 0.0) * smoothstep(1.0, 0.93, abs(fract(x) - 0.5) * 2.0);
  float dice = fract(sin(dot(vec3(floor(x), floor(y), floor(vTall.z * 91.0)), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
  float green = won(vP.xz);
  float lit = step(0.42 - 0.42 * min(green * 3.0, 1.0), dice) * awake(vP.xz);
  vec3 room = mix(vec3(1.0, 0.84, 0.48), vec3(0.62, 0.9, 1.0), step(0.86, dice)) * (0.5 + 0.7 * fract(dice * 7.7));
  room = mix(room, vec3(0.35, 1.0, 0.2) * 1.4, min(green * 2.0, 1.0));
  // Deep glass: the room behind it is brightest at its ceiling, and the sky slides over the front.
  float hang = smoothstep(0.24, 0.84, fract(y));
  vec3 pane = vec3(0.02, 0.06, 0.2) + studio(reflect(-v, n)) * (0.26 + 0.5 * pow(1.0 - max(dot(n, v), 0.0), 3.0)) + room * lit * (0.45 + 1.0 * hang * hang);
  c = mix(c, pane, band * bar);
  // Every roof is edged with a tube of light, and it chases along with the arrows.
  float tube = smoothstep(0.24, 0.12, abs(vP.y - vTall.x + 0.42)) * side;
  c = mix(c, neon(int(mod(vTall.z * 47.0, 5.0)) + 1) * (0.5 + 0.55 * pow(0.5 + 0.5 * sin(vP.z * 0.16 - uBeat * 6.28318531), 3.0)) * awake(vP.xz) + vec3(0.08), tube);
  gl_FragColor = vec4(distant(c, toEye), 1.0);
}`,
        { side: THREE.DoubleSide },
      ),
    ),
  );

  const paint = material(
    air,
    uniforms,
    PLACED,
    /* glsl */ `varying vec3 vN, vP; varying vec4 vPaint;
${PARK}
void main() {
  vec3 toEye = cameraPosition - vP;
  vec3 v = normalize(toEye), n = normalize(vN);
  n = dot(n, v) < 0.0 ? -n : n;
  vec3 c = vPaint.a > 1.5 ? vPaint.rgb * awake(vP.xz) * (1.4 + 2.2 * exp(-length(vP.xz - uBall.xz) / 16.0)) : park(vPaint.rgb, n, vP, v, vPaint.a);
  gl_FragColor = vec4(distant(c, toEye), 1.0);
}`,
    { side: THREE.DoubleSide },
  );

  const shapes = Array.from({ length: 3 }, (_, k) => {
    const tree = forge();
    tree.add(new THREE.CylinderGeometry(0.14, 0.22, 1.6, 6), at(0, 0.8, 0), '#8a96a8');
    for (let i = 0; i < 2 + k; i++) tree.add(new THREE.SphereGeometry(1.35 - 0.22 * i, 22, 16), at(0.5 * Math.sin(i * 2.4 + k), 2.1 + i * 0.75, 0.5 * Math.cos(i * 2.4 + k), [i, k, 0], [1, 0.86, 1]), ['#2f9a34', '#4fae2c', '#1f7a3a'][k]);
    return tree.done();
  });
  shapes.forEach((shape, k) => {
    const list = trees.filter((_, i) => i % 3 === k);
    group.add(
      solid(
        instanced(shape, list.length, { aAt: [new Float32Array(list.flatMap(({ x, z }) => [x, z, 0.8 + 0.6 * random()])), 3] }),
        material(
          air,
          uniforms,
          /* glsl */ `attribute vec4 aPaint; attribute vec3 aAt; varying vec3 vN, vP; varying vec4 vPaint;
void main() { vP = position * aAt.z + vec3(aAt.x, 0.0, aAt.y); vN = normal; vPaint = aPaint; gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0); }`,
          /* glsl */ `varying vec3 vN, vP; varying vec4 vPaint;
${PARK}
void main() { vec3 toEye = cameraPosition - vP; vec3 v = normalize(toEye), n = normalize(vN); vec3 c = park(vPaint.rgb * (0.6 + 0.24 * vP.y), n, vP, v, 0.0) + vPaint.rgb * vec3(0.7, 1.0, 0.3) * pow(1.0 - max(dot(n, v), 0.0), 2.0) * 0.8 + studio(reflect(-v, n)) * 0.07; gl_FragColor = vec4(distant(c, toEye), 1.0); }`,
        ),
      ),
    );
  });

  await breathe();
  const still = forge();
  for (const { x, z } of lampposts) {
    await breathe();
    still.add(new THREE.CylinderGeometry(0.1, 0.16, 5, 6), at(x, 2.5, z), '#c9d6e6', 1);
    still.add(new THREE.SphereGeometry(0.5, 24, 16), at(x, 5.3, z), '#fff0b8', 2);
  }
  // The rail round the playfield, and the cabinet it stands in.
  const edge: THREE.Vector3[] = [];
  for (let corner = 0; corner < 4; corner++) {
    const [sx, sz] = [
      [1, 1],
      [-1, 1],
      [-1, -1],
      [1, -1],
    ][corner];
    const middle = (FIELD.from + FIELD.until) / 2;
    for (let i = 0; i <= 12; i++) {
      const a = ((corner + i / 12) * Math.PI) / 2;
      edge.push(new THREE.Vector3(sx * (FIELD.x - FIELD.corner) + Math.cos(a) * FIELD.corner, 0, middle + sz * (LONG / 2 - FIELD.corner) + Math.sin(a) * FIELD.corner));
    }
  }
  const wall = (profile: readonly (readonly [number, number])[], color: string, metal = 0) => still.add(sweep(edge, profile, true), at(0, 0, 0), color, metal);
  wall(
    [
      [0, -0.2],
      [0, 3.2],
      [-0.5, 3.8],
      [-3.6, 3.8],
      [-4.4, 3],
      [-4.4, -34],
    ],
    '#1c56cc',
  );
  wall(
    Array.from({ length: 9 }, (_, i) => [-2 + 1.1 * Math.cos((i / 8) * Math.PI * 2), 4.5 + 1.1 * Math.sin((i / 8) * Math.PI * 2)] as const),
    '#dfe8f2',
    1,
  );
  await breathe();
  // What closes the table off below the flippers, and the button on it.
  const apron = new THREE.Shape(
    [
      [-60, 156],
      [-37, 156],
      [-9, 171],
      [9, 171],
      [37, 156],
      [60, 156],
      [60, 176],
      [-60, 176],
    ].map(([x, z]) => new THREE.Vector2(x, z)),
  );
  still.add(new THREE.ExtrudeGeometry(apron, { depth: 4, bevelEnabled: true, bevelSize: 0.6, bevelThickness: 0.6, bevelSegments: 3 }), at(0, 4.4, 0, [Math.PI / 2, 0, 0]), '#e6eef7');
  still.add(
    lathe(
      [
        [4.4, 4.8],
        [4.4, 5.6],
        [3.7, 5.9],
        [3.7, 5.2],
      ],
      36,
    ),
    at(13, 0, 169),
    '#dfe8f2',
    1,
  );
  await breathe();
  const sling = new THREE.Shape(
    [
      [SLING.x + SLING.half - 0.9, SLING.z + 11],
      [SLING.x + SLING.half - 0.9, SLING.z - 11],
      [SLING.x - 3, SLING.z - 13],
      [SLING.x - 6, SLING.z - 2],
    ].map(([x, z]) => new THREE.Vector2(x, z)),
  );
  still.add(new THREE.ExtrudeGeometry(sling, { depth: 4.4, bevelEnabled: true, bevelSize: 0.5, bevelThickness: 0.5, bevelSegments: 3 }), at(0, 4.9, 0, [Math.PI / 2, 0, 0]), '#1c56cc');
  // Lamps along the face the ball comes off, over the rubber.
  for (let i = -4; i <= 4; i++) still.add(new THREE.SphereGeometry(0.42, 20, 14), at(SLING.x + SLING.half - 0.45, 4, SLING.z + i * 2.3), ['#ffd23e', '#ff4f92', '#4fd8ff'][(i + 6) % 3], 2);
  still.add(new THREE.ExtrudeGeometry(sling, { depth: 1.2, bevelEnabled: true, bevelSize: 0.9, bevelThickness: 0.3, bevelSegments: 3 }), at(0, 3, 0, [Math.PI / 2, 0, 0]), '#3f8f0c', 2);
  for (const p of props()) still.add(new THREE.CylinderGeometry(0.22, 0.34, p.y, 14), at(p.x, p.y / 2, p.z), '#dfe8f2', 1);
  // The loop hangs in a frame that stands well clear of the road.
  const crown = LOOP.radius * 2 + 1.3;
  for (const side of [-1, 1]) still.add(new THREE.CylinderGeometry(0.24, 0.34, crown, 14), at(side * 5, crown / 2, LOOP.z), '#dfe8f2', 1);
  still.add(new THREE.CapsuleGeometry(0.24, 10, 6, 14), at(0, crown, LOOP.z, [0, 0, Math.PI / 2]), '#dfe8f2', 1);
  await breathe();
  for (const rail of rails()) still.add(rail, at(0, 0, 0), '#dfe8f2', 1);
  await breathe();
  const over = wires();
  for (const part of over.parts) still.add(part, at(0, 0, 0), '#eaf4ff', 1);
  group.add(solid(still.done(), paint));

  await breathe();
  // Hoops of light over the road: each waits in its own colour, flares as the ball goes through, and stays green.
  group.add(
    solid(
      gates(),
      material(
        air,
        uniforms,
        /* glsl */ `attribute vec4 aPlace; attribute vec3 aGate; varying vec3 vN, vP; varying float vSince, vWhich; uniform float uBeat;
void main() {
  vec3 way = vec3(aPlace.z, 0.0, aPlace.w), side = vec3(way.z, 0.0, -way.x);
  vSince = uBeat - aGate.x; vWhich = aGate.y;
  float jump = vSince < 0.0 ? 0.0 : exp(-5.0 * vSince) * sin(min(vSince * 14.0, 3.14159));
  vP = vec3(aPlace.x, 0.0, aPlace.y) + side * position.x * aGate.z * (1.0 + 0.16 * jump) + vec3(0.0, position.y * aGate.z * (1.0 + 0.3 * jump), 0.0) + way * position.z * aGate.z;
  vN = side * normal.x + vec3(0.0, normal.y, 0.0) + way * normal.z;
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
}`,
        /* glsl */ `varying vec3 vN, vP; varying float vSince, vWhich;
${PARK}
void main() {
  vec3 toEye = cameraPosition - vP;
  vec3 v = normalize(toEye), n = normalize(vN);
  float which = mod(vWhich, 3.0);
  vec3 tint = which < 0.5 ? vec3(1.0, 0.16, 0.5) : which < 1.5 ? vec3(0.1, 0.85, 1.0) : vec3(1.0, 0.8, 0.1);
  float past = smoothstep(0.0, 0.04, vSince);
  tint = mix(tint, vec3(0.36, 1.0, 0.16), past);
  // The one about to be reached is the brightest.
  float next = smoothstep(-0.7, 0.0, vSince) * (1.0 - past);
  float core = pow(max(dot(n, v), 0.0), 1.5);
  vec3 c = tint * awake(vP.xz) * (0.65 + 0.5 * next + 1.4 * past * exp(-3.0 * max(vSince, 0.0))) * (0.55 + 0.6 * core) + vec3(0.32) * core * core + studio(reflect(-v, n)) * 0.12;
  c = mix(park(vec3(0.86, 0.9, 0.96), n, vP, v, 1.0), c, smoothstep(0.7, 0.76, vP.y));
  gl_FragColor = vec4(distant(c, toEye), 1.0);
}`,
      ),
    ),
  );

  for (const [track, tint] of [
    [lane('loop'), 'vec3(1.0, 0.1, 0.42)'],
    [lane('leap', FORK.from + 0.02, THREE.MathUtils.lerp(FORK.from, FORK.until, CREST)), 'vec3(0.06, 0.62, 0.95)'],
    [lane('loop', RAMP.from, FLIP, RAMP.half), 'vec3(0.3, 0.85, 0.08)'],
  ] as const)
    group.add(
      solid(
        track,
        material(
          air,
          uniforms,
          'attribute vec2 aAlong; varying vec3 vN, vP; varying vec2 vAlong; void main() { vN = normal; vP = position; vAlong = aAlong; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }',
          /* glsl */ `varying vec3 vN, vP; varying vec2 vAlong;
${PARK}
void main() {
  vec3 toEye = cameraPosition - vP;
  vec3 v = normalize(toEye), n = normalize(vN);
  n = dot(n, v) < 0.0 ? -n : n;
  float across = abs(vAlong.y);
  vec3 c = park(${tint}, n, vP, v, 0.0) + ${tint} * 0.3;
  // Rails of chrome, and arrows that run ahead of the ball.
  c = mix(c, park(vec3(0.86, 0.9, 0.96), n, vP, v, 1.0), smoothstep(0.74, 0.78, across));
  float arrow = smoothstep(0.1, 0.04, abs(fract(vAlong.x * 7.0 + across * 0.7 - uBeat * 4.0) - 0.5) - 0.14) * smoothstep(0.62, 0.55, across);
  float ahead = vAlong.x - uBeat;
  c += vec3(1.0, 0.95, 0.5) * arrow * (0.35 + 1.4 * smoothstep(1.2, 0.0, abs(ahead - 0.3)));
  gl_FragColor = vec4(distant(c, toEye), 1.0);
}`,
          { side: THREE.DoubleSide },
        ),
      ),
    );

  const paddle = () => {
    const [big, small] = [3.7, 2.2];
    const lean = Math.asin((big - small) / FLIPPER.length);
    const outline = (grow: number) => {
      const shape = new THREE.Shape();
      shape.absarc(0, 0, big + grow, Math.PI / 2 - lean, Math.PI * 1.5 + lean, false);
      shape.absarc(FLIPPER.length, 0, small + grow, -Math.PI / 2 + lean, Math.PI / 2 - lean, false);
      return shape;
    };
    const build = forge();
    const bevel = { bevelEnabled: true, bevelSize: 0.5, bevelThickness: 0.5, bevelSegments: 4, curveSegments: 20 };
    build.add(new THREE.ExtrudeGeometry(outline(-0.7), { depth: 3.4, ...bevel }), at(0, 4.6, 0, [Math.PI / 2, 0, 0]), '#f4f8ff');
    build.add(new THREE.ExtrudeGeometry(outline(-0.3), { depth: 1.4, ...bevel }), at(0, 3.4, 0, [Math.PI / 2, 0, 0]), '#a3215c', 2);
    build.add(
      lathe(
        [
          [2, 5.1],
          [2, 5.6],
          [1.4, 5.9],
          [0, 6],
        ],
        28,
      ),
      at(0, 0, 0),
      '#dfe8f2',
      1,
    );
    return build.done();
  };
  await breathe();
  const shape = paddle();
  const flippers = [1, -1].map((side) => {
    const mesh = solid(shape, paint);
    mesh.position.set(side * FLIPPER.x, 0, FLIPPER.z);
    group.add(mesh);
    return { mesh, side };
  });

  await breathe();
  const targets = TARGETS.z.map((z, i) => {
    const [front, back] = [
      ['#ff2f7d', '#ffd0e2'],
      ['#ffc414', '#fff3c4'],
      ['#22c93a', '#d6ffd2'],
      ['#12b5f2', '#d2f4ff'],
      ['#8a4dff', '#e6d9ff'],
    ][i];
    const card = forge();
    card.add(bevelled(1.5, 8, 4.9, 0.3), at(0, 4, 0), front);
    // A bullseye on its face, and a lamp in the middle of it.
    for (const [r, color, metal] of [
      [2, back, 0],
      [1.45, front, 0],
      [0.85, back, 2],
    ] as const)
      card.add(new THREE.CylinderGeometry(r, r, 0.12, 40), at(-0.78 - 0.05 * (2 - r), 4.7, 0, [0, 0, Math.PI / 2]), color, metal);
    card.add(bevelled(1.56, 0.5, 4.96, 0.2), at(0, 7.3, 0), back, 2);
    const mesh = solid(card.done(), paint);
    mesh.position.set(TARGETS.x + 0.35, 0, z);
    group.add(mesh);
    return mesh;
  });

  await breathe();
  const button = forge();
  button.add(
    lathe(
      [
        [3.6, 0],
        [3.6, 1],
        [3, 1.6],
        [0, 1.8],
      ],
      36,
    ),
    at(0, 0, 0),
    '#b4e33f',
  );
  const pressed = solid(button.done(), paint);
  pressed.position.set(13, 5, 169);
  group.add(pressed);

  const ball = solid(
    new THREE.SphereGeometry(1, 64, 48),
    material(
      air,
      uniforms,
      'varying vec3 vN, vP; void main() { vec4 p = modelMatrix * vec4(position, 1.0); vN = position; vP = p.xyz; gl_Position = projectionMatrix * viewMatrix * p; }',
      /* glsl */ `varying vec3 vN, vP; uniform float uInside;
${PARK}${FLOOR}
void main() {
  vec3 v = normalize(cameraPosition - vP), n = normalize(vN);
  vec3 r = reflect(-v, n);
  vec3 c = studio(r);
  if (r.y < 0.0) {
    vec2 hit = vP.xz + r.xz * (max(vP.y, 0.05) / -r.y);
    float away = length(hit - vP.xz);
    vec3 under = lawn(clamp(hit, vec2(${(-FIELD.x + 1).toFixed(1)}, ${(FIELD.from + 1).toFixed(1)}), vec2(${(FIELD.x - 1).toFixed(1)}, ${(FIELD.until - 1).toFixed(1)})));
    c = mix(under * 1.25, c, smoothstep(20.0, 110.0, away));
  }
  // The park standing round it: the bumpers where they really are, and a skyline behind them.
  float near = 1e4;
  float level = length(r.xz);
  vec2 d = r.xz / max(level, 1e-4);
  for (int i = 0; i < ${TOWERS.length}; i++) {
    vec2 o = vP.xz - TOWER[i].xy;
    float b = dot(o, d), k = b * b - dot(o, o) + TOWER[i].z * TOWER[i].z;
    float t = -b - sqrt(max(k, 0.0));
    float y = vP.y + r.y / max(level, 1e-4) * t;
    if (k < 0.0 || t < 0.0 || t > near || y < 0.0 || y > TOWER[i].w) continue;
    near = t;
    vec2 s = o + d * t;
    vec2 f = fract(vec2(atan(s.x, s.y) * TOWER[i].z * 0.42, y / 2.6));
    float glass = step(0.12, f.x) * step(f.x, 0.88) * step(0.2, f.y) * step(f.y, 0.8);
    float tube = exp(-pow((y - 3.7) * 1.4, 2.0)) + exp(-pow((y - TOWER[i].w + 1.9) * 1.4, 2.0));
    c = mix(vec3(0.16, 0.22, 0.36), vec3(1.0, 0.86, 0.5) * 0.9 * awake(TOWER[i].xy), glass) + neon(i) * tube * (1.0 + 2.0 * uRing[i]);
  }
  if (near > 9e3 && vP.y < 30.0) {
    float turn = atan(r.x, r.z) * 9.0;
    float dice = fract(sin(floor(turn) * 12.9898 + 4.0) * 43758.5453);
    float roof = 0.06 + 0.26 * dice;
    vec2 f = fract(vec2(turn * 4.0, r.y * 34.0));
    float window_ = step(0.2, f.x) * step(f.x, 0.8) * step(0.25, f.y) * step(f.y, 0.75) * step(0.35, fract(sin(floor(turn * 4.0) * 7.3 + floor(r.y * 34.0) * 31.7) * 4375.85));
    c = mix(c, vec3(0.07, 0.12, 0.26) + vec3(1.0, 0.85, 0.48) * window_ * 0.8 * awake(vP.xz), step(-0.03, r.y) * step(r.y, roof) * step(0.08, fract(turn)));
  }
  // Whoever is playing leans over it, arms up, and larger than a round mirror would really show.
  if (r.z > 0.02 && uInside < 0.5) {
    vec2 q = vP.xy + r.xy * (${(PLAYER.at.z - 5).toFixed(1)} - vP.z) / r.z;
    q = vec2(abs(q.x), q.y - 12.0) / 3.6 + vec2(0.0, 12.0);
    float torso = length(max(abs(q - vec2(0.0, 11.0)) - vec2(4.4, 4.6), 0.0)) - 1.6;
    vec2 arm = q - vec2(6.4, 15.0), reach = vec2(5.0, 9.5);
    float limb = length(arm - reach * clamp(dot(arm, reach) / dot(reach, reach), 0.0, 1.0)) - 1.7;
    float head = length(q - vec2(0.0, 22.3)) - 4.7;
    c = mix(c, vec3(1.0, 0.3, 0.04) * (0.55 + 0.035 * q.y), smoothstep(0.5, -0.1, min(torso, limb)));
    c = mix(c, mix(vec3(0.36, 0.86, 0.1), vec3(0.55, 0.85, 1.0), smoothstep(21.6, 22.6, q.y)), smoothstep(0.4, -0.1, head));
  }
  c = mix(c, mix(vec3(0.2, 0.26, 0.36), vec3(1.5, 1.5, 1.4), smoothstep(-0.3, 0.9, r.y)), uInside);
  gl_FragColor = vec4(c * vec3(0.93, 0.96, 1.0), 1.0);
}`,
    ),
  );
  const inside = { value: 0 };
  (ball.material as THREE.ShaderMaterial).uniforms.uInside = inside;

  // Multiball: the library gives back everything it was fed, and the stamps with it.
  const many = 54;
  const BURST = /* glsl */ `
vec3 thrown(vec4 dice, float since, float lift) {
  float a = dice.x * 6.28318531;
  float t = max(since - dice.z * 0.5, 0.0);
  float out_ = (14.0 + 44.0 * dice.y) * t;
  // It is thrown down the table after the ball, and comes down round it.
  vec3 p = vec3(sin(a) * out_ * 0.72, 31.0 + lift * (0.7 + 0.5 * dice.w) * t - 46.0 * t * t, cos(a) * out_ + 78.0 * t);
  return p;
}`;
  const marble = forge();
  marble.add(new THREE.SphereGeometry(1, 24, 18), at(0, 0, 0), '#ffffff', 1);
  const beads = marble.done();
  const running = Array.from({ length: over.count }, () => solid(beads, paint));
  group.add(...running);
  const burst = new THREE.Group();
  burst.add(
    solid(
      instanced(new THREE.SphereGeometry(1, 24, 16), many, { aDice: [new Float32Array(Array.from({ length: many * 4 }, random)), 4] }),
      material(
        air,
        uniforms,
        /* glsl */ `attribute vec4 aDice; varying vec3 vN, vP; uniform float uBeat;
${BURST}
void main() {
  float since = uBeat - ${JACKPOT.toFixed(1)};
  vec3 p = thrown(aDice, since, 78.0);
  float size = 2.0 * smoothstep(aDice.z * 0.5, aDice.z * 0.5 + 0.12, since);
  p.y = p.y < 2.0 ? 2.0 + abs(sin((p.y - 2.0) * 0.12)) * 5.0 : p.y;
  vN = position; vP = p + position * size;
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
}`,
        /* glsl */ `varying vec3 vN, vP;
${PARK}
void main() { vec3 toEye = cameraPosition - vP; vec3 v = normalize(toEye), n = normalize(vN); vec3 r = reflect(-v, n);
  vec3 c = mix(studio(r), vec3(0.1, 0.3, 0.12) + lamps(vec3(vP.x, 0.0, vP.z)) * 0.6, smoothstep(0.05, -0.25, r.y));
  gl_FragColor = vec4(distant(c, toEye), 1.0); }`,
      ),
    ),
  );
  const slips = 900;
  burst.add(
    solid(
      instanced(new THREE.PlaneGeometry(1, 1), slips, { aDice: [new Float32Array(Array.from({ length: slips * 4 }, random)), 4] }),
      material(
        air,
        uniforms,
        /* glsl */ `attribute vec4 aDice; varying vec2 vAt; varying vec3 vP; varying float vTint, vFace; uniform float uBeat;
${BURST}
void main() {
  float since = uBeat - ${JACKPOT.toFixed(1)};
  vec3 p = thrown(aDice, since, 104.0);
  float a = aDice.w * 40.0 + since * (3.0 + 6.0 * aDice.x), b = aDice.y * 30.0 + since * 4.0;
  vec3 x = vec3(cos(a), 0.0, sin(a)), y = vec3(-sin(a) * sin(b), cos(b), cos(a) * sin(b));
  float size = (2.6 + 2.6 * aDice.y) * smoothstep(aDice.z * 0.5, aDice.z * 0.5 + 0.1, since);
  vAt = position.xy; vTint = aDice.w; vP = p + (x * position.x + y * position.y) * size;
  vFace = abs(dot(normalize(cross(x, y)), normalize(cameraPosition - vP)));
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
}`,
        /* glsl */ `varying vec2 vAt; varying vec3 vP; varying float vTint, vFace;
${TICK}
void main() {
  if (tick(vAt * 1.05) > 0.0) discard;
  vec3 c = vTint < 0.5 ? vec3(0.2, 0.85, 0.08) : vTint < 0.75 ? vec3(0.62, 0.95, 0.12) : vTint < 0.9 ? vec3(0.95, 1.0, 0.96) : vec3(1.0, 0.85, 0.12);
  gl_FragColor = vec4(c * (0.35 + 0.75 * vFace), 1.0);
}`,
        { side: THREE.DoubleSide },
      ),
    ),
  );
  group.add(burst);

  const board = scoreboard(air);
  group.add(board.group);

  return {
    group,
    ball,
    /** The middle of the button the headliner presses. */
    button: new THREE.Vector3(13, 6.4, 169),
    /** `rolling` is the middle of the owner's ball, and `flips` how far each flipper is up, right and left. */
    update(beat: number, kick: number, rolling: THREE.Vector3, flips: readonly [number, number]) {
      board.update(beat, 44);
      ball.position.copy(rolling);
      ball.scale.setScalar(BALL * THREE.MathUtils.smoothstep(beat, LAUNCH - 0.12, LAUNCH));
      ball.visible = beat > LAUNCH - 0.12 && beat < DRAIN + 1;
      inside.value = 1 - THREE.MathUtils.smoothstep(beat, LAUNCH + 0.35, LAUNCH + 0.6);
      uniforms.uBall.value.copy(rolling);
      uniforms.uOpen.value = opened(beat);
      uniforms.uBeat.value = beat;
      uniforms.uKick.value = kick;
      uniforms.uWave.value = 230 * THREE.MathUtils.smoothstep(beat, 7.6, 9.4);
      uniforms.uWin.value = beat < JACKPOT ? -1 : (beat - JACKPOT) * 150;
      burst.visible = beat > JACKPOT;
      ringing(beat, rings);
      running.forEach((mesh, i) => {
        over.ball(i, beat, mesh.position);
      });
      for (const { mesh, side } of flippers) {
        const lean = FLIPPER.rest - FLIPPER.swing * flips[side > 0 ? 0 : 1];
        mesh.rotation.y = side > 0 ? Math.PI + lean : -lean;
      }
      targets.forEach((mesh, i) => {
        const since = beat - JACKPOT - Math.abs(i - 2) * 0.13;
        mesh.position.y = -8.4 * THREE.MathUtils.clamp(since / 0.14, 0, 1) ** 2;
      });
      pressed.position.y = 5 - 1.1 * Math.max(...flips);
    },
  };
}
