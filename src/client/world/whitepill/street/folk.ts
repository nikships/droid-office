import * as THREE from 'three';
import { WORKER_PIVOTS as P } from '../../character/worker-model';
import { droidLods } from '../../concert/crowd/droid';
import type { Owner } from '../../concert/owner';
import { AT } from '../clockout/times';
import type { Quarry } from '../monuments/materials';
import { ease, max, min, PI, sin } from '../monuments/motion';
import type { Cue } from '../score';
import { clamp01, seeded } from '../stage/kit';
import { keeper } from './dressing';
import { fromUnder, PANIC } from './panic';
import { FINAL_WHISTLE, goalFor, local, world, type Frame, type StopName } from './plan';
import { BALL, BUBBLE, TIERS, WAVE, type Street } from './shape';

/** Somebody with a seat of their own, for the whole match. */
export type Seated = { x: number; y: number; z: number; yaw: number; size: number; coat: readonly number[]; late: number };

const FOLK = 280;
/** Metres from the eye at which each plainer droid will do. */
const FAR = [4.5, 13, 34];
/** Metres from the owner within which somebody in a seat is a better droid than the rest of the stand, and how many can be. */
const CLOSE = 11;
const GUESTS = 160;
/** How far their arms are up: a wave runs round the ground until there is a goal. */
const roused = (z: number, beat: number, roar: number) => max(roar, 0.12 + 0.88 * max(0, sin(z * 0.095 - beat * PI * 0.5)) ** 3);
const f = (x: number) => x.toFixed(5);
const joint = ({ x, y, z }: THREE.Vector3) => `vec3(side * ${f(Math.abs(x))}, ${f(y)}, ${f(z)})`;

const POSE = /* glsl */ `
#ifndef PI
#define PI 3.14159265
#endif
attribute vec4 aPaint, aJoint, aSpot, aDo, aCoat;
uniform float uBeat, uRoar;
uniform vec3 uGuest;
varying vec3 vPaint;
varying float vGlow;
mat3 rx(float a) { float s = sin(a), c = cos(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }
mat3 ry(float a) { float s = sin(a), c = cos(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
mat3 rz(float a) { float s = sin(a), c = cos(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }
void turn(inout vec3 p, inout vec3 n, vec3 pivot, mat3 m) { p = m * (p - pivot) + pivot; n = m * n; }
void folk(inout vec3 p, inout vec3 n) {
  int bone = int(aJoint.x + 0.5);
  float side = p.x < 0.0 ? -1.0 : 1.0;
  float run = max(aDo.x, 0.0), arms = aDo.y, b = uBeat + aDo.z;
  // The same as roused().
  if (aDo.x < -0.5) arms *= max(uRoar, 0.12 + 0.88 * pow(max(0.0, sin(aSpot.z * 0.095 - uBeat * PI * 0.5)), 3.0));
  float swing = sin(b * 2.0 * PI) * run, cross_ = cos(b * 2.0 * PI) * run;
  float hop = abs(sin(b * PI)) * arms * (1.0 - run);
  if (bone >= 7 && bone <= 12) {
    if (bone >= 11) turn(p, n, ${joint(P.footR)}, rx((-0.12 + 0.25 * max(0.0, side * swing)) * run));
    if (bone >= 9) turn(p, n, ${joint(P.shinR)}, rx((0.35 + 0.95 * pow(max(0.0, -side * cross_), 1.2)) * run + 0.5 * hop));
    turn(p, n, ${joint(P.thighR)}, rx(side * 0.72 * swing - 0.22 * run - 0.25 * hop));
  } else {
    if (bone == 1) turn(p, n, ${joint(P.rotor).replace('side * ', '')}, rz(-uBeat));
    if (bone >= 3 && bone <= 6) {
      float flail = 0.22 * sin(b * 4.0 * PI + side) * arms;
      if (bone >= 5) turn(p, n, ${joint(P.forearmR)}, rx(mix(-0.2 - 1.25 * run, -0.35, arms)) * rz(-side * 0.2 * (1.0 - arms)));
      turn(p, n, ${joint(P.armR)}, rx(mix(-side * 0.75 * swing - 0.1, -2.75 + flail, arms)) * rz(side * mix(0.14, 0.34, arms) + flail));
    }
    if (bone == 2 || bone == 13) turn(p, n, ${joint(P.neck).replace(/side \* [\d.]+/, '0.0')}, rx(-0.08 * run - 0.2 * arms));
    turn(p, n, vec3(0.0, ${f(P.thighL.y)}, ${f(P.thighL.z)}), rx(0.17 * run) * ry(0.12 * swing));
  }
  p.y += 0.07 * abs(cross_) - 0.05 * run + 0.16 * hop;
  turn(p, n, vec3(0.0, 0.7, 0.0), rx(aCoat.w));
  mat3 facing = ry(aSpot.w);
  p = facing * p * aDo.w + aSpot.xyz;
  if (aDo.x < -0.5 && distance(aSpot.xz, uGuest.xy) < uGuest.z) p = vec3(0.0);
  n = facing * n;
}`;

