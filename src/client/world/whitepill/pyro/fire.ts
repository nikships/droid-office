import * as THREE from 'three';
import { glyphFlat } from '../../glyph3d';
import { seeded } from '../../concert/crowd/seating';
import { ANSWERS, copies, glowing, piece, strip, type RigUniforms } from './rig';

const NOZZLES = 24;
const SPARKS = 54;
const SHELLS = 7;
const STARS = 640;

// Nozzles ring the stage but leave the front open. Which of them fire is dealt
// again every two bars: all together, a chase running outward, or odds and evens.
const NOZZLE = /* glsl */ `
vec3 nozzle(float id, out float rank) {
  float u = (id / ${(NOZZLES - 1).toFixed(1)}) * 2.0 - 1.0;
  float a = PI + sign(u) * (0.12 + abs(u) * 2.0) + (hash1(id * 9.7) - 0.5) * 0.09;
  rank = floor(abs(u) * 5.99);
  float r = uSpan * (0.36 + 0.035 * hash1(id * 4.3));
  return vec3(sin(a) * r * 1.1, 0.0, cos(a) * r);
}
float fires(float beat, float id, float rank) {
  float deal = floor(hash1(floor(beat / 8.0) * 2.3) * 3.0);
  float count = mod(beat, 4.0);
  if (deal < 1.0) return count < 0.5 ? 1.0 : step(4.5, rank) * step(0.5, mod(count, 2.0));
  if (deal < 2.0) return step(abs(rank - (count < 3.5 ? count * 1.6 : 5.0)), 0.9);
  return step(0.5, mod(id + beat, 2.0)) * step(0.25, hash1(id + beat * 3.0));
}
`;

function glyphOutline(count: number): Float32Array {
  const flat = glyphFlat(1, 4);
  const { position } = flat.attributes;
  const index = flat.index!;
  // Triangle edges used once are the outline.
  const edges = new Map<string, [number, number]>();
  for (let i = 0; i < index.count; i += 3)
    for (let k = 0; k < 3; k++) {
      const a = index.getX(i + k);
      const b = index.getX(i + ((k + 1) % 3));
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      if (edges.has(key)) edges.delete(key);
      else edges.set(key, [a, b]);
    }
  const list = [...edges.values()].map(([a, b]) => ({ a, b, length: Math.hypot(position.getX(a) - position.getX(b), position.getY(a) - position.getY(b)) }));
  const total = list.reduce((sum, edge) => sum + edge.length, 0);
  const out = new Float32Array(count * 3);
  let edge = 0;
  let past = 0;
  for (let i = 0; i < count; i++) {
    const at = (i / count) * total;
    while (edge < list.length - 1 && past + list[edge].length < at) past += list[edge++].length;
    const { a, b, length } = list[edge];
    const k = Math.min(1, (at - past) / length);
    out[i * 3] = (position.getX(a) + (position.getX(b) - position.getX(a)) * k) * 2;
    out[i * 3 + 1] = (position.getY(a) + (position.getY(b) - position.getY(a)) * k) * 2;
  }
  flat.dispose();
  return out;
}

/** Points spread evenly over an upright capsule two units tall. */
function capsuleShell(count: number): Float32Array {
  const random = seeded(77);
  const out = new Float32Array(count * 3);
  const radius = 0.44;
  const body = 0.56;
  for (let i = 0; i < count; i++) {
    const h = ((i + 0.5) / count) * 2 - 1;
    const turn = i * 2.39996 + random() * 0.1;
    const over = Math.max(0, Math.abs(h) - body);
    const r = Math.sqrt(Math.max(0, radius * radius - over * over));
    out.set([Math.cos(turn) * r, h, Math.sin(turn) * r], i * 3);
  }
  return out;
}

