import * as THREE from 'three';
import type { Owner } from '../../concert/owner';
import { type Cue, ramp, timeOfBar } from '../score';
import { GAUGE, LENGTH, POINTS } from '../wire/bend';
import { happiness } from '../wire/happiness';
import { type Knock, shiver, train } from '../wire/mind';
import { buildSilver } from '../wire/silver';
import { before, settle, shift, type Stand, whereabouts } from '../wire/stand';
import { START, T } from './arc';
import { bankAt } from './bank';
import { DUSK_GLSL } from './dusk';
import { type Hung, SEAT } from './ropes';
import { breathe } from '../../concert/turns';

/** The drawings are made small and stood up big. */
const BIG = 1.6;
/** How much deeper than drawn the house and the chart are, so that there is room in them for somebody. */
const DEEP = 3;
const FIRST: Stand = { ...START, yaw: 0 };
/** What each one is drawn round: its own point (x, z) that lands on the owner, when, and for how long it travels. */
const PLACED = [
  { at: T.trophy - 0.62, own: [0, 4.7], over: 0.4 },
  { at: T.house - 0.36, own: [0.25, 6.2], over: 0.34 },
  { at: T.chart - 0.12, own: [0, 5.4], over: 0.25 },
] as const;
/** The wire comes flying down the avenue to them, its far end last: from where, and seconds from the first of it to the last. */
const COMES = { from: T.trophy - 1.78, over: 0.95, tail: 0.5, x: 0, y: 22, z: -78 } as const;
const KNOCKS: readonly Knock[] = [49, 50].flatMap((bar) => [0.25, 0.75].map((beat) => ({ at: timeOfBar(bar + beat), force: 0.4 })));

/** Heights of the cloud round where they stand, looked up instead of worked out for every point of the wire. */
const NEAR = { reach: 15, cells: 100 } as const;
function floor() {
  const { reach, cells } = NEAR;
  const high = new Float32Array((cells + 1) ** 2);
  for (let j = 0; j <= cells; j++) for (let i = 0; i <= cells; i++) high[j * (cells + 1) + i] = bankAt(START.x + ((i / cells) * 2 - 1) * reach, START.z + ((j / cells) * 2 - 1) * reach);
  return (x: number, z: number) => {
    const u = Math.min(cells - 1e-3, Math.max(0, ((x - START.x) / reach + 1) * 0.5 * cells));
    const v = Math.min(cells - 1e-3, Math.max(0, ((z - START.z) / reach + 1) * 0.5 * cells));
    const [i, j] = [Math.floor(u), Math.floor(v)];
    const [a, b] = [u - i, v - j];
    const n = j * (cells + 1) + i;
    return (high[n] * (1 - a) + high[n + 1] * a) * (1 - b) + (high[n + cells + 1] * (1 - a) + high[n + cells + 2] * a) * b;
  };
}

const AROUND = /* glsl */ `
${DUSK_GLSL}
vec3 around(vec3 p, vec3 d) {
  vec3 sky = duskAt(normalize(vec3(d.x, max(d.y, 0.0) + 0.02, d.z))) * 1.3;
  // Under it is lit cloud: rose towards the sun and violet away from it.
  vec3 bank = mix(vec3(0.2, 0.15, 0.4), vec3(1.05, 0.5, 0.36), 0.5 + 0.5 * dot(normalize(d.xz + 1e-4), vec2(-0.6, -0.79)));
  return mix(bank, sky, smoothstep(-0.12, 0.06, d.y));
}
vec3 finish(vec3 c, vec3 place, float facing, float mirrored) { return c * mix(0.4, 1.3, smoothstep(0.1, 0.8, facing)) + vec3(0.05, 0.04, 0.07); }`;

