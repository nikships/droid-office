import * as THREE from 'three';
import { BALCONY, BALCONY_DOOR, FLOOR, LOFT, STAIRS } from '../../../../shared/layout';
import { route } from '../../../../shared/nav';
import { type Deed, footprint, type Owner } from '../../concert/owner';
import type { Venue } from '../../concert/venue';
import { EYE_HEIGHT } from '../../../player';
import { clamp01 } from '../../whitepill/stage/kit';
import { timeOfBar } from '../score';

/** The way home for whoever lets the door do the walking: in from the balcony, up the stairs of the loft, to where their own desk is in front of them. */
const WAY = new THREE.CatmullRomCurve3(
  (
    [
      [-3.4, 0, 13.85],
      [-3.1, 0, 12.75],
      [-1.5, 0, 12.1],
      [2.9, 0, 12.1],
      [6, 1.5, 12.1],
      [9, 3, 12.1],
      [11.4, 3, 12.1],
      [13.2, 3, 12.15],
    ] as const
  ).map((at) => new THREE.Vector3(...at)),
  false,
  'centripetal',
);
/** Whoever comes in backwards has only a wall behind the first way, so theirs keeps the door and the windows in sight and ends at the one in the loft. */
const WINDOW = new THREE.Vector3(11, 3, 11.8);
const BACKWARDS = new THREE.CatmullRomCurve3(
  [
    ...(
      [
        [-3.4, 0, 13.85],
        [-3.2, 0, 12.4],
        [-2.3, 0, 10],
        [-0.3, 0, 9.3],
        [1.6, 0, 10.6],
        [3.1, 0, 11.95],
        [6, 1.5, 12.05],
        [9, 3, 12],
      ] as const
    ).map((at) => new THREE.Vector3(...at)),
    WINDOW,
  ],
  false,
  'centripetal',
);
/** It sets off gently and stops gently: shares of the time either takes. */
const [OFF, STOP] = [0.2, 0.3];
const START = timeOfBar(93);
const LASTS = 4.7;

/** `back` is how it goes for whoever has their back to the desks. */
type Way = { curve: THREE.Curve<THREE.Vector3>; back: THREE.Curve<THREE.Vector3>; from: number; lasts: number };
const FIRST: Way = { curve: WAY, back: BACKWARDS, from: START, lasts: LASTS };
/** The foot of the stairs, and the rest of the way from there. */
const FOOT = [1.9, 12.1] as const;
const CLIMB = WAY.points.slice(3);
/** In through the door, for whoever went back out on the balcony. */
const INSIDE = [new THREE.Vector3(BALCONY_DOOR.u, 0, BALCONY.minZ + 0.4), new THREE.Vector3(BALCONY_DOOR.u + 0.3, 0, FLOOR.maxZ - 0.8)] as const;
/** Metres a second they are carried at, and at most when there is not much time left. */
const [EASY, BRISK] = [5, 7];
/** When they had better be there, and when it is no use any more: the last note, with the grass on their desk up and the sun in it. */
const DUE = 175.2;
const LATE = 177.6;
/** From the foot of the stairs to their desk. */
const CLIMBS = 11.7;

const through = (points: THREE.Vector3[]) =>
  new THREE.CatmullRomCurve3(
    points.filter((point, i) => !i || point.distanceTo(points[i - 1]) > 0.2),
    false,
    'centripetal',
  );
/** The way to their own desk from anywhere in the office, or undefined if it would take too long. */
export function wayFrom(at: THREE.Vector3, time: number): Way | undefined {
  const points = [at.clone()];
  const climbing = at.x > STAIRS.fromX && at.z > STAIRS.minZ - 0.1 && at.y > 0.05;
  if (at.y > LOFT.y - 0.3) points.push(CLIMB[CLIMB.length - 1]);
  else if (climbing) points.push(...CLIMB.filter(({ x }) => x > at.x + 0.3));
  else {
    if (at.z > FLOOR.maxZ - 0.2) points.push(...INSIDE);
    const { x, z } = points[points.length - 1];
    for (const [px, pz] of route([x, z], [...FOOT]).slice(1)) points.push(new THREE.Vector3(px, 0, pz));
    points.push(...CLIMB);
  }
  const curve = through(points);
  const back = through([...points.filter(({ x }, i) => !i || x < WINDOW.x - 0.5), WINDOW]);
  const length = curve.getLength();
  if (time + length / BRISK > LATE) return undefined;
  return { curve, back, from: time, lasts: Math.max(1.2, length / BRISK, Math.min(length / EASY, DUE - time)) };
}
const found = new WeakMap<Deed, Way | undefined>();
/** The one they are on: the first, another from wherever their keys came to rest, or none while they walk by themselves. */
function taken({ deeds }: Owner) {
  const last = deeds.log.findLast(({ kind }) => kind === 'walks' || kind === 'rests');
  if (!last) return FIRST;
  if (last.kind === 'walks') return undefined;
  if (!found.has(last)) found.set(last, wayFrom(last.at, last.time));
  return found.get(last);
}
const along = ({ curve, from, lasts }: Way, time: number, out: THREE.Vector3) => curve.getPointAt(eased(clamp01((time - from) / lasts)), out);

