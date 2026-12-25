import * as THREE from 'three';
import { breathe } from '../../concert/turns';
import { SURVEY_GLSL } from '../colony/survey';
import { seeded } from '../stage/kit';

/**
 * What the words cover, in radians as seen from the top of the shot: half their width, how far under the horizon their
 * middle is, and half their height. Somebody who looks straight ahead has all of it in the lower half of the view.
 */
export const WORDS = { half: 0.8, middle: -0.31, up: 0.24 } as const;
const NAME = 'WHITE PILL';
/** Everything that is lit by itself: nine letters, and the pill round them. */
export const SIGNS = 10;
const PX = { width: 2048, height: Math.round((2048 * WORDS.up) / WORDS.half) };

const edges: number[] = [];
/** The field as it is mown: a pill lying on its side, with its name in it. */
function paint(part: 'words' | 'pill' | 'all') {
  const canvas = document.createElement('canvas');
  canvas.width = PX.width;
  canvas.height = PX.height;
  const c = canvas.getContext('2d', { willReadFrequently: true })!;
  c.translate(PX.width / 2, PX.height / 2);
  c.fillStyle = c.strokeStyle = '#ff0';
  const [w, h] = [PX.width * 0.485, PX.height * 0.47];
  if (part !== 'words') {
    c.lineWidth = 15;
    c.beginPath();
    c.roundRect(-w, -h, 2 * w, 2 * h, h);
    if (part === 'all') {
      c.fillStyle = '#0f0';
      c.fill();
      c.fillStyle = '#ff0';
    }
    c.stroke();
  }
  if (part !== 'pill') {
    c.font = `900 ${Math.round(PX.height * 0.6)}px "Futura", "Avenir Next", "Helvetica Neue", sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.save();
    const wide = c.measureText(NAME).width;
    const stretch = (2 * w - h * 1.1) / wide;
    c.scale(stretch, 1);
    c.fillText(NAME, 0, PX.height * 0.035);
    // Where each letter ends, in -1..1 across the field.
    const ends = [...NAME].map((_, i) => ((c.measureText(NAME.slice(0, i + 1)).width - wide / 2) * stretch) / (PX.width / 2));
    edges.splice(0, edges.length, ...ends.filter((_, i) => NAME[i] !== ' '));
    c.restore();
  }
  return canvas;
}

function ink(canvas: HTMLCanvasElement): number[] {
  const { data } = canvas.getContext('2d')!.getImageData(0, 0, PX.width, PX.height);
  const found: number[] = [];
  for (let y = 0; y < PX.height; y += 2) for (let x = 0; x < PX.width; x += 2) if (data[(y * PX.width + x) * 4 + 3] > 160) found.push((x / PX.width) * 2 - 1, 1 - (y / PX.height) * 2);
  return found;
}

/** A heart one unit from its middle to either side. */
const heart = (t: number): [number, number] => [Math.sin(t) ** 3, (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t) + 2.5) / 16];

/** That line in even steps: left to itself it bunches up where it turns. */
const LINE = (() => {
  const fine = Array.from({ length: 1501 }, (_, i) => heart((i / 1500) * Math.PI * 2));
  const gone = [0];
  for (let i = 1; i < fine.length; i++) gone.push(gone[i - 1] + Math.hypot(fine[i][0] - fine[i - 1][0], fine[i][1] - fine[i - 1][1]));
  let at = 0;
  return Array.from({ length: 720 }, (_, i) => {
    while (gone[at] < (i / 720) * gone.at(-1)!) at++;
    return fine[at];
  });
})();

export type Sky = {
  /** The top of the shot, and the yaw the words are written for. */
  from: THREE.Vector3;
  yaw: number;
  /** Metres the bang has run out over the field, lighting everybody round the foot of the shot. */
  reached: number;
  /** Seconds since each letter was lit, and since the pill round them was. Negative before. */
  lit: readonly number[];
  /** 0 on the ground, 1 up in the heart. */
  risen: number;
  heart: { at: THREE.Vector3; size: number };
  glow: number;
};

/** Thirty thousand droids who were there all along in the dark, each a light in the hand. They light up letter by letter, and then they let go. */
export async function buildAudience(soft: boolean) {
  const random = seeded(77);
  const [inWords, inPill, strays] = soft ? [9800, 2400, 900] : [21500, 5000, 2000];
  const count = inWords + inPill + strays;
  const word = new Float32Array(count * 3);
  const love = new Float32Array(count * 3);
  const dice = new Float32Array(count * 4);
  await breathe();
  const letters = ink(paint('words'));
  await breathe();
  const outline = ink(paint('pill'));
  for (let i = 0; i < count; i++) {
    if (i % 1024 === 0) await breathe();
    const from = i < inWords ? letters : i < inWords + inPill ? outline : null;
    if (from) {
      const k = Math.floor(random() * (from.length / 2)) * 2;
      const sign = from === outline ? SIGNS - 1 : edges.findIndex((end) => from[k] < end);
      word.set([(from[k] + (random() - 0.5) * 0.002) * WORDS.half, WORDS.middle + (from[k + 1] + (random() - 0.5) * 0.006) * WORDS.up, sign < 0 ? SIGNS - 2 : sign], i * 3);
    } else word.set([random() * Math.PI * 2, -1.02 - 0.36 * Math.sqrt(random()), -1], i * 3);
    // Most of them draw the line of it, three deep, and the rest are stars inside and out.
    const line = random() < 0.82;
    const [x, y] = LINE[Math.floor(random() * LINE.length)];
    const deep = line ? 1 + (random() - 0.5) * 0.1 * (0.4 + random()) : Math.sqrt(random()) * 1.25;
    love.set([x * deep, y * deep, (random() - 0.5) * (line ? 0.14 : 0.8)], i * 3);
    dice.set([random(), random(), random(), line ? 1 : 0.4], i * 4);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(love, 3));
  geometry.setAttribute('aWord', new THREE.BufferAttribute(word, 3));
  geometry.setAttribute('aDice', new THREE.BufferAttribute(dice, 4));
  const uniforms = {
    uTime: { value: 0 },
    uBeat: { value: 0 },
    uFrom: { value: new THREE.Vector4() },
    uReached: { value: 0 },
    uLit: { value: new Array<number>(SIGNS).fill(-1) },
    uRisen: { value: 0 },
    uHeart: { value: new THREE.Vector4() },
    uGlow: { value: 1 },
    uPixels: { value: 1 },
    uSoft: { value: soft ? 1 : 0 },
  };
  const points = new THREE.Points(
    geometry,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
${SURVEY_GLSL}
attribute vec3 aWord; attribute vec4 aDice;
uniform vec4 uFrom, uHeart; uniform float uLit[${SIGNS}]; uniform float uTime, uBeat, uReached, uRisen, uGlow, uPixels, uSoft;
varying vec3 vTone;
// Where a line of sight from the top of the shot meets the land.
vec3 landed(float across, float up) {
  vec3 d = vec3(-sin(across) * cos(up), sin(up), -cos(across) * cos(up));
  vec2 o = vec2(uFrom.x, uFrom.y - HULL);
  float a = max(dot(d.xy, d.xy), 1e-5), b = dot(o, d.xy);
  float h = 1.5;
  vec3 p;
  for (int i = 0; i < 3; i++) {
    float r = HULL - h;
    float t = min((-b + sqrt(max(b * b - a * (dot(o, o) - r * r), 0.0))) / a, 1500.0);
    p = uFrom.xyz + d * t;
    h = landHeight(atan(p.x, HULL - p.y) * HULL, p.z) + 1.5;
  }
  return p;
}
void main() {
  vec3 p = landed(uFrom.w - aWord.x, aWord.y);
  bool crowd = aWord.z < -0.5;
  // A letter catches over a sixth of a second, as people see it start and hold up their own.
  float since = crowd ? (uReached - distance(p.xz, uFrom.xz)) / 60.0 - 0.3 * aDice.y : uLit[int(aWord.z + 0.5)] - 0.16 * aDice.x;
  float lit = smoothstep(0.0, 0.05, since);
  float fresh = exp(-max(0.0, since) * 5.0);
  float up = clamp(uRisen * 1.8 - 0.8 * aDice.z, 0.0, 1.0);
  up = up * up * (3.0 - 2.0 * up);
  vec3 q = position * uHeart.w;
  float c = cos(uFrom.w), s = sin(uFrom.w);
  float sway = 0.012 * uHeart.w * (1.0 - uSoft);
  vec3 high = uHeart.xyz + vec3(q.x * c + q.z * s, q.y, -q.x * s + q.z * c) + sway * vec3(sin(uTime * 0.9 + aDice.x * 40.0), sin(uTime * 1.1 + aDice.y * 40.0), cos(uTime * 0.8 + aDice.z * 40.0));
  p = mix(p, high, up);
  p.y += 18.0 * sin(up * 3.14159) * (0.4 + aDice.x);
  float twinkle = 0.75 + 0.25 * sin(uTime * (3.0 + 4.0 * aDice.w * aDice.x) + aDice.z * 50.0);
  float beat = mix(1.0, 0.75 + 0.6 * exp(-3.5 * fract(uBeat)), 1.0 - uSoft);
  // One in five holds up a red light or a blue one.
  vec3 tone = aDice.y < 0.1 ? vec3(1.0, 0.28, 0.16) : aDice.y < 0.2 ? vec3(0.3, 0.55, 1.0) : vec3(1.0, 0.7, 0.36);
  if (!crowd) tone = vec3(1.0, 0.95, 0.86);
  tone = mix(tone, mix(vec3(1.0, 0.24, 0.2), vec3(1.0, 0.6, 0.42), aDice.x), up);
  vTone = tone * uGlow * lit * twinkle * mix(crowd ? 0.45 * beat : 2.3, 1.15, up) * (1.0 + (crowd ? 1.0 : 2.6) * fresh) * mix(1.0, 0.55 * aDice.w, up);
  vec4 view = viewMatrix * vec4(p, 1.0);
  // The same spot on the picture, but in front of the trees and hedges they stand among.
  gl_Position = projectionMatrix * vec4(view.xyz * mix(0.88, 1.0, up), 1.0);
  float size = mix(1.15, 0.0115 * uHeart.w, up) * (0.7 + 0.6 * aDice.x);
  gl_PointSize = clamp(uPixels * size / -view.z, uPixels * 0.0021, uPixels * 0.02);
  vTone *= smoothstep(1.0, 6.0, -view.z);
}`,
      fragmentShader: /* glsl */ `
varying vec3 vTone;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  gl_FragColor = vec4(vTone * (smoothstep(0.5, 0.1, r) * 1.5 + 0.5 * pow(max(0.0, 1.0 - r), 2.0)), 1.0);
}`,
    }),
  );
  points.frustumCulled = false;
  points.renderOrder = 20;
  const mask = new THREE.CanvasTexture(paint('all'));
  mask.anisotropy = 8;
  return {
    points,
    mask,
    update(time: number, beat: number, { from, yaw, reached, lit, risen, heart: { at, size }, glow }: Sky, pixels: number) {
      points.visible = reached > 0 && glow > 0;
      uniforms.uTime.value = time;
      uniforms.uBeat.value = beat;
      uniforms.uFrom.value.set(from.x, from.y, from.z, yaw);
      uniforms.uReached.value = reached;
      for (let i = 0; i < SIGNS; i++) uniforms.uLit.value[i] = lit[i];
      uniforms.uRisen.value = risen;
      uniforms.uHeart.value.set(at.x, at.y, at.z, size);
      uniforms.uGlow.value = glow;
      uniforms.uPixels.value = pixels;
    },
  };
}