/** The wire's ideas of happy, drawn round the owner on top of the cloud, and then the one that works. */
export async function buildTries(sky: { tDusk: THREE.IUniform }) {
  const silver = buildSilver(AROUND, sky);
  await breathe();
  const shapes = happiness();
  await breathe();
  const think = train(shapes.line, [
    { to: shapes.trophy, start: T.trophy - 0.62, land: T.trophy - 0.06, from: 0.5, spread: 0.5 },
    { to: shapes.house, start: T.house - 0.36, land: T.house, from: 0.45, spread: 0.4, spring: 0.04 },
    { to: shapes.chart, start: T.chart - 0.12, land: T.chart + 0.12, from: 0.4, spread: 0.4, spring: 0.04 },
  ]);
  await breathe();
  const heightAt = floor();
  const feet = new THREE.Vector3();
  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const goal = new THREE.Vector3();

  const standOf = (owner: Owner, time: number): Stand => {
    let stand = before(FIRST, [0, 4.7]);
    for (const { at, own, over } of PLACED) if (time > at) stand = shift(stand, before(whereabouts(owner, at, FIRST), own), ramp(time, at, at + over));
    return stand;
  };

  return {
    line: silver.line,
    places: silver.places,
    heightAt,
    standOf,
    /** `seat` is where the owner's swing is while the wire turns into it. */
    update(cue: Cue, owner: Owner, seat: Hung) {
      const { time, soft } = cue;
      silver.line.visible = time < T.drop;
      if (!silver.line.visible) return;
      const { places } = silver;
      const strums = owner.deeds.log.filter(({ kind, time: at }) => kind === 'strum' && time - at < 1.4).slice(-4);
      const { pluck, glint } = shiver(
        [...KNOCKS, ...strums.map(({ time: at, strength, what }) => ({ at, force: strength, from: Number(what) }))].sort((a, b) => a.at - b.at),
        time,
        soft,
      );
      think(places, time, soft, pluck);
      silver.glint.fromArray(glint);
      const deep = BIG * (1 + (DEEP - 1) * ramp(time, T.house - 0.36, T.house - 0.06));
      for (let i = 0; i < POINTS; i++) {
        places[i * 3] *= BIG;
        places[i * 3 + 1] = GAUGE + (places[i * 3 + 1] - GAUGE) * BIG;
        places[i * 3 + 2] *= deep;
      }
      const stand = standOf(owner, time);
      const nervous = soft ? 0 : 0.3 * (1 - ramp(time, T.trophy - 0.5, T.trophy));
      feet.copy(owner.at).y -= heightAt(owner.at.x, owner.at.z);
      settle(places, stand, { ...owner, at: feet }, cue, nervous, 1);

      const turning = (time - T.scoop - 0.08) / (T.drop - T.scoop - 0.08);
      if (turning > 0) {
        up.subVectors(seat.top, seat.at).normalize();
        right.set(1, 0, 0).addScaledVector(up, -up.x).normalize();
      }
      for (let i = 0; i < POINTS; i++) {
        const n = i * 3;
        places[n + 1] += heightAt(places[n], places[n + 2]);
        const late = 1 - ramp(time - (i / (POINTS - 1)) * COMES.tail, COMES.from, COMES.from + COMES.over);
        if (late > 0) {
          const loops = soft ? 0 : 9 * late * (1 - late);
          places[n] += COMES.x + loops * Math.sin(i * 0.05 + late * 5);
          places[n + 1] += COMES.y * late * late + loops * (1 + Math.cos(i * 0.05 + late * 5));
          places[n + 2] += COMES.z * late;
        }
        if (turning <= 0) continue;
        // The middle of it goes under their feet, and the rest runs up either side of them.
        const out = (i / (POINTS - 1) - 0.5) * LENGTH;
        const along = Math.abs(out);
        const k = ramp(turning * 1.5 - (along / LENGTH) * 1, 0, 0.9);
        if (k <= 0) continue;
        goal
          .copy(seat.at)
          .addScaledVector(right, Math.sign(out) * Math.min(along, SEAT.half * seat.size))
          .addScaledVector(up, Math.max(0, along - SEAT.half * seat.size));
        places[n] += (goal.x - places[n]) * k;
        places[n + 1] += (goal.y - places[n + 1]) * k;
        places[n + 2] += (goal.z - places[n + 2]) * k;
      }
      silver.send();
    },
    dispose: () => silver.dispose(),
  };
}
