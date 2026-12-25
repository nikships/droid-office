import { mix } from '../stage/kit';
import { ramp } from '../score';
import { CURVE, grownGlsl } from './chart';
import { F } from './when';

/**
 * What the flock makes in the air. Everybody in it belongs to a strand, has one place along it and one across it, and
 * keeps those from the first form to the last: so a strand is one colour, and what changes is the way it lies.
 */

/** Strands in the flock, in two banks of twelve, and how many follow the owner besides. */
export const STRANDS = 24;
export const TAILS = 2;
/** Colours. Two strands side by side share one. */
export const HUES = 6;

/** The red one and the blue one: how far to either side, metres from the middle of one to its side, and half its straight part. */
export const PILLS = { aside: 43, high: 4, radius: 19, half: 21 } as const;
/** Two of them in front of everybody and two behind, where whoever looks that way has the red one on the left as well. */
export const PAIRS = [
  { which: 'red', side: -1, way: 1 },
  { which: 'blue', side: 1, way: 1 },
  { which: 'red', side: -1, way: -1 },
  { which: 'blue', side: 1, way: -1 },
] as const;
/** How far ahead the two of them are. They come up from the distance and go by. */
export const pillsCome = (time: number) => mix(-150, -24, ramp(time, F.red - 0.9, F.im - 0.1));
/** How far one of them leans, in radians. */
export const pillLean = (side: number, time: number) => side * 0.5 + 0.12 * Math.sin(time * 0.9 + side);
export const pillBobs = (side: number, time: number) => PILLS.high + 3 * Math.sin(time * 1.1 + side);

/** The way the owner has come lately, for whoever follows them: how many places on it are known, and seconds between two. */
export const WAKE = { places: 22, every: 0.2, from: 0.5 } as const;
/** Metres a second that whoever follows falls behind. */
export const LAGS = 24;

/** How far everybody in the whirl has gone round and down it, faster and faster, and how far it reaches into the eye itself. */
export const pours = (time: number) => 0.09 * time + 0.5 * ramp(time, F.love - 0.6, F.end + 0.8) ** 2;
export const opens = (time: number) => ramp(time, F.love + 0.1, F.still + 0.35);

export const FORMS = ['river', 'wheel', 'wings', 'wave', 'pills', 'whirl'] as const;
export type Form = (typeof FORMS)[number];
/** When each of them stands, on a word, and how long it takes to get there. */
export const FLIES: readonly { form: Form; lands: number; takes: number }[] = [
  { form: 'river', lands: -1e9, takes: 1 },
  { form: 'wheel', lands: F.wake + 0.2, takes: 1.5 },
  { form: 'wings', lands: F.low - 0.1, takes: 1.35 },
  { form: 'wave', lands: F.most + 0.2, takes: 1.5 },
  { form: 'pills', lands: F.red + 0.1, takes: 1.5 },
  { form: 'whirl', lands: F.white + 0.4, takes: 1.1 },
];

const glf = (value: number) => value.toFixed(4);

