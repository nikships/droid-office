import * as THREE from 'three';
import { footprint, wrap, type Owner } from '../../concert/owner';
import { ramp } from '../score';
import { seeded } from '../stage/kit';
import type { Chart } from './chart';
import { buildFigure, FIGURE_GLSL, paintOf } from './figure';
import { FLIES, FORMS, FORMS_GLSL, HUES, LAGS, opens, pillsCome, pours, STRANDS, TAILS, WAKE } from './forms';
import { setSight, SIGHT_GLSL, sightUniforms, type Sight } from './sight';
import { F } from './when';

const EACH = 500;
const FOLLOW = 230;
const MANY = STRANDS * EACH + TAILS * FOLLOW;
/** How many calls of the owner's can be going out through them at once. */
export const CALLS = 4;
/** Metres a second a call travels from droid to droid, and how long until nobody hears it. */
export const CALLED = { speed: 95, fades: 1.9 } as const;
/** Metres that nobody of the flock comes nearer than. It opens round whoever flies into it. */
const ROOM = 18;

/** From the middle of the curve outwards. None of them is a colour of the fields they are seen against. */
export const COLORS = ['#ff2616', '#ff3d92', '#ffd21c', '#fff0cf', '#1db2ff', '#2a40ff'] as const;

export type Called = { at: THREE.Vector3; time: number };
export type Flown = {
  time: number;
  beat: number;
  kick: number;
  owner: Owner;
  /** About where they are, a little behind the times, and nearly where they are. */
  them: THREE.Vector3;
  nearly: THREE.Vector3;
  /** The way they have been looking. */
  yaw: number;
  /** The headliner's own eye. */
  eye: THREE.Vector3;
  /** Seconds since they broke each of the pills, 0 while it is whole. */
  broke: readonly number[];
  /** Radians they have rolled the river round themselves. */
  twist: number;
  /** From the headliner's feet to its head, and how much room it takes. */
  lead: { feet: THREE.Vector3; head: THREE.Vector3; room: number };
  sight: Sight;
  /** Lowest anybody flies, in the place's metres. */
  floor: number;
  chart: Chart;
  called: readonly Called[];
  fog: THREE.FogExp2;
  /** Towards the key light. */
  sun: THREE.Vector3;
  key: THREE.Color;
  shade: THREE.Color;
  /** How much of the light there is. */
  bright: number;
};

