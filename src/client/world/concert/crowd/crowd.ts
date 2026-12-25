import * as THREE from 'three';
import { preloadProps } from '../../props';
import type { Owner } from '../owner';
import { ramp, type Cue } from '../score';
import { cardMaterial } from './card';
import { chairFor, droidLods } from './droid';
import type { Ground } from './ground';
import { poseGlsl, ROW } from './pose';
import { newRegard, regard, regardUniforms, stepAside } from './regard';
import { soon } from '../turns';
import { sea, seatInTurns, seeded, type Knot, type Shape } from './seating';

export type Assembly = {
  /** 'ring' surrounds the stage, 'field' faces it from +z, 'float' drifts weightless around it, 'lawn' lies on the grass around it looking up. */
  shape: 'ring' | 'field' | 'float' | 'lawn';
  /** Fraction of the crowd present, 0 to 1. They pop in from the ground. */
  present: number;
  /** 0 watching, 1 jumping on every kick with arms up. */
  hype: number;
  /** Lights they hold up, 0 to 1. */
  lights?: number;
  center?: THREE.Vector3;
  /** Radius kept clear around the center. */
  clear?: number;
  /** A stadium wave running round the crowd, 0 to 1. Left out, one passes every eight bars. */
  wave?: number;
  /** One that starts from a point instead: a ring of people on their toes, `radius` metres out from `at`, `high` from 0 to 1. */
  crest?: { at: THREE.Vector3; radius: number; high: number };
  /** Something they cannot take their eyes off, wherever it is: they turn to it and half of them point, `amount` from 0 to 1. */
  behold?: { at: THREE.Vector3; amount: number };
  /** The beat travels out from the centre: how many beats later it is a metre further out, and how many early everyone's dance begins. */
  surge?: { delay: number; lead: number };
  /** Follow the ground. True unless said otherwise; false is a flat floor. */
  land?: boolean;
  /** Light thrown on them from the stage, 0 to 1. Follows `hype` by default. */
  glow?: number;
  glowColor?: THREE.ColorRepresentation;
  /** Needs a `lawn` ground: light off sunlit grass from below and a rim of open sky, 0 to 1. For daylight only; 0 unless given. */
  daylight?: number;
  /** Nobody comes within `radius` metres of the line from the camera to `to`. `wide` is the radius at the far end, the same unless given. `level` for a crowd on its feet, which steps aside instead of down; a `lawn` always does. */
  lane?: { to: THREE.Vector3; radius: number; wide?: number; level?: boolean };
  /** 'float' only: a tube this many metres long down z instead of a ball, repeating for as far as the camera flies. */
  tube?: number;
  /** With `tube`: how many of them drift close in along the flight, hugging, waving, tumbling, upside down in chairs. 120 unless given. */
  escort?: number;
  /** 'ring' and 'field' on land: how far from the centre the audience goes on past the near rows, thinning out. 270 m unless given, 0 for none. */
  sea?: number;
  /** Needs a `lawn` ground: 0 on their feet, 1 on their backs. They go down one after another, sitting first. 1 on a 'lawn', 0 elsewhere unless given. */
  lie?: number;
  /** Needs a `lawn` ground: they walk in along a straight line from `from` metres further out. 0 nobody has moved, 1 all have arrived. */
  stroll?: { from: number; arrived: number };
  /** Needs a `lawn` ground: running on the spot, 0 to 1, towards `heading` (a yaw, 0 is +z). Move `center` to cover the ground. */
  run?: { amount: number; heading: number };
  /** Needs a `lawn` ground: shoes off, 0 to 1, or only for those within `kerb` metres of the centre. */
  barefoot?: number;
  /** Needs a `lawn` ground: snaps every corner to a grid this many metres across and flattens the faces, for droids that aren't finished yet. */
  coarse?: number;
  /** Needs a `lawn` ground: a ring of light `radius` metres out from the centre. It lights whoever it reaches and leaves their visors bright; those it has yet to reach are as coarse as its own `coarse`. */
  front?: { radius: number; width: number; glow: number; coarse: number };
  kerb?: number;
  /** The owner, as this place sees them. The crowd leaves them room, turns to look, and answers what they do. */
  owner?: Owner;
  /** 0 to 1 while they carry the owner on their hands: they close in underneath, arms up. 0 unless given. */
  bears?: number;
  /** 0 to 1: whoever the owner passes holds out a hand to slap. 0 unless given. */
  fives?: number;
  /** The room they leave the owner, against the usual. 1 unless given. */
  room?: number;
  /** How far out each level of detail reaches, against its usual distance. Below 1 is cheaper. 1 unless given. */
  detail?: number;
};