/** Fills `at`, `up`, `front` and the rest for a droid, by the form it is in. */
export const FORMS_GLSL = /* glsl */ `
#define TAU 6.2831853
uniform float uTime, uBeat, uTwist, uRisen, uGap, uLift, uCome, uHead, uYaw, uPour, uOpen;
uniform vec4 uBroke;
uniform vec3 uOwner, uThem, uMid, uNearly, uEye;
uniform vec3 uWake[${WAKE.places}];
/** Its strand, how far along that and across it, and a die. */
attribute vec4 aSeat;
int bank, lane, hue, twin;
/** How far they are on the way into the headliner, whom everybody else keeps clear of. */
float pours = 0.0;
struct Place {
  vec3 at;
  /** The way its head points, and the way it faces. */
  vec3 up, front;
  float arms;
  float show;
  float size;
  /** In the pale half of a pill, or in the white of the whirl. */
  float pale;
};
vec2 round2(float a) { return vec2(cos(a), sin(a)); }
/** Once a beat, quick to come and slow to go. */
float stroke(float beat) { float f = fract(beat); return smoothstep(0.0, 0.34, f) - smoothstep(0.34, 1.0, f); }

/** Two rivers in stripes that wind round everybody, the whole way from behind them to the headliner and past it. */
Place river(float u, float v, float w) {
  const float LONG = 640.0, WINDS = TAU / 270.0;
  float z = 240.0 - LONG * fract(u + uTime * 0.044);
  float a = float(bank) * 3.14159 + z * WINDS + uTime * 0.24 + uTwist + 0.5;
  float r = 57.0 + 9.0 * sin(z * 0.015 + uTime * 0.6 + float(bank) * 2.0);
  vec3 out1 = vec3(round2(a), 0.0);
  vec3 way = normalize(vec3(sin(a) * r * WINDS, -cos(a) * r * WINDS, -1.0));
  vec3 flat1 = cross(way, out1);
  float bank1 = 0.5 * sin(z * 0.019 + uTime * 0.8 + float(bank));
  vec3 across = flat1 * cos(bank1) + out1 * sin(bank1);
  vec3 face = out1 * cos(bank1) - flat1 * sin(bank1);
  float q = (float(lane) + 0.5 + v - 6.0) * 2.5;
  float swell = 1.9 * sin(z * 0.07 + uBeat * 1.5708 + q * 0.12);
  Place p;
  p.at = uMid + out1 * r + vec3(0.0, 0.0, z) + across * q + face * (swell + (w - 0.5) * 1.2);
  p.up = way;
  p.front = -face;
  p.arms = -0.15 + 0.5 * sin(uBeat * 3.14159 + z * 0.06);
  p.size = 1.0;
  p.show = smoothstep(240.0, 190.0, z) * smoothstep(-400.0, -330.0, z) * smoothstep(uHead - 2.0, uHead + 22.0, z);
  p.pale = 0.0;
  return p;
}

/** Four pinwheels, one on every side, that go round a notch to the beat. */
Place wheel(float u, float v, float w) {
  int n = bank * 2 + twin;
  vec2 yaw = round2(float(n) * 1.5708);
  vec3 out1 = vec3(yaw.y, 0.0, -yaw.x);
  vec3 right = vec3(yaw.x, 0.0, yaw.y);
  float turns = (floor(uBeat) + smoothstep(0.0, 0.45, fract(uBeat))) * TAU / 24.0 * (n == 1 || n == 3 ? -1.0 : 1.0);
  bool rim = u > 0.82;
  float share = rim ? 1.0 : sqrt(u / 0.82);
  float r = rim ? 88.0 + v * 3.5 : mix(27.0, 82.0, share);
  float a = (float(hue) + (rim ? (u - 0.82) / 0.18 : 0.5 + v * 0.56)) * TAU / 6.0 + turns + (rim ? 0.0 : (r - 27.0) * 0.0095);
  vec3 spoke = right * cos(a) + vec3(0.0, sin(a), 0.0);
  Place p;
  // Each sail is set like a pinwheel's, one edge towards everybody, so it catches the light as it comes round.
  p.at = uMid + out1 * (168.0 - (rim ? 0.0 : v * 16.0 * share)) + spoke * r + out1 * (w - 0.5) * 1.5;
  p.up = right * -sin(a) + vec3(0.0, cos(a), 0.0);
  if (n == 1 || n == 3) p.up = -p.up;
  p.front = -out1 + p.up * 0.35;
  p.size = rim ? 1.2 : 1.55;
  p.arms = rim ? 1.1 : 0.1 + 0.3 * sin(uBeat * 3.14159 + r * 0.1);
  p.show = 1.0;
  p.pale = 0.0;
  return p;
}

/** A pair of them as wide as the sky, wherever the owner looks, one stroke to a beat: an arm on either side, and twelve feathers hung from it. */
Place wings(float u, float v, float w) {
  float side = bank == 0 ? -1.0 : 1.0;
  bool arm = u < 0.15;
  float j = (float(lane) + (arm ? u / 0.15 : 0.5)) / 12.0;
  float along = arm ? 0.0 : (u - 0.15) / 0.85;
  float lift = 1.0 - stroke(uBeat - 0.2 * j - 0.12 * along);
  // In degrees, out from the middle and up.
  vec2 root = j < 0.5 ? mix(vec2(9.0, 3.0), vec2(20.0, 18.0), j * 2.0) : mix(vec2(20.0, 18.0), vec2(30.0, 21.0), j * 2.0 - 1.0);
  float fan = radians(mix(-82.0, 4.0, pow(j, 1.15)) + lift * 16.0 * j);
  float len = mix(10.0, 19.0, smoothstep(0.1, 0.9, j));
  vec2 way2 = vec2(cos(fan), sin(fan));
  float wide = 1.35 * sqrt(max(0.0, sin(3.14159 * (0.16 + 0.8 * along))));
  vec2 spot = root + (arm ? vec2(-0.3, 0.95) * v * 2.6 : way2 * len * along + vec2(-way2.y, way2.x) * v * 2.0 * wide);
  spot.y += lift * 8.0 * j - 4.0 * along * along * (1.0 - lift) * j;
  spot = spot * 0.64 + vec2(0.0, 8.0);
  float far = 196.0 + 16.0 * j + 3.0 * float(lane % 2) + 2.0 * w - (arm ? 4.0 : 0.0);
  vec2 az = round2(uYaw - side * radians(spot.x)), el = round2(radians(spot.y));
  vec3 dir = vec3(-az.y * el.x, el.y, -az.x * el.x);
  vec2 az1 = round2(uYaw - side * radians(spot.x + way2.x)), el1 = round2(radians(spot.y + way2.y));
  Place p;
  p.at = uNearly + dir * far;
  p.up = normalize(vec3(-az1.y * el1.x, el1.y, -az1.x * el1.x) - dir);
  p.front = -dir + vec3(0.0, 0.25, 0.0);
  p.arms = 0.75 - 0.6 * lift;
  p.show = 1.0;
  p.pale = 0.0;
  p.size = 1.7;
  return p;
}
${grownGlsl}
/** Marching bands on the bars of the chart, a jump going through them towards everybody, and a line along the near end of it. */
Place wave(float u, float v, float w) {
  const float WIDE = ${glf((2 * CURVE.half) / CURVE.columns)}, LONG = ${glf(CURVE.long)};
  float way = bank == 0 ? -1.0 : 1.0;
  float side = v < 0.0 ? -1.0 : 1.0;
  float off = abs(v) * 2.0 - 0.5;
  // Next to each other they are never the same colour, and those down the middle line the way to the headliner.
  int n = hue + ${HUES} * twin;
  float bar = side * float(n);
  if (n == 0) off = side * (0.44 + 0.05 * w);
  float deep = 3.0 + u * (LONG - 6.0);
  if (n == 11) {
    float x = (u * 2.0 - 1.0) * ${glf(CURVE.half - 3)};
    bar = floor(x / WIDE + 0.5);
    off = (x / WIDE - bar) / 0.84;
    deep = 2.2 + step(0.0, v) * 2.4;
  }
  float jumps = pow(0.5 + 0.5 * sin(deep * 0.075 + uBeat * 3.14159), 5.0);
  Place p;
  p.at = vec3((bar + off * 0.84) * WIDE, barTop(bar, curveAt(bar * WIDE), uRisen, uLift) + 0.95 + 4.2 * jumps, way * (uGap + deep));
  p.up = vec3(0.0, 1.0, 0.0);
  p.front = vec3(-p.at.x * 0.004, 0.0, -way);
  p.size = 1.0;
  p.arms = mix(-0.9, 1.15, smoothstep(0.05, 0.5, jumps));
  p.show = 1.0;
  p.pale = 0.0;
  return p;
}

/** Even over all of the skin of a capsule along z, by how far down it and how far round. */
vec3 skin(float down, float a, float radius, float straight, out vec3 out1) {
  float z = (down * 2.0 - 1.0) * (straight + radius);
  float h = clamp((abs(z) - straight) / radius, 0.0, 1.0);
  out1 = vec3(round2(a) * sqrt(1.0 - h * h), sign(z) * h);
  return vec3(round2(a) * radius * sqrt(1.0 - h * h), z);
}
Place pills(float u, float v, float w) {
  int n = bank * 2 + twin;
  float side = twin == 0 ? -1.0 : 1.0, way = bank == 0 ? 1.0 : -1.0;
  vec3 n1;
  float a = (float(hue) + v + 0.5) * TAU / 6.0 + uTime * 0.5 * side;
  vec3 p1 = skin(u, a, ${glf(PILLS.radius + 0.4)}, ${glf(PILLS.half)}, n1);
  float lean = side * 0.5 + 0.12 * sin(uTime * 0.9 + side);
  mat3 stand = mat3(cos(lean), sin(lean), 0.0, 0.0, 0.0, 1.0, -sin(lean), cos(lean), 0.0);
  vec3 middle = vec3(side * ${glf(PILLS.aside)}, ${glf(PILLS.high)} + 3.0 * sin(uTime * 1.1 + side), uCome);
  vec3 turn = vec3(way, 1.0, way);
  vec3 out1 = stand * n1 * turn;
  Place p;
  p.pale = p1.z < 0.0 ? 1.0 : 0.0;
  p.at = uThem + (middle + stand * p1) * turn;
  p.up = normalize(cross(out1, vec3(0.3, 0.2, 1.0)));
  p.front = out1;
  p.size = 1.4;
  p.arms = 0.2 + 0.5 * sin(uBeat * 3.14159 + u * 9.0);
  // Nobody is seen through a whole one.
  float broke = uBroke[n];
  p.show = 1.0 - step(0.2, dot(out1, normalize(p.at - cameraPosition))) * (1.0 - smoothstep(0.0, 0.15, broke));
  if (broke > 0.0) {
    // Out of it in a spiral, away from whoever did it.
    vec3 fling = normalize(p.at - uOwner + out1 * 26.0);
    float gone = 1.0 - exp(-2.2 * broke);
    p.at += fling * (30.0 + 46.0 * w) * gone + cross(fling, vec3(0.0, 1.0, 0.0)) * 34.0 * gone * gone;
    p.up = normalize(mix(p.up, fling, 0.8));
    p.arms = 1.0;
  }
  return p;
}

/** Where the whirl has somebody who is a share s of the way down it, from far behind the owner to the eye. */
vec3 whirled(float s, float a, vec3 ahead, vec3 right, vec3 over, float far) {
  float mouth = clamp(s / 0.7, 0.0, 1.0), drain = clamp((s - 0.7) / 0.3, 0.0, 1.0);
  // Wide round the owner and close round its head. There it goes in behind, and over its face once the eye is open.
  float r = mix(mix(78.0, 33.0, mouth * mouth * (3.0 - 2.0 * mouth)), mix(9.0, 0.4, uOpen), 1.0 - pow(1.0 - drain, 1.4));
  float z = mix(-210.0, far + mix(12.0, -16.0, uOpen), pow(mouth, 0.8)) + mix(6.0, 16.0, uOpen) * drain * drain;
  float turn = a + 5.2 * mouth + drain * mix(3.4 + 3.4 * drain, 1.9, uOpen);
  return uThem + ahead * z + (right * cos(turn) + over * sin(turn)) * r;
}
/** A whirl round everybody that goes down into the headliner's eye: four arms of it, each with an orange edge. */
Place whirl(float u, float v, float w) {
  vec3 ahead = uEye - uThem;
  float far = length(ahead);
  ahead /= far;
  vec3 right = normalize(cross(ahead, vec3(0.0, 1.0, 0.0)));
  vec3 over = cross(right, ahead);
  int n = bank * 12 + lane;
  float s = fract(u + uPour);
  float a = (float(n / 6) + ((float(n % 6) + 0.5 + v) / 6.0 - 0.5) * mix(0.52, 0.2, uOpen * smoothstep(0.66, 0.8, s))) * TAU / 4.0 + uTime * 0.55;
  vec3 at = whirled(s, a, ahead, right, over, far);
  Place p;
  p.up = normalize(whirled(s + 0.012, a, ahead, right, over, far) - at);
  p.front = uThem + ahead * dot(at - uThem, ahead) - at + 1e-3;
  p.at = at + normalize(p.front) * (w - 0.5) * 2.0;
  p.size = 1.6 * mix(1.0, 0.34, uOpen * smoothstep(0.7, 0.86, s));
  p.arms = -0.6 + 0.25 * sin(uBeat * 3.14159 + s * 40.0);
  p.show = smoothstep(0.0, 0.07, s) * smoothstep(1.0, 0.97, s);
  p.pale = n % 6 == 5 ? 0.0 : 1.0;
  pours = smoothstep(0.6, 0.72, s);
  return p;
}

/** Those who follow the owner, wherever they went, wound round the way they came. */
Place wake(float u, float w) {
  float late = u * ${glf(WAKE.places - 2)};
  int i = int(late);
  vec3 a = uWake[i], b = uWake[i + 1];
  vec3 way = normalize(a - b + vec3(0.0, 0.0, -0.01));
  vec3 right = normalize(cross(way, vec3(0.0, 1.0, 0.0)) + vec3(0.001, 0.0, 0.0));
  float turn = float(aSeat.x) * 3.14159 + late * 0.75 - uTime * 2.4;
  vec3 off = right * cos(turn) + cross(right, way) * sin(turn);
  Place p;
  p.at = mix(a, b, fract(late)) + off * (2.2 + 0.2 * late) + (w - 0.5) * 1.2;
  p.up = way;
  p.front = -off;
  p.arms = -0.7 + 0.4 * sin(uTime * 7.0 + late);
  p.size = 1.0;
  p.show = smoothstep(1.0, 0.75, u);
  p.pale = 0.0;
  return p;
}

Place fly(int form, float u, float v, float w) {
  if (form == 0) return river(u, v, w);
  if (form == 1) return wheel(u, v, w);
  if (form == 2) return wings(u, v, w);
  if (form == 3) return wave(u, v, w);
  if (form == 4) return pills(u, v, w);
  return whirl(u, v, w);
}`;
