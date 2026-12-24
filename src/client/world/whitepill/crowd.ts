import * as THREE from 'three';
import { preloadProps } from '../props';
import { PALETTE } from './act';
import { cardMaterial } from './crowd/card';
import { chairFor, droidLods } from './crowd/droid';
import { landAt, uneven } from './crowd/land';
import { POSE_GLSL, ROW } from './crowd/pose';
import { sea, seat, seeded, type Knot, type Shape } from './crowd/seating';
import { KICKS, ramp, type Cue } from './score';

export type Gathering = {
  /** 'ring' surrounds the stage, 'field' faces it from +z, 'float' drifts weightless around it. */
  shape: 'ring' | 'field' | 'float';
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
  /** Follow the colony's hills. True unless said otherwise; false is a flat floor. */
  land?: boolean;
  /** Light thrown on them from the stage, 0 to 1. Follows `hype` by default. */
  glow?: number;
  glowColor?: THREE.ColorRepresentation;
  /** Nobody comes within `radius` metres of the line from the camera to `to`. `wide` is the radius at the far end, the same unless given. */
  lane?: { to: THREE.Vector3; radius: number; wide?: number };
  /** 'float' only: a tube this many metres long down z instead of a ball, repeating for as far as the camera flies. */
  tube?: number;
  /** With `tube`: how many of them drift close in along the flight, hugging, waving, tumbling, upside down in chairs. 120 unless given. */
  escort?: number;
  /** 'ring' and 'field' on land: how far from the centre the audience goes on past the near rows, thinning out. 270 m unless given, 0 for none. */
  sea?: number;
};

export type Crowd = {
  group: THREE.Group;
  update(cue: Cue, gathering: Gathering): void;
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
  { within: 3.4, most: 6 },
  { within: 9, most: 32 },
  { within: 15, most: 90 },
  { within: 40, most: 400 },
  { within: 54, most: 900 },
  { within: Infinity, most: ALL },
];
const CARD = DETAIL.length - 1;
const WARM = [PALETTE.orange, PALETTE.poppy, PALETTE.gold, PALETTE.wheat, PALETTE.cream, PALETTE.white, '#d9622b', '#f08a4b', '#c4141c', PALETTE.mint, PALETTE.sky, '#f7b2a0'];

/** How firmly the drums are in, easing over the beat around each entry and exit. */
function groove(bar: number): number {
  let on = 0;
  for (const [from, to] of KICKS) on = Math.max(on, ramp(bar, from - 0.15, from + 0.1) * (1 - ramp(bar, to - 0.05, to + 0.2)));
  return on;
}

