import * as THREE from 'three';
import { bend, type Drawing, GAUGE, POINTS, STEP } from './bend';
import { FLOOR as F, Pen } from './pen';
import { buildSilver } from './silver';

/** Metres from the middle of the frame. The seat hangs clear of the ground and swings along z. */
export const SWING = { wide: 1.95, high: 2.75, rope: 0.44, seat: 0.56, foot: 0.95 } as const;

export type Swing = Drawing & { hang: readonly [from: number, to: number] };

/** A swing out of one line: a leg up, the bar, down one rope, round the seat, up the other, the bar again, and a leg down. */
export function swingShape(): Swing {
  const { wide, high, rope, seat, foot } = SWING;
  const pen = new Pen([-wide - 1.6, F, foot]);
  const y = high;
  pen.line([-wide - 0.18, F, foot], [-wide, y, 0.05]);
  pen.line([-wide - 0.16, F, -foot], [-wide - 0.06, F, -foot - 0.03], [-wide + 0.05, y, -0.05]);
  pen.line([rope, y, -0.045]).mark();
  pen.line([rope, seat, 0], [rope, seat, 0.17], [-rope, seat, 0.17], [-rope, seat, -0.17], [rope, seat - 0.004, -0.17], [rope, seat - 0.004, -0.02], [-rope + 0.02, seat - 0.03, -0.02], [-rope, seat, 0], [-rope, y, 0.045]).mark();
  pen.line([wide - 0.05, y, 0.045]);
  pen.line([wide + 0.06, F, -foot - 0.03], [wide + 0.16, F, -foot], [wide, y, 0.05]);
  pen.line([wide + 0.18, F, foot], [wide + 1.6, F, foot]);
  const { marks, ...shape } = pen.done();
  return { ...shape, hang: [marks[0], marks[1]] };
}

/** Swing the seat. `angle` is in radians and positive towards +z. The ropes only turn, so the wire keeps its length. */
export function push(places: Float32Array, { hang: [from, to] }: Swing, angle: number) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const pivot = SWING.high;
  // The corner where a rope leaves the bar is a bend, so the turn eases in along it.
  const soft = Math.ceil(0.12 / STEP);
  for (let i = from + 1; i < to; i++) {
    const near = Math.min(1, Math.min(i - from, to - i) / soft);
    const y = places[i * 3 + 1] - pivot;
    const z = places[i * 3 + 2];
    const turnedY = pivot + y * c + z * s;
    const turnedZ = z * c - y * s;
    places[i * 3 + 1] += (turnedY - places[i * 3 + 1]) * near;
    places[i * 3 + 2] += (turnedZ - places[i * 3 + 2]) * near;
  }
}

const outdoors = /* glsl */ `
uniform vec3 uSun, uSky, uHaze, uGrass;
uniform float uDay;
vec3 around(vec3 p, vec3 d) {
  vec3 sky = mix(uHaze, uSky * 0.55, smoothstep(0.0, 0.55, d.y));
  vec3 c = mix(uGrass * (0.35 + 0.65 * smoothstep(-0.9, -0.05, d.y)), sky, smoothstep(-0.03, 0.02, d.y));
  float sun = max(dot(d, uSun), 0.0);
  return c * uDay + vec3(1.0, 0.94, 0.80) * (pow(sun, 900.0) * 14.0 + pow(sun, 24.0) * 0.5) * uDay;
}
vec3 finish(vec3 c, vec3 place, float facing, float mirrored) {
  // Bare chrome takes the colour of the grass behind it and is gone. A brushed skin keeps it silver.
  vec3 skin = mix(vec3(0.62, 0.70, 0.82), vec3(1.0), smoothstep(0.2, 0.9, facing)) * uDay;
  return mix(c, skin, 0.32) * mix(0.3, 1.0, smoothstep(0.05, 0.5, facing));
}`;

/**
 * The swing as an object, for a hill in daylight. It is 4 m wide and 2.75 m high with its feet at the group's origin,
 * and what is left of the wire runs away over the grass to either side.
 */
export function buildSwing(options: { heightAt?: (x: number, z: number) => number; sun?: THREE.Vector3 } = {}) {
  const { heightAt = () => 0, sun = new THREE.Vector3(-0.5, 0.74, 0.44) } = options;
  const shape = swingShape();
  const silver = buildSilver(
    outdoors,
    {
      uSun: { value: sun.clone().normalize() },
      uSky: { value: new THREE.Color('#2b74e4') },
      uHaze: { value: new THREE.Color('#a9d2ff') },
      uGrass: { value: new THREE.Color('#5cab27') },
      uDay: { value: 1 },
    },
    { every: 3, sides: 8 },
  );
  const group = new THREE.Group();
  silver.line.castShadow = true;
  group.add(silver.line);
  const seat = new THREE.Vector3();
  const still = { from: shape, to: shape, turn: new Float32Array(POINTS), at: () => 0 };
  const at = new THREE.Vector3();
  let settled = '';
  let ground = new Float32Array(POINTS);
  return {
    group,
    /** Where to sit, in the group's own space, after `update`. */
    seat,
    /** `angle` in radians, positive towards +z. `day` dims it for dusk. Move the group first: the wire follows the ground under it. */
    update(angle: number, day = 1) {
      group.updateWorldMatrix(true, false);
      const pose = group.matrixWorld.elements.join();
      bend(silver.places, still);
      if (pose !== settled) {
        settled = pose;
        ground = new Float32Array(POINTS);
        const base = at.setFromMatrixPosition(group.matrixWorld).y;
        const size = group.matrixWorld.getMaxScaleOnAxis();
        for (let i = 0; i < POINTS; i++) {
          at.set(silver.places[i * 3], 0, silver.places[i * 3 + 2]).applyMatrix4(group.matrixWorld);
          const out = Math.min(1, Math.max(0, Math.abs(silver.places[i * 3]) - SWING.wide - 0.2) / 0.6);
          ground[i] = ((heightAt(at.x, at.z) - base) / size) * out;
        }
      }
      push(silver.places, shape, angle);
      for (let i = 0; i < POINTS; i++) silver.places[i * 3 + 1] += ground[i];
      const hang = SWING.high - SWING.seat;
      seat.set(0, SWING.high - hang * Math.cos(angle) + GAUGE, hang * Math.sin(angle));
      silver.line.material.uniforms.uDay.value = day;
      silver.send();
    },
    dispose() {
      silver.dispose();
      group.clear();
    },
  };
}