const vertexShader = /* glsl */ `
${FORMS_GLSL}
${FIGURE_GLSL}
${SIGHT_GLSL}
uniform int uFrom, uTo;
uniform float uSince, uTakes, uKick, uFloor, uRoom, uDensity, uWhite, uBright, uLands, uTailed;
uniform vec3 uFeet, uTop, uSun, uKey, uShade, uAir;
uniform vec4 uCalled[${CALLS}];
uniform vec3 uHues[${HUES + TAILS}];
varying vec3 vColor;

void main() {
  int strand = int(aSeat.x + 0.5);
  bank = strand / 12;
  lane = strand % 12;
  hue = lane / 2;
  twin = lane % 2;
  bool follows = strand >= ${STRANDS};
  float u = aSeat.y, v = aSeat.z, w = aSeat.w;
  Place me;
  float k = 1.0;
  float dash = 0.0;
  if (follows) me = wake(u, w);
  else {
    me = fly(uTo, u, v, w);
    // One end of a strand goes first and pulls the rest after it.
    k = clamp((uSince - 0.5 * uTakes * u) / (0.5 * uTakes), 0.0, 1.0);
    if (k < 1.0) {
      k = k * k * (3.0 - 2.0 * k);
      Place was = fly(uFrom, u, v, w);
      vec3 way = me.at - was.at;
      dash = sin(k * 3.14159);
      float s = float(strand);
      // All of a strand swings out the same way, and nobody goes anywhere in a straight line.
      vec3 bow = cross(way, normalize(vec3(sin(s * 2.4), cos(s * 2.4), 0.5))) * dash * min(0.2, 24.0 / (length(way) + 1.0));
      me.at = mix(was.at, me.at, k) + bow;
      me.up = normalize(mix(was.up, me.up, k) + normalize(way + 1e-3) * dash * 1.4);
      me.front = mix(was.front, me.front, k) + vec3(1e-3, 0.0, 0.0);
      me.arms = mix(mix(was.arms, me.arms, k), 1.2, dash);
      me.show = mix(was.show, me.show, k);
      me.size = mix(was.size, me.size, k);
      me.pale = k < 0.5 ? was.pale : me.pale;
    }
  }
  bool marching = uTo == 3 && !follows;
  // Nobody flies through the headliner,
  vec3 spine = uTop - uFeet;
  vec3 off = me.at - uFeet - spine * clamp(dot(me.at - uFeet, spine) / dot(spine, spine), 0.0, 1.0);
  float near = max(length(off), 0.01);
  if (!marching) me.at += off / near * (beyond(near, uRoom) - near) * (1.0 - pours);
  // or between it and the owner,
  if (!marching) me.at = mix(outOfSight(me.at, 0.0), me.at, pours);
  // into the ground,
  float low = uFloor + 6.0;
  if (uTo < 3) me.at.y = low + (me.at.y > low + 8.0 ? me.at.y - low : 8.0 * exp((me.at.y - low - 8.0) / 8.0));
  // or into the owner.
  vec3 from = me.at - uOwner;
  if (marching) from.y = 0.0;
  float d = max(length(from), 0.01);
  me.at += from / d * (beyond(d, ${ROOM.toFixed(1)}) - d);

  float hears = 0.0;
  for (int i = 0; i < ${CALLS}; i++) {
    float age = uTime - uCalled[i].w;
    if (age < 0.0 || age > ${CALLED.fades.toFixed(1)}) continue;
    vec3 far = me.at - uCalled[i].xyz;
    float r = length(far);
    float w1 = (r - age * ${CALLED.speed.toFixed(1)}) / 9.0;
    float hit = exp(-w1 * w1) * (1.0 - age / ${CALLED.fades.toFixed(1)});
    hears = max(hears, hit);
    me.at += far / max(r, 0.1) * hit * 5.0;
  }
  float arms = mix(me.arms, 1.25, hears);

  vec3 eye = cameraPosition - me.at;
  float away = length(eye);
  // Whoever is behind everybody is not worked out any further.
  float size = me.show * me.size * mix(1.05, 2.15, smoothstep(22.0, 110.0, away)) * (0.9 + 0.2 * w) * (follows ? uTailed : 1.0);
  if (size < 0.02 || dot(eye, vec3(viewMatrix[0].z, viewMatrix[1].z, viewMatrix[2].z)) < -4.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec3 up = normalize(me.up);
  vec3 right = normalize(cross(up, me.front) + vec3(1e-4, 0.0, 0.0));
  mat3 stand = mat3(right, up, cross(right, up));
  vec3 n = normal;
  vec3 corner = posed(position, n, arms * 1.3, 0.25 * sin(uTime * 6.0 + w * 20.0) + 0.1);
  n = normalize(stand * n);
  vec3 at = me.at + stand * corner * size;

  vec3 coat = uHues[follows ? ${HUES} + strand - ${STRANDS} : hue];
  if (!follows) {
    vec3 pale = vec3(0.95, 0.85, 0.7), pill = me.pale > 0.5 ? pale : twin == 0 ? vec3(0.82, 0.02, 0.012) : vec3(0.02, 0.09, 0.62);
    if (uTo == 4) coat = mix(coat, pill, k);
    else if (uTo == 5) coat = mix(pill, me.pale > 0.5 ? vec3(0.86, 0.8, 0.7) : vec3(1.0, 0.22, 0.03), k);
  } else coat = mix(coat, vec3(1.0, 0.94, 0.84), uWhite);
  int paint = int(aPart.y + 0.5);
  // From far off there are no dark visors and boots, only a colour.
  float plain = smoothstep(34.0, 105.0, away);
  vec3 tone = coat;
  if (paint == ${paintOf('chest')}) tone *= mix(0.72, 0.95, plain);
  if (paint == ${paintOf('visor')}) tone = mix(vec3(0.016, 0.023, 0.04), coat, 0.25 + 0.75 * plain - 0.25 * step(away, 60.0));
  if (paint == ${paintOf('boot')}) tone = mix(vec3(0.09, 0.12, 0.18), coat, plain);
  vec3 toEye = eye / away;
  float rim = pow(1.0 - abs(dot(n, toEye)), 2.0);
  vec3 lit = uShade * (1.15 + 0.5 * n.y) + uKey * max(0.0, dot(n, uSun)) * 1.7 + uBright * (0.16 + 0.3 * plain);
  float flash = uLands * (uTo == 5 ? 0.1 : 0.5) + hears * 2.2 + 0.22 * uKick;
  vec3 c = tone * (lit + uBright * flash) + vec3(1.0, 0.82, 0.55) * uBright * rim * 0.22 * max(0.0, 0.4 + dot(n, uSun));
  // In the dark they are a light each.
  c += coat * (1.0 - uBright) * (0.5 + 0.5 * plain);
  if (paint == ${paintOf('eye')}) c = mix(vec3(1.3, 1.6, 1.8), c, plain);
  if (paint == ${paintOf('lamp')}) c = mix(vec3(1.7, 0.45, 0.08), c, plain);
  if (paint == ${paintOf('bulb')}) c = coat * (1.2 + 2.5 * uKick + 2.5 * hears);
  float thick = 1.0 - exp(-pow(away * uDensity, 2.0));
  vColor = mix(c, uAir, thick);
  gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0);
}`;