type Seat = (side: number, a: number, b: number) => readonly [x: number, z: number, y?: number];
/** Where they gather for each monument, in its own metres: never between it and whoever it was put up for. */
const SEATS: Record<StopName, Seat> = {
  race: (side, a, b) => [side * (10.6 + 5 * a), 17 * b - 1],
  zero: (side, a, b) => (side > 0 ? [5.5 + 11 * a, 5 - 15 * b] : [-12.5 - 9 * a, 8 - 18 * b]),
  years: (side, a, b) => [side * (6.2 + 7 * a), 7 - 22 * b],
  paradise: (side, a, b) => [side * (9.6 + 11 * a), 3.2 + 10 * b],
  // The two front rows, from the owner's end, in the goal's own metres.
  cup: (side, a, b) => (a > 0.4 ? [side * (TIERS.from + 1.9), TIERS.near - 1 - 44 * b, TIERS.rise * 2] : [side * (TIERS.from + 0.65), TIERS.near - 1 - 44 * b, TIERS.rise]),
  // All round the loop, and never on the owner's side of it.
  dominoes: (side, a, b) => [1.5 + side * (18.5 + 6 * a) * sin(0.75 + 2.2 * b), -15 + (18.5 + 6 * a) * Math.cos(0.75 + 2.2 * b)],
  clock: (side, a, b) => [side * (1 + 11 * a), 26 * b - 46],
};
/** How far behind the clock's front they start, and over how many metres. */
const START = { back: -72, deep: 58 };
/** Where somebody running from the clock is `since` seconds after they set off: round it, then straight at the owner. */
const fleeing = (side: number, a: number, b: number, since: number, out: THREE.Vector3) => {
  const z = START.back + START.deep * b + PANIC * since;
  return out.set(side * (0.7 + 10 * a + 9 * (1 - ease(z, -29, 15))), 0, z);
};

/**
 * Everybody else in the street. They run on ahead to whatever is going up next, cheer it, and part round the owner.
 * One light droid at four levels of detail, posed on the graphics card.
 */
