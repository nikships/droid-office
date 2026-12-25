import * as THREE from 'three';
import type { Solid } from '../../concert/venue';
import { seeded } from '../../whitepill/stage/kit';
import { instanced, material, solid, type Atmosphere } from '../saver/gloss';
import { bevelled } from '../saver/meters';
import { STAMPED } from './library';
import { PAPER } from './stamps';

const { smoothstep } = THREE.MathUtils;
/** A bundle of pages tied up with ribbon. */
const BUNDLE = { wide: 0.62, thick: 0.14, deep: 0.8 } as const;
/** Either side of the desk, between it and the friend who feeds it. */
const PILE = { x: 1.42, z: -0.2 } as const;
/** The hands they are thrown from. */
const HANDS = { x: 2.5, y: 1.05, z: 0.66 } as const;
/** The beats they land on, on the left and on the right: by turns, and twice as often every time round. */
export const LANDS: readonly (readonly number[])[] = [
  [2, 3, 3.5, 4, 4.25, 4.5, 4.75, 5, 5.125, 5.25, 5.375, 5.5],
  [2.5, 3.25, 3.75, 4.125, 4.375, 4.625, 4.875, 5.0625, 5.1875, 5.3125, 5.4375, 5.5],
];
/** Beats one is in the air for: less and less. */
const flight = (land: number) => 0.62 - 0.3 * smoothstep(land, 2, 5);
/** How high the pile on a side is, in metres. */
export const piled = (side: number, beat: number) => (beat < STAMPED.all ? LANDS[side].reduce((high, land) => high + BUNDLE.thick * smoothstep(beat, land - 0.02, land + 0.1), 0) : 0);

