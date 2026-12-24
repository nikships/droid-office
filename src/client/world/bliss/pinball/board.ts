import * as THREE from 'three';
import { painted } from '../../whitepill/stage/kit';
import { bevelled } from '../saver/meters';
import { material, solid, type Atmosphere } from '../saver/gloss';
import { at, forge } from './forge';
import { FLIP, HITS, JACKPOT, LAUNCH } from './path';

const DIGITS = 9;
/** Five dots by seven, a row to a number, from the top. */
const SHAPES = [
  [14, 17, 19, 21, 25, 17, 14],
  [4, 12, 4, 4, 4, 4, 14],
  [14, 17, 1, 2, 4, 8, 31],
  [31, 2, 4, 2, 1, 17, 14],
  [2, 6, 10, 18, 31, 2, 2],
  [31, 16, 30, 1, 1, 17, 14],
  [6, 8, 16, 30, 17, 17, 14],
  [31, 1, 2, 4, 8, 8, 8],
  [14, 17, 17, 14, 17, 17, 14],
  [14, 17, 17, 15, 1, 2, 12],
];
const FONT = new Float32Array(SHAPES.flat());
const COLUMNS = 62;
const LINES = 13;
const SIZE = { wide: 84, high: 18, y: 43, z: 226 } as const;

/** Lines of code nobody read, in millions by the end. It runs all the time and leaps on every hit. */
export function accepted(beat: number): number {
  if (beat < LAUNCH) return 0;
  let total = 18_204 * (beat - LAUNCH);
  for (const [i, hit] of HITS.entries()) if (beat >= hit.beat) total += (1 - Math.exp(-7 * (beat - hit.beat))) * 271_828 * (i + 1) ** 1.7;
  if (beat >= FLIP) total += 1_618_034 * (beat - FLIP);
  if (beat >= JACKPOT) total += (1 - Math.exp(-4 * (beat - JACKPOT))) * 806_451_613;
  return Math.floor(Math.min(total, 999_999_999));
}

/** The scoreboard over the player's head, in dots. */
export function scoreboard(air: Atmosphere) {
  const title = painted(
    1024,
    96,
    (c) => {
      c.fillStyle = '#000';
      c.fillRect(0, 0, 1024, 96);
      c.fillStyle = '#fff';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.letterSpacing = '14px';
      c.font = '800 74px ui-monospace, Menlo, monospace';
      c.fillText('LINES ACCEPTED', 512, 52);
    },
    false,
  );
  const digits = new Float32Array(DIGITS);
  const uniforms = { tTitle: { value: title }, uFont: { value: FONT }, uDigits: { value: digits }, uShown: { value: 0 }, uFlash: { value: 0 }, uBeat: { value: 0 } };
  const group = new THREE.Group();
  const face = solid(
    new THREE.PlaneGeometry(SIZE.wide, SIZE.high).rotateY(Math.PI),
    material(
      air,
      uniforms,
      'varying vec2 vAt; void main() { vAt = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      /* glsl */ `varying vec2 vAt; uniform sampler2D tTitle; uniform float uFont[70]; uniform float uDigits[${DIGITS}]; uniform float uShown, uFlash, uBeat;
void main() {
  vec2 grid = vAt * vec2(${COLUMNS}.0, ${LINES}.0);
  ivec2 cell = ivec2(floor(grid));
  float r = length(fract(grid) - 0.5);
  float soft = clamp(length(fwidth(grid)) * 0.7, 0.03, 0.5);
  float bulb = smoothstep(0.43 + soft, 0.43 - soft, r);
  // Nine numbers, six dots apart, with two more between the thousands.
  float on = 0.0, panel = 0.0;
  int x = cell.x - 3, y = 7 - cell.y;
  if (y >= 0 && y < 7 && x >= 0 && x < 57) {
    int group = x / 20, along = x - group * 20;
    int i = group * 3 + along / 6, dot_ = along - (along / 6) * 6;
    if (along < 18 && dot_ < 5) {
      panel = 1.0;
      float number = uDigits[i];
      if (number >= 0.0) on = mod(floor(uFont[int(number) * 7 + y] / exp2(float(4 - dot_))), 2.0);
    }
  }
  float text = texture2D(tTitle, vec2(vAt.x * 1.5 - 0.25, (vAt.y - 0.7) / 0.26)).r * step(0.7, vAt.y) * step(vAt.y, 0.96) * step(abs(vAt.x - 0.5), 0.333);
  float sweep = 0.8 + 0.2 * sin(vAt.x * 9.0 - uBeat * 6.28318531);
  vec3 c = vec3(0.006, 0.02, 0.075) + bulb * panel * vec3(0.01, 0.03, 0.09);
  c += vec3(1.0, 0.86, 0.22) * bulb * on * uShown * (1.35 * sweep + 0.7 * uFlash) + vec3(0.45, 1.0, 0.3) * text * uShown * 0.95;
  gl_FragColor = vec4(c, 1.0);
}`,
    ),
  );
  const case_ = forge();
  case_.add(bevelled(SIZE.wide + 7, SIZE.high + 7, 5, 1.6), at(0, 0, 3.4), '#1c56cc');
  for (const y of [-1, 1]) case_.add(bevelled(SIZE.wide + 4, 1.3, 1.6, 0.5), at(0, y * (SIZE.high / 2 + 1.4), 0.2), '#dfe8f2', 1);
  for (const x of [-1, 1]) {
    case_.add(bevelled(1.3, SIZE.high + 4, 1.6, 0.5), at(x * (SIZE.wide / 2 + 1.4), 0, 0.2), '#dfe8f2', 1);
    case_.add(new THREE.CylinderGeometry(2.2, 2.2, 90, 20), at(x * 30, -52, 5), '#dfe8f2', 1);
  }
  const body = solid(
    case_.done(),
    material(
      air,
      uniforms,
      'attribute vec4 aPaint; varying vec3 vN, vP; varying vec4 vPaint; void main() { vec4 p = modelMatrix * vec4(position, 1.0); vP = p.xyz; vN = normal; vPaint = aPaint; gl_Position = projectionMatrix * viewMatrix * p; }',
      /* glsl */ `varying vec3 vN, vP; varying vec4 vPaint; uniform float uFlash;
void main() { vec3 v = normalize(cameraPosition - vP); gl_FragColor = vec4(candy(vPaint.rgb, normalize(vN), v, vPaint.a) * 0.75 + vec3(0.9, 0.8, 0.2) * uFlash * vPaint.a * 0.25, 1.0); }`,
    ),
  );
  group.add(face, body);
  return {
    group,
    /** `lift` raises it out of the way of a growing player. */
    update(beat: number, lift: number) {
      group.position.set(0, SIZE.y + lift, SIZE.z);
      const text = String(accepted(Math.floor(beat * 8) / 8)).padStart(DIGITS, ' ');
      for (let i = 0; i < DIGITS; i++) digits[i] = text[i] === ' ' ? -1 : Number(text[i]);
      let flash = 0;
      for (const { beat: when } of [...HITS, { beat: JACKPOT }]) if (beat >= when) flash = Math.max(flash, Math.exp(-4 * (beat - when)));
      uniforms.uFlash.value = flash;
      uniforms.uShown.value = THREE.MathUtils.smoothstep(beat, 9, 9.5);
      uniforms.uBeat.value = beat;
    },
  };
}
