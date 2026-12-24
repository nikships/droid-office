import * as THREE from 'three';
import { instanced, material, solid, type Atmosphere } from './gloss';
import { bevelled } from './meters';
import type { Soundtrack } from './sound';
import { TURNS, type Way } from './way';

const { clamp, lerp, smoothstep } = THREE.MathUtils;

/** The owner's own piece of the street: this many meters each way, side by side, travelling down the avenue together. */
const TILE = 3.2;
const COLUMNS = 5;
const ROWS = 9;
export const DECK = { wide: (COLUMNS * TILE) / 2, long: (ROWS * TILE) / 2 } as const;
/** Height of its tops when the song is silent, and how far the loudest kick lifts them. */
const REST = 1.75;
const LIFT = 1.15;
/** It answers a hair after the kick, so that somebody who jumps with the music is still standing on it. */
const LATE = 0.045;
const RIPPLE = 0.012;
const DROP = 6;

/** Rungs of the meter the headliner surfs, laid on its back. */
const RUNGS = 9;
const PITCH = 1.75;
const BOARD = 4.4;
/** Metres from the middle of the owner's deck to the middle of the board. */
const AHEAD = 25;

export function deck(air: Atmosphere, way: Way, sound: Soundtrack) {
  const lift = way.soft ? LIFT * 0.45 : LIFT;
  const uniforms = {
    uTiles: { value: new Float32Array(COLUMNS * ROWS) },
    uDeck: { value: new THREE.Vector4() },
    uBoard: { value: new THREE.Vector4() },
    uKick: { value: 0 },
    uBass: { value: 0 },
    /** Where somebody has just come down on it, and seconds since. */
    uLanded: { value: Array.from({ length: DROP }, () => new THREE.Vector4(0, 0, 0, 99)) },
    uFeet: { value: [new THREE.Vector3(), new THREE.Vector3()] },
  };
  const seen = new THREE.Vector3();
  /** Stops dead at the edge, and everybody on it does not. */
  const middle = (beat: number) => way.at(Math.min(beat, TURNS.edge), seen).z;
  /** Bass down the middle, voices beside it, cymbals along the rails, and all of it running outwards. */
  const tile = (column: number, row: number, time: number) => {
    const off = Math.abs(column - (COLUMNS - 1) / 2);
    const away = Math.hypot(off, row - (ROWS - 1) / 2) * TILE;
    let sum = 0;
    for (let i = 0; i < 5; i++) {
      const at = time - LATE - away * RIPPLE - i * 0.016;
      sum += off < 1.5 ? sound.level(at, 0) : 0.35 * sound.level(at, 0) + 0.65 * sound.level(at, off > 1.5 && row % 2 ? 1 : 2);
    }
    return REST + (lift * sum) / 5;
  };
  const board = (beat: number, out: THREE.Vector4) => {
    const calm = way.soft ? 0.5 : 1;
    const swing = Math.sin((beat - 9) * Math.PI * 0.25);
    const stop = smoothstep(beat, TURNS.edge - 0.6, TURNS.edge);
    return out.set(calm * 2.6 * swing * (1 - stop), 3 + 0.35 * Math.sin(beat * Math.PI) * calm, middle(beat) - AHEAD * lerp(1, 0.62, stop), -0.13 * calm * Math.cos((beat - 9) * Math.PI * 0.25) * (1 - stop));
  };

  const group = new THREE.Group();
  const LIGHT = /* glsl */ `
uniform float uKick, uBass; uniform vec4 uLanded[${DROP}];
vec3 glass(vec3 colour, vec3 n, vec3 v) {
  float nv = max(dot(n, v), 0.0);
  return colour * (0.36 + 0.5 * nv + 0.3 * uKick) + studio(reflect(-v, n)) * (0.05 + 0.5 * pow(1.0 - nv, 4.0)) + candy(colour, n, v, 0.0) * 0.3;
}
float landed(vec2 p) {
  float sum = 0.0;
  for (int i = 0; i < ${DROP}; i++) {
    float age = uLanded[i].w, r = distance(p, uLanded[i].xy);
    sum += uLanded[i].z * exp(-3.4 * age) * (exp(-pow((r - 16.0 * age) * 1.1, 2.0)) + 0.8 * exp(-r * 1.2));
  }
  return sum;
}`;
  const stacked = Array.from({ length: COLUMNS * ROWS * 2 }, (_, i) => [i % COLUMNS, Math.floor(i / COLUMNS) % ROWS, Math.floor(i / (COLUMNS * ROWS))]);
  group.add(
    solid(
      instanced(bevelled(TILE * 0.95, 1.4, TILE * 0.95, 0.16), stacked.length, { aTile: [new Float32Array(stacked.flat()), 3] }),
      material(
        air,
        uniforms,
        /* glsl */ `attribute vec3 aTile; uniform float uTiles[${COLUMNS * ROWS}]; uniform vec4 uDeck;
varying vec3 vN, vP; varying vec4 vTile;
void main() {
  float top = uTiles[int(aTile.y * ${COLUMNS}.0 + aTile.x + 0.5)];
  vN = normal;
  vTile = vec4(aTile, clamp((top - ${REST.toFixed(2)}) / ${lift.toFixed(2)}, 0.0, 1.0));
  vP = position + vec3((aTile.x - ${(COLUMNS - 1) / 2}.0) * ${TILE.toFixed(1)}, top - 0.7 - aTile.z * 1.62, uDeck.z + (aTile.y - ${(ROWS - 1) / 2}.0) * ${TILE.toFixed(1)});
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
}`,
        /* glsl */ `varying vec3 vN, vP; varying vec4 vTile; uniform vec4 uDeck;
${LIGHT}
void main() {
  vec3 toEye = cameraPosition - vP, v = normalize(toEye), n = normalize(vN);
  float off = abs(vTile.x - ${(COLUMNS - 1) / 2}.0);
  // The same colours a tower has at the same loudness, so the ground is plainly made of them.
  vec3 quiet = off < 0.5 ? vec3(0.02, 0.2, 1.0) : off < 1.5 ? vec3(0.02, 0.36, 1.0) : vec3(0.1, 0.55, 0.02);
  vec3 loud = off < 0.5 ? vec3(0.55, 0.95, 1.0) : off < 1.5 ? vec3(0.1, 0.72, 1.0) : vec3(0.95, 0.88, 0.05);
  vec3 lit = mix(quiet, loud, smoothstep(0.35, 0.95, vTile.w));
  vec3 c = mix(glass(lit, n, v), candy(quiet, n, v, 0.0), 0.35 + 0.4 * vTile.z);
  if (n.y > 0.4) {
    vec2 q = abs(fract((vP.xz - vec2(0.0, uDeck.z)) / ${TILE.toFixed(1)} + 0.5) - 0.5);
    float rim = max(q.x, q.y);
    // A lit groove round each top, and a pale pane inside it.
    c += lit * smoothstep(0.035, 0.0, abs(rim - 0.4)) * (0.5 + 1.1 * vTile.w);
    c += vec3(0.75, 0.95, 1.0) * landed(vP.xz) * 0.9;
  }
  gl_FragColor = vec4(distant(c, toEye), 1.0);
}`,
      ),
    ),
  );

  group.add(
    solid(
      instanced(bevelled(BOARD, 0.72, PITCH * 0.88, 0.16), RUNGS, { aRung: [Float32Array.from({ length: RUNGS }, (_, i) => i), 1] }),
      material(
        air,
        uniforms,
        /* glsl */ `attribute float aRung; uniform vec4 uBoard;
varying vec3 vN, vP; varying vec2 vRung;
void main() {
  float c = cos(uBoard.w), s = sin(uBoard.w);
  float along = (aRung - ${(RUNGS - 1) / 2}.0) * ${PITCH.toFixed(2)};
  // Turned up at the nose, like any board.
  vec3 p = position + vec3(0.0, -0.36 + 0.02 * pow(max(-along - 3.0, 0.0), 2.0), along);
  vP = vec3(p.x * c - p.y * s, p.x * s + p.y * c, p.z) + uBoard.xyz;
  vN = vec3(normal.x * c - normal.y * s, normal.x * s + normal.y * c, normal.z);
  vRung = vec2(aRung, 0.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
}`,
        /* glsl */ `varying vec3 vN, vP; varying vec2 vRung; uniform vec3 uFeet[2]; uniform vec4 uBoard;
${LIGHT}
void main() {
  vec3 toEye = cameraPosition - vP, v = normalize(toEye), n = normalize(vN);
  // It fills from the tail, which is the end by the owner.
  float h = 1.0 - (vRung.x + 0.5) / ${RUNGS}.0;
  float lit = smoothstep(-0.03, 0.03, 0.35 + 0.75 * uBass - h);
  vec3 live = mix(vec3(0.16, 0.62, 0.02), vec3(0.96, 0.9, 0.05), smoothstep(0.3, 0.6, h));
  live = mix(live, vec3(1.0, 0.07, 0.34), step(0.8, h));
  vec3 c = mix(candy(vec3(0.05, 0.16, 0.5), n, v, 0.0), glass(live, n, v), lit);
  if (n.y > 0.5)
    for (int i = 0; i < 2; i++) {
      float r = length((vP - uFeet[i]).xz * vec2(1.0, 0.72)), up = max(uFeet[i].y - uBoard.y, 0.0);
      c *= 1.0 - 0.6 * smoothstep(0.9 + up, 0.2, r) * exp(-0.7 * up);
    }
  gl_FragColor = vec4(distant(c, toEye), 1.0);
}`,
      ),
    ),
  );

  return {
    group,
    middle,
    board,
    /** Its top under a point, as it stands at a moment. Off its sides it goes on level, for whoever is being brought back over it. */
    height(x: number, z: number, beat: number, time: number): number {
      const u = clamp(x / TILE + (COLUMNS - 1) / 2, 0, COLUMNS - 1.001);
      const v = clamp((z - middle(beat)) / TILE + (ROWS - 1) / 2, 0, ROWS - 1.001);
      const [i, j] = [Math.floor(u), Math.floor(v)];
      // A walk across it is a walk up and down waves, not into the side of a block.
      const ease = (k: number) => smoothstep(k, 0.25, 0.75);
      return lerp(lerp(tile(i, j, time), tile(i + 1, j, time), ease(u - i)), lerp(tile(i, j + 1, time), tile(i + 1, j + 1, time), ease(u - i)), ease(v - j));
    },
    update(time: number, beat: number, kick: number, landings: readonly { x: number; z: number; age: number; hard: number }[], feet: { left: THREE.Vector3; right: THREE.Vector3 }) {
      for (let row = 0; row < ROWS; row++) for (let column = 0; column < COLUMNS; column++) uniforms.uTiles.value[row * COLUMNS + column] = tile(column, row, time);
      uniforms.uDeck.value.set(0, REST, middle(beat), 0);
      board(beat, uniforms.uBoard.value);
      uniforms.uKick.value = kick;
      uniforms.uBass.value = sound.level(time, 0);
      uniforms.uLanded.value.forEach((slot, i) => {
        const landing = landings[landings.length - 1 - i];
        if (landing) slot.set(landing.x, landing.z, landing.hard, landing.age);
        else slot.set(0, 0, 0, 99);
      });
      uniforms.uFeet.value[0].copy(feet.left).sub(air.uniforms.uShift.value);
      uniforms.uFeet.value[1].copy(feet.right).sub(air.uniforms.uShift.value);
    },
  };
}
export type Deck = ReturnType<typeof deck>;