function people(workers: readonly { color: string }[]): THREE.DataTexture {
  const random = seeded(2026);
  const rows = Math.ceil(ALL / ROW) * 2;
  const data = new Float32Array(ROW * rows * 4);
  const color = new THREE.Color();
  const own = workers.length ? workers.map((w) => w.color) : WARM;
  const hsl = { h: 0, s: 0, l: 0 };
  for (let i = 0; i < ALL; i++) {
    const front = i < FRONT;
    const mine = front || random() < 0.12;
    color.set(mine ? own[front ? i % own.length : Math.floor(random() * own.length)] : WARM[Math.floor(random() ** 1.6 * WARM.length)]);
    if (i >= own.length) {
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

type Seats = { at: Float32Array; count: number; texture: THREE.DataTexture; stand: Float32Array; knots: Knot[]; balls: THREE.Sphere[]; level: string };
function seating(shape: Shape, clear: number, tube: number, escort: number, reach: number): Seats {
  const near = seat(shape, HEADCOUNT, clear, escort);
  const far = reach > 0 && (shape === 'ring' || shape === 'field') ? sea(shape, SEA, near, clear, reach, HEADCOUNT) : { seats: new Float32Array(0), knots: [] };
  const at = new Float32Array(near.length + far.seats.length);
  at.set(near);
  at.set(far.seats, near.length);
  if (shape === 'tube') for (let i = 2; i < at.length; i += 4) at[i] *= tube;
  const data = new Float32Array(ROW * Math.ceil(at.length / 4 / ROW) * 4);
  data.set(at);
  const texture = new THREE.DataTexture(data, ROW, data.length / ROW / 4, THREE.RGBAFormat, THREE.FloatType);
  texture.needsUpdate = true;
  return { at, count: at.length / 4, texture, stand: new Float32Array((at.length / 4) * 3), knots: far.knots, balls: far.knots.map(() => new THREE.Sphere()), level: '' };
}

/** Works out where everyone on the ground stands, once for each centre. */
function settleOn({ at, count, texture, stand, knots, balls }: Seats, center: THREE.Vector3, hilly: boolean) {
  const data = texture.image.data as Float32Array;
  for (let i = 0; i < count; i++) {
    const x = at[i * 4] + center.x;
    const y = at[i * 4 + 1] + center.y;
    const z = at[i * 4 + 2] + center.z;
    data[i * 4 + 1] = at[i * 4 + 1] + (hilly ? uneven(x, z) : 0);
    stand.set(hilly ? landAt(x, y + 0.8, z) : [x, y + 0.8, z], i * 3);
  }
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

export function buildCrowd(workers: readonly { name: string; color: string }[], soft: boolean): Crowd {
  const group = new THREE.Group();
  const faces = people(workers);
  const plans = new Map<string, Seats>();
  const plan = (shape: Shape, clear: number, reach = 0, tube = 0, escort = 0) => {
    const key = `${shape} ${clear.toFixed(1)} ${reach} ${tube} ${escort}`;
    let found = plans.get(key);
    if (!found) plans.set(key, (found = seating(shape, clear, tube, escort, reach)));
    return found;
  };
  let seats = plan('ring', 9);
  const uniforms = {
    uPeople: { value: faces },
    uSeats: { value: seats.texture },
    uBeat: { value: 0 },
    uTime: { value: 0 },
    uGroove: { value: 0 },
    uHype: { value: 0 },
    uWave: { value: 0 },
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
    uTube: { value: 0 },
    uHeads: { value: HEADCOUNT },
    uEscort: { value: 0 },
    uGlow: { value: new THREE.Color() },
    uPulse: { value: 0 },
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
${POSE_GLSL}`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        /* glsl */ `vec3 objectNormal = normal;
vec3 posed = pose(position, objectNormal, aJoint.x, int(aWho + 0.5));
vec3 own = aPaint.rgb / 255.0; own *= own;
int kind = int(aPaint.a + 0.5);
vPaint = kind == 1 || kind == 4 ? gColor * own : own;
vEmit = kind == 2 ? vec3(1.0, 0.3, 0.05) * (0.7 + 1.3 * uPulse) : kind == 3 ? vec3(0.62, 0.85, 1.0) * 0.95 : kind == 4 ? gColor * (0.6 + 2.6 * uPulse) : vec3(0.0);
// The lamp in a raised hand warms its owner's face.
vEmit += vPaint * vec3(1.0, 0.74, 0.42) * gHold * 0.24 * smoothstep(0.6, 1.3, position.y);
vDeep = mix(1.0, smoothstep(-0.1, 1.05, position.y), 0.72 * (1.0 - uFloat));
vStage = normalize((viewMatrix * modelMatrix * vec4(uCenter + vec3(0.0, 6.0, 0.0), 1.0)).xyz - (modelViewMatrix * vec4(posed, 1.0)).xyz);`,
      )
      .replace('#include <begin_vertex>', 'vec3 transformed = posed;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nif (gShow < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPaint, vEmit, vStage;\nvarying float vDeep;\nuniform vec3 uGlow;')
      .replace('#include <color_fragment>', 'diffuseColor.rgb = vPaint * vDeep;')
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `vec3 eyeward = normalize(vViewPosition);
float edge = pow(1.0 - clamp(dot(normal, eyeward), 0.0, 1.0), 2.2);
float lit = max(0.0, dot(normal, normalize(vStage)));
totalEmissiveRadiance += vEmit + uGlow * vDeep * (vPaint * lit * 0.8 + edge * (0.15 + lit) * 0.55);`,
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
    const tier = listed(geometry, DETAIL[i].most);
    addMesh(tier.geometry, paint, 0);
    return tier;
  });

  const quad = new THREE.PlaneGeometry(1, 1);
  const far = listed(quad, ALL);
  const card = cardMaterial(uniforms);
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
    vertexShader: /* glsl */ `${POSE_GLSL}
varying vec2 vAt; varying float vDark;
void main() {
  vec3 n = vec3(0.0, 1.0, 0.0);
  pose(vec3(0.0), n, 0.0, int(aWho + 0.5));
  vAt = position.xy * 2.0;
  vDark = 0.62 * gHere * gHere / (1.0 + gAir * 2.5);
  vec3 p = onLand(gFeet + vec3(position.x, 0.0, -position.y) * 1.15 + vec3(0.0, 0.03, 0.0));
  gl_Position = gShow * (1.0 - uFloat) < 0.5 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`,
    fragmentShader: /* glsl */ `varying vec2 vAt; varying float vDark;
void main() { float d = 1.0 - dot(vAt, vAt); if (d <= 0.0) discard; gl_FragColor = vec4(0.075, 0.03, 0.06, d * d * vDark); }`,
  });
  const shadows = addMesh(grounded.geometry, shade, 1);

  // A white pill held up like a lighter: a capsule and its halo on one card.
  const lamp = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `${POSE_GLSL}
uniform float uPulse;
varying vec2 vAt; varying vec3 vTint; varying float vFar;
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
  vTint = gDice.y < 0.14 ? vec3(1.0, 0.36, 0.2) : gDice.y > 0.88 ? vec3(0.45, 0.85, 1.0) : mix(vec3(1.0, 0.62, 0.26), vec3(1.0, 0.88, 0.68), gDice.z);
  vTint *= (1.0 + 2.2 * smoothstep(45.0, 130.0, far)) * (0.75 + 0.35 * sin(uTime * (2.0 + 3.0 * gDice.x) + gDice.y * 50.0) * gDice.z) * (1.0 + 0.6 * uPulse);
  gl_Position = gShow * gHold < 0.05 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * view;
}`,
    fragmentShader: /* glsl */ `varying vec2 vAt; varying vec3 vTint; varying float vFar;
void main() {
  float halo = max(0.0, 1.0 - length(vAt));
  vec2 q = vAt; q.y -= clamp(q.y, -0.09, 0.09);
  float core = 1.0 - smoothstep(0.05, 0.1, length(q));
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
  const close: { who: number; distance: number }[] = [];
  const seen: { who: number; distance: number }[] = [];
  const count = (list: ReturnType<typeof listed>, who: number) => void (list.count < list.list.length && (list.list[list.count++] = who));
  const place = (who: number, distance: number, from: number) => {
    let level = from;
    while (level < CARD && (distance > DETAIL[level].within || tiers[level].count >= DETAIL[level].most)) level++;
    count(tiers[level], who);
    if (level < CARD) count(grounded, who);
    if (holds[who]) count(holders, who);
  };
  const line = new THREE.Vector3();
  usher.usher = (camera) => {
    matrix.copy(group.matrixWorld).invert();
    eye.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(matrix);
    frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(group.matrixWorld));
    const zoom = camera instanceof THREE.PerspectiveCamera ? Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / 0.364 : 1;
    const time = uniforms.uTime.value;
    const center = uniforms.uCenter.value;
    const floating = uniforms.uFloat.value > 0;
    const { at, stand, knots, balls } = seats;
    const tube = uniforms.uTube.value;
    const escort = uniforms.uEscort.value;
    const lane = uniforms.uLane.value;
    line.set(lane.x, lane.y, lane.z).sub(eye);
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
      } else ball.center.fromArray(stand, i * 3);
      if (lane.w > 0) {
        const along = off.subVectors(ball.center, eye).dot(line);
        const wide = uniforms.uLaneWide.value;
        if (along > -20 && along < reach * 1.2) {
          const d = off.addScaledVector(line, -along).length();
          const r = lane.w + (wide - lane.w) * THREE.MathUtils.clamp(along / reach, 0, 1);
          if (d > 0) ball.center.addScaledVector(off, (Math.hypot(d, r) - d) / d);
        }
      }
      if (!frustum.intersectsSphere(ball)) return;
      // A drifting droid has nobody in front of it, so it keeps its detail further out.
      const distance = ball.center.distanceTo(eye) * zoom * (i < escort ? 0.28 : floating ? 0.6 : 1);
      if (distance < DETAIL[2].within) close.push({ who: i, distance });
      else place(i, distance, 3);
    };
    for (let i = 0; i < HEADCOUNT; i++) consider(i);
    // Nearest knots first, so the cards behind them are hidden before they are drawn.
    seen.length = 0;
    balls.forEach((knot, k) => void (frustum.intersectsSphere(knot) && seen.push({ who: k, distance: knot.center.distanceTo(eye) })));
    seen.sort((a, b) => a.distance - b.distance);
    for (const { who: k, distance } of seen) {
      const { from, to } = knots[k];
      const whole = (distance - balls[k].radius) * zoom > DETAIL[CARD - 1].within;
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
      const { shape, hype, present, lights = 0, center, clear = 9, land = true, wave, lane, tube = 0, escort = ESCORT, sea: reach = SEA_REACH } = gathering;
      const tubular = shape === 'float' && tube > 0;
      const hilly = land && shape !== 'float';
      const friends = tubular ? Math.min(ESCORT, Math.floor(escort / 6) * 6) : 0;
      seats = tubular ? plan('tube', clear, 0, tube, friends) : plan(shape, clear, hilly ? reach : 0);
      if (center) uniforms.uCenter.value.copy(center);
      else uniforms.uCenter.value.set(0, 0, 0);
      const level = `${hilly} ${uniforms.uCenter.value.toArray().map(Math.round)}`;
      if (shape !== 'float' && seats.level !== level) {
        settleOn(seats, uniforms.uCenter.value, hilly);
        seats.level = level;
      }
      if (lane) uniforms.uLane.value.set(lane.to.x, lane.to.y, lane.to.z, lane.radius);
      else if (friends) uniforms.uLane.value.set(uniforms.uCenter.value.x, uniforms.uCenter.value.y, uniforms.uCenter.value.z - 1000, ESCORT_ROOM);
      else uniforms.uLane.value.set(0, 0, 0, 0);
      uniforms.uLaneWide.value = lane?.wide ?? uniforms.uLane.value.w;
      uniforms.uHeads.value = seats.count;
      uniforms.uEscort.value = friends;
      if (friends && !chairs) bringChairs();
      if (chairs) chairs.geometry.instanceCount = friends / 6;
      uniforms.uTube.value = tubular ? tube : 0;
      const calm = soft || cue.soft;
      const on = groove(cue.bar);
      const eight = ((((cue.bar - 1) % 8) + 8) % 8) / 8;
      uniforms.uSeats.value = seats.texture;
      uniforms.uBeat.value = cue.beat;
      uniforms.uTime.value = cue.time;
      uniforms.uGroove.value = on * (calm ? 0.35 : 1);
      uniforms.uHype.value = calm ? Math.min(0.4, hype) : hype;
      uniforms.uWave.value = calm ? 0 : (wave ?? Math.sin(Math.PI * eight) ** 2 * ramp(hype, 0.3, 0.7));
      uniforms.uSway.value = calm ? 0.5 : 1;
      uniforms.uLights.value = lights;
      uniforms.uPresent.value = present;
      uniforms.uFloat.value = shape === 'float' ? 1 : 0;
      uniforms.uLand.value = hilly ? 1 : 0;
      uniforms.uPulse.value = cue.kick;
      uniforms.uGlow.value.set(gathering.glowColor ?? PALETTE.gold).multiplyScalar((gathering.glow ?? hype * 0.42) * (0.45 + 0.8 * cue.kick + 0.25 * cue.mid));
      group.visible = present > 0;
      shadows.visible = shape !== 'float';
      lamps.visible = lights > 0.01;
    },
    dispose() {
      group.removeFromParent();
      for (const tier of tiers) tier.geometry.dispose();
      chairs?.geometry.dispose();
      for (const item of [grounded.geometry, holders.geometry, quad, paint, card, shade, lamp, faces]) item.dispose();
      for (const { texture } of plans.values()) texture.dispose();
      plans.clear();
      group.clear();
    },
  };
}
