import * as THREE from 'three';
import { droidLods } from '../../concert/crowd/droid';
import { RUN, type Move, type Performance } from '../performer';
import { droidMaterial, wardrobe } from './droid';
import type { Flight } from './flight';
import { instanced, linear, material, solid, type Atmosphere } from './gloss';
import { bevelled, CALLS, CITY, type Call } from './meters';

const { clamp, lerp, smoothstep } = THREE.MathUtils;

/** How tall the headliner is in the street, and the beat on which it leaves it. */
export const TALL = 7;
export const TAKEOFF = 16;
/** Out of the bore on 8, down on 9, and three strides towards the lens. */
const LANDS = 9;
const PIVOT = 10.5;
/** Round again to face the edge, one stride, and off. */
const HOP = 14.3;
const AWAY = 15;
const PACE = RUN * TALL;
/** Where the ball of the left foot comes down in `run`, and where `twirl` turns on it. */
const STRIKE = 0.14;
const TURNS_ON = -0.02;
const SETTLE = 0.22;

/** The stage is a level meter lying on its back: this many blocks in a line, from the end he lands on to the end by the lens. */
const RUNGS = 16;
const PITCH = 2.15;
const WIDE = 8.4;
const FAR = -27.2;
const LEVELS = 4;
/** Where it stops: with its far end on the edge of the world. */
const HALT = 15.9;
const REST = CITY.edge - FAR;

/** Metres along the stage, towards the lens, with a foot always at rest on it. */
function along(beat: number): number {
  const start = -PACE * (PIVOT - LANDS);
  if (beat < LANDS) return start;
  if (beat < PIVOT) return start + PACE * (beat - LANDS);
  if (beat < PIVOT + SETTLE) {
    const k = smoothstep(beat, PIVOT, PIVOT + SETTLE);
    return TALL * (STRIKE - lerp(STRIKE - RUN * (beat - PIVOT), TURNS_ON, k));
  }
  const spot = TALL * (STRIKE - TURNS_ON);
  if (beat < HOP) return spot;
  const back = REST - (CITY.edge + 3) - PACE * (TAKEOFF - AWAY);
  if (beat < AWAY) return lerp(spot, -back, (beat - HOP) / (AWAY - HOP));
  return -back - PACE * (beat - AWAY);
}

