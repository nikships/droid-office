import * as THREE from 'three';
import { PALETTE } from '../act';
import { HEAVE, HEAVE_GLSL, MAX_BLOCKS, MAX_RINGS } from '../colony/heave';
import { type Cue, level, ramp } from '../score';
import { clamp01, patch } from './kit';

/** Metres each block reaches below the land, so no ring ever shows its foot. */
const ROOT = 4;
/** Metres across one of the pads on top. A block's edge has to fall between two of them. */
const PAD = 3;
/** Lamps across the face of a block: a letter and room either side of it. They start this far below the top. */
const ACROSS = 7;
const HEAD = 0.9;
/** How many touches can still be running through the lamps, how fast they run, and for how long. */
const TOUCHES = 6;
const RUNS = 17;
export const RINGS_FOR = 1.7;

/** Five lamps by seven, a number a row, the left one the highest bit. */
const LETTERS: Record<string, readonly number[]> = {
  B: [30, 17, 17, 30, 17, 17, 30],
  C: [14, 17, 16, 16, 16, 17, 14],
  D: [30, 17, 17, 17, 17, 17, 30],
  E: [31, 16, 16, 30, 16, 16, 31],
  I: [14, 4, 4, 4, 4, 4, 14],
  K: [17, 18, 20, 24, 20, 18, 17],
  L: [16, 16, 16, 16, 16, 16, 31],
  M: [17, 27, 21, 21, 17, 17, 17],
  O: [14, 17, 17, 17, 17, 17, 14],
  R: [30, 17, 17, 30, 20, 18, 17],
  S: [15, 16, 16, 14, 1, 1, 30],
  T: [31, 4, 4, 4, 4, 4, 4],
  U: [17, 17, 17, 17, 17, 17, 14],
  Y: [17, 17, 10, 4, 4, 4, 4],
  '^': [4, 14, 31, 4, 4, 4, 4],
};
/** As two numbers a shader can still take apart. */
const packed = (letter: string) => {
  const rows = LETTERS[letter];
  return [rows.slice(0, 4), rows.slice(4)].map((some) => some.reduce((sum, row, i) => sum + row * 32 ** i, 0));
};

/** A word in lamps, a letter to a block from the block `first` on, for as long as it is sung. */
export type Sign = { text: string; first: number; from: number; to: number };
/** Something that touched the blocks. */
export type Touch = { at: THREE.Vector3; time: number };

/** What the blocks from the middle outwards listen to. */
const BANDS = ['bass', 'voice', 'mid', 'voice', 'mid', 'air', 'mid', 'air', 'air'] as const;

/** Which pad is at x, z. */
export const padAt = (x: number, z: number) => `${Math.floor(x / PAD)},${Math.floor(z / PAD)}`;

/**
 * The blocks of field that a `heave` lifts. The wheat and the crowd on top come along by themselves. Their tops are a
 * step sequencer: the rings light the pads they run through, and so does whoever stands on one. Their faces are lamps
 * from top to bottom that show how loud the song is, spell out what is sung, and carry a ring from wherever they are touched.
 */