export type Crowd<G = Assembly> = {
  group: THREE.Group;
  update(cue: Cue, gathering: G): void;
  dispose(): void;
};

export const HEADCOUNT = 3600;
/** The far audience past them. */
export const SEA = 27000;
const ALL = HEADCOUNT + SEA;
const SEA_REACH = 270;
const ESCORT = 120;
/** With no lane given, how far escorts keep from a camera flying down -z. */
const ESCORT_ROOM = 4.5;
const FRONT = 46;
/** Metres, at a 40° lens, within which each level of detail is used, and the most droids it may draw. */
const DETAIL = [
  { within: 8, most: 22 },
  { within: 15, most: 70 },
  { within: 25, most: 170 },
  { within: 42, most: 450 },
  { within: 56, most: 1000 },
  { within: Infinity, most: ALL },
];
const CARD = DETAIL.length - 1;
/** A lawn seats more than a standing audience has near rows, and has no far audience. */
const LYING = 7200;

/** How firmly the drums are in, easing over the beat around each entry and exit. */
function groove(bar: number, kicks: Casting['kicks']): number {
  let on = 0;
  for (const [from, to] of kicks) on = Math.max(on, ramp(bar, from - 0.15, from + 0.1) * (1 - ramp(bar, to - 0.05, to + 0.2)));
  return on;
}

/** Whether a colour is one. A plain terminal's worker is grey, and a crowd of those is a wet pavement. */
export const colourful = (color: string) => new THREE.Color(color).getHSL({ h: 0, s: 0, l: 0 }).s > 0.2;
/** The fewest colours a front row is dressed in, however few workers there are. */
const WARDROBE = 8;

/** Every worker is in the front row once, as themselves. Everyone else there shares their colours, made up to a full wardrobe from the strangers'. */
export function dressed(workers: readonly { color: string }[], strangers: readonly string[]): string[] {
  const own = workers.map(({ color }) => color).filter(colourful);
  return [...own, ...strangers.slice(0, Math.max(0, WARDROBE - own.length))];
}

function people(workers: readonly { color: string }[], strangers: readonly string[]): THREE.DataTexture {
  const random = seeded(2026);
  const rows = Math.ceil(ALL / ROW) * 2;
  const data = new Float32Array(ROW * rows * 4);
  const color = new THREE.Color();
  const own = dressed(workers, strangers);
  const hsl = { h: 0, s: 0, l: 0 };
  for (let i = 0; i < ALL; i++) {
    const front = i < FRONT;
    const mine = front || random() < 0.12;
    color.set(i < workers.length ? workers[i].color : mine ? own[front ? i % own.length : Math.floor(random() * own.length)] : strangers[Math.floor(random() ** 1.6 * strangers.length)]);
    if (i >= workers.length) {
      color.getHSL(hsl);
      color.setHSL(hsl.h + (random() - 0.5) * 0.025, hsl.s * (0.8 + 0.2 * random()), hsl.l * (0.82 + 0.3 * random()));
    }
    const height = front ? 1.08 + 0.1 * random() : 0.86 + 0.26 * random();
    const at = (i % ROW) + Math.floor(i / ROW) * 2 * ROW;
    data.set([color.r, color.g, color.b, height], at * 4);
    data.set([random(), front ? 0.45 + 0.55 * random() : random(), random(), random()], (at + ROW) * 4);
  }
  const texture = new THREE.DataTexture(data, ROW, rows, THREE.RGBAFormat, THREE.FloatType);
  texture.needsUpdate = true;
  return texture;
}

export type Casting = {
  workers: readonly { name: string; color: string }[];
  /** Colours for everyone who isn't one of the owner's workers, commonest first. */
  strangers: readonly string[];
  /** Light from the stage unless a gathering says otherwise. */
  glow: THREE.ColorRepresentation;
  kicks: readonly (readonly [from: number, to: number])[];
  ground: Ground;
  /** What they hold up: GLSL for `vec3 lampTint(vec4 dice)` and `float lampCore(vec2 q)`, its solid part within half a unit of the middle. */
  lamp: string;
  /** Droids each level of detail may draw, nearest first over the whole crowd. Left out, those past fifteen metres are served in seat order from the smaller budgets of `DETAIL`. */
  budget?: readonly number[];
  /** Colour of the soles, lights and trim that are orange on an office droid. */
  trim?: THREE.ColorRepresentation;
  soft: boolean;
};