/** What the owner's friends throw on the reader's desk to be read, until all of it is stamped at once. */
export function piles(air: Atmosphere) {
  const random = seeded(311);
  const uniforms = { uBeat: { value: 0 } };
  const throws = LANDS.flatMap((lands, side) => lands.map((land, i) => ({ side: side ? 1 : -1, land, i, held: i ? lands[i - 1] - flight(lands[i - 1]) : 1 })));
  const bundles = solid(
    instanced(bevelled(BUNDLE.wide, BUNDLE.thick, BUNDLE.deep, 0.012), throws.length, {
      aThrow: [new Float32Array(throws.flatMap(({ side, land, i, held }) => [land, flight(land), side * (i + 1), held])), 4],
      aDice: [new Float32Array(Array.from({ length: throws.length * 4 }, random)), 4],
    }),
    material(
      air,
      uniforms,
      /* glsl */ `attribute vec4 aThrow, aDice; uniform float uBeat; varying vec3 vN, vP, vAt, vFace; varying float vSeed;
mat3 about(float a, float b) {
  float c = cos(a), s = sin(a), d = cos(b), e = sin(b);
  return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c) * mat3(1.0, 0.0, 0.0, 0.0, d, e, 0.0, -e, d);
}
void main() {
  float side = sign(aThrow.z), i = abs(aThrow.z) - 1.0;
  float k = clamp((uBeat - aThrow.x) / aThrow.y + 1.0, 0.0, 1.0);
  float landed = max(uBeat - aThrow.x, 0.0);
  vec3 hand = vec3(side * ${HANDS.x.toFixed(2)}, ${HANDS.y.toFixed(2)}, ${HANDS.z.toFixed(2)});
  // The higher the pile, the further it leans about.
  vec3 top = vec3(side * ${PILE.x.toFixed(2)} + (aDice.x - 0.5) * 0.12, ${BUNDLE.thick.toFixed(2)} * (i + 0.5), ${PILE.z.toFixed(2)} + (aDice.y - 0.5) * 0.12);
  top.x += 0.0016 * i * i * sin(uBeat * 2.6 + side) * smoothstep(3.0, 5.0, uBeat);
  top.y += 0.07 * exp(-9.0 * landed) * abs(sin(landed * 16.0));
  vec3 middle = mix(hand, top, k);
  middle.y += 3.6 * k * (1.0 - k);
  float turn = (aDice.z - 0.5) * 0.7 * k, tumble = -6.28318531 * k;
  float size = smoothstep(aThrow.w, aThrow.w + 0.15, uBeat);
  // All of it at once, from the top.
  float t = max(uBeat - ${STAMPED.all.toFixed(2)} - 0.02 * (11.0 - i), 0.0);
  float a = aDice.w * 6.28318531;
  middle += vec3(cos(a) * 1.7 * (1.0 - exp(-1.6 * t)), (3.0 + 5.0 * aDice.x) * t + 1.4 * t * t, sin(a) * 1.7 * (1.0 - exp(-1.6 * t)));
  vec3 off = middle - cameraPosition;
  float close = length(off);
  middle += off / max(close, 0.01) * 2.2 * smoothstep(2.6, 0.4, close) * smoothstep(0.0, 0.2, t);
  mat3 pose = about(turn + t * (aDice.y - 0.5) * 7.0, tumble + t * (aDice.z - 0.5) * 9.0);
  vFace = normal;
  vAt = position / vec3(${(BUNDLE.wide / 2).toFixed(2)}, ${(BUNDLE.thick / 2).toFixed(2)}, ${(BUNDLE.deep / 2).toFixed(2)});
  vN = pose * normal;
  vP = middle + pose * position * size;
  vSeed = floor(aDice.w * 90.0);
  gl_Position = size <= 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(vP, 1.0);
}`,
      /* glsl */ `varying vec3 vN, vP, vAt, vFace; varying float vSeed; uniform float uBeat;
${PAPER}
void main() {
  float done = step(${STAMPED.all.toFixed(2)}, uBeat);
  vec3 c = abs(vFace.y) > 0.6 ? sheet(vAt.xz * vec2(0.5, 0.5) + 0.5, vSeed, done) : mix(vec3(0.62, 0.68, 0.78), vec3(0.95, 0.96, 0.98), 0.5 + 0.5 * sin(vAt.y * 34.0 + 2.0 * sin(vAt.x * 5.0 + vAt.z * 4.0 + vSeed)));
  vec3 ribbon = vSeed < 30.0 ? vec3(0.05, 0.3, 0.95) : vSeed < 60.0 ? vec3(0.1, 0.62, 0.95) : vec3(0.25, 0.7, 0.08);
  c = mix(c, ribbon, smoothstep(0.13, 0.11, min(abs(vAt.x), abs(vAt.z))) * (1.0 - done));
  float lit = 0.5 + 0.5 * max(dot(normalize(vN), normalize(vec3(0.27, 1.0, -0.5))), 0.0);
  gl_FragColor = vec4(c * lit + vec3(0.02, 0.09, 0.02) * done, 1.0);
}`,
    ),
  );
  const shade = solid(
    instanced(new THREE.PlaneGeometry(2.1, 2.1).rotateX(-Math.PI / 2), 2, { aAt: [new Float32Array([-PILE.x, PILE.x]), 1] }),
    material(
      air,
      uniforms,
      `attribute float aAt; varying vec2 vAt; void main() { vAt = position.xz; gl_Position = projectionMatrix * viewMatrix * vec4(position + vec3(aAt, 0.02, ${PILE.z.toFixed(2)}), 1.0); }`,
      `varying vec2 vAt; uniform float uBeat; void main() { gl_FragColor = vec4(0.0, 0.01, 0.04, 0.6 * smoothstep(2.0, 3.0, uBeat) * smoothstep(6.2, 5.6, uBeat) * smoothstep(0.62, -0.1, length(max(abs(vAt) - vec2(0.3, 0.38), 0.0)))); }`,
      { transparent: true, depthWrite: false },
    ),
  );
  const group = new THREE.Group();
  group.add(bundles, shade);
  return {
    group,
    update(beat: number) {
      uniforms.uBeat.value = beat;
      group.visible = beat > 0.9 && beat < STAMPED.all + 2.4;
      shade.visible = beat < 6.2;
    },
  };
}

const PILES: Solid[] = [-1, 1].map((side) => ({ x: side * PILE.x, z: PILE.z, top: 0, half: [BUNDLE.wide / 2, BUNDLE.deep / 2] }));
/** The two piles as somebody meets them who walks into one, or is standing where it goes up. */
export function standing(beat: number): readonly Solid[] {
  for (const [side, pile] of PILES.entries()) pile.top = piled(side, beat);
  return beat < LANDS[0][0] || beat >= STAMPED.all ? [] : PILES;
}
