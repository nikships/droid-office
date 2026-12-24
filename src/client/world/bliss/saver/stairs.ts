import * as THREE from 'three';
import { droidLods } from '../../concert/crowd/droid';
import { droidMaterial, wardrobe } from './droid';
import { instanced, linear, material, solid, type Atmosphere } from './gloss';
import { bevelled } from './meters';
import { TURNS, type Way } from './way';

/** Cards side by side on a tread, and how wide each is. */
const ACROSS = 7;
const CARD = 3.5;
/** From one riser to the next, before the ride is slowed. */
const TREAD = 2.7;
/** How long before somebody gets to a tread it is dealt, in beats. */
const DEALT = 2.1;
export const WIDE = (ACROSS * CARD) / 2;
/** A droid with its hands up reaches this far for each metre of its size. */
const HANDS = 1.33;
const BEARER = 2.1;
const RINGS = 5;

/** The climb over the water: cards held up by whoever dealt them, one landing to a beat. */
export function stairs(air: Atmosphere, way: Way, workers: readonly { color: string }[]) {
  const at = new THREE.Vector3();
  const top = way.at(TURNS.stairs - 0.55, at).z;
  const end = way.at(TURNS.caught + 0.9, at).z;
  const deep = TREAD * way.scale;
  const count = Math.ceil((top - end) / deep);
  /** Where each landing is, and the line between them. */
  const landings = Array.from({ length: 5 }, (_, i) => way.at(TURNS.stairs + i, new THREE.Vector3()));
  const height = (z: number) => {
    let i = 0;
    while (i < landings.length - 2 && z < landings[i + 1].z) i++;
    const [a, b] = [landings[i], landings[i + 1]];
    return a.y + ((b.y - a.y) * (z - a.z)) / (b.z - a.z);
  };
  const colors = wardrobe(workers);
  const cards = Array.from({ length: count * ACROSS }, (_, i) => {
    const row = Math.floor(i / ACROSS);
    const column = i % ACROSS;
    const z = top - (row + 0.5) * deep;
    const off = Math.abs(column - (ACROSS - 1) / 2);
    return {
      x: (column - (ACROSS - 1) / 2) * CARD,
      y: height(z),
      z,
      born: Math.max(TURNS.edge - 2 + row * 0.12, way.when(z) - DEALT) + off * 0.06,
      color: linear(colors[(column + Math.floor(row / 3)) % colors.length]),
      style: (i * 0.618) % 1,
    };
  });
  const uniforms = { uBeat: { value: 0 }, uKick: { value: 0 }, uGone: { value: 0 }, uHit: { value: Array.from({ length: RINGS }, () => new THREE.Vector4(0, 0, 0, 99)) } };
  // A card is thrown in from beside the way, turning over as it comes, and overshoots by a hand's breadth.
  const DEAL = /* glsl */ `
attribute vec4 aCard; attribute vec4 aSkin; uniform float uBeat, uGone;
vec4 dealt() {
  float x = uBeat - aCard.w;
  float k = clamp(x / 0.8, 0.0, 1.0);
  float in_ = 1.0 - pow(1.0 - k, 3.0);
  float ring = -0.45 * exp(-5.0 * max(x - 0.5, 0.0)) * sin(11.0 * max(x - 0.5, 0.0));
  float gone = smoothstep(0.0, 1.0, uGone * 1.6 - aSkin.w * 0.6);
  return vec4(26.0 * (1.0 - in_) + ring - 14.0 * gone * gone, -14.0 * (1.0 - in_), (1.0 - in_) * 7.4, x <= 0.0 ? 0.0 : min(1.0, x * 6.0) * (1.0 - gone));
}
// Thrown in from whichever side of the way it is nearer.
float thrown() {
  float k = clamp((uBeat - aCard.w) / 0.8, 0.0, 1.0);
  return (abs(aCard.x) < 0.1 ? sign(aSkin.w - 0.5) : sign(aCard.x)) * 44.0 * pow(1.0 - k, 2.0);
}`;
  const rows = {
    aCard: [new Float32Array(cards.flatMap(({ x, y, z, born }) => [x, y, z, born])), 4] as const,
    aSkin: [new Float32Array(cards.flatMap(({ color, style }) => [...color, style])), 4] as const,
  };
  const group = new THREE.Group();
  group.add(
    solid(
      instanced(bevelled(CARD * 0.95, 0.36, deep * 0.93, 0.13), cards.length, rows),
      material(
        air,
        uniforms,
        /* glsl */ `${DEAL}
varying vec3 vN, vP, vSkin; varying vec4 vAt;
void main() {
  vec4 d = dealt();
  float c = cos(d.z), s = sin(d.z);
  mat3 tilt = mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c);
  vN = tilt * normal;
  vP = tilt * position * d.w + aCard.xyz + vec3(thrown(), d.x - 0.18, d.y);
  vSkin = aSkin.rgb;
  vAt = vec4(position.x / ${(CARD / 2).toFixed(2)}, position.z / ${(deep / 2).toFixed(2)}, exp(-2.2 * max(uBeat - aCard.w - 0.4, 0.0)), 0.0);
  gl_Position = d.w <= 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(vP, 1.0);
}`,
        /* glsl */ `varying vec3 vN, vP, vSkin; varying vec4 vAt; uniform float uKick; uniform vec4 uHit[${RINGS}];
void main() {
  vec3 toEye = cameraPosition - vP, v = normalize(toEye), n = normalize(vN);
  vec3 c = candy(vSkin, n, v, 0.0) + vSkin * (0.12 + 0.5 * vAt.z);
  if (n.y > 0.5) {
    // The back of a card: a white border and a pane inside it.
    float edge = max(abs(vAt.x), abs(vAt.y) * 0.96);
    float w = fwidth(edge) + 0.01;
    c = mix(c, candy(vec3(0.95, 0.97, 1.0), n, v, 0.1), smoothstep(0.8 - w, 0.8 + w, edge) * 0.92);
    float lit = 0.0;
    for (int i = 0; i < ${RINGS}; i++) {
      float age = uHit[i].w, r = distance(vP.xz, uHit[i].xy);
      lit += uHit[i].z * exp(-3.0 * age) * (exp(-pow((r - 26.0 * age) * 0.6, 2.0)) + exp(-r * 0.7));
    }
    c += (vSkin * 0.6 + 0.5) * lit * 0.9;
  }
  gl_FragColor = vec4(distant(c, toEye), 1.0);
}`,
      ),
    ),
  );
  const lods = droidLods();
  // The outer files are the ones seen from the side; the rest are a forest of raised arms underneath.
  for (const [level, files] of [
    [1, [0, ACROSS - 1]],
    [2, [1, 2, 3, 4, 5]],
  ] as const) {
    const chosen = cards.filter((_, i) => files.some((file) => file === i % ACROSS));
    group.add(
      solid(
        instanced(lods[level], chosen.length, {
          aCard: [new Float32Array(chosen.flatMap(({ x, y, z, born }) => [x, y, z, born])), 4],
          aSkin: [new Float32Array(chosen.flatMap(({ color, style }) => [...color, style])), 4],
        }),
        droidMaterial(
          air,
          uniforms,
          DEAL,
          /* glsl */ `vec4 d = dealt();
  vec3 p = position, n = normal;
  dance(p, n, aJoint.x, 0.0, aSkin.w, 1.0);
  mat3 facing = ry(3.14159265 + (aSkin.w - 0.5) * 1.2);
  vN = facing * n;
  vP = facing * p * ${BEARER.toFixed(2)} * d.w + aCard.xyz + vec3(thrown(), d.x - ${(BEARER * HANDS).toFixed(2)}, d.y);
  shell(aSkin.rgb);
  // Set like boiled sugar, in one colour.
  vShell = mix(vShell, aSkin.rgb, 0.72 * smoothstep(0.3, 1.6, uBeat - aCard.w));
  gl_Position = d.w <= 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(vP, 1.0);`,
          0.3,
        ),
      ),
    );
  }
  return {
    group,
    height,
    /** The last landings in the order they happened, with the seconds since each. */
    update(beat: number, kick: number, hits: readonly { x: number; z: number; age: number; hard: number }[]) {
      uniforms.uBeat.value = beat;
      uniforms.uKick.value = kick;
      uniforms.uGone.value = THREE.MathUtils.clamp((beat - TURNS.caught - 1.2) / 1.8, 0, 1);
      uniforms.uHit.value.forEach((slot, i) => {
        const hit = hits[hits.length - 1 - i];
        if (hit) slot.set(hit.x, hit.z, hit.hard, hit.age);
        else slot.set(0, 0, 0, 99);
      });
      group.visible = beat > TURNS.edge - 2 && uniforms.uGone.value < 1;
    },
  };
}
export type Stairs = ReturnType<typeof stairs>;