type Seats = { at: Float32Array; count: number; near: number; texture: THREE.DataTexture; stand: Float32Array; knots: Knot[]; balls: THREE.Sphere[]; level: string; settled: number };
function* seating(shape: Shape, clear: number, tube: number, escort: number, reach: number, barred: Ground['barred']): Generator<void, Seats> {
  const near = yield* seatInTurns(shape, shape === 'lawn' ? LYING : HEADCOUNT, clear, escort);
  const far = reach > 0 && (shape === 'ring' || shape === 'field') ? yield* sea(shape, SEA, near, clear, reach, HEADCOUNT, barred) : { seats: new Float32Array(0), knots: [] };
  const at = new Float32Array(near.length + far.seats.length);
  at.set(near);
  at.set(far.seats, near.length);
  if (shape === 'tube') for (let i = 2; i < at.length; i += 4) at[i] *= tube;
  const data = new Float32Array(ROW * Math.ceil(at.length / 4 / ROW) * 4);
  data.set(at);
  const texture = new THREE.DataTexture(data, ROW, data.length / ROW / 4, THREE.RGBAFormat, THREE.FloatType);
  texture.needsUpdate = true;
  return { at, count: at.length / 4, near: near.length / 4, texture, stand: new Float32Array((at.length / 4) * 3), knots: far.knots, balls: far.knots.map(() => new THREE.Sphere()), level: '', settled: 0 };
}

/** Works out where the next `many` on the ground stand, once for each centre. */
function settleOn(seats: Seats, center: THREE.Vector3, hilly: boolean, ground: Ground, many: number) {
  const { at, count, texture, stand, knots, balls, settled } = seats;
  const data = texture.image.data as Float32Array;
  seats.settled = Math.min(count, settled + many);
  for (let i = settled; i < seats.settled; i++) {
    const x = at[i * 4] + center.x;
    const y = at[i * 4 + 1] + center.y;
    const z = at[i * 4 + 2] + center.z;
    data[i * 4 + 1] = at[i * 4 + 1] + (hilly ? ground.uneven(x, z) : 0);
    stand.set(hilly ? ground.stand(x, y + 0.8, z) : [x, y + 0.8, z], i * 3);
  }
  if (seats.settled < count) return;
  texture.needsUpdate = true;
  const box = new THREE.Box3();
  knots.forEach(({ from, to }, k) => {
    box.setFromArray(stand.subarray(from * 3, to * 3)).getBoundingSphere(balls[k]);
    balls[k].radius += 1.6;
  });
}

/** Runs once per view, after the camera is final and before instance data is uploaded. */
class Usher extends THREE.LOD {
  usher: (camera: THREE.Camera) => void = () => undefined;
  override update(camera: THREE.Camera) {
    this.usher(camera);
  }
}