/** Seconds somebody has their back turned before it counts, and until they are on the other way. */
const [MEANT, OVER] = [0.35, 1.3];
/** How far the way behind their back is theirs, 0 to 1, from every time they have turned. */
function turned({ deeds }: Owner, time: number) {
  let [share, goal, since] = [0, 0, -Infinity];
  const now = (at: number) => THREE.MathUtils.lerp(share, goal, THREE.MathUtils.smoothstep(at - since, 0, OVER));
  for (const { kind, time: at } of deeds.log) if (kind === 'backs' || kind === 'faces') [share, goal, since] = [now(at), Number(kind === 'backs'), at];
  return now(time);
}
const step = footprint();
/** 1 looks out of the south windows, -1 at the desks. */
const south = ({ trail }: Owner, time: number) => -Math.cos(trail.seen(time, step)?.yaw ?? 0);
/** Where they should be by now. */
function goal(way: Way, owner: Owner, time: number, out: THREE.Vector3) {
  const share = turned(owner, time);
  along(way, time, out);
  return share ? out.lerp(way.back.getPointAt(eased(clamp01((time - way.from) / way.lasts)), aside), share) : out;
}

/** Share of the way behind them after a share of the time. */
function eased(k: number) {
  const top = 1 / (1 - (OFF + STOP) / 2);
  if (k < OFF) return (top * k * k) / (2 * OFF);
  if (k < 1 - STOP) return top * (k - OFF / 2);
  return 1 - (top * (1 - k) ** 2) / (2 * STOP);
}

export const wayIn = {
  /** They face the desks as they come in, and their own desk when they get there. */
  yaw: 0,
  at: (time: number, out: THREE.Vector3) => along(FIRST, time, out),
  /** What carries them, or undefined once they walk by themselves or have arrived. */
  drift(time: number, owner: Owner): Venue['drift'] {
    const way = taken(owner);
    const turns = owner.deeds.last('backs');
    if (!way || time <= way.from || (!turns && time >= way.from + way.lasts)) return undefined;
    goal(way, owner, time + 0.01, ahead)
      .sub(goal(way, owner, time - 0.01, behind))
      .divideScalar(0.02);
    // Whatever they brush against on the way must not leave them standing beside it.
    if (way !== FIRST || turns) ahead.addScaledVector(goal(way, owner, time, behind).sub(owner.at).setY(0).clampLength(0, 1.5), 2.5);
    return ahead.setY(0);
  },
  /** Notes when whoever is on the way turns their back on the desks, and when they turn round again, which still takes them to their own once they have arrived. */
  watch(time: number, owner: Owner) {
    const way = taken(owner);
    if (!way || time < way.from) return;
    const { deeds, at } = owner;
    const back = (deeds.last('backs')?.time ?? -Infinity) > (deeds.last('faces')?.time ?? -Infinity);
    if (back && south(owner, time) < 0.2) deeds.note('faces', time, at);
    else if (!back && time < way.from + way.lasts - OVER && Math.min(south(owner, time), south(owner, time - MEANT)) > 0.5) deeds.note('backs', time, at);
  },
  /** At their own desk, or near enough to be left alone there. */
  home: ({ x, y }: THREE.Vector3) => y > LOFT.y - 0.3 && x > LOFT.minX + 1.5,
  /**
   * Where whoever has walked about had better go: to the foot of the stairs, and wherever they are taken from there.
   * False for whoever never touched a key, whoever is there already, and whoever cannot be there in time.
   */
  leads(time: number, owner: Owner, out: THREE.Vector3) {
    const way = taken(owner);
    if (way === FIRST || this.home(owner.at)) return false;
    if (way) {
      if (time >= way.from + way.lasts) return false;
      along(way, time + 0.5, out);
    } else {
      const { x, y, z } = owner.at;
      if (y > 1.5 || time + (Math.hypot(FOOT[0] - x, FOOT[1] - z) + CLIMBS) / BRISK > LATE) return false;
      out.set(FOOT[0], 0, FOOT[1]);
    }
    out.y += EYE_HEIGHT;
    return true;
  },
};
/** Metres from the middle of somebody to whatever they lean against. */
const ROOM = 0.35;
/** The show ends in the office, so for as long as it lasts nobody gets over the railing of the balcony. */
export function indoors(at: THREE.Vector3) {
  const { minX, maxX } = at.z > FLOOR.maxZ ? BALCONY : FLOOR;
  at.x = THREE.MathUtils.clamp(at.x, minX + ROOM, maxX - ROOM);
  at.y = Math.max(0, at.y);
  at.z = THREE.MathUtils.clamp(at.z, FLOOR.minZ + ROOM, BALCONY.maxZ - ROOM);
}
const ahead = new THREE.Vector3();
const behind = new THREE.Vector3();
const aside = new THREE.Vector3();

/** Metres under the balcony's boards. */
const UNDER = 0.6;
/**
 * The balcony stands out in the open, so the country outside the windows goes all the way round it, and right under it
 * to hide the street. The pane in its door goes, or nobody could come in by it.
 */
export function openBalcony(panes: THREE.Group) {
  const pane = panes.children.find(({ position }) => position.x === BALCONY_DOOR.u && position.z > 0) as THREE.Mesh;
  // What is seen in it only depends on the way they look, so it can be any shape.
  const round = new THREE.SphereGeometry(1, 64, 40).scale(32, 16, 17);
  const { position } = round.attributes;
  for (let i = 0; i < position.count; i++) position.setY(i, Math.max(-UNDER, position.getY(i)));
  // Whoever comes up to it from outside looks through the near side of it, or they would see sky in the door instead of the office.
  const { uniforms, vertexShader, fragmentShader } = pane.material as THREE.ShaderMaterial;
  const country = new THREE.Mesh(round, new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, side: THREE.BackSide }));
  country.position.set(0, 0, 2);
  country.renderOrder = -10;
  pane.removeFromParent();
  panes.add(country);
}
