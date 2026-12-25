import * as THREE from 'three';
import type { Handle } from '../../concert/act';
import type { Deed, Owner } from '../../concert/owner';
import { seeded } from '../../whitepill/stage/kit';
import { bevelled } from '../saver/meters';
import { instanced, material, solid, type Atmosphere } from '../saver/gloss';
import { at, forge, lathe, TICK } from './forge';
import { STAMPED } from './library';
import { LAUNCH } from './path';

const { clamp, lerp, smoothstep } = THREE.MathUtils;
/** Seconds from a click to the stamp on the paper, and until the paper is whisked away. */
const DOWN = 0.07;
const WHISKED = 0.2;
const FLYING = 8;
/**
 * The last one: half as wide as it is, the beat it starts to fall on, and the beat it stops short over the owner's head,
 * low enough for its edge to be in front of them, and hangs there making up its mind.
 */
const HALF = 3.1;
const FALLS = 6;
const HANGS = 7.1;
const SLAMS = LAUNCH - 0.17;
/** How high the underside of it is. */
function overhead(beat: number): number {
  if (beat < HANGS) return 3 + 38 * (1 - clamp((beat - FALLS) / (HANGS - FALLS), 0, 1)) ** 1.7;
  const held = 3 - 0.32 * smoothstep(beat, HANGS, SLAMS) + 0.05 * Math.sin(beat * 44) * smoothstep(beat, HANGS, SLAMS);
  return beat < SLAMS ? held : lerp(held, 1.72, Math.min(1, (beat - SLAMS) / (LAUNCH - SLAMS)) ** 2);
}
const PAGE = { wide: 0.46, tall: 0.6 } as const;
const PLACED = /* glsl */ `attribute vec4 aPaint; varying vec3 vN, vP, vAt; varying vec4 vPaint;
void main() { vec4 p = modelMatrix * vec4(position, 1.0); vP = p.xyz; vAt = position; vN = normalize(mat3(modelMatrix) * normal); vPaint = aPaint; gl_Position = projectionMatrix * viewMatrix * p; }`;

/** A page of code, `q` down and across it, with a tick on it by `mark`. */
export const PAPER = /* glsl */ `
${TICK}
float roll(float x) { return fract(sin(x * 91.7) * 4371.3); }
vec3 sheet(vec2 q, float seed, float mark) {
  float row = floor(q.y * 20.0), line = fract(q.y * 20.0), k = row + seed * 37.0;
  float indent = 0.09 + 0.07 * floor(roll(k) * 4.0), ends = indent + 0.15 + (0.8 - indent) * roll(k + 7.0);
  float ink = step(indent, q.x) * step(q.x, ends) * step(0.14, fract(q.x * 8.0 + roll(k + 3.0))) * step(0.3, line) * step(line, 0.64) * step(1.0, row) * step(row, 18.0);
  vec3 tint = roll(k + 11.0) > 0.6 ? vec3(0.05, 0.25, 0.8) : roll(k + 13.0) > 0.7 ? vec3(0.6, 0.1, 0.4) : vec3(0.1, 0.13, 0.22);
  vec3 c = mix(vec3(0.93, 0.95, 0.97), tint, ink * 0.9);
  vec2 p = (q - 0.5) * vec2(${PAGE.wide}, ${PAGE.tall}) / 0.2;
  float d = min(tick(p * 1.1), abs(max(abs(p.x), abs(p.y)) - 0.56) - 0.035);
  return mix(c, vec3(0.03, 0.55, 0.04), smoothstep(0.02, -0.02, d) * mark);
}`;

/** A stamp, a metre across the foot. */
function seal() {
  const build = forge();
  build.add(bevelled(1, 0.2, 1, 0.05), at(0, 0.1, 0), '#d5dfec', 1);
  build.add(bevelled(0.92, 0.06, 0.92, 0.02), at(0, -0.02, 0), '#2fbf1e');
  build.add(
    lathe(
      [
        [0.34, 0.2],
        [0.2, 0.28],
        [0.12, 0.42],
        [0.12, 0.72],
        [0.21, 0.86],
        [0.25, 1.0],
        [0.18, 1.15],
        [0, 1.2],
      ],
      40,
    ),
    at(0, 0, 0),
    '#3cbf38',
  );
  return build.done();
}

