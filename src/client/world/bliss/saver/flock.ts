import * as THREE from 'three';
import { seeded } from '../../whitepill/stage/kit';
import { instanced, linear, material, solid, type Atmosphere } from './gloss';
import { TURNS, type Way } from './way';

const MANY = 260;
const COLORS = ['#12b5f2', '#8fdc1c', '#ffd91f', '#2f6bff', '#f6fbff', '#ff2f7d', '#8a4dff'];
/** The first of them leaves the sea as the street runs out. */
const RISES = TURNS.edge - 2;

/** Cards that took wing: they fold down the middle, flap on the beat, and wheel over the whole of the way from the sea to the bow. */
export function flock(air: Atmosphere, way: Way) {
  const random = seeded(77);
  const at = new THREE.Vector3();
  const uniforms = { uBeat: { value: 0 }, uKick: { value: 0 } };
  const home: number[] = [];
  const dice: number[] = [];
  const skin: number[] = [];
  for (let i = 0; i < MANY; i++) {
    const beat = THREE.MathUtils.lerp(RISES, TURNS.through, random());
    way.at(beat, at);
    // Never lower than a good jump over the owner's head.
    home.push(at.x, at.y + 26 + 52 * random(), at.z, 5 + 58 * Math.sqrt(random()));
    dice.push(random() * Math.PI * 2, random(), Math.max(RISES, beat - 7) + 2 * random(), random());
    skin.push(...linear(COLORS[i % COLORS.length]));
  }
  // Two leaves with a fold between them. x runs from -1 to 1 across it.
  const shape = new THREE.BufferGeometry();
  shape.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, -0.7, 0, 0, -0.7, 1, 0, -0.7, -1, 0, 0.7, 0, 0, 0.7, 1, 0, 0.7], 3));
  shape.setIndex([0, 3, 1, 1, 3, 4, 1, 4, 2, 2, 4, 5]);
  const mesh = solid(
    instanced(shape, MANY, { aHome: [new Float32Array(home), 4], aDice: [new Float32Array(dice), 4], aSkin: [new Float32Array(skin), 3] }),
    material(
      air,
      uniforms,
      /* glsl */ `attribute vec4 aHome, aDice; attribute vec3 aSkin; uniform float uBeat, uKick; varying vec3 vN, vP, vSkin; varying vec2 vAt;
void main() {
  float age = uBeat - aDice.z;
  float up = 1.0 - exp(-0.9 * max(age, 0.0));
  // Half of them wheel each way.
  float round = aDice.y < 0.5 ? 1.0 : -1.0;
  float turn = aDice.x + round * uBeat * (0.16 + 0.1 * aDice.w);
  vec3 ahead = vec3(-sin(turn), 0.0, cos(turn)) * round, side = vec3(cos(turn), 0.0, sin(turn));
  // They lean into the turn, and beat their wings once a beat.
  side = normalize(side + vec3(0.0, 0.35, 0.0));
  vec3 lift = normalize(cross(ahead, side)) * (round > 0.0 ? -1.0 : 1.0);
  lift *= sign(lift.y);
  float flap = 0.32 + 0.75 * cos((uBeat + aDice.y * 0.12) * 6.28318531);
  float across = position.x;
  vec3 wing = side * across * cos(flap) + lift * abs(across) * sin(flap);
  float size = (1.7 + 1.6 * aDice.w) * smoothstep(0.0, 0.4, age);
  vec3 middle = aHome.xyz + vec3(cos(turn), 0.0, sin(turn)) * aHome.w * (0.35 + 0.65 * up);
  middle.y += (up - 1.0) * (aHome.y + 30.0) - sin((uBeat + aDice.y * 0.12) * 6.28318531) * 0.7;
  vP = middle + (wing + ahead * position.z) * size;
  vN = normalize(lift * cos(flap) - side * sign(across) * sin(flap));
  vSkin = aSkin; vAt = position.xz;
  gl_Position = age <= 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(vP, 1.0);
}`,
      /* glsl */ `varying vec3 vN, vP, vSkin; varying vec2 vAt; uniform float uKick;
void main() {
  vec3 toEye = cameraPosition - vP, v = normalize(toEye), n = normalize(vN);
  if (dot(n, v) < 0.0) n = -n;
  vec2 q = abs(vAt) / vec2(1.0, 0.7);
  float rim = smoothstep(0.84, 0.88, max(q.x, q.y));
  // The sky is behind them, so they are lit through like paper.
  vec3 c = candy(vSkin, n, v, 0.0) * 0.6 + vSkin * (0.55 + 0.25 * uKick);
  c = mix(c, vec3(0.96, 0.98, 1.0), rim * 0.85);
  gl_FragColor = vec4(distant(c, toEye), 1.0);
}`,
      { side: THREE.DoubleSide },
    ),
  );
  return {
    mesh,
    update(beat: number, kick: number) {
      uniforms.uBeat.value = beat;
      uniforms.uKick.value = kick;
      mesh.visible = beat > RISES;
    },
  };
}