export function buildBlocks({ count, width, depth, z }: { count: number; width: number; depth: number; z: number }, signs: readonly Sign[]) {
  const pulse = { value: 0 };
  const step = { value: 0 };
  const foot = { value: new THREE.Vector3() };
  const sides = { value: new THREE.Vector2() };
  /** For each block the letter on it, how bright that is, and how much of the block is lit under it. */
  const faces = { value: Array.from({ length: MAX_BLOCKS }, () => new THREE.Vector4()) };
  /** Where, and how many seconds ago. */
  const touched = { value: Array.from({ length: TOUCHES }, () => new THREE.Vector4(0, 0, 0, -1)) };
  const middle = (count - 1) / 2;
  const lamp = width / ACROSS;
  const material = patch(
    new THREE.MeshPhysicalMaterial({ roughness: 0.4, clearcoat: 0.5, clearcoatRoughness: 0.3 }),
    'blocks',
    { ...HEAVE, uPulse: pulse, uStep: step, uFoot: foot, uSides: sides, uFaces: faces, uTouched: touched },
    {
      head: `${HEAVE_GLSL}\nuniform vec4 uFaces[${MAX_BLOCKS}];\nvarying float vDown;\nvarying vec3 vField;\nflat varying vec3 vSide;\nflat varying vec4 vFace;\nflat varying vec2 vBlock;`,
      vertex: {
        begin_vertex: /* glsl */ `
vec3 stood = (instanceMatrix * vec4(position, 1.0)).xyz;
float top = heaveHeights[gl_InstanceID] + ringsAt(stood.xz);
transformed.y = position.y > -0.5 ? top : -${ROOT.toFixed(1)};
vDown = top - transformed.y;
vSide = normal;
vField = vec3(stood.x, transformed.y, stood.z);
vFace = uFaces[gl_InstanceID];
vBlock = vec2((float(gl_InstanceID) - ${middle.toFixed(1)}) * ${width.toFixed(1)}, heaveHeights[gl_InstanceID]);`,
      },
      fragmentHead: /* glsl */ `
uniform float uPulse, uStep;
uniform vec3 uFoot;
uniform vec2 uSides;
uniform vec4 uTouched[${TOUCHES}];
uniform vec4 heaveFrom;
uniform vec2 heaveRings[${MAX_RINGS}];
varying float vDown;
varying vec3 vField;
flat varying vec3 vSide;
flat varying vec4 vFace;
flat varying vec2 vBlock;
float chance(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
// A ring that runs out through the lamps from everything that touched them.
float touches(vec3 at) {
  float sum = 0.0;
  for (int i = 0; i < ${TOUCHES}; i++) {
    float t = uTouched[i].w;
    if (t < 0.0) continue;
    float off = (distance(at, uTouched[i].xyz) - ${RUNS.toFixed(1)} * t) / 1.3;
    sum += exp(-off * off) * (1.0 - t / ${RINGS_FOR.toFixed(1)});
  }
  return min(sum, 1.0);
}`,
      fragment: {
        color_fragment: /* glsl */ `
float topside = step(0.5, vSide.y), front = step(0.5, vSide.z);
vec2 cell = vField.xz / ${PAD.toFixed(1)};
vec2 corner = max(abs(fract(cell) - 0.5) - 0.32, 0.0);
float edge = length(corner) - 0.1;
float soft = max(fwidth(cell.x), fwidth(cell.y)) + 0.004;
float pad = topside * (1.0 - smoothstep(-soft, soft, edge));
// The faces: lamps in rows from the top down, so that they come up with the block.
vec2 lamps = vec2(front > 0.5 ? vField.x - vBlock.x + ${(width / 2).toFixed(1)} : ${(z + depth / 2).toFixed(1)} - vField.z, vDown - ${HEAD.toFixed(1)}) / ${lamp.toFixed(5)};
vec2 which = floor(lamps), within = fract(lamps) - 0.5;
float blur = max(fwidth(lamps.x), fwidth(lamps.y)) + 0.004;
float glass = (1.0 - topside) * step(0.0, which.y) * (1.0 - smoothstep(-blur, blur, length(max(abs(within) - 0.26, 0.0)) - 0.15));
float soil = topside - pad;
vec3 tone = diffuseColor.rgb;
diffuseColor.rgb = mix(tone * (1.0 - 0.93 * pad), vec3(0.03, 0.013, 0.016), max(soil, 1.0 - topside));
// Dark glass with the colour of the block in it, and light along its upper lip.
diffuseColor.rgb += glass * (tone * (0.05 + 0.16 * smoothstep(-0.2, -0.42, within.y)) + vec3(0.035, 0.006, 0.02));`,
        roughnessmap_fragment: 'roughnessFactor = mix(mix(0.6, 0.22, glass), 0.75, topside);',
        lights_physical_fragment: 'material.clearcoat *= glass;',
        emissivemap_fragment: /* glsl */ `
float rim = smoothstep(0.42, 0.5, vDown) * (1.0 - smoothstep(0.72, 0.8, vDown)) * (1.0 - topside);
totalEmissiveRadiance += vec3(1.0, 0.62, 0.16) * rim * (0.9 + 2.2 * uPulse);
float lit = 0.55 * step(0.86, chance(floor(cell) + mod(floor(uStep), 8.0)));
for (int i = 0; i < 3; i++) {
  float off = (distance((floor(cell) + 0.5) * ${PAD.toFixed(1)}, heaveFrom.xy) - heaveRings[i].x) / 4.0;
  lit += exp(-off * off) * step(0.01, heaveRings[i].y);
}
vec2 under = floor(uFoot.xy / ${PAD.toFixed(1)}) - floor(cell);
lit = max(min(lit, 1.0), uFoot.z * step(dot(under, under), 0.1));
if (topside > 0.5) lit = max(lit, touches(vec3((floor(cell.x) + 0.5) * ${PAD.toFixed(1)}, vField.y, (floor(cell.y) + 0.5) * ${PAD.toFixed(1)})));
totalEmissiveRadiance += mix(tone, vec3(1.0, 0.5, 0.12), 0.25) * pad * lit * 1.3;
if (glass > 0.0) {
  float high = vField.y + (fract(lamps.y) - 0.5) * ${lamp.toFixed(5)}, full = max(1.0, vBlock.y);
  // Lit from the ground up to as loud as it is, and the last lamp is the brightest.
  float over = vFace.w * full - high;
  float on = clamp(over / ${lamp.toFixed(5)} + 0.5, 0.0, 1.0), last = on * step(over, ${lamp.toFixed(5)} * 0.75);
  vec3 dawn = mix(vec3(0.95, 0.05, 0.05), vec3(1.0, 0.3, 0.03), smoothstep(0.0, 7.0, high));
  dawn = mix(mix(dawn, vec3(1.0, 0.6, 0.08), smoothstep(6.0, 14.0, high)), vec3(1.0, 0.86, 0.55), smoothstep(14.0, 23.0, high));
  float half1 = vField.x < 0.0 ? uSides.x : uSides.y;
  vec3 chosen = vField.x < 0.0 ? vec3(1.0, 0.06, 0.05) : vec3(0.05, 0.3, 1.0);
  dawn = mix(dawn, chosen, half1);
  on = max(on * (1.05 + 0.55 * last), half1 * (0.45 + 0.35 * uPulse));
  float ink = 0.0;
  if (front > 0.5 && which.y < 7.0) {
    float column = 5.0 - which.x, row = which.y;
    float bits = row < 4.0 ? floor(vFace.x / exp2(row * 5.0) + 0.001) : floor(vFace.y / exp2((row - 4.0) * 5.0) + 0.001);
    if (column >= 0.0 && column < 5.0) ink = mod(floor(bits / exp2(column) + 0.001), 2.0);
    on = mix(on, max(ink, 0.1), vFace.z);
    dawn = mix(dawn, vec3(1.0, 0.93, 0.78), ink * vFace.z);
  }
  vec3 centre = front > 0.5 ? vec3(vBlock.x + (which.x - 3.0) * ${lamp.toFixed(5)}, high, vField.z) : vec3(vField.x, high, ${(z + depth / 2).toFixed(1)} - (which.x + 0.5) * ${lamp.toFixed(5)});
  float ring = touches(centre);
  dawn = mix(dawn, vec3(1.0, 0.9, 0.7), ring * 0.8);
  on = max(on, ring);
  // Up close each lamp is a bed of little ones.
  vec2 bed = fract(lamps * 11.0) - 0.5;
  float near = 1.0 - smoothstep(0.1, 0.35, blur * 11.0);
  float grain = mix(1.0, 0.2 + 0.8 * smoothstep(0.42, 0.2, length(bed)), near);
  // Right in front of it that would be all there is to see, so there they are arrows that run up it, one a beat.
  float close = near * (1.0 - smoothstep(3.0, 8.0, length(vViewPosition)));
  vec2 dot1 = floor(lamps * 11.0);
  float arrow = fract((dot1.y - abs(mod(dot1.x, 11.0) - 5.0)) / 9.0 + 0.5 * uStep);
  vec3 ember = mix(vec3(1.0, 0.62, 0.1), vec3(0.95, 0.1, 0.05), arrow / 0.45);
  dawn = mix(dawn, mix(ember, vec3(1.0, 0.86, 0.6), 0.35 * ring), close);
  on = mix(on, max(arrow < 0.45 ? 0.42 : 0.03, 0.22 * ring), close);
  totalEmissiveRadiance += dawn * glass * on * grain * (0.7 + 0.75 * exp(-7.0 * dot(within, within))) * (0.85 + 0.5 * ink * vFace.z + 0.35 * last + 0.2 * uPulse);
}`,
      },
    },
  );
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(width * 0.985, 1, depth, 3, 1, 32).translate(0, -0.5, z), material, count);
  mesh.frustumCulled = false;
  mesh.visible = false;
  const at = new THREE.Matrix4();
  const tone = new THREE.Color();
  const tones = [PALETTE.white, PALETTE.wheat, PALETTE.poppy, PALETTE.cream];
  for (let i = 0; i < count; i++) {
    mesh.setMatrixAt(i, at.makeTranslation((i - middle) * width, 0, 0));
    mesh.setColorAt(i, tone.set(tones[Math.abs(i - middle) % tones.length]));
  }
  const cards = signs.map(({ text, first, from, to }) => ({ first, from, to, letters: [...text].map(packed) }));
  return {
    mesh,
    /** `standing` is where the owner has their feet on them, if they do, and `red` and `blue` how much of each half is that pill's. */
    update(heights: readonly number[], { time, kick, beat }: Cue, { standing, touches, red, blue }: { standing: THREE.Vector3 | null; touches: readonly Touch[]; red: number; blue: number }) {
      mesh.visible = heights.some((height) => height > 0.02);
      if (!mesh.visible) return;
      pulse.value = kick;
      step.value = beat * 2;
      foot.value.set(standing?.x ?? 0, standing?.z ?? 0, standing ? 1 : 0);
      sides.value.set(red, blue);
      for (let i = 0; i < count; i++) {
        const out = Math.abs(i - middle);
        // What is heard now in the middle is on its way out to the ends.
        faces.value[i].set(0, 0, 0, clamp01(0.16 + 1.3 * level(BANDS[out], time - 0.045 * out)));
      }
      for (const { first, from, to, letters } of cards) {
        if (time < from - 0.1 || time > to + 0.1) continue;
        letters.forEach(([high, low], n) => {
          const face = faces.value[first + n];
          face.set(high, low, ramp(time, from - 0.08 + 0.05 * n, from + 0.06 + 0.05 * n) * (1 - ramp(time, to - 0.1, to)), face.w);
        });
      }
      touched.value.forEach((spot, i) => {
        const touch = touches.at(-1 - i);
        const since = touch ? time - touch.time : -1;
        if (touch && since >= 0 && since < RINGS_FOR) spot.set(touch.at.x, touch.at.y, touch.at.z, since);
        else spot.w = -1;
      });
    },
  };
}