/** The owner's own stamp and the pages that queue up for it, the storm of pages, and the stamp that comes for the owner. */
export function stamps(air: Atmosphere) {
  const random = seeded(68);
  const group = new THREE.Group();
  const uniforms = { uBeat: { value: 0 }, uPress: { value: 0 } };
  const steel = material(
    air,
    uniforms,
    PLACED,
    /* glsl */ `varying vec3 vN, vP, vAt; varying vec4 vPaint; uniform float uBeat;
${TICK}
void main() {
  vec3 v = normalize(cameraPosition - vP), n = normalize(vN);
  vec3 c = candy(vPaint.rgb, n, v, vPaint.a) * 0.9;
  // The rubber glows, and says the same thing on every one of them.
  if (vAt.y < 0.0) {
    float mark = smoothstep(0.01, -0.01, tick(vec2(-vAt.x, vAt.z) * 1.15));
    float rim = max(abs(vAt.x), abs(vAt.z)) / 0.46;
    float w = fwidth(rim) + 0.002;
    // A border, and a row of studs inside it, since the edge is all of it that somebody looking ahead can see.
    mark = max(mark, smoothstep(0.82 - w, 0.82, rim) * smoothstep(0.9 + w, 0.9, rim));
    vec2 stud = abs(fract(vAt.xz * 26.0) - 0.5);
    float studs = smoothstep(0.32, 0.24, length(stud)) * step(rim, 0.78) * step(0.6, rim);
    float beat = exp(-3.5 * fract(uBeat * 2.0));
    vec3 rubber = vec3(0.03, 0.3, 0.03) * (0.7 + 0.5 * step(0.94, rim) + 0.35 * studs);
    c = mix(rubber, vec3(0.6, 1.0, 0.42) * (1.0 + 0.9 * beat), mark);
  }
  gl_FragColor = vec4(c, 1.0);
}`,
  );
  const shape = seal();
  const own = solid(shape, steel);
  own.scale.setScalar(0.15);
  const last = solid(shape, steel);
  last.scale.setScalar(HALF * 2);
  const shadow = solid(
    new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    material(
      air,
      uniforms,
      'varying vec2 vAt; void main() { vAt = uv; gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0); }',
      /* glsl */ `varying vec2 vAt; uniform float uPress, uBeat;
${TICK}
void main() {
  vec2 q = vAt * 2.0 - 1.0;
  float edge = 1.0 - max(abs(q.x), abs(q.y));
  float line = smoothstep(0.0, 0.012, edge) * smoothstep(0.06, 0.045, edge);
  float mark = smoothstep(0.02, -0.02, tick(q * 0.62));
  float pulse = 0.6 + 0.4 * exp(-4.0 * fract(uBeat * 2.0));
  float lit = (line + 0.5 * mark) * pulse * smoothstep(0.0, 0.25, uPress);
  float dark = 0.55 * uPress * smoothstep(0.0, 0.3, edge);
  gl_FragColor = vec4(vec3(0.42, 1.9, 0.2) * lit / max(lit + dark, 0.001), clamp(lit + dark, 0.0, 1.0));
}`,
      { transparent: true, depthWrite: false },
    ),
  );

  const paper = (mark: { value: number }) => ({
    ...uniforms,
    uMark: mark,
  });
  const leaves = Array.from({ length: FLYING + 1 }, (_, i) => {
    const mark = { value: 0 };
    const seed = { value: i };
    const mesh = solid(
      new THREE.PlaneGeometry(PAGE.wide, PAGE.tall),
      material(
        air,
        { ...paper(mark), uSeed: seed },
        'varying vec2 vAt; varying vec3 vN, vP; void main() { vec4 p = modelMatrix * vec4(position, 1.0); vP = p.xyz; vN = mat3(modelMatrix) * normal; vAt = uv; gl_Position = projectionMatrix * viewMatrix * p; }',
        /* glsl */ `varying vec2 vAt; varying vec3 vN, vP; uniform float uMark, uSeed;
${PAPER}
void main() {
  vec3 c = sheet(vec2(vAt.x, 1.0 - vAt.y), uSeed, step(0.001, uMark));
  c = c * 0.82 + vec3(0.1, 0.9, 0.08) * uMark * 0.35;
  gl_FragColor = vec4(c, 1.0);
}`,
        { side: THREE.DoubleSide },
      ),
    );
    group.add(mesh);
    return { mesh, mark, seed };
  });

  const many = 620;
  const storm = solid(
    instanced(new THREE.PlaneGeometry(PAGE.wide, PAGE.tall, 4, 1), many, { aDice: [new Float32Array(Array.from({ length: many * 4 }, random)), 4] }),
    material(
      air,
      uniforms,
      /* glsl */ `attribute vec4 aDice; uniform float uBeat; varying vec2 vAt; varying vec3 vN, vP; varying float vSeed, vMark;
void main() {
  // A few for the page that is stamped, and all of them for all the rest.
  float born = aDice.x < 0.12 ? ${STAMPED.page.toFixed(2)} + aDice.x * 8.0 : ${STAMPED.all.toFixed(2)} + aDice.x * 1.15;
  float t = max(uBeat - born, 0.0);
  float rise = 1.0 - exp(-1.3 * t);
  float turn = aDice.y * 6.28318531 + t * (1.5 + 1.6 * aDice.z);
  float wide = mix(0.5, 2.2 + 4.4 * aDice.z, rise);
  vec3 middle = vec3(sin(turn) * wide, 0.9 + (3.4 + 7.0 * aDice.w) * t + 1.2 * t * t, cos(turn) * wide);
  // They part round whoever stands in the middle of them.
  vec3 off = middle - cameraPosition;
  float close = length(off);
  middle += off / max(close, 0.01) * 2.6 * smoothstep(3.4, 0.4, close);
  float a = aDice.w * 40.0 + t * 5.0, b = aDice.y * 30.0 + t * 4.0;
  vec3 x = vec3(cos(a), 0.0, sin(a)), y = vec3(-sin(a) * sin(b), cos(b), cos(a) * sin(b));
  vN = cross(x, y);
  vP = middle + (x * position.x + y * position.y + vN * 0.12 * sin(position.x * 9.0 + t * 8.0)) * 1.5;
  vAt = uv; vSeed = floor(aDice.w * 90.0); vMark = step(${STAMPED.page.toFixed(2)}, uBeat);
  gl_Position = t <= 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(vP, 1.0);
}`,
      /* glsl */ `varying vec2 vAt; varying vec3 vN, vP; varying float vSeed, vMark;
${PAPER}
void main() {
  vec3 v = normalize(cameraPosition - vP), n = normalize(vN);
  float lit = 0.55 + 0.45 * abs(dot(n, normalize(vec3(0.27, 1.0, 0.24))));
  gl_FragColor = vec4(sheet(vec2(vAt.x, 1.0 - vAt.y), vSeed, vMark) * lit + vec3(0.02, 0.09, 0.02), 1.0);
}`,
      { side: THREE.DoubleSide },
    ),
  );
  group.add(own, last, shadow, storm);

  const eye = new THREE.Vector3();
  const ahead = new THREE.Vector3();
  const right = new THREE.Vector3();
  const face = new THREE.Matrix4();
  const lying = new THREE.Vector3();
  const across = new THREE.Vector3();
  /** The page in front of somebody: tipped up towards their eyes like a tray. */
  const desk = (from: THREE.Vector3, yaw: number, out: THREE.Object3D) => {
    ahead.set(-Math.sin(yaw), 0, -Math.cos(yaw));
    right.set(-ahead.z, 0, ahead.x);
    lying.copy(ahead).multiplyScalar(-0.62).add(UP).normalize();
    across.crossVectors(lying, right).normalize();
    out.quaternion.setFromRotationMatrix(face.makeBasis(right, across, lying));
    out.position.copy(from).addScaledVector(ahead, 0.66).addScaledVector(UP, -0.5);
  };
  /** Puts the owner's stamp where it is now: over its corner of the page, or down on the middle of it. */
  const poise = (time: number, owner: Owner, eyes: THREE.Vector3, since: number) => {
    desk(eyes, owner.yaw, own);
    const lift = since < DOWN ? 1 - (since / DOWN) ** 2 : smoothstep(since, DOWN + 0.07, DOWN + 0.3);
    own.quaternion.setFromRotationMatrix(face.makeBasis(right, lying, across.negate()));
    aside = 0.17 * lift;
    own.position
      .addScaledVector(lying, 0.012 + 0.07 * lift + 0.012 * Math.sin(time * 2.2))
      .addScaledVector(right, aside)
      .addScaledVector(ahead, 0.13 * lift);
  };
  let aside = 0;
  const handle: Handle = { grip: 'hold', at: new THREE.Vector3(), yaw: 0, apart: 0.4, works: true };

  return {
    group,
    /** One hand on the stamp's knob, the other on the edge of the page. */
    hands(time: number, owner: Owner): Handle {
      const last = owner.deeds.last('press');
      poise(time, owner, owner.eye, last ? time - last.time : 99);
      handle.yaw = owner.yaw;
      handle.apart = aside + PAGE.wide / 2;
      handle.at
        .copy(own.position)
        .addScaledVector(lying, own.scale.y)
        .addScaledVector(right, -handle.apart / 2);
      return handle;
    },
    /** `under` is where the owner stood when the last stamp made up its mind. */
    update(beat: number, time: number, owner: Owner, presses: readonly Deed[], under: THREE.Vector3) {
      uniforms.uBeat.value = beat;
      group.visible = beat < LAUNCH + 0.8;
      if (!group.visible) return;
      const reading = beat < LAUNCH - 0.5;
      const mine = presses.filter((deed) => deed.time <= time);
      const lately = mine.at(-1);
      const since = lately ? time - lately.time : 99;
      const shown = smoothstep(beat, 0.2, 1) * (1 - smoothstep(beat, LAUNCH - 1.1, LAUNCH - 0.6));
      eye.copy(owner.eye).y += -0.5 * (1 - shown);

      // The next page slides in from the left as the last one goes.
      const [front, ...rest] = leaves;
      front.mesh.visible = reading && shown > 0;
      desk(eye, owner.yaw, front.mesh);
      const waiting = since < WHISKED;
      if (!waiting && lately) front.mesh.position.addScaledVector(right, -1.1 * Math.exp(-16 * (since - WHISKED)));
      front.mark.value = waiting && since > DOWN ? 1 : 0;
      front.seed.value = mine.length - (waiting ? 1 : 0);
      rest.forEach(({ mesh, mark, seed }, i) => {
        const deed = mine[mine.length - 1 - i];
        const t = deed ? time - deed.time - WHISKED : -1;
        mesh.visible = t > 0 && t < 1.6 && beat < LAUNCH;
        if (!mesh.visible) return;
        // Off over the reader's head and up to the shelves, turning over.
        desk(deed.at.clone().setY(deed.at.y + 1.4), Math.atan2(-deed.toward.x, -deed.toward.z), mesh);
        const aside = Math.sin(deed.id * 2.4);
        mesh.position
          .addScaledVector(ahead, 7 * t)
          .addScaledVector(right, aside * 4.5 * t * t)
          .addScaledVector(UP, 1.2 * t + 5 * t * t);
        mesh.rotateX(-5 * t).rotateZ(aside * 4 * t);
        mark.value = 0.35 + 0.65 * Math.exp(-4 * t);
        seed.value = mine.length - 1 - i;
      });

      own.visible = reading && shown > 0;
      poise(time, owner, eye, since);

      const x = clamp((beat - FALLS) / (LAUNCH - FALLS), 0, 1);
      last.visible = beat > FALLS;
      // Its foot goes on through the floor: left standing, it is a wall at eye level for whoever was near the door.
      last.position.set(under.x, overhead(beat) + 0.05 * HALF * 2 - 3.6 * smoothstep(beat, LAUNCH + 0.03, LAUNCH + 0.18), under.z);
      shadow.visible = last.visible && beat < LAUNCH + 0.3;
      shadow.position.set(under.x, 0.03, under.z);
      shadow.scale.setScalar(HALF * 2 * (1 + 0.9 * (1 - x) ** 2));
      uniforms.uPress.value = x;
      storm.visible = beat > STAMPED.page;
    },
  };
}
const UP = new THREE.Vector3(0, 1, 0);