export function buildFire(uniforms: RigUniforms) {
  const shape = strip();
  const flames = piece(
    copies(shape, NOZZLES, 13),
    glowing(
      uniforms,
      /* glsl */ `${NOZZLE}
varying vec2 vAt; varying float vAge, vSeed, vPower;
void main() {
  float rank;
  float beat = floor(uBeat);
  vec3 base = nozzle(aId, rank);
  vAge = (uBeat - beat) * uSpb;
  vSeed = hash1(aId * 7.1 + beat);
  float on = uJets * fires(beat, aId, rank) * uFired[int(mod(beat, 3.0))];
  float tall = uScale * (3.6 + 4.2 * vSeed) * (0.4 + 0.6 * uJets) * mix(1.0, 0.4, uSoft);
  vec3 at = onLand(base + uCenter);
  vec3 across = normalize(cross(vec3(0.0, 1.0, 0.0), at - eyeAt()));
  vAt = vec2(position.x, position.y);
  vPower = on;
  at += vec3((hash1(vSeed * 91.0) - 0.5) * 0.7, 1.0, (hash1(vSeed * 37.0) - 0.5) * 0.7) * position.y * tall + across * position.x * tall * 0.26;
  gl_Position = on < 0.02 || vAge > 0.46 ? GONE : toClip(at);
}`,
      /* glsl */ `varying vec2 vAt; varying float vAge, vSeed, vPower;
float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y); }
void main() {
  float y = vAt.y;
  float top = 1.0 - exp(-13.0 * vAge);
  float foot = smoothstep(0.12, 0.46, vAge) * 0.9;
  vec2 q = vec2(vAt.x * 2.2, y * 4.0 - vAge * 13.0) + vSeed * 40.0;
  float n = vn(q) * 0.6 + vn(q * 2.3 + 7.0) * 0.3 + vn(q * 5.1) * 0.12;
  float w = mix(0.1, 0.62, pow(y, 0.65)) * (1.0 - 0.75 * smoothstep(top * 0.55, top, y));
  float edge = abs(vAt.x + (n - 0.5) * 0.55 * y) / max(w, 0.01);
  float d = (1.0 - smoothstep(0.35, 1.0, edge + (n - 0.45) * 0.9)) * (1.0 - smoothstep(top - 0.35, top, y + n * 0.22)) * smoothstep(foot - 0.12, foot + 0.2, y + n * 0.2 + 0.02);
  if (d < 0.004) discard;
  float heat = d * (1.25 - 0.7 * y) * (1.0 - vAge * 1.3);
  vec3 c = mix(vec3(0.75, 0.06, 0.02), vec3(1.0, 0.36, 0.05), smoothstep(0.05, 0.4, heat));
  c = mix(c, vec3(1.0, 0.78, 0.32), smoothstep(0.35, 0.85, heat));
  gl_FragColor = vec4(c * d * (0.6 + 3.2 * heat * heat) * vPower, 1.0);
}`,
    ),
    9,
  );

  const sparks = piece(
    copies(shape, NOZZLES * SPARKS * 3, 17),
    glowing(
      uniforms,
      /* glsl */ `${NOZZLE}
varying vec3 vTone; varying float vAcross, vAlong;
void main() {
  float gen = mod(aId, 3.0);
  float id = mod(floor(aId / 3.0), ${NOZZLES.toFixed(1)});
  float rank;
  vec3 base = nozzle(id, rank);
  float beat = floor((uBeat - gen) / 3.0) * 3.0 + gen;
  float born = aDice.w * 0.16;
  float life = 0.55 + 0.75 * aDice.z;
  float t = (uBeat - beat) * uSpb - born;
  float on = fires(beat, id, rank) * uFired[int(gen)] * step(0.0, t) * step(t, life) * step(aDice.x * 0.999, uJets * mix(1.0, 0.4, uSoft));
  float turn = aDice.x * 6.28318;
  float wide = 0.03 + 0.2 * aDice.y * aDice.y;
  float lean = (hash1(id * 5.0) - 0.5) * 0.2;
  vec3 v0 = normalize(vec3(cos(turn) * wide + lean, 1.0, sin(turn) * wide)) * mix(9.0, 25.0, aDice.z) * uScale;
  const float K = 1.9;
  float e = exp(-K * t);
  vec3 G = vec3(0.0, -9.0 * uScale, 0.0);
  vec3 at = v0 * (1.0 - e) / K + G * (t - (1.0 - e) / K) / K;
  vec3 v = v0 * e + G * (1.0 - e) / K;
  vec3 p = onLand(base + uCenter) + vec3(0.0, 0.2, 0.0) + at;
  vec3 look = p - eyeAt();
  float half1 = max(0.014 * uScale, pixelAt(length(look)) * 0.9);
  vec3 along = v * 0.032;
  p += along * (position.y - 0.5) + normalize(cross(v, look) + 1e-5) * position.x * half1;
  float fade = 1.0 - t / life;
  vTone = mix(vec3(1.0, 0.32, 0.06), vec3(1.0, 0.82, 0.48), fade) * fade * (1.6 + 3.0 * fade) * min(1.0, 0.03 * uScale / half1);
  vTone *= 0.65 + 0.35 * sin(uTime * 60.0 + aDice.x * 90.0);
  vAcross = position.x; vAlong = position.y;
  gl_Position = on < 0.5 || p.y < uCenter.y ? GONE : toClip(p);
}`,
      /* glsl */ `varying vec3 vTone; varying float vAcross, vAlong;
void main() { gl_FragColor = vec4(vTone * max(0.0, 1.0 - vAcross * vAcross) * smoothstep(0.0, 0.7, vAlong), 1.0); }`,
    ),
    9,
  );

  // Every shell is launched and burst by beat number, three beats up and five
  // to fall, so its place, shape and colour never depend on what was drawn before.
  const SHELL = /* glsl */ `
float shellAt(float slot, out float number, out float seed) {
  float offset = mod(slot * 3.0, 8.0) + (slot > 5.5 ? 1.0 : 0.0);
  number = floor((uBeat - offset) / 8.0);
  seed = number * 7.0 + slot * 1.37 + 3.0;
  float launch = number * 8.0 + offset;
  if (launch < uSinceBeat || slot + 0.5 > uFireworks * ${SHELLS.toFixed(1)} + 0.45) return -1.0;
  return uBeat - launch;
}
vec3 shellSpot(float slot, float seed) {
  vec3 r = hash3(seed);
  float side = mod(slot, 2.0) < 1.0 ? -1.0 : 1.0;
  return uSky + uSkySpan * vec3(side * (0.35 + 0.95 * r.x), 0.8 + 0.7 * r.y, -0.5 - 0.9 * r.z);
}
vec3 shellFoot(float slot, vec3 spot) { return vec3(spot.x * 0.8, uSky.y, spot.z); }
const float SHELL_SIZE = 1.0;`;
  // A thrown pill's burst sends one up that opens on the very next beat.
  const ANSWER = /* glsl */ `
float shellAt(float slot, out float number, out float seed) {
  int i = int(slot + 0.5);
  number = 0.0;
  seed = uAnswer[i].w;
  float x = uBeat - uBurstAt[i].w;
  return x < 0.0 ? -1.0 : x < 1.0 ? x * 3.0 : x + 2.0;
}
vec3 shellSpot(float slot, float seed) { return uAnswer[int(slot + 0.5)].xyz; }
vec3 shellFoot(float slot, vec3 spot) { return uBurstAt[int(slot + 0.5)].xyz; }
const float SHELL_SIZE = 0.62;`;
  const glyphs = glyphOutline(STARS);
  const pills = capsuleShell(STARS);
  const shells = (slots: number, seed: number, SHELL: string) => {
    const stars = copies(shape, slots * STARS, seed);
    const repeat = (one: Float32Array) => {
      const all = new Float32Array(one.length * slots);
      for (let i = 0; i < slots; i++) all.set(one, i * one.length);
      return new THREE.InstancedBufferAttribute(all, 3);
    };
    stars.setAttribute('aGlyph', repeat(glyphs));
    stars.setAttribute('aPill', repeat(pills));
    return piece(
      stars,
      glowing(
        uniforms,
        /* glsl */ `${SHELL}
attribute vec3 aGlyph, aPill;
varying vec3 vTone; varying float vAcross, vAlong;
void main() {
  float slot = floor(aId / ${STARS.toFixed(1)}), i = mod(aId, ${STARS.toFixed(1)});
  float number, seed;
  float b = shellAt(slot, number, seed);
  vec3 spot = shellSpot(slot, seed);
  float size = SHELL_SIZE * uSkySpan * (0.3 + 0.16 * hash1(seed + 5.0));
  vec3 p = spot, v = vec3(0.0, 1.0, 0.0);
  float show = 0.0, half1 = 0.075 * uSkyScale, tail = 0.05;
  vec3 tone = vec3(1.0, 0.8, 0.45);
  if (b >= 0.0 && b < 3.0) {
    // The climb: one comet and the sparks it sheds.
    float shed = aDice.x * 0.9;
    float u = clamp((b - shed) / 3.0, 0.0, 1.0);
    vec3 ground = shellFoot(slot, spot);
    float ease = 1.0 - (1.0 - u) * (1.0 - u);
    p = mix(ground, spot, vec3(u, ease, u));
    p += ((aDice.yzw - 0.5) * shed * 1.3 - vec3(0.0, shed * shed * 0.9, 0.0)) * uSkyScale;
    show = step(i, 70.0) * step(shed, b) * pow(1.0 - shed / 0.95, 2.0) * (1.0 - smoothstep(2.6, 3.0, b)) * 1.4;
    v = vec3(0.0, 1.0, 0.0);
    tail = 0.3;
  } else if (b >= 3.0) {
    float t = (b - 3.0) * uSpb;
    float life = 1.5 + 0.85 * aDice.x;
    float kind = hash1(seed + 11.0);
    float grow = 1.0 - exp(-4.2 * t);
    float rate = 4.2 * exp(-4.2 * t);
    vec3 dir;
    float half2 = step(0.5, fract(i / ${STARS.toFixed(1)}));
    vec3 hue = uTones[int(floor(hash1(seed + 2.0) * 3.999))];
    float droop = 1.1 * uSkyScale;
    float lean = (hash1(seed + 9.0) - 0.5) * 1.3;
    float turn = (hash1(seed + 13.0) - 0.5) * 0.8;
    if (kind < 0.4) {
      dir = aPill * 1.05;
      // Red and blue halves, or the white one.
      tone = hash1(seed + 4.0) < 0.5 ? (dir.y > 0.0 ? vec3(1.0, 0.13, 0.1) : vec3(0.2, 0.5, 1.0)) : (dir.y > 0.0 ? vec3(1.0, 0.95, 0.86) : vec3(1.0, 0.72, 0.3));
    } else if (kind < 0.6) {
      float a = i * 2.39996;
      dir = i < 420.0 ? vec3(cos(a), sin(a), 0.0) * (1.0 + 0.04 * (aDice.y - 0.5)) : normalize(aDice.yzw - 0.5) * 0.34;
      tone = i < 420.0 ? hue : vec3(1.0, 0.9, 0.7);
      turn *= 2.4;
    } else if (kind < 0.8) {
      dir = aGlyph + (aDice.yzw - 0.5) * 0.02;
      tone = mix(vec3(1.0, 0.42, 0.1), vec3(1.0, 0.8, 0.42), aDice.y);
      lean *= 0.25;
      turn *= 0.5;
    } else {
      float h = 1.0 - 2.0 * (i + 0.5) / ${STARS.toFixed(1)}, a = i * 2.39996;
      dir = vec3(cos(a) * sqrt(1.0 - h * h), h, sin(a) * sqrt(1.0 - h * h)) * (0.8 + 0.3 * aDice.y);
      tone = mix(hue, vec3(1.0, 0.85, 0.55), 0.55);
      life += 0.35;
      droop = 1.9 * uSkyScale;
      tail = 0.11;
    }
    float cl = cos(lean), sl = sin(lean), ct = cos(turn), st = sin(turn);
    dir.xy = mat2(cl, sl, -sl, cl) * dir.xy;
    dir.xz = mat2(ct, st, -st, ct) * dir.xz;
    p = spot + dir * size * grow - vec3(0.0, droop * t * t, 0.0);
    v = dir * size * rate - vec3(0.0, 2.0 * droop * t, 0.0);
    float left = 1.0 - t / life;
    show = left > 0.0 ? pow(left, 0.7) * (0.7 + 3.2 * exp(-5.0 * t)) : 0.0;
    show *= mix(1.0, step(0.45, fract(aDice.z * 7.0 + uTime * (5.0 + 4.0 * aDice.w))) * 1.6, (1.0 - smoothstep(0.2, 0.55, left)) * (1.0 - uSoft));
  }
  vec3 look = p - eyeAt();
  half1 = max(half1, pixelAt(length(look)) * 1.3);
  float speed = length(v);
  vec3 along = v / max(speed, 0.001) * max(half1 * 2.0, speed * tail);
  p += along * (position.y - 0.7) + normalize(cross(v, look) + 1e-5) * position.x * half1;
  vTone = tone * tone * show * 2.4;
  vAcross = position.x; vAlong = position.y;
  gl_Position = b < 0.0 || show < 0.01 ? GONE : toClip(p);
}`,
        /* glsl */ `varying vec3 vTone; varying float vAcross, vAlong;
void main() {
  float s = max(0.0, 1.0 - vAcross * vAcross) * smoothstep(0.0, 0.7, vAlong) * (1.0 - smoothstep(0.86, 1.0, vAlong));
  gl_FragColor = vec4(vTone * s, 1.0);
}`,
      ),
      6,
    );
  };
  const fireworks = shells(SHELLS, 23, SHELL);
  const answers = shells(ANSWERS, 41, ANSWER);
  const card = new THREE.PlaneGeometry(2, 2);
  const flashes = (slots: number, seed: number, SHELL: string) =>
    piece(
      copies(card, slots, seed),
      glowing(
        uniforms,
        /* glsl */ `${SHELL}
varying vec2 vAt; varying vec3 vTone;
void main() {
  float number, seed;
  float t = (shellAt(aId, number, seed) - 3.0) * uSpb;
  float show = t < 0.0 ? 0.0 : exp(-7.0 * t) * (1.0 - uSoft);
  vec4 view = modelViewMatrix * vec4(shellSpot(aId, seed), 1.0);
  view.xy += position.xy * SHELL_SIZE * uSkySpan * (0.18 + 0.2 * (1.0 - exp(-9.0 * max(0.0, t))));
  vAt = position.xy;
  vTone = vec3(1.0, 0.85, 0.62) * show * SHELL_SIZE * SHELL_SIZE;
  gl_Position = show < 0.02 ? GONE : projectionMatrix * view;
}`,
        /* glsl */ `varying vec2 vAt; varying vec3 vTone;
void main() { float d = 1.0 - length(vAt); if (d <= 0.0) discard; gl_FragColor = vec4(vTone * (d * d * 0.22 + pow(d, 9.0) * 1.4), 1.0); }`,
      ),
      6,
    );
  const flash = flashes(SHELLS, 29, SHELL);
  const answered = flashes(ANSWERS, 43, ANSWER);
  return {
    meshes: [flash, fireworks, answered, answers, flames, sparks],
    shared: [shape, card],
    show() {
      flames.visible = sparks.visible = uniforms.uJets.value > 0.01;
      fireworks.visible = flash.visible = uniforms.uFireworks.value > 0.01;
      answers.visible = answered.visible = uniforms.uBurstAt.value.some(({ w }) => uniforms.uBeat.value >= w && uniforms.uBeat.value < w + 7);
    },
  };
}