export function buildFolk(quarry: Quarry, colors: readonly string[]) {
  const group = new THREE.Group();
  const uniforms = { uBeat: { value: 0 }, uRoar: { value: 0 }, uGuest: { value: new THREE.Vector3() } };
  const seated: { seats: readonly Seated[]; mesh: THREE.Mesh }[] = [];
  const rig = (shader: THREE.WebGLProgramParametersWithUniforms) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${POSE}`)
      .replace('#include <beginnormal_vertex>', 'vec3 posed = position, objectNormal = normal;\nfolk(posed, objectNormal);')
      .replace(
        '#include <begin_vertex>',
        `vec3 transformed = posed;
        vec3 ink = aPaint.rgb / 255.0;
        ink *= ink;
        float kind = floor(aPaint.a + 0.5);
        vPaint = kind == 1.0 ? ink * aCoat.rgb : kind == 4.0 ? aCoat.rgb : ink;
        vGlow = kind > 1.5 ? 1.0 : 0.0;`,
      );
  };
  const material = quarry.keep(new THREE.MeshStandardMaterial({ roughness: 0.4, metalness: 0.08, envMap: quarry.sky, envMapIntensity: 0.55 }));
  material.onBeforeCompile = (shader) => {
    rig(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPaint;\nvarying float vGlow;')
      .replace('#include <color_fragment>', 'diffuseColor.rgb *= vPaint;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vPaint * vGlow * 0.8;');
  };
  material.customProgramCacheKey = () => 'whitepill-folk';
  const depth = quarry.keep(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }));
  depth.onBeforeCompile = (shader) => {
    rig(shader);
    // The depth shader has no normals of its own to pose.
    shader.vertexShader = shader.vertexShader.replace('vec3 transformed = posed;', 'vec3 transformed = position, unlit = vec3(0.0, 1.0, 0.0);\nfolk(transformed, unlit);');
  };
  depth.customProgramCacheKey = () => 'whitepill-folk-depth';
  const [whole, near, middle, far, speck] = droidLods();
  /** A crowd that keeps its seats, so nothing about it is sent again. */
  const audience = (seats: readonly Seated[]) => {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setIndex(speck.index);
    for (const [name, attribute] of Object.entries(speck.attributes)) geometry.setAttribute(name, attribute);
    const list = (name: string, of: (seat: Seated) => readonly number[]) => geometry.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(seats.flatMap(of)), 4));
    list('aSpot', ({ x, y, z, yaw }) => [x, y, z, yaw]);
    list('aDo', ({ late, size }) => [-1, 0.8 + 0.2 * late, late * 0.3, size]);
    list('aCoat', ({ coat }) => [coat[0], coat[1], coat[2], 0]);
    geometry.instanceCount = seats.length;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    seated.push({ seats, mesh });
    return mesh;
  };
  const crowds = [whole, near, middle, far].map((droid, level) => {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setIndex(droid.index);
    for (const [name, attribute] of Object.entries(droid.attributes)) geometry.setAttribute(name, attribute);
    const lists = ['aSpot', 'aDo', 'aCoat'].map((name) => {
      const list = new THREE.InstancedBufferAttribute(new Float32Array((FOLK + GUESTS) * 4), 4);
      list.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(name, list);
      return list;
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.customDepthMaterial = depth;
    mesh.frustumCulled = false;
    mesh.castShadow = level < 2;
    mesh.receiveShadow = level < 2;
    group.add(mesh);
    return { geometry, lists, count: 0 };
  });

  const random = seeded(2030);
  const coat = new THREE.Color();
  const folk = Array.from({ length: FOLK }, (_, i) => ({
    side: i % 2 ? 1 : -1,
    a: random() ** 1.3,
    b: random(),
    c: random(),
    size: 1.12 + 0.2 * random(),
    coat: coat.set(colors[i % colors.length]).toArray(),
  }));
  const spot = new THREE.Vector3();
  const from = new THREE.Vector3();
  const to = new THREE.Vector3();

  const add = (reach: number, { x, y, z }: THREE.Vector3, turn: number, run: number, arms: number, late: number, size: number, coat: readonly number[], tumble: number) => {
    const crowd = crowds[reach < FAR[0] ? 0 : reach < FAR[1] ? 1 : reach < FAR[2] ? 2 : 3];
    const slot = crowd.count++;
    const [spots, does, coats] = crowd.lists;
    spots.setXYZW(slot, x, y, z, turn);
    does.setXYZW(slot, run, arms, late, size);
    coats.setXYZW(slot, coat[0], coat[1], coat[2], tumble);
  };

  return {
    group,
    audience,
    /** `lift` is how high the ground has been thrown at x, z. */
    show({ time, beat }: Cue, owner: Owner, street: Street, lift: ((x: number, z: number) => number) | null) {
      group.visible = street.all.length > 0;
      if (!group.visible) return;
      uniforms.uBeat.value = beat;
      uniforms.uRoar.value = street.kick ? ease(time, street.kick.time + BALL.flight - 0.1, 0.3) : 0;
      const frames = street.all.map((site) => (site.name === 'cup' ? goalFor(site) : site));
      for (const crowd of crowds) crowd.count = 0;
      const { at, eye, ahead } = owner;
      const clock = street.find('clock');
      const blast = clock && time > AT.absolutely - 0.1 ? world(clock, new THREE.Vector3(BUBBLE.x, 0, BUBBLE.z)) : null;
      const away = street.string;
      const manned = street.fittings.stalls;
      const aside = fromUnder(street, time);
      for (const [i, one] of folk.entries()) {
        const { side, a, b, c } = one;
        let yaw = 0;
        let run = 0;
        let focus: Frame = street.all[0];
        let fear = 0;
        let high = 0;
        const stall = manned[i];
        const minds = stall && time > stall.since + 0.2 && time < stall.folds;
        for (const [n, site] of street.all.entries()) {
          if (site.name === 'clock' && n) {
            if (minds) keeper(stall, spot);
            const since = time - site.since - 0.3 * c;
            if (since <= 0) continue;
            // Until the wave reaches them.
            const caught = AT.absolutely - site.since - 0.3 * c;
            const reached = fleeing(side, a, b, caught, to).distanceTo(from.set(BUBBLE.x, 0, BUBBLE.z)) / WAVE;
            const most = caught + reached;
            fear = min(1, since * 4) * (1 - ease(since, most, 0.25));
            world(site, fleeing(side, a, b, min(since, most) - 0.15, from));
            world(site, fleeing(side, a, b, min(since, most), to));
            yaw = Math.atan2(to.x - from.x, to.z - from.z);
            run = fear;
            spot.lerp(to, ease(since, 0, 0.9));
            high *= 1 - ease(since, 0, 0.6);
            focus = site;
            continue;
          }
          const [x, z, y = 0] = SEATS[site.name](side, a, b);
          world(frames[n], to.set(x, 0, z));
          to.x = THREE.MathUtils.clamp(to.x, -46, 46);
          if (!n) spot.copy(to);
          else {
            const start = site.since + 0.1 + 0.7 * c;
            const took = min(3.6, from.copy(to).sub(spot).length() / (9 + 3 * a));
            const k = clamp01((time - start) / Math.max(0.3, took));
            if (k <= 0) continue;
            spot.lerp(to, k * k * (3 - 2 * k));
            high += (y - high) * ease(k, 0.8, 0.2);
            run = k < 1 ? min(1, 7 * k, 7 * (1 - k)) : 0;
            yaw = Math.atan2(from.x, from.z);
          }
          focus = site;
        }
        if (minds && !street.find('clock')) {
          keeper(stall, spot);
          run = 0;
          focus = { x: at.x, z: at.z, yaw: 0 };
        }
        if (away) {
          const k = max(0, time - away.time - 0.4 - 0.8 * c);
          if (k > 0) {
            to.set((spot.x - away.at.x) * 0.9 + away.at.x, 0, spot.z - 60);
            yaw = Math.atan2(to.x - spot.x, -60);
            run = min(1, k * 3);
            spot.z -= 9 * k * k * (k < 0.5 ? 1 : 0) + (k < 0.5 ? 0 : 9 * (k - 0.25));
          }
        }
        aside?.(spot, side, 2 * a);
        // Room for the owner, given by everybody a little.
        const [dx, dz] = [spot.x - at.x, spot.z - at.z];
        const d = max(0.01, Math.hypot(dx, dz));
        const room = Math.sqrt(d * d + (fear > 0.5 ? 1 : 2.6)) / d;
        if (at.y < 4) spot.set(at.x + dx * room, 0, at.z + dz * room);
        spot.y = 0;

        const [ex, ez] = [spot.x - eye.x, spot.z - eye.z];
        const reach = Math.hypot(ex, ez, eye.y);
        // Well past the edge of the widest window.
        if (ex * ahead.x + ez * ahead.z < (reach < 9 ? -5 : 0.3 * reach)) continue;
        let y = high + (lift ? lift(spot.x, spot.z) : 0);
        let tumble = 0;
        if (blast) {
          const since = time - AT.absolutely - Math.hypot(spot.x - blast.x, spot.z - blast.z) / WAVE;
          const air = 0.6 + 0.35 * c;
          if (since > 0 && since < air) {
            y += 9 * since * (air - since);
            tumble = a > 0.35 ? -2 * PI * (since / air) : -0.5 * sin((since / air) * PI);
          }
        }
        const facing = Math.atan2(focus.x - spot.x, focus.z - spot.z);
        const turn = facing + Math.atan2(sin(yaw - facing), Math.cos(yaw - facing)) * run;
        const joy = 0.25 + 0.75 * clamp01(sin(beat * PI * 0.125 + c * 6) * 2 + 0.6);
        const arms = max(fear, joy * (1 - run));
        add(reach, spot.setY(y), turn, run, arms, c * 0.35, one.size, one.coat, tumble);
      }
      const match = street.cup && time < FINAL_WHISTLE + 0.6 ? goalFor(street.cup) : null;
      const guest = uniforms.uGuest.value.set(0, 0, 0);
      if (match) {
        local(match, to.copy(eye));
        if (Math.abs(to.x) > TIERS.from - CLOSE) guest.set(to.x, to.z, CLOSE);
      }
      let left = guest.z ? GUESTS : 0;
      for (const { seats, mesh } of seated) {
        if (!left || seats[0].x * guest.x < 0) continue;
        mesh.updateWorldMatrix(true, false);
        for (const { x, y, z, yaw, size, late, coat } of seats) {
          const reach = Math.hypot(x - guest.x, z - guest.y);
          if (reach >= CLOSE || !left) continue;
          left--;
          // They budge up along their row for whoever climbs in.
          const by = z - guest.y;
          spot.set(x, y, guest.y + Math.sign(by || 1) * Math.sqrt(by * by + 1.7 * max(0, 1 - Math.abs(x - guest.x) / 2.2))).applyMatrix4(mesh.matrixWorld);
          add(reach, spot, yaw + match!.yaw, 0, (0.8 + 0.2 * late) * roused(z, beat, uniforms.uRoar.value), late * 0.3, size, coat, 0);
        }
      }
      for (const { geometry, lists, count } of crowds) {
        geometry.instanceCount = count;
        for (const list of lists) {
          list.clearUpdateRanges();
          list.addUpdateRange(0, count * 4);
          list.needsUpdate = count > 0;
        }
      }
    },
  };
}
