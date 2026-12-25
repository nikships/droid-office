import * as THREE from 'three';
import type { Owner } from '../../concert/owner';
import type { Colony } from '../colony';
import { envelope, ramp, type Cue } from '../score';
import { clamp01, mix, seeded } from '../stage/kit';
import { onCourse } from './current';
import { setSight, SIGHT_GLSL, sightUniforms, type Sight } from './sight';
import { F } from './when';

const TAU = Math.PI * 2;
/** Columns of warm air that go along with everybody, as the middle of each. */
export const COLUMNS: readonly (readonly [x: number, z: number])[] = [
  [-33, -24],
  [19, -27],
  [-14, 27],
  [16, 40],
];
/** How wide they are, where the cloud on top of each hangs, and how deep they reach where there is no land. */
const COLUMN = { radius: 7.5, top: 47, deep: -64 } as const;
/** Metres a second that they carry somebody up. */
const LIFTS = 27;
/** Seconds that everybody goes through a bank of cloud on: over the edge, and on the way up again. */
const BANKS = [F.dropped - 0.42, F.most - 0.5];
const BANK = { wide: 95, deep: 20 } as const;
/** How far over the land somebody has to be before the wheat minds them. */
const SKIMS = 10;

const FLECKS = 170;
const STRAWS = 1400;
const PUFFS = { cap: 11, bank: 34 } as const;

const airFade = (time: number) => ramp(time, F.start, F.start + 1.2) * (1 - ramp(time, F.im, F.smarter));
/** The clouds on top of them make way for the wings, and are gone by the time there are pills to be seen. */
const capped = (time: number) => airFade(time) * (1 - envelope(time, F.low - 0.5, F.low + 0.1, F.climb, F.climb + 0.7)) * (1 - ramp(time, F.outcome + 0.4, F.red - 0.2));
const fog = /* glsl */ `
uniform float uDensity;
uniform vec3 uAir;
vec3 aired(vec3 c, float far) { return mix(uAir, c, exp(-pow(far * uDensity, 2.0))); }`;