/** The stage that travels down the avenue with the camera, and what the headliner does on it. */
export function street(route: Flight, lens: (beat: number) => number) {
  const seen = new THREE.Vector3();
  const aim = new THREE.Vector3();
  const eye = (beat: number) => route.at(lens(beat), seen).z;
  /** Metres between the lens and the near end of the dance. */
  const gap = (beat: number) => lerp(1.2, 22, smoothstep(beat, LANDS, PIVOT + 0.2));
  const leaves = 14;
  const from = eye(leaves) - gap(leaves);
  const speed = (from - (eye(leaves - 0.1) - gap(leaves - 0.1))) / 0.1;
  const stageAt = (beat: number) => {
    if (beat < leaves) return eye(beat) - gap(beat);
    // Runs ahead of the lens and brakes at the edge.
    const long = HALT - leaves;
    const x = clamp((beat - leaves) / long, 0, 1);
    return (2 * x ** 3 - 3 * x * x + 1) * from + (x ** 3 - 2 * x * x + x) * long * speed + (3 * x * x - 2 * x ** 3) * REST;
  };
  /** It floats down to the road under him, then climbs with the lens. */
  const topAt = (beat: number) => 1.4 + 5.2 * (1 - smoothstep(beat, LANDS, 10.8)) + 4.8 * smoothstep(beat, 12.4, 14.2) - 6.14 * smoothstep(beat, 14.4, HALT);
  return {
    stageAt,
    topAt,
    calls: CALLS.map(({ beat, side }): Call => ({ beat, side, z: stageAt(beat) + along(beat) })),
    stand(beat: number, mouth: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
      // Leaping, it aims for where the stage will be.
      const on = Math.max(beat, LANDS);
      out.set(0, topAt(on), stageAt(on) + along(on));
      if (beat < LANDS) {
        const x = beat - (LANDS - 1);
        out.lerp(mouth, 1 - x);
        out.y += 4 * x * (1 - x) * 3;
      } else if (beat > HOP && beat < AWAY) {
        const x = (beat - HOP) / (AWAY - HOP);
        out.y += 4 * x * (1 - x) * 3.4;
      }
      return out;
    },
    /** Out of the bore it turns to face the lens, and at the end back to the edge. */
    facing: (beat: number) => Math.PI * (1 + smoothstep(beat, LANDS - 0.85, LANDS - 0.1) + smoothstep(beat, HOP, AWAY - 0.05)),
    dance(beat: number): Pick<Performance, 'move' | 'was' | 'blend'> {
      const steps: readonly (readonly [Move, number, number])[] = [
        ['ride', 0, 0],
        ['jump', 8, 8.33],
        ['run', LANDS - 0.15, LANDS],
        ['twirl', PIVOT, PIVOT + SETTLE],
        ['call', 12.05, 12.45],
        ['jump', HOP - 0.05, HOP + 0.25],
        ['run', AWAY - 0.12, AWAY],
        ['jump', TAKEOFF, TAKEOFF + 0.2],
      ];
      const i = Math.max(
        1,
        steps.findLastIndex(([, at]) => beat >= at),
      );
      const [move, at, until] = steps[i];
      return { move, was: steps[i - 1][0], blend: clamp((beat - at) / (until - at), 0, 1) };
    },
    /** Height of something `ahead` metres in front of the lens that shows from its ankles up. */
    frame(beat: number, ahead: number): { x: number; y: number; z: number } {
      route.at(lens(beat), seen);
      route.to(lens(beat), aim);
      const pitch = Math.atan2(aim.y - seen.y, Math.hypot(aim.x - seen.x, aim.z - seen.z));
      return { x: seen.x, y: seen.y + ahead * Math.tan(pitch - THREE.MathUtils.degToRad(route.fov(lens(beat)) / 2 - 3)), z: seen.z - ahead };
    },
  };
}
export type Street = ReturnType<typeof street>;

/** Dancers who keep up with the lens, one each side and one behind, each on a tower of its own. */
const CLOSE = [
  { x: -7.2, ahead: 12.5, size: 4.1, yaw: 0.5, side: -1, style: 0.1 },
  { x: 7.3, ahead: 14, size: 4.1, yaw: -0.5, side: 1, style: 0.6 },
  { x: -7.4, ahead: 24, size: 4.3, yaw: 0.35, side: -1, style: 0.8 },
] as const;
const FLOORS = 11;

