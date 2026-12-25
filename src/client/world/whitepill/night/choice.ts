import * as THREE from 'three';
import type { Handle } from '../../concert/act';
import { flare } from '../../concert/office/light';
import { footprint, lately, type Owner, since, wrap } from '../../concert/owner';
import { envelope, ramp, sung } from '../score';
import { clamp01, mix, seeded } from '../stage/kit';
import { T } from './shot';

const LINE = 'Red pill';
/** When each of them is there, which is as it is sung. */
export const OFFERED = [sung(LINE, 'Red', 1), sung(LINE, 'blue', 1)] as const;
/** They leave the hands, and they meet. */
const GO = T.im - 0.12;
export const CLACK = T.white;
/** The one to the left hand, and the one to the right. */
const SIDES = [-1, 1] as const;
const COLORS = ['#ff1c12', '#1a5cff'] as const;

/** Half the straight part of a pill, with its ends one round. */
const STRAIGHT = 1.45;
/** In the owner's hands: metres aside, up, ahead, and round. Then what they make together, over where the crowd writes its name. */
const NEAR = { aside: 0.44, up: 0.03, ahead: 0.78, round: 0.178 } as const;
/** Where a palm is on one of them, from its middle: in towards the other, and down. */
const PALM = { inward: 0.05, down: 0.15 } as const;
const FAR = { up: 1.7, ahead: 9.2, round: 1.8 } as const;
const COMES = 0.42;
const GRAINS = 900;
const NEVER = 1e4;

const UP = new THREE.Vector3(0, 1, 0);
const right = new THREE.Vector3();
const ahead = new THREE.Vector3();
const lifted = new THREE.Vector3();
const axis = new THREE.Vector3();
const spun = new THREE.Quaternion();
const swing = new THREE.Quaternion();
const middle = new THREE.Vector3();
const print = footprint();

/** How far each of them has come up to a hand. */
const coming = (time: number, i: number) => clamp01((time - Math.max(T.kick + 0.02, OFFERED[i] - COMES + 0.1)) / COMES);
/** On to one, a little past it and back. */
const past = (x: number) => 1 + 2.2 * (x - 1) ** 3 + 1.2 * (x - 1) ** 2;