const fragmentShader = /* glsl */ `
varying vec3 vColor;
void main() { gl_FragColor = vec4(vColor, 1.0); }`;

export type Flock = ReturnType<typeof buildFlock>;
/** Twelve thousand droids that fly together, a colour to a strand, and what they make in the air. */
export function buildFlock(workers: readonly { color: string }[]) {
  const random = seeded(3141);
  const seats = new Float32Array(MANY * 4);
  for (let i = 0; i < MANY; i++) {
    const strand = Math.min(STRANDS + TAILS - 1, i < STRANDS * EACH ? Math.floor(i / EACH) : STRANDS + Math.floor((i - STRANDS * EACH) / FOLLOW));
    const n = i < STRANDS * EACH ? i % EACH : (i - STRANDS * EACH) % FOLLOW;
    // Even along a strand and across it at once, however long and narrow it is drawn, and never in rows.
    seats.set([strand, (0.5 + n * 0.7548776662) % 1, ((0.5 + n * 0.569840291) % 1) - 0.5, random()], i * 4);
  }
  const figure = buildFigure();
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = figure.index;
  for (const [name, attribute] of Object.entries(figure.attributes)) geometry.setAttribute(name, attribute);
  geometry.setAttribute('aSeat', new THREE.InstancedBufferAttribute(seats, 4));
  geometry.instanceCount = MANY;
  const own = [workers[0]?.color ?? '#ee6018', workers[1]?.color ?? '#fff0cf'];
  const uniforms = {
    uTime: { value: 0 },
    uBeat: { value: 0 },
    uKick: { value: 0 },
    uTwist: { value: 0 },
    uFloor: { value: -1e4 },
    uRisen: { value: 0 },
    uGap: { value: 0 },
    uLift: { value: 0 },
    uCome: { value: 0 },
    /** Where the head of the river is, along z. */
    uHead: { value: 0 },
    uYaw: { value: 0 },
    uPour: { value: 0 },
    uOpen: { value: 0 },
    uEye: { value: new THREE.Vector3(0, 0, -1) },
    uBroke: { value: new THREE.Vector4() },
    uThem: { value: new THREE.Vector3() },
    uMid: { value: new THREE.Vector3() },
    uNearly: { value: new THREE.Vector3() },
    uWake: { value: Array.from({ length: WAKE.places }, () => new THREE.Vector3()) },
    uFrom: { value: 0 },
    uTo: { value: 0 },
    uSince: { value: 0 },
    uTakes: { value: 1 },
    /** 1 as a form is all there, and gone in half a second. */
    uLands: { value: 0 },
    uTailed: { value: 1 },
    uRoom: { value: 1 },
    uDensity: { value: 0 },
    uWhite: { value: 0 },
    uBright: { value: 1 },
    uOwner: { value: new THREE.Vector3() },
    uFeet: { value: new THREE.Vector3() },
    uTop: { value: new THREE.Vector3(0, 1, 0) },
    ...sightUniforms(),
    uSun: { value: new THREE.Vector3(0, 1, 0) },
    uKey: { value: new THREE.Color() },
    uShade: { value: new THREE.Color() },
    uAir: { value: new THREE.Color() },
    uHues: { value: [...COLORS, ...own].map((color) => new THREE.Color(color)) },
    uCalled: { value: Array.from({ length: CALLS }, () => new THREE.Vector4(0, 0, 0, -1e3)) },
  };
  const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader }));
  mesh.frustumCulled = false;
  const print = footprint();
  const came = new THREE.Vector3();
  return {
    mesh,
    update({ time, beat, kick, owner, them, nearly, yaw, eye, broke, twist, lead, sight, floor, chart, called, fog, sun, key, shade, bright }: Flown) {
      const n = FLIES.findLastIndex(({ lands, takes }) => time >= lands - takes);
      const { form, lands, takes } = FLIES[n];
      uniforms.uTime.value = time;
      uniforms.uBeat.value = beat;
      uniforms.uKick.value = kick;
      uniforms.uTwist.value = twist;
      uniforms.uFloor.value = floor;
      uniforms.uRisen.value = chart.risen;
      uniforms.uGap.value = chart.gap;
      uniforms.uLift.value = chart.lift;
      uniforms.uHead.value = 250 - 700 * ramp(time, F.start - 0.4, F.start + 1.3);
      // The headliner is on the left of them then, and there is no room for a pair of wings behind it.
      const beside = wrap(yaw - Math.atan2(-sight.ahead.x, -sight.ahead.z));
      uniforms.uYaw.value = yaw - 0.44 * Math.exp(-((beside / 0.75) ** 2));
      uniforms.uTo.value = FORMS.indexOf(form);
      uniforms.uFrom.value = FORMS.indexOf(FLIES[Math.max(0, n - 1)].form);
      uniforms.uSince.value = time - lands + takes;
      uniforms.uTakes.value = takes;
      uniforms.uLands.value = time > lands ? Math.exp(-7 * (time - lands)) : 0;
      uniforms.uRoom.value = lead.room;
      uniforms.uFeet.value.copy(lead.feet);
      uniforms.uTop.value.copy(lead.head);
      setSight(uniforms, sight);
      uniforms.uOwner.value.copy(owner.at);
      uniforms.uThem.value.copy(them);
      uniforms.uMid.value.copy(them).multiplyScalar(0.7);
      uniforms.uNearly.value.copy(nearly);
      let flown = 0;
      came.copy(owner.at);
      for (const [i, at] of uniforms.uWake.value.entries()) {
        const ago = WAKE.from + i * WAKE.every;
        at.copy(owner.trail.seen(time - ago, print)?.at ?? owner.at);
        flown += at.distanceTo(came);
        came.copy(at);
        at.z += LAGS * ago;
        at.y = Math.max(at.y, floor + 5);
      }
      // There is only somebody behind them if they go somewhere.
      uniforms.uTailed.value = ramp(flown, 6, 32) * ramp(time, F.start + 0.6, F.start + 1.4) * (1 - ramp(time, F.im, F.smarter));
      uniforms.uCome.value = pillsCome(time);
      uniforms.uPour.value = pours(time);
      uniforms.uOpen.value = opens(time);
      uniforms.uEye.value.copy(eye);
      uniforms.uBroke.value.set(broke[0], broke[1], broke[2], broke[3]);
      uniforms.uDensity.value = fog.density;
      uniforms.uAir.value.copy(fog.color).multiplyScalar(bright);
      uniforms.uSun.value.copy(sun);
      uniforms.uKey.value.copy(key);
      uniforms.uShade.value.copy(shade);
      uniforms.uBright.value = bright;
      uniforms.uWhite.value = ramp(time, F.im, F.white + 0.5);
      for (const [i, slot] of uniforms.uCalled.value.entries()) {
        const call = called.at(-1 - i);
        if (call) slot.set(call.at.x, call.at.y, call.at.z, call.time);
        else slot.w = -1e3;
      }
    },
  };
}