/** The meter he dances on, and the towers that ride beside it. */
export function float(air: Atmosphere, show: Street, workers: readonly { color: string }[]) {
  const group = new THREE.Group();
  const uniforms = {
    uStage: { value: new THREE.Vector4() },
    uKick: { value: 0 },
    uBeat: { value: 0 },
    uFeet: { value: [new THREE.Vector3(), new THREE.Vector3()] },
  };
  const LIGHT = /* glsl */ `
uniform float uKick;
vec3 glass(vec3 colour, vec3 n, vec3 v) {
  float nv = max(dot(n, v), 0.0);
  return colour * (0.34 + 0.62 * nv + 0.3 * uKick) + studio(reflect(-v, n)) * (0.05 + 0.5 * pow(1.0 - nv, 4.0)) + candy(colour, n, v, 0.0) * 0.3;
}`;
  const slabs = Array.from({ length: RUNGS * LEVELS }, (_, i) => [i % RUNGS, Math.floor(i / RUNGS)]);
  group.add(
    solid(
      instanced(bevelled(WIDE, 1.72, PITCH * 0.86, 0.2), slabs.length, { aSlab: [new Float32Array(slabs.flat()), 2] }),
      material(
        air,
        uniforms,
        /* glsl */ `attribute vec2 aSlab; uniform vec4 uStage;
varying vec3 vN, vP; varying vec2 vSlab;
void main() {
  vN = normal; vSlab = aSlab;
  // The top layer keeps its height, and the ones under it fold away as it comes down to the road.
  float y = uStage.y - 0.86 - aSlab.y * ${PITCH};
  vP = vec3(position.x, position.y + y, position.z + uStage.z + ${FAR.toFixed(2)} + (aSlab.x + 0.5) * ${PITCH});
  gl_Position = y < -0.9 && aSlab.y > 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(vP, 1.0);
}`,
        /* glsl */ `varying vec3 vN, vP; varying vec2 vSlab;
uniform vec4 uStage; uniform vec3 uFeet[2];
${LIGHT}
void main() {
  vec3 toEye = cameraPosition - vP, v = normalize(toEye), n = normalize(vN);
  // It fills from the end by the lens.
  float h = 1.0 - (vSlab.x + 0.5) / ${RUNGS}.0;
  float lit = smoothstep(-0.02, 0.02, uStage.w - h);
  vec3 live = mix(vec3(0.02, 0.2, 1.0), vec3(0.03, 0.62, 1.0), smoothstep(0.1, 0.6, h));
  live = mix(live, vec3(0.8, 0.97, 1.0), smoothstep(0.6, 0.95, h));
  vec3 c = mix(candy(vec3(0.03, 0.26, 0.9), n, v, 0.0), glass(live, n, v), lit);
  if (n.y > 0.5 && vSlab.y < 0.5) {
    for (int i = 0; i < 2; i++) {
      vec3 d = vP - uFeet[i];
      float r = length(d.xz * vec2(1.0, 0.72)), up = max(uFeet[i].y - uStage.y, 0.0);
      float down = exp(-1.6 * up);
      // Light spreads from a boot that is down, with the boot's own dark patch in the middle.
      c += vec3(0.75, 0.95, 1.0) * down * smoothstep(3.6, 1.0, r) * 0.55;
      c *= 1.0 - 0.72 * smoothstep(1.5 + up, 0.35, r) * exp(-0.35 * up);
    }
  }
  gl_FragColor = vec4(distant(c, toEye), 1.0);
}`,
      ),
    ),
  );

  const stand = () => new Float32Array(CLOSE.length * 4);
  const picked: { hue: number; color: string }[] = [];
  // Bright, no two alike, and no blues: they stand in front of blue bars.
  for (const color of [...wardrobe(workers), '#b4e33f', '#ff5f8f', '#b06bff']) {
    const { h: hue, s, l } = new THREE.Color(color).getHSL({ h: 0, s: 0, l: 0 });
    const alike = picked.some((other) => Math.abs(((hue - other.hue + 1.5) % 1) - 0.5) < 0.12);
    if (picked.length < CLOSE.length && !alike && s > 0.6 && l > 0.45 && (hue < 0.45 || hue > 0.72)) picked.push({ hue, color });
  }
  const skins = CLOSE.map((_, i) => linear(picked[i]?.color ?? '#fbfdff'));
  const blocks = CLOSE.flatMap((_, i) => Array.from({ length: FLOORS + 1 }, (_, k) => [i, k]));
  const stands = { value: CLOSE.map(() => new THREE.Vector4()) };
  const towers = solid(
    instanced(bevelled(3.6, 1.72, 3.6, 0.2), blocks.length, { aBlock: [new Float32Array(blocks.flat()), 2] }),
    material(
      air,
      { ...uniforms, uStands: stands },
      /* glsl */ `attribute vec2 aBlock; uniform vec4 uStands[${CLOSE.length}];
varying vec3 vN, vP; varying vec2 vBlock;
void main() {
  vec4 s = uStands[int(aBlock.x + 0.5)];
  vN = normal; vBlock = vec2(aBlock.y, s.w);
  bool cap = aBlock.y > ${FLOORS}.0 - 0.5;
  float y = cap ? s.y - 0.25 : s.y - 0.62 - 0.86 - aBlock.y * ${PITCH};
  vP = position * (cap ? vec3(1.1, 0.3, 1.1) : vec3(1.0)) + vec3(s.x, y, s.z);
  gl_Position = !cap && y < -1.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(vP, 1.0);
}`,
      /* glsl */ `varying vec3 vN, vP; varying vec2 vBlock;
${LIGHT}
void main() {
  vec3 toEye = cameraPosition - vP, v = normalize(toEye), n = normalize(vN);
  float k = vBlock.x / 6.0;
  vec3 warm = mix(vec3(1.0, 0.07, 0.34), mix(vec3(0.96, 0.9, 0.05), vec3(0.16, 0.62, 0.02), smoothstep(0.3, 0.8, k)), step(0.1, k));
  vec3 cool = mix(vec3(0.7, 0.95, 1.0), vec3(0.02, 0.35, 1.0), smoothstep(0.0, 0.6, k));
  vec3 c = vBlock.x > ${FLOORS}.0 - 0.5 ? candy(vec3(0.95, 0.97, 1.0), n, v, 0.35) * 1.15 : glass(mix(cool, warm, vBlock.y), n, v);
  gl_FragColor = vec4(distant(c, toEye), 1.0);
}`,
    ),
  );
  const lift = new THREE.InstancedBufferAttribute(stand(), 4);
  const body = instanced(droidLods()[0], CLOSE.length, {
    aWho: [new Float32Array(CLOSE.flatMap(({ size, yaw, style }) => [size, yaw, style, 0])), 4],
    aSkin: [new Float32Array(skins.flat()), 3],
  });
  body.setAttribute('aAt', lift);
  const dancers = solid(
    body,
    droidMaterial(
      air,
      uniforms,
      'attribute vec4 aAt, aWho; attribute vec3 aSkin; uniform float uBeat;',
      /* glsl */ `vec3 p = position, n = normal;
  dance(p, n, aJoint.x, uBeat, aWho.z, aAt.w);
  mat3 facing = ry(aWho.y);
  vN = facing * n;
  vP = facing * p * aWho.x + aAt.xyz;
  shell(aSkin);
  // This close their orange lamps would compete with the headliner.
  if (int(aPaint.a + 0.5) == 2) vGlow = vec4(mix(aSkin, vec3(1.0), 0.7), 1.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);`,
    ),
  );
  group.add(towers, dancers);

  return {
    group,
    update(beat: number, kick: number, bass: number, feet: { left: THREE.Vector3; right: THREE.Vector3 }) {
      uniforms.uStage.value.set(0, show.topAt(beat), show.stageAt(beat), 0.5 + 0.6 * bass);
      uniforms.uKick.value = kick;
      uniforms.uBeat.value = beat;
      uniforms.uFeet.value[0].copy(feet.left);
      uniforms.uFeet.value[1].copy(feet.right);
      const near = beat < 15;
      towers.visible = dancers.visible = near;
      if (!near) return;
      CLOSE.forEach(({ x, ahead, side }, i) => {
        const at = show.frame(beat, ahead);
        const up = smoothstep(beat, LANDS + 0.1 + 0.35 * i, LANDS + 1 + 0.35 * i) * (1 - smoothstep(beat, 14.25, 14.9));
        // They leap when their side is called.
        const leap = CALLS.reduce((most, call) => {
          const t = (beat - call.beat - 0.1) / 0.8;
          return call.side && call.side !== side ? most : Math.max(most, t > 0 && t < 1 ? 4 * t * (1 - t) : 0);
        }, 0);
        const top = lerp(-8, Math.max(1, at.y), up);
        stands.value[i].set(x + 0.25 * at.x, top, at.z, i % 2);
        lift.setXYZW(i, x + 0.25 * at.x, top + 1.7 * leap, at.z, smoothstep(leap, 0, 0.7));
      });
      lift.needsUpdate = true;
    },
  };
}