/** A pill with light and grains in it. It is only drawn on its own side of a plane, so that two of them can become one. */
function gel(color: string) {
  const uniforms = {
    color: { value: new THREE.Color(color) },
    /** How far from its waist the colour has run out of it. */
    white: { value: 0 },
    glow: { value: 1 },
    time: { value: 0 },
    /** The plane, and which way from it there is something to see. */
    cut: { value: new THREE.Vector4(0, 0, 0, 1) },
    open: { value: 0 },
  };
  const mesh = new THREE.Mesh(
    new THREE.CapsuleGeometry(1, STRAIGHT * 2, 20, 56),
    new THREE.ShaderMaterial({
      uniforms,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        varying vec3 vN, vV, vP, vW, vL;
        void main() {
          vP = position;
          vec4 world = modelMatrix * vec4(position, 1.0);
          vW = world.xyz;
          vV = cameraPosition - vW;
          vN = mat3(modelMatrix) * normal;
          vL = -vV * mat3(modelMatrix) / dot(modelMatrix[0].xyz, modelMatrix[0].xyz);
          gl_Position = projectionMatrix * viewMatrix * world;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 color; uniform float white, glow, time, open; uniform vec4 cut;
        varying vec3 vN, vV, vP, vW, vL;
        vec4 dice(vec3 c) {
          return fract(sin(vec4(dot(c, vec3(127.1, 311.7, 74.7)), dot(c, vec3(269.5, 183.3, 246.1)), dot(c, vec3(113.5, 271.9, 124.6)), dot(c, vec3(63.7, 97.3, 189.1)))) * 43758.5453);
        }
        // The grains nearest to a point inside.
        float grain(vec3 p) {
          p *= 4.6;
          vec4 d = dice(floor(p));
          return smoothstep(0.24, 0.12, length(fract(p) - 0.3 - 0.4 * d.xyz)) * step(0.45, d.w) * (0.7 + 0.3 * sin(time * 9.0 + d.x * 40.0));
        }
        void main() {
          float side = dot(vW, cut.xyz) - cut.w;
          if (side < 0.0) discard;
          vec3 v = normalize(vV);
          float gone = smoothstep(0.02, -0.02, abs(vP.y) - white * ${(STRAIGHT + 1.1).toFixed(2)});
          vec3 tone = mix(color, vec3(1.0, 0.95, 0.87), gone);
          vec3 c;
          if (!gl_FrontFacing) c = mix(tone * 0.5, vec3(1.6, 1.35, 1.0), open);
          else {
            vec3 n = normalize(vN);
            float facing = max(dot(n, v), 0.0), rim = pow(1.0 - facing, 2.5);
            // Lit from inside: brightest where there is most of it to look through.
            c = tone * mix(0.16 + 0.95 * facing * facing, 0.34 + 0.2 * facing + 0.3 * max(n.y + 0.3, 0.0), gone) + mix(tone, vec3(1.0), 0.35) * 0.55 * rim;
            vec3 into = normalize(vL);
            float inside = grain(vP + into * 0.35 + vec3(0.0, time * 0.25, 0.0)) + 0.7 * grain(vP + into * 0.85 - vec3(0.0, time * 0.15, 0.0)) + 0.45 * grain(vP + into * 1.35);
            c += mix(tone * 1.4 + 0.25, vec3(0.4, 0.33, 0.2), gone) * inside * smoothstep(0.15, 0.6, facing);
            // The lip where one half goes over the other, and two long lights somewhere above.
            c *= 1.0 - 0.55 * smoothstep(0.035, 0.0, abs(vP.y - 0.05));
            c += tone * 1.3 * smoothstep(0.03, 0.0, abs(vP.y));
            vec3 r = reflect(-v, n);
            c += (smoothstep(0.70, 0.73, r.y) * smoothstep(0.86, 0.83, r.y) * 0.75 + smoothstep(0.93, 0.95, r.y) * 0.35) * vec3(1.0, 0.97, 0.93);
            c = mix(c, vec3(1.2, 0.78, 0.36), gone * smoothstep(0.03, 0.02, abs(vP.y)));
            // Where the colour has just left.
            c += vec3(1.8, 1.5, 1.1) * exp(-abs(abs(vP.y) - white * ${(STRAIGHT + 1.1).toFixed(2)}) * 9.0) * step(0.001, white) * step(white, 0.999);
          }
          gl_FragColor = vec4(c * glow, 1.0);
        }`,
    }),
  );
  mesh.frustumCulled = false;
  return { mesh, uniforms };
}

/** What is in them: it flies as they meet, and pours out as the one they made comes open. */
function grains() {
  const random = seeded(1999);
  const way = new Float32Array(GRAINS * 3);
  const dice = new Float32Array(GRAINS * 4);
  for (let i = 0; i < GRAINS; i++) {
    const a = random() * Math.PI * 2;
    const y = random() * 2 - 1;
    const r = Math.sqrt(1 - y * y);
    way.set([Math.cos(a) * r, y, Math.sin(a) * r], i * 3);
    dice.set([random(), random(), random(), random()], i * 4);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(way, 3));
  geometry.setAttribute('dice', new THREE.BufferAttribute(dice, 4));
  const uniforms = { met: { value: -1 }, poured: { value: -1 }, took: { value: new THREE.Color() }, along: { value: new THREE.Vector3(1, 0, 0) }, pixels: { value: 1 } };
  const points = new THREE.Points(
    geometry,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute vec4 dice;
        uniform float met, poured, pixels; uniform vec3 along, took;
        varying vec3 vTone;
        void main() {
          // Two in five fly as they meet, in a flat ring round the seam. The rest wait for it to open.
          bool first = dice.w < 0.4;
          float t = first ? met : poured - 0.5 * dice.x;
          float life = first ? 0.5 + 0.7 * dice.x : 1.6 + 0.8 * dice.y;
          vec3 p, out1 = position - along * dot(position, along);
          if (first) p = normalize(out1 + 1e-4) * ${(FAR.round * 0.9).toFixed(2)} + (out1 * (14.0 + 16.0 * dice.y) + along * dot(position, along) * 5.0) * (1.0 - exp(-3.2 * t)) / 3.2 - vec3(0.0, 3.0 * t * t, 0.0);
          else p = along * (dice.z - 0.5) * 2.2 * (1.0 + 2.0 * t) + out1 * (0.9 + 5.5 * t) - vec3(0.0, 6.0 * t + 17.0 * t * t, 0.0);
          float show = t < 0.0 ? 0.0 : pow(max(0.0, 1.0 - t / life), 0.7);
          float red = step(dice.y, 0.33), blue = step(0.67, dice.y);
          vec3 tone = first ? mix(mix(vec3(1.0, 0.92, 0.78), vec3(1.0, 0.16, 0.1), red), vec3(0.2, 0.45, 1.0), blue) : mix(vec3(1.0, 0.88, 0.68), took, step(0.45, dice.z * 0.5 + dice.y * 0.5));
          vTone = tone * show * (0.7 + 0.6 * sin(t * (9.0 + 9.0 * dice.x) + dice.z * 40.0)) * 2.4;
          vec4 view = modelViewMatrix * vec4(p, 1.0);
          gl_Position = show <= 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * view;
          gl_PointSize = clamp(pixels * (0.1 + 0.12 * dice.x) / -view.z, pixels * 0.002, pixels * 0.02);
          vTone *= smoothstep(0.6, 2.5, -view.z);
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vTone;
        void main() {
          float r = length(gl_PointCoord - 0.5) * 2.0;
          gl_FragColor = vec4(vTone * (smoothstep(0.5, 0.1, r) + 0.5 * pow(max(0.0, 1.0 - r), 2.0)), 1.0);
        }`,
    }),
  );
  points.frustumCulled = false;
  points.renderOrder = 21;
  return { points, uniforms };
}

/**
 * The red one comes up to their left hand and the blue one to their right, on the way up. Whichever they take turns
 * white. Then they are thrown together, and what they make is as wide as the view.
 */
export function buildChoice() {
  const group = new THREE.Group();
  const pills = COLORS.map(gel);
  const halos = COLORS.map((color) => flare(color));
  const burst = flare('#fff1d8');
  const cloud = grains();
  group.add(...pills.map(({ mesh }) => mesh), ...halos.map(({ mesh }) => mesh), burst.mesh, cloud.points);
  const handle: Handle = { grip: 'push', at: new THREE.Vector3(), yaw: 0, apart: 2 * (NEAR.aside - PALM.inward), works: true };
  const centres = [new THREE.Vector3(), new THREE.Vector3()];

  const taken = (owner: Owner, i: number) => owner.deeds.all('took').find(({ strength }) => strength === SIDES[i]);
  const state = { yaw: 0, goes: 0, u: 0, round: 0, opens: 0 };

  /** Where they are for somebody who is there now, who may be a metre higher than a frame ago. `yaw` is the way they looked as they stopped. */
  function place(time: number, owner: Owner, yaw: number) {
    const stopped = owner.deeds.last('turned')?.time ?? NEVER;
    const settled = ramp(time, stopped, stopped + 0.35);
    // They follow the way somebody looks at their leisure, so whoever turns to one has it in front of them.
    let [turn, tilt] = [0, 0];
    lately(time, 0.45, (moment, weight) => {
      const step = owner.trail.when(moment, print) ?? owner;
      turn += wrap(step.yaw - owner.yaw) * weight;
      tilt += step.pitch * weight;
    });
    state.yaw = owner.yaw + mix(turn, wrap(yaw - owner.yaw), settled);
    const pitch = THREE.MathUtils.clamp(tilt, -0.75, 0.75) * (1 - settled);
    right.set(Math.cos(state.yaw), 0, -Math.sin(state.yaw));
    ahead.set(-Math.sin(state.yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(state.yaw) * Math.cos(pitch));
    lifted.crossVectors(right, ahead);
    // From out of their hands to as far off as it takes, bigger all the way.
    const goes = clamp01((time - GO) / (CLACK - GO));
    const u = goes * goes * (3 - 2 * goes);
    const off = NEAR.ahead * (FAR.ahead / NEAR.ahead) ** u;
    const poured = time - T.drop;
    Object.assign(state, { goes, u, round: NEAR.round * (FAR.round / NEAR.round) ** u, opens: poured < 1e-3 ? 0 : 3.4 * (1 - Math.exp(-2.4 * poured)) });
    // It hangs with them, and stays there as they fall.
    middle
      .copy(owner.deeds.last('opened')?.at ?? owner.eye)
      .addScaledVector(ahead, off)
      .addScaledVector(lifted, NEAR.up + (FAR.up - NEAR.up) * u ** 1.6);
    // Apart until they are nearly there, and then with a run. Open, they go back the way they came.
    const angle = Math.atan2(NEAR.aside, NEAR.ahead) * (1 + 0.16 * envelope(u, 0, 0.2, 0.3, 0.6));
    const gap = Math.tan(angle) * off * (1 - clamp01((goes - 0.25) / 0.75) ** 2.6);
    for (const [i, side] of SIDES.entries()) {
      const held = since(taken(owner, i), { time });
      const nudge = held < 9 ? 0.09 * Math.exp(-5 * held) * Math.sin(held * 22) - 0.08 * ramp(held, 0, 0.15) * (1 - u) : 0;
      centres[i]
        .copy(middle)
        .addScaledVector(right, side * (gap + state.opens))
        .addScaledVector(lifted, -9 * (1 - past(coming(time, i))) + 0.012 * Math.sin(time * 5 + i * 2) * (1 - u))
        .addScaledVector(ahead, nudge);
    }
    return state;
  }

  return {
    group,
    /** Takes the one they look at, or the one that is left. */
    press(time: number, owner: Owner, yaw: number) {
      if (time < OFFERED[0] - 0.1 || time > GO) return null;
      const { yaw: way } = place(time, owner, yaw);
      const turned = wrap(owner.yaw - way);
      const looked = Math.abs(turned) > 0.05 ? (turned > 0 ? 0 : 1) : taken(owner, 0) ? 1 : 0;
      const i = time < OFFERED[1] - 0.1 ? 0 : taken(owner, looked) ? 1 - looked : looked;
      if (taken(owner, i)) return null;
      owner.deeds.note('took', time, centres[i], undefined, SIDES[i]);
      return centres[i];
    },
    prompt: (time: number, owner: Owner) => (time > OFFERED[0] + 0.05 && time < GO && !(taken(owner, 0) && (taken(owner, 1) || time < OFFERED[1])) ? 'Click to take one' : null),
    grip(time: number, owner: Owner, looked: number): Handle | null {
      if (time < OFFERED[0] - 0.12 || time > GO + 0.1) return null;
      const { yaw } = place(time, owner, looked);
      const both = time > OFFERED[1] - 0.12;
      handle.hand = both ? undefined : 'left';
      if (both) handle.at.addVectors(centres[0], centres[1]).multiplyScalar(0.5);
      else handle.at.copy(centres[0]).addScaledVector(right, PALM.inward);
      handle.yaw = yaw;
      // Flat on the near side of them.
      handle.at.addScaledVector(ahead, -NEAR.round - 0.01).addScaledVector(lifted, -PALM.down);
      return handle;
    },
    update(time: number, owner: Owner, looked: number, pixels: number) {
      group.visible = time > T.kick && time < T.drop + 2.6;
      if (!group.visible) return;
      const { goes, u, round, opens } = place(time, owner, looked);
      const met = time - CLACK;
      const poured = time - T.drop;
      const bright = met < 0 ? 0 : 1 + 1.6 * Math.exp(-5 * met);
      for (const [i, side] of SIDES.entries()) {
        const { mesh, uniforms } = pills[i];
        const comes = coming(time, i);
        const took = taken(owner, i);
        const held = took ? time - took.time : -1;
        mesh.visible = halos[i].mesh.visible = comes > 0;
        const fades = 1 - ramp(poured, 0.9, 2.2);
        const centre = centres[i];
        mesh.position.copy(centre);
        // From standing, a little apart at the top, to lying end to end across the view.
        const lean = mix(0.16, Math.PI / 2, ramp(goes, 0, 0.8));
        axis
          .copy(lifted)
          .multiplyScalar(Math.cos(lean))
          .addScaledVector(right, side * Math.sin(lean));
        swing.setFromUnitVectors(UP, axis);
        const turns = time * 0.9 * side + 7 * (1 - past(comes)) + (held > 0 ? 9 * (1 - Math.exp(-4 * held)) : 0) + 8 * u;
        mesh.quaternion.copy(swing).multiply(spun.setFromAxisAngle(UP, turns));
        const squash = met > 0 ? 0.16 * Math.exp(-7 * met) * Math.cos(met * 26) : 0;
        mesh.scale.set(round * (1 + squash), round * (1 - squash), round * (1 + squash)).multiplyScalar(0.02 + 0.98 * fades);
        const drained = Math.max(held > 0 ? ramp(held, 0, 0.45) : 0, met > 0 ? ramp(met, 0, 0.26) : 0);
        uniforms.white.value = drained;
        uniforms.time.value = time;
        uniforms.glow.value = 0.9 + (held > 0 ? 1.1 * Math.exp(-4 * held) : 0) + 0.3 * bright;
        uniforms.open.value = ramp(poured, 0, 0.2);
        // Where they meet, or the open end of each half.
        uniforms.cut.value.set(right.x * side, right.y * side, right.z * side, 0);
        uniforms.cut.value.w = side * right.dot(middle) + opens;
        const halo = halos[i].uniforms;
        halos[i].mesh.position.copy(centre).addScaledVector(ahead, round);
        halo.size.value.setScalar(round * 6.5);
        halo.color.value.set(COLORS[i]).lerp(burst.uniforms.color.value, drained);
        halo.power.value = (1.5 * (1 - 0.5 * u) + (held > 0 ? 1.5 * Math.exp(-4 * held) : 0)) * (1 - ramp(met, 0.1, 0.5)) * comes;
        halo.streak.value = 0;
      }
      burst.mesh.visible = cloud.points.visible = met > 0;
      burst.mesh.position.copy(middle);
      burst.uniforms.size.value.set(FAR.round * (6 + 9 * (1 - Math.exp(-6 * Math.max(0, met)))), FAR.round * 5);
      burst.uniforms.power.value = (2.2 * Math.exp(-4.5 * Math.max(0, met)) + 0.55) * (1 - ramp(poured, 0, 1.2));
      burst.uniforms.streak.value = 1.6;
      cloud.points.position.copy(middle);
      cloud.uniforms.met.value = met;
      cloud.uniforms.poured.value = poured;
      const first = owner.deeds.all('took')[0];
      cloud.uniforms.took.value.set(first ? COLORS[first.strength < 0 ? 0 : 1] : '#ffe0ad');
      cloud.uniforms.along.value.copy(right);
      cloud.uniforms.pixels.value = pixels;
    },
  };
}