export function gather({ workers, strangers, glow, kicks, ground, lamp: held, budget, trim = '#ee6018', soft }: Casting): Crowd {
  const pose = poseGlsl(ground);
  const detail = DETAIL.map(({ within, most }, i) => ({ within, most: budget?.[i] ?? most }));
  const group = new THREE.Group();
  const faces = people(workers, strangers);
  const plans = new Map<string, Seats>();
  const plan = (shape: Shape, clear: number, reach = 0, tube = 0, escort = 0) => {
    const key = `${shape} ${clear.toFixed(1)} ${reach} ${tube} ${escort}`;
    return (
      plans.get(key) ??
      soon(
        (function* () {
          const made = yield* seating(shape, clear, tube, escort, reach, ground.barred);
          plans.set(key, made);
          return made;
        })(),
      )
    );
  };
  let seats = plan('ring', 9);
  const known = newRegard();
  const uniforms = {
    uPeople: { value: faces },
    uSeats: { value: seats.texture },
    uBeat: { value: 0 },
    uTime: { value: 0 },
    uGroove: { value: 0 },
    uHype: { value: 0 },
    uFives: { value: 0 },
    uWave: { value: 0 },
    /** x and z of a wave's middle over the level floor, its radius, and how high they go. */
    uCrest: { value: new THREE.Vector4() },
    uBehold: { value: new THREE.Vector3() },
    /** Beats later for each metre from the centre, and beats early. */
    uSurge: { value: new THREE.Vector2() },
    uSway: { value: 1 },
    uLights: { value: 0 },
    uPresent: { value: 1 },
    uFloat: { value: 0 },
    uLand: { value: 1 },
    uCenter: { value: new THREE.Vector3() },
    uEye: { value: new THREE.Vector3() },
    /** Where the lane ends, and its radius at the camera. */
    uLane: { value: new THREE.Vector4() },
    uLaneWide: { value: 0 },
    uLaneLevel: { value: ground.lawn ? 1 : 0 },
    uTube: { value: 0 },
    uHeads: { value: HEADCOUNT },
    uEscort: { value: 0 },
    uGlow: { value: new THREE.Color() },
    uPulse: { value: 0 },
    uDaylight: { value: 0 },
    uLie: { value: 0 },
    /** How many have arrived, and how far out they set off from. */
    uStroll: { value: new THREE.Vector2(1, 0) },
    uRun: { value: 0 },
    uHeading: { value: 0 },
    uBare: { value: 0 },
    /** Inside the front, and outside it. */
    uCoarse: { value: new THREE.Vector2() },
    /** Radius, width and strength. */
    uFront: { value: new THREE.Vector3(1e4, 1, 0) },
    uKerb: { value: 1e4 },
    uTrim: { value: new THREE.Color(trim) },
    ...regardUniforms(known),
    ...ground.uniforms,
  };

  const paint = new THREE.MeshLambertMaterial();
  paint.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
attribute vec4 aPaint, aJoint;
varying vec3 vPaint, vEmit, vStage;
varying float vDeep;
uniform float uPulse;
${pose}
#ifdef LAWN
uniform vec3 uTrim;
uniform float uKerb;
uniform vec2 uCoarse;
uniform vec3 uFront;
varying float vRough;
#endif`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        /* glsl */ `vec3 objectNormal = normal;
#ifdef LAWN
int me = int(aWho + 0.5);
float out1 = length(texelFetch(uSeats, ivec2(me % ${ROW}, me / ${ROW}), 0).xz);
vRough = out1 < uFront.x ? uCoarse.x : uCoarse.y;
vec3 rest = vRough > 0.0 ? (floor(position / vRough) + 0.5) * vRough : position;
// Their eyes stay whole, just proud of the blocks, or nobody would have a face.
if (vRough > 0.0 && int(aPaint.a + 0.5) == 3) rest = position + normal * vRough * 0.75;
#else
vec3 rest = position;
#endif
vec3 posed = pose(rest, objectNormal, aJoint.x, int(aWho + 0.5));
vec3 own = aPaint.rgb / 255.0; own *= own;
int kind = int(aPaint.a + 0.5);
vPaint = kind == 1 || kind == 4 ? gColor * own : own;
#ifdef LAWN
if (kind == 2) vPaint = uTrim;
if (aJoint.x > 10.5 && aJoint.x < 12.5 && length(gFeet.xz - uCenter.xz) < uKerb) vPaint = mix(vPaint, mix(gColor, vec3(1.0), 0.55), uBare);
#endif
vEmit = kind == 2 ? vec3(1.0, 0.3, 0.05) * (0.7 + 1.3 * uPulse) : kind == 3 ? vec3(0.62, 0.85, 1.0) * 0.95 : kind == 4 ? gColor * (0.6 + 2.6 * uPulse) : vec3(0.0);
#ifdef LAWN
if (kind == 2) vEmit = uTrim * 0.1;
float reached = uFront.z * exp(-pow((out1 - uFront.x) / uFront.y, 2.0));
if (kind == 3) vEmit *= 1.0 + 1.5 * uFront.z * smoothstep(uFront.x + uFront.y, uFront.x, out1);
else vEmit += vPaint * vec3(1.0, 0.86, 0.55) * reached;
#endif
// The lamp in a raised hand warms its owner's face.
vEmit += vPaint * vec3(1.0, 0.74, 0.42) * gHold * 0.24 * smoothstep(0.6, 1.3, position.y);
vDeep = mix(1.0, smoothstep(-0.1, 1.05, position.y), 0.72 * (1.0 - uFloat));
#ifdef LAWN
vDeep = mix(vDeep, 1.0, max(0.8 * gLie, min(1.0, reached)));
#endif
vStage = normalize((viewMatrix * modelMatrix * vec4(uCenter + vec3(0.0, 6.0, 0.0), 1.0)).xyz - (modelViewMatrix * vec4(posed, 1.0)).xyz);`,
      )
      .replace('#include <begin_vertex>', 'vec3 transformed = posed;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nif (gShow < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPaint, vEmit, vStage;\nvarying float vDeep;\nuniform vec3 uGlow;' + (ground.lawn ? '\nvarying float vRough;' : ''))
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>' + (ground.lawn ? '\nif (vRough > 0.0) normal = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));' : ''))
      .replace('#include <color_fragment>', 'diffuseColor.rgb = vPaint * vDeep;')
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `vec3 eyeward = normalize(vViewPosition);
float edge = pow(1.0 - clamp(dot(normal, eyeward), 0.0, 1.0), 2.2);
float lit = max(0.0, dot(normal, normalize(vStage)));
totalEmissiveRadiance += vEmit + uGlow * vDeep * (vPaint * lit * 0.8 + edge * (0.15 + lit) * 0.55);`,
      );
    if (ground.lawn)
      shader.fragmentShader = `uniform float uDaylight;\n${shader.fragmentShader}`.replace(
        '#include <aomap_fragment>',
        /* glsl */ `#include <aomap_fragment>
if (uDaylight > 0.0) {
  float up = dot(normal, viewMatrix[1].xyz);
  // Black plastic still shows the field and the sky in its sheen, so a little of each does not depend on the paint.
  vec3 field = vec3(0.30, 0.46, 0.13) * (0.5 - 0.5 * up) * mix(1.0, 0.6, vDeep);
  vec3 sky = vec3(0.30, 0.55, 1.0) * (0.2 + 0.8 * max(up, 0.0));
  reflectedLight.indirectDiffuse += uDaylight * (vPaint * (field * 1.5 + 0.22) + field * 0.07 + sky * edge * 0.42);
}`,
      );
  };

  const usher = new Usher();
  group.add(usher);
  const listed = (geometry: THREE.BufferGeometry, most: number) => {
    const instanced = new THREE.InstancedBufferGeometry();
    instanced.index = geometry.index;
    for (const [name, attribute] of Object.entries(geometry.attributes)) instanced.setAttribute(name, attribute);
    const who = new THREE.InstancedBufferAttribute(new Float32Array(most), 1).setUsage(THREE.DynamicDrawUsage);
    instanced.setAttribute('aWho', who);
    instanced.instanceCount = 0;
    return { geometry: instanced, who, list: who.array as Float32Array, count: 0 };
  };
  const addMesh = (geometry: THREE.BufferGeometry, material: THREE.Material, order: number) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    usher.add(mesh);
    return mesh;
  };
  const tiers = droidLods().map((geometry, i) => {
    const tier = listed(geometry, detail[i].most);
    addMesh(tier.geometry, paint, 0);
    return tier;
  });

  const quad = new THREE.PlaneGeometry(1, 1);
  const far = listed(quad, ALL);
  const card = cardMaterial(uniforms, pose);
  addMesh(far.geometry, card, 0);
  tiers.push(far);
  // Only droids with a body of their own cast a shadow; a card's is under a pixel or two tall.
  const grounded = listed(quad, HEADCOUNT);
  const holders = listed(quad, ALL);
  const holds = Uint8Array.from({ length: ALL }, (_, i) => ((faces.image.data as Float32Array)[((i % ROW) + (Math.floor(i / ROW) * 2 + 1) * ROW) * 4 + 3] <= 0.72 ? 1 : 0));
  let chairs: ReturnType<typeof listed> | null = null;
  const shade = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    vertexShader: /* glsl */ `${pose}
varying vec2 vAt; varying float vDark;
void main() {
  vec3 n = vec3(0.0, 1.0, 0.0);
  pose(vec3(0.0), n, 0.0, int(aWho + 0.5));
  vAt = position.xy * 2.0;
  vDark = 0.62 * gHere * gHere / (1.0 + gAir * 2.5);
  vec3 print = vec3(position.x, 0.0, -position.y) * 1.15;
#ifdef LAWN
  print = ry(gYaw) * (print * mix(vec3(1.0), vec3(0.95, 1.0, 1.75), gLie));
#endif
  vec3 p = onLand(gFeet + print + vec3(0.0, 0.03, 0.0));
  gl_Position = gShow * (1.0 - uFloat) < 0.5 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`,
    fragmentShader: /* glsl */ `varying vec2 vAt; varying float vDark;
void main() { float d = 1.0 - dot(vAt, vAt); if (d <= 0.0) discard; gl_FragColor = vec4(0.075, 0.03, 0.06, d * d * vDark); }`,
  });
  const shadows = addMesh(grounded.geometry, shade, 1);

  const lamp = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `${pose}
uniform float uPulse;
varying vec2 vAt; varying vec3 vTint; varying float vFar;
${held}
void main() {
  vec3 n = vec3(0.0, 1.0, 0.0);
  vec3 hand = pose(vec3(0.237, 0.4, 0.03), n, 6.0, int(aWho + 0.5));
  vec4 view = modelViewMatrix * vec4(hand, 1.0);
  float far = -view.z;
  vFar = smoothstep(10.0, 40.0, far);
  float size = max(mix(0.62, 0.95, vFar), far * 0.013) * gHold;
  vAt = position.xy * 2.0;
  float tilt = sin(PI * uBeat * 0.5 + gDice.x * 6.0) * 0.35;
  view.xy += mat2(cos(tilt), sin(tilt), -sin(tilt), cos(tilt)) * position.xy * size;
  view.z += 0.06;
  vTint = lampTint(gDice);
  vTint *= (1.0 + 2.2 * smoothstep(45.0, 130.0, far)) * (0.75 + 0.35 * sin(uTime * (2.0 + 3.0 * gDice.x) + gDice.y * 50.0) * gDice.z) * (1.0 + 0.6 * uPulse);
  gl_Position = gShow * gHold < 0.05 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * view;
}`,
    fragmentShader: /* glsl */ `varying vec2 vAt; varying vec3 vTint; varying float vFar;
${held}
void main() {
  float halo = max(0.0, 1.0 - length(vAt));
  float core = lampCore(vAt);
  vec3 c = vTint * pow(halo, 3.0) * mix(0.3, 0.42, vFar) + mix(vTint, vec3(1.0, 0.96, 0.9), 0.75) * core * mix(1.4, 1.7, vFar);
  if (halo <= 0.0) discard;
  gl_FragColor = vec4(c, 1.0);
}`,
  });
  const lamps = addMesh(holders.geometry, lamp, 6);

  const frustum = new THREE.Frustum();
  const matrix = new THREE.Matrix4();
  const off = new THREE.Vector3();
  const ball = new THREE.Sphere(new THREE.Vector3(), 1.6);
  const eye = uniforms.uEye.value;
  let sharp = 1;
  const close: { who: number; distance: number }[] = [];
  const seen: { who: number; distance: number }[] = [];
  const count = (list: ReturnType<typeof listed>, who: number) => void (list.count < list.list.length && (list.list[list.count++] = who));
  const place = (who: number, distance: number, from: number) => {
    let level = from;
    while (level < CARD && (distance > detail[level].within || tiers[level].count >= detail[level].most)) level++;
    count(tiers[level], who);
    if (level < CARD) count(grounded, who);
    if (holds[who]) count(holders, who);
  };
  const line = new THREE.Vector3();
  const moved = { x: 0, z: 0 };
  /** Undoes the ground: where a point of the place would be over a level floor at height 0. */
  const flat = (point: THREE.Vector3) => {
    if (!uniforms.uLand.value) return point.setY(point.y - uniforms.uCenter.value.y);
    const { x, y, z } = point;
    point.y = 0;
    for (let i = 0; i < 4; i++) {
      const [sx, sy, sz] = ground.stand(point.x, point.y, point.z);
      point.set(point.x + x - sx, point.y + y - sy, point.z + z - sz);
    }
    return point.setY(point.y - (ground.lifted?.(point.x, point.z) ?? 0) - uniforms.uCenter.value.y);
  };
  usher.usher = (camera) => {
    matrix.copy(group.matrixWorld).invert();
    eye.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(matrix);
    frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(group.matrixWorld));
    const zoom = camera instanceof THREE.PerspectiveCamera ? Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / 0.364 : 1;
    const time = uniforms.uTime.value;
    const center = uniforms.uCenter.value;
    const floating = uniforms.uFloat.value > 0;
    const { at, stand, knots, balls, near } = seats;
    const { x: arrive, y: from1 } = uniforms.uStroll.value;
    const tube = uniforms.uTube.value;
    const escort = uniforms.uEscort.value;
    const lane = uniforms.uLane.value;
    line.set(lane.x, lane.y, lane.z).sub(eye);
    const level = uniforms.uLaneLevel.value > 0;
    if (level) line.y = 0;
    const reach = Math.max(line.length(), 0.001);
    line.divideScalar(reach);
    const dice = faces.image.data as Float32Array;
    for (const list of [...tiers, grounded, holders]) list.count = 0;
    close.length = 0;
    const consider = (i: number) => {
      if (floating) {
        let x = at[i * 4];
        let z = at[i * 4 + 2];
        if (i >= escort) {
          const orbit = time * 0.02 * (0.5 + dice[((i % ROW) + (Math.floor(i / ROW) * 2 + 1) * ROW) * 4]);
          const c = Math.cos(orbit);
          const s = Math.sin(orbit);
          [x, z] = [c * x + s * z, -s * x + c * z];
        }
        z += center.z;
        const every = i < escort ? tube / 3 : tube;
        if (tube) z = eye.z + THREE.MathUtils.euclideanModulo(z - eye.z + every / 2, every) - every / 2;
        ball.center.set(x + center.x, at[i * 4 + 1] + center.y + 0.8, z);
      } else {
        ball.center.fromArray(stand, i * 3);
        if (ground.lifted && uniforms.uLand.value) ball.center.y += ground.lifted(at[i * 4] + center.x, at[i * 4 + 2] + center.z);
        if (from1 > 0) {
          const arrived = THREE.MathUtils.clamp(arrive * 1.5 - 0.5 * dice[((i % ROW) + (Math.floor(i / ROW) * 2 + 1) * ROW) * 4 + 1], 0, 1);
          const far1 = ((1 - arrived) * from1) / Math.max(0.01, Math.hypot(at[i * 4], at[i * 4 + 2]));
          if (far1 > 0) {
            const x = ball.center.x + at[i * 4] * far1;
            const z = ball.center.z + at[i * 4 + 2] * far1;
            ball.center.fromArray(uniforms.uLand.value ? ground.stand(x, center.y + 0.8, z) : [x, center.y + 0.8, z]);
          }
        }
      }
      if (lane.w > 0) {
        off.subVectors(ball.center, eye);
        if (level) off.y = 0;
        const along = off.dot(line);
        const wide = uniforms.uLaneWide.value;
        if (along > -20 && along < reach * 1.2) {
          off.addScaledVector(line, -along);
          const d = off.length();
          const r = lane.w + (wide - lane.w) * THREE.MathUtils.clamp(along / reach, 0, 1);
          if (d > 0) ball.center.addScaledVector(off, (Math.hypot(d, r) - d) / d);
        }
      }
      if (known.me.w > 0 && !floating) {
        const { me } = known;
        const beside = Math.hypot(at[i * 4] + center.x - me.x, at[i * 4 + 2] + center.z - me.z);
        if (beside < 5 * me.w) {
          moved.x = at[i * 4] + center.x;
          moved.z = at[i * 4 + 2] + center.z;
          stepAside(known, moved);
          ball.center.x += moved.x - at[i * 4] - center.x;
          ball.center.z += moved.z - at[i * 4 + 2] - center.z;
        }
      }
      if (!frustum.intersectsSphere(ball)) return;
      // A drifting droid has nobody in front of it, so it keeps its detail further out.
      const distance = (ball.center.distanceTo(eye) * zoom * (i < escort ? 0.28 : floating ? 0.6 : 1)) / sharp;
      if (distance < detail[budget ? CARD - 1 : 2].within) close.push({ who: i, distance });
      else place(i, distance, budget ? CARD : 3);
    };
    for (let i = 0; i < near; i++) consider(i);
    // Nearest knots first, so the cards behind them are hidden before they are drawn.
    seen.length = 0;
    const heaved = uniforms.uLand.value ? (ground.liftedMost?.() ?? 0) : 0;
    balls.forEach((knot, k) => {
      ball.center.copy(knot.center);
      ball.radius = knot.radius + heaved;
      if (frustum.intersectsSphere(ball)) seen.push({ who: k, distance: knot.center.distanceTo(eye) });
    });
    ball.radius = 1.6;
    seen.sort((a, b) => a.distance - b.distance);
    for (const { who: k, distance } of seen) {
      const { from, to } = knots[k];
      const whole = ((distance - balls[k].radius) * zoom) / sharp > DETAIL[CARD - 1].within;
      for (let i = from; i < to; i++)
        if (whole) place(i, Infinity, CARD);
        else consider(i);
    }
    // The nearest get the detail, whatever order they were seated in.
    close.sort((a, b) => a.distance - b.distance);
    for (const { who, distance } of close) place(who, distance, 0);
    for (const list of [...tiers, grounded, holders]) {
      list.geometry.instanceCount = list.count;
      list.who.clearUpdateRanges();
      list.who.addUpdateRange(0, list.count);
      list.who.needsUpdate = true;
    }
  };

  // The office has the chair loaded already; the preview stage may still be fetching it.
  void preloadProps(['task-chair']);
  const bringChairs = () => {
    const geometry = chairFor();
    if (!geometry) return;
    chairs = listed(geometry, Math.ceil(ESCORT / 6));
    chairs.list.forEach((_, i) => void (chairs!.list[i] = i * 6 + 2));
    addMesh(chairs.geometry, paint, 0);
  };

  return {
    group,
    update(cue, gathering) {
      const {
        shape,
        hype,
        present,
        lights = 0,
        center,
        clear = 9,
        land = true,
        wave,
        crest,
        behold,
        lane,
        tube = 0,
        escort = ESCORT,
        sea: reach = SEA_REACH,
        lie = shape === 'lawn' ? 1 : 0,
        stroll,
        run,
        barefoot = 0,
        coarse = 0,
        front,
        kerb = 1e4,
        detail: reaches = 1,
      } = gathering;
      sharp = reaches;
      const tubular = shape === 'float' && tube > 0;
      const hilly = land && shape !== 'float';
      const friends = tubular ? Math.min(ESCORT, Math.floor(escort / 6) * 6) : 0;
      seats = tubular ? plan('tube', clear, 0, tube, friends) : plan(shape, clear, hilly && shape !== 'lawn' ? reach : 0);
      if (center) uniforms.uCenter.value.copy(center);
      else uniforms.uCenter.value.set(0, 0, 0);
      const level = `${hilly} ${ground.version()} ${uniforms.uCenter.value.toArray().map(Math.round)}`;
      if (shape !== 'float' && seats.level !== level) {
        seats.level = level;
        seats.settled = 0;
      }
      // All of them in one frame is a frame dropped, so whoever asks before anybody is there has it done a bit at a time.
      if (shape !== 'float' && seats.settled < seats.count) settleOn(seats, uniforms.uCenter.value, hilly, ground, present > 0 ? seats.count : Math.ceil(seats.count / 16));
      if (lane) uniforms.uLane.value.set(lane.to.x, lane.to.y, lane.to.z, lane.radius);
      else if (friends) uniforms.uLane.value.set(uniforms.uCenter.value.x, uniforms.uCenter.value.y, uniforms.uCenter.value.z - 1000, ESCORT_ROOM);
      else uniforms.uLane.value.set(0, 0, 0, 0);
      uniforms.uLaneLevel.value = ground.lawn || lane?.level ? 1 : 0;
      uniforms.uLaneWide.value = lane?.wide ?? uniforms.uLane.value.w;
      uniforms.uHeads.value = seats.count;
      uniforms.uEscort.value = friends;
      if (friends && !chairs) bringChairs();
      if (chairs) chairs.geometry.instanceCount = friends / 6;
      uniforms.uTube.value = tubular ? tube : 0;
      const calm = soft || cue.soft;
      const on = groove(cue.bar, kicks);
      const eight = ((((cue.bar - 1) % 8) + 8) % 8) / 8;
      uniforms.uSeats.value = seats.texture;
      uniforms.uBeat.value = cue.beat;
      uniforms.uTime.value = cue.time;
      uniforms.uGroove.value = on * (calm ? 0.35 : 1);
      uniforms.uHype.value = calm ? Math.min(0.4, hype) : hype;
      uniforms.uWave.value = calm ? 0 : (wave ?? Math.sin(Math.PI * eight) ** 2 * ramp(hype, 0.3, 0.7));
      uniforms.uCrest.value.set((crest?.at.x ?? 0) - uniforms.uCenter.value.x, (crest?.at.z ?? 0) - uniforms.uCenter.value.z, crest?.radius ?? 0, crest?.high ?? 0);
      uniforms.uBehold.value.set(behold?.at.x ?? 0, behold?.at.z ?? 0, behold?.amount ?? 0);
      // Left out, sound takes a moment to reach the back rows.
      uniforms.uSurge.value.set(gathering.surge?.delay ?? 0.007, gathering.surge?.lead ?? 0);
      uniforms.uSway.value = calm ? 0.5 : 1;
      uniforms.uLights.value = lights;
      uniforms.uFives.value = gathering.fives ?? 0;
      uniforms.uPresent.value = present;
      uniforms.uFloat.value = shape === 'float' ? 1 : 0;
      uniforms.uLand.value = hilly ? 1 : 0;
      uniforms.uPulse.value = cue.kick;
      uniforms.uLie.value = lie;
      uniforms.uDaylight.value = gathering.daylight ?? 0;
      uniforms.uStroll.value.set(stroll?.arrived ?? 1, stroll?.from ?? 0);
      uniforms.uRun.value = run?.amount ?? 0;
      uniforms.uHeading.value = run?.heading ?? 0;
      uniforms.uBare.value = barefoot;
      uniforms.uCoarse.value.set(coarse, front?.coarse ?? coarse);
      uniforms.uFront.value.set(front?.radius ?? 1e4, front?.width ?? 1, front?.glow ?? 0);
      uniforms.uKerb.value = kerb;
      uniforms.uGlow.value.set(gathering.glowColor ?? glow).multiplyScalar((gathering.glow ?? hype * 0.42) * (0.45 + 0.8 * cue.kick + 0.25 * cue.mid));
      regard(known, cue, gathering.owner, flat, calm, gathering);
      group.visible = present > 0;
      shadows.visible = shape !== 'float';
      lamps.visible = lights > 0.01;
    },
    dispose() {
      group.removeFromParent();
      for (const tier of tiers) tier.geometry.dispose();
      chairs?.geometry.dispose();
      for (const item of [grounded.geometry, holders.geometry, quad, paint, card, shade, lamp, faces, ground]) item.dispose();
      for (const { texture } of plans.values()) texture.dispose();
      plans.clear();
      group.clear();
    },
  };
}