/** What there is to fly in: warm air that lifts, clouds to burst through, and the straw that comes up off the wheat. */
export function buildAir({ air, fog: haze, clouds }: Colony) {
  const random = seeded(1903);
  const dice = (count: number) => new THREE.InstancedBufferAttribute(Float32Array.from({ length: count * 4 }, random), 4);
  const card = new THREE.PlaneGeometry(1, 1);
  const cards = (count: number, attributes: Record<string, THREE.InstancedBufferAttribute>) => {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = card.index;
    geometry.setAttribute('position', card.attributes.position);
    for (const [name, attribute] of Object.entries(attributes)) geometry.setAttribute(name, attribute);
    geometry.instanceCount = count;
    return geometry;
  };
  const shared = { uTime: { value: 0 }, uKick: { value: 0 }, uHere: { value: 1 }, uCapped: { value: 1 }, uBase: { value: 0 }, uDensity: { value: 0 }, uAir: { value: new THREE.Color() } };
  const columns = COLUMNS.map(([x, z]) => `vec2(${x.toFixed(1)}, ${z.toFixed(1)})`).join(', ');

  const flecks = new THREE.Mesh(
    cards(FLECKS * COLUMNS.length, { aDice: dice(FLECKS * COLUMNS.length) }),
    new THREE.ShaderMaterial({
      uniforms: shared,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
uniform float uTime, uHere, uBase;
attribute vec4 aDice;
varying vec3 vTone;
varying vec2 vAt;
varying float vShow, vFar, vPetal;
void main() {
  vec2 columns[${COLUMNS.length}] = vec2[](${columns});
  int n = gl_InstanceID / ${FLECKS};
  float high = ${(COLUMN.top + 4).toFixed(1)} - uBase;
  float up = fract(aDice.x + uTime * (0.16 + 0.12 * aDice.w) * 110.0 / high);
  float y = uBase + up * high;
  bool petal = aDice.w > 0.7;
  vPetal = petal ? 1.0 : 0.0;
  float a = aDice.y * 6.2831853 + uTime * (1.5 + aDice.z) + y * 0.07 + float(n) * 2.0;
  float r = ${COLUMN.radius.toFixed(1)} * (0.35 + 0.65 * sqrt(aDice.z)) * mix(0.5, 1.15, smoothstep(0.0, 0.6, up));
  vec3 at = vec3(columns[n].x + cos(a) * r, y, columns[n].y + sin(a) * r);
  at.x += 2.2 * sin(y * 0.05 + uTime * 0.8 + float(n));
  vec3 way = normalize(vec3(-sin(a) * r * 1.9, 22.0, cos(a) * r * 1.9));
  vec3 eye = cameraPosition - at;
  vFar = length(eye);
  vec3 across = normalize(cross(way, eye));
  float wide = max(petal ? 0.42 : 0.1, vFar * (petal ? 0.0055 : 0.0026));
  float tall = petal ? wide * 1.2 : 2.4 + 3.4 * aDice.w;
  if (petal) {
    float t = uTime * (3.0 + 4.0 * aDice.y) + aDice.x * 40.0;
    way = normalize(way * cos(t) + across * sin(t));
    across = normalize(cross(way, vec3(sin(t * 0.7), 0.4, cos(t * 0.7))));
  }
  vTone = petal ? vec3(0.95, 0.07, 0.03) : mix(vec3(1.0, 0.66, 0.2), vec3(1.0, 0.94, 0.74), aDice.y);
  vShow = uHere * smoothstep(0.0, 0.08, up) * smoothstep(1.0, 0.9, up) * smoothstep(0.8, 3.0, vFar) * (petal ? 1.0 : 0.8);
  vAt = position.xy * 2.0;
  gl_Position = projectionMatrix * viewMatrix * vec4(at + across * position.x * wide + way * position.y * tall, 1.0);
}`,
      fragmentShader: /* glsl */ `
uniform float uKick;
varying vec3 vTone;
varying vec2 vAt;
varying float vShow, vFar, vPetal;
${fog}
void main() {
  float a = vShow * (vPetal > 0.5 ? smoothstep(1.0, 0.8, length(vAt * vec2(1.0 + 0.4 * vAt.y, 1.0))) : max(0.0, 1.0 - vAt.x * vAt.x) * max(0.0, 1.0 - pow(abs(vAt.y), 3.0)));
  if (a < 0.02) discard;
  gl_FragColor = vec4(aired(vTone * (1.1 + 0.5 * uKick), vFar), min(1.0, a * 1.4));
}`,
    }),
  );
  flecks.frustumCulled = false;
  flecks.renderOrder = 3;

  const tube = new THREE.InstancedBufferGeometry();
  const round = new THREE.CylinderGeometry(1, 1, 1, 40, 12, true);
  tube.index = round.index;
  tube.setAttribute('position', round.attributes.position);
  tube.setAttribute('uv', round.attributes.uv);
  tube.instanceCount = COLUMNS.length;
  const shafts = new THREE.Mesh(
    tube,
    new THREE.ShaderMaterial({
      uniforms: { ...shared, noise: { value: air.noiseMap.value } },
      transparent: true,
      depthWrite: false,
      // One side of it is enough, and this one is there for whoever is inside as well.
      side: THREE.BackSide,
      vertexShader: /* glsl */ `
uniform float uTime, uBase;
varying vec2 vUv;
varying float vRim, vFar;
void main() {
  vec2 columns[${COLUMNS.length}] = vec2[](${columns});
  int n = gl_InstanceID;
  float up = position.y + 0.5;
  float y = mix(uBase, ${COLUMN.top.toFixed(1)}, up);
  float r = ${COLUMN.radius.toFixed(1)} * mix(0.6, 1.25, smoothstep(0.0, 0.6, up));
  vec3 at = vec3(columns[n].x + position.x * r + 2.2 * sin(y * 0.05 + uTime * 0.8 + float(n)), y, columns[n].y + position.z * r);
  vec3 eye = cameraPosition - at;
  vFar = length(eye);
  // Thick to look along the side of, and nothing to look through the front of.
  vRim = 1.0 - abs(dot(normalize(vec3(position.x, 0.0, position.z)), normalize(vec3(eye.x, 0.001, eye.z))));
  vUv = vec2(uv.x + float(n) * 0.37, y * 0.012 - uTime * 0.42);
  gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0);
}`,
      fragmentShader: /* glsl */ `
uniform sampler2D noise;
uniform float uKick, uHere;
varying vec2 vUv;
varying float vRim, vFar;
${fog}
void main() {
  float n = texture2D(noise, vec2(vUv.x * 2.0 + vUv.y * 0.6, vUv.y)).r * 0.6 + texture2D(noise, vec2(vUv.x * 5.0 + vUv.y, vUv.y * 1.7)).g * 0.4;
  float a = smoothstep(0.36, 0.66, n) * (0.1 + 0.4 * vRim * vRim) * (1.0 - smoothstep(0.7, 1.0, vRim)) * uHere * smoothstep(2.0, 9.0, vFar);
  gl_FragColor = vec4(aired(vec3(1.0, 0.82, 0.5) * (1.05 + 0.4 * uKick), vFar), a);
}`,
    }),
  );
  shafts.frustumCulled = false;
  shafts.renderOrder = 2;

  // Banks first and then the caps, as offsets from the middle of whichever each belongs to.
  const [offsets, looks]: [number[], number[]] = [[], []];
  for (let bank = 0; bank < BANKS.length; bank++)
    for (let i = 0; i < PUFFS.bank; i++) {
      const [a, r] = [random() * TAU, 13 + (BANK.wide - 13) * Math.sqrt((i + random()) / PUFFS.bank)];
      offsets.push(Math.cos(a) * r, Math.sin(a) * r, (random() - 0.5) * BANK.deep, 26 + 26 * random());
      looks.push(bank, Math.floor(random() * 4), random() < 0.5 ? -1 : 1, random());
    }
  for (let n = 0; n < COLUMNS.length; n++)
    for (let i = 0; i < PUFFS.cap; i++) {
      const [a, r] = [(i / PUFFS.cap) * TAU * 2.4, i ? 3 + 7 * random() : 0];
      offsets.push(Math.cos(a) * r, (random() - 0.35) * 4.5, Math.sin(a) * r, i ? 8 + 8 * random() : 17);
      looks.push(BANKS.length + n, Math.floor(random() * 4), random() < 0.5 ? -1 : 1, random());
    }
  const homes = Array.from({ length: BANKS.length + COLUMNS.length }, () => new THREE.Vector4());
  const turns = BANKS.map(() => new THREE.Matrix3());
  const { keyColor, shadeColor, axisColor } = air;
  const seen = sightUniforms();
  const puffs = new THREE.Mesh(
    cards(offsets.length / 4, { aPuff: new THREE.InstancedBufferAttribute(new Float32Array(offsets), 4), aLook: new THREE.InstancedBufferAttribute(new Float32Array(looks), 4) }),
    new THREE.ShaderMaterial({
      uniforms: { ...shared, ...seen, keyColor, shadeColor, axisColor, cloudMap: { value: clouds }, uHomes: { value: homes }, uTurns: { value: turns } },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
uniform float uTime, uHere, uCapped;
uniform vec4 uHomes[${homes.length}];
uniform mat3 uTurns[${turns.length}];
${SIGHT_GLSL}
attribute vec4 aPuff, aLook;
varying vec2 vUv;
varying float vShow, vFar;
void main() {
  int home = int(aLook.x + 0.5);
  vec3 off = aPuff.xyz;
  float size = aPuff.w * (1.0 + 0.06 * sin(uTime * 1.3 + aLook.w * 20.0));
  float burst = uHomes[home].w;
  if (home < ${BANKS.length}) off = uTurns[home] * off;
  else {
    // Blown out of the way by whoever went through, and slowly together again.
    off += (normalize(off + vec3(0.01, 0.3, 0.0)) * 15.0 + vec3(0.0, 5.0, 0.0)) * burst;
    size *= 1.0 + 0.5 * burst;
  }
  vec3 at = outOfSight(uHomes[home].xyz + off, size * 0.7 + 9.0);
  vec3 look = at - cameraPosition;
  vFar = length(look);
  look /= vFar;
  vec3 side = normalize(cross(look, abs(look.y) > 0.98 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0)));
  vec3 p = at + (side * position.x * aLook.z * 1.6 + cross(side, look) * position.y) * size;
  vUv = vec2((position.x * 0.96 + 0.5 + aLook.y) * 0.25, position.y + 0.5);
  vShow = smoothstep(size * 0.12, size * 0.6, vFar) * (home < ${BANKS.length} ? uHere * burst * smoothstep(420.0, 260.0, vFar) : uCapped * (1.0 - 0.8 * burst));
  gl_Position = vShow < 0.01 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(p, 1.0);
}`,
      fragmentShader: /* glsl */ `
uniform sampler2D cloudMap;
uniform vec3 keyColor, shadeColor, axisColor;
varying vec2 vUv;
varying float vShow, vFar;
${fog}
void main() {
  vec4 t = texture2D(cloudMap, vUv);
  float a = t.a * vShow;
  if (a < 0.01) discard;
  vec3 c = vec3(1.0, 0.92, 0.83) * (shadeColor * 1.5 + axisColor * 0.6 + (keyColor * 0.72 + axisColor * 0.35) * t.r);
  gl_FragColor = vec4(aired(c, vFar), a * 0.94);
}`,
    }),
  );
  puffs.frustumCulled = false;
  puffs.renderOrder = 4;

  const skim = { uLow: { value: 0 }, uMuch: { value: 0 }, uFrom: { value: new THREE.Vector3() } };
  const straw = new THREE.Mesh(
    cards(STRAWS, { aDice: dice(STRAWS) }),
    new THREE.ShaderMaterial({
      uniforms: { ...shared, ...skim },
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
uniform float uTime, uLow, uMuch;
uniform vec3 uFrom;
attribute vec4 aDice;
varying vec3 vTone;
void main() {
  float lasts = 0.55 + 0.5 * aDice.w;
  float n = uTime / lasts + aDice.x;
  float age = fract(n) * lasts;
  vec4 d = fract(aDice * 7.13 + floor(n) * vec4(0.618, 0.414, 0.732, 0.236));
  // It comes up in two curls, off the bow of them.
  float side = d.x < 0.5 ? -1.0 : 1.0;
  float out1 = 1.2 + 5.0 * d.y;
  vec3 at = vec3(uFrom.x + side * (0.6 + 1.6 * d.z) + side * out1 * age * 2.4, uLow + 0.9 + (7.0 + 9.0 * d.w) * uMuch * age - 11.0 * age * age, uFrom.z - 17.0 + 13.0 * d.z + 34.0 * age);
  float a = d.w * 41.0, turn = age * (7.0 + 9.0 * d.z) + a;
  vec3 along = normalize(vec3(cos(a) * cos(turn), sin(turn), sin(a) * cos(turn) + 0.6));
  vec3 across = normalize(cross(along, vec3(sin(a), 0.3, cos(a))));
  float far = distance(at, cameraPosition);
  bool petal = d.y > 0.88;
  float size = max(1.0, far * 0.05) * smoothstep(0.8, 3.0, far) * smoothstep(lasts, lasts * 0.7, age);
  at += (across * position.x * (petal ? 0.14 : 0.045) + along * position.y * (petal ? 0.15 : 0.5)) * size;
  vTone = petal ? vec3(0.9, 0.08, 0.03) : mix(vec3(0.95, 0.6, 0.18), vec3(1.0, 0.88, 0.5), d.z) * (0.85 + 0.6 * pow(abs(across.y), 3.0));
  gl_Position = aDice.y > uMuch * 1.4 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(at, 1.0);
}`,
      fragmentShader: 'varying vec3 vTone; void main() { gl_FragColor = vec4(vTone, 1.0); }',
    }),
  );
  straw.frustumCulled = false;

  // The wheat lies down under them and springs up again behind, in rings that run outwards.
  const bowed = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      uniforms: { ...shared, ...skim },
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
uniform float uLow;
uniform vec3 uFrom;
varying vec2 vAt;
void main() {
  vAt = position.xz;
  gl_Position = projectionMatrix * viewMatrix * vec4(uFrom.x + position.x * 15.0, uLow + 1.25, uFrom.z - 4.0 + position.z * 30.0, 1.0);
}`,
      fragmentShader: /* glsl */ `
uniform float uTime, uMuch;
varying vec2 vAt;
void main() {
  vec2 p = vAt * vec2(1.0, mix(1.7, 0.75, smoothstep(-0.2, 0.2, vAt.y)));
  float r = length(p);
  float edge = smoothstep(1.0, 0.45, r);
  float waves = sin(r * 26.0 - uTime * 30.0 + 2.5 * sin(p.x * 9.0));
  float trough = smoothstep(0.34, 0.0, abs(p.x) - 0.05 * p.y) * smoothstep(-0.5, 0.1, vAt.y);
  vec3 c = mix(vec3(0.36, 0.15, 0.03), vec3(1.0, 0.8, 0.42), clamp(0.5 + 0.5 * waves - 0.6 * trough, 0.0, 1.0));
  gl_FragColor = vec4(c, edge * uMuch * (0.22 + 0.22 * abs(waves) + 0.3 * trough));
}`,
    }),
  );
  bowed.frustumCulled = false;
  bowed.renderOrder = 1;

  const from = new THREE.Vector3();
  const along = new THREE.Vector3();
  const seat = new THREE.Matrix4();
  const turn = new THREE.Quaternion();
  const Z = new THREE.Vector3(0, 0, 1);
  const sway = (y: number, time: number, n: number) => 2.2 * Math.sin(y * 0.05 + time * 0.8 + n);

  /** The column a point is in and how deep in it, 0 to 1. */
  function within(time: number, { x, y, z }: THREE.Vector3): { n: number; k: number } | null {
    for (const [n, [cx, cz]] of COLUMNS.entries()) {
      const off = Math.hypot(x - cx - sway(y, time, n), z - cz) / COLUMN.radius;
      if (off < 1.35 && y < COLUMN.top + 9) return { n, k: airFade(time) * clamp01((1.35 - off) / 0.5) * clamp01((COLUMN.top + 9 - y) / 7) };
    }
    return null;
  }
  /** How much of the wheat somebody has up in the air, 0 to 1. `land` is the height of it under them. */
  const skims = ({ y }: THREE.Vector3, land: number) => clamp01(1 - (y - land - 1.6) / SKIMS) ** 1.5;

  return {
    group: new THREE.Group().add(bowed, straw, shafts, flecks, puffs),
    update({ time, kick }: Cue, { at, deeds }: Owner, low: number, land: number, sight: Sight) {
      const here = airFade(time);
      setSight(seen, sight);
      shared.uTime.value = time;
      shared.uKick.value = kick;
      shared.uHere.value = here;
      shared.uCapped.value = capped(time);
      shared.uBase.value = Math.max(COLUMN.deep, low);
      shared.uDensity.value = haze.density;
      shared.uAir.value.copy(haze.color);
      flecks.visible = shafts.visible = here > 0.01;
      for (const [i, when] of BANKS.entries()) {
        onCourse(when + 0.05, time, along);
        onCourse(when, time, from);
        along.sub(from).normalize();
        turns[i].setFromMatrix4(seat.makeRotationFromQuaternion(turn.setFromUnitVectors(Z, along)));
        // The second is not to be seen from under the wings, before they climb.
        homes[i].set(from.x, from.y, from.z, i ? ramp(time, F.climb - 0.2, F.climb + 0.5) : 1);
      }
      for (const [n, [x, z]] of COLUMNS.entries()) {
        const last = deeds.log.findLast(({ kind, what }) => kind === 'cloud' && what === String(n));
        const age = last ? time - last.time : 99;
        homes[BANKS.length + n].set(x + sway(COLUMN.top, time, n), COLUMN.top + 1.2 * Math.sin(time * 0.9 + n), z, (1 - Math.exp(-7 * Math.max(0, age))) * (1 - ramp(age, 1.2, 4)));
      }
      const much = skims(at, land);
      straw.visible = bowed.visible = much > 0.02;
      skim.uMuch.value = much;
      skim.uLow.value = land;
      skim.uFrom.value.copy(at);
    },
    skims,
    /** Adds what warm air does to somebody in it: up, round, and in towards the middle of it. */
    lift(time: number, at: THREE.Vector3, drift: THREE.Vector3) {
      const column = within(time, at);
      if (!column) return;
      const { n, k } = column;
      const [dx, dz] = [at.x - COLUMNS[n][0] - sway(at.y, time, n), at.z - COLUMNS[n][1]];
      drift.x += k * (-1.1 * dx - 1.5 * dz);
      drift.z += k * (-1.1 * dz + 1.5 * dx);
      drift.y += LIFTS * k;
    },
    within,
    /** The cloud somebody is in the middle of right now, by its column, or null. */
    clouded(time: number, { x, y, z }: THREE.Vector3): number | null {
      if (capped(time) < 0.5) return null;
      const n = COLUMNS.findIndex(([cx, cz], i) => Math.hypot(x - cx - sway(COLUMN.top, time, i), (y - COLUMN.top) * 1.3, z - cz) < 8);
      return n < 0 ? null : n;
    },
    /** 1 for the moment everybody is in the thick of a bank of it. */
    inBank: (time: number) => Math.max(...BANKS.map((when) => envelope(time, when - 0.2, when - 0.04, when + 0.04, when + 0.3))),
    banks: BANKS,
  };
}
export type Air = ReturnType<typeof buildAir>;

/** Somebody who rides a column up for the fun of it, out through the cloud and away, over and over. */
export function riderAt(rider: number, time: number, low: number, out: THREE.Vector3): { k: number; turn: number } {
  const n = rider % COLUMNS.length;
  const lap = time / 3.4 + rider * 0.29;
  const k = lap - Math.floor(lap);
  const base = Math.max(COLUMN.deep * 0.6, low + 2);
  const y = mix(base, COLUMN.top + 17, 1 - (1 - k) ** 1.25);
  const a = k * 11 + rider * 1.7;
  const over = ramp(k, 0.78, 1);
  const r = 3.2 + 1.2 * Math.sin(rider) + 20 * over * over;
  out.set(COLUMNS[n][0] + 2.2 * Math.sin(y * 0.05 + time * 0.8 + n) + Math.cos(a) * r, y - 12 * over * over, COLUMNS[n][1] + Math.sin(a) * r);
  return { k: ramp(k, 0, 0.08) * (1 - ramp(k, 0.92, 1)) * airFade(time), turn: -a };
}
