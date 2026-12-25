import * as THREE from 'three';
import { JUKEBOX } from '../../../shared/layout';
import { look, type Act, type Host } from './act';
import { ramp } from './score';
import { officeVenue, type Venue } from './venue';

/** The hands' own light, which the office turns down indoors. */
export const shade = (level: number) => 0.25 + 0.75 * level;
/** What is left of the picture's light with the house lights all the way down. */
export const DARK = 0.26;
/** How far down they still are for somebody who comes home. */
const DUSK = 0.8;

/** How much of the way home is gone when the body crosses. By then all of the show is in a ball in front of their chest. */
export const CROSSES = 0.5;
/** Beats before the first note that the first of the friends turns up. The others follow, one on every number of the count. */
const MEET = 4;
/** Metres from the owner to the skin of the ring as it starts to close, and to the skin of the ball. */
const HORIZON = 90;
const BALL = 0.3;
/** Metres the ball flies at most. Somebody at the far end of the office sees it leave, and the jukebox light up. */
const FLIES = 6;
const SLOT = new THREE.Vector3(JUKEBOX.x - JUKEBOX.depth / 2, 1.25, JUKEBOX.z);
/** The jukebox's own tubes. */
const TUBES = new THREE.Color('#ff6a1c');

/** The live office as it is, for the moments either side of a show. Nothing in it is borrowed or changed. */
export function lobby(office: NonNullable<Host['office']>, opens: number) {
  let venue: Venue = officeVenue(office.colliders);
  /** How far down the lights still are for whoever comes back, whether they never left the room, and how much of the way is behind them. */
  let after: { low: number; stays: boolean; gone: number } | null = null;
  let low = 0;
  const eye = new THREE.Vector3();
  const grade = look();
  const stay = { at: new THREE.Vector3(), yaw: 0 };
  const chest = new THREE.Vector3();
  const way = new THREE.Vector3();
  const warm = new THREE.Color();
  const act: Act = {
    id: 'office',
    scene: office.scene,
    look: grade,
    spawn: () => stay,
    venue: () => venue,
    focus: (_, out) => out.set(JUKEBOX.x, 1.2, JUKEBOX.z),
    press: () => !!after,
    // They went back into the jukebox with the rest of it.
    squad: () => (after && !after.stays ? 'away' : null),
    joins(cue, i) {
      // Nobody goes anywhere when it ends in this room, so they duck out one after another.
      if (after) return 1 - ramp(after.gone, 0.18 + 0.15 * i, 0.32 + 0.15 * i);
      const k = ramp(cue.beat, i - MEET, i - MEET + 0.55);
      return k * (1 + 0.9 * k * (1 - k));
    },
    update(cue, owner) {
      // The house lights go down before the first note, and are already up for whoever comes back.
      low = after ? after.low * (1 - ramp(after.gone, CROSSES - 0.05, 1)) : ramp(cue.time, opens, opens * 0.55);
      const exposure = 1 - (1 - DARK) * low;
      Object.assign(grade, { film: low, exposure, bloom: 1.6 * low, bloomThreshold: 0.55, saturation: 1 + 0.1 * low, vignette: 0.5 * low, grain: 0 });
      grade.tint.setRGB(1, 1 - 0.07 * low, 1 - 0.16 * low);
      // As dark as the room, but for what the jukebox throws on them, and that gives with the beat.
      const near = 1 / (1 + 0.35 * owner.at.distanceToSquared(SLOT));
      grade.hands.setScalar(shade(office.sky.lightAt(eye.copy(owner.eye))) * exposure * (1 - 0.45 * low)).add(warm.copy(TUBES).multiplyScalar(low * near * (0.16 + 0.3 * Math.exp(-4 * cue.phase))));
    },
    /** The way home. The show closes in to a thin warm line round them, and what is left of it goes back where it came from. */
    gate(_cue, owner, progress, gate) {
      const gone = 1 - progress;
      chest.copy(stay.at).y += 0.95;
      const closing = ramp(gone, 0, CROSSES);
      const flown = ramp(gone, CROSSES, 0.94);
      gate.at.copy(chest).addScaledVector(way.subVectors(SLOT, chest).clampLength(0, FLIES), flown);
      gate.at.y += 0.22 * Math.sin(Math.PI * flown);
      gate.radius = closing < 1 ? BALL * (HORIZON / BALL) ** (1 - closing) : BALL * (1 - 0.72 * flown) * (1 - ramp(gone, 0.9, 1));
      // Out there it is a wall of light. By the time it goes past their eyes it is a line, or it would be all they saw.
      const off = gate.at.distanceTo(eye.copy(stay.at).setY(stay.at.y + owner.eye.y - owner.at.y));
      const clear = ramp(off, 0.55, 1.2);
      gate.width = closing < 1 ? 0.03 + 0.016 * gate.radius : (0.08 + 0.34 * clear) * gate.radius;
      // Once it is too small to make anything out in, it is an ember. Left open, it would be a hole in the jukebox with some far wall behind it.
      gate.shut = ramp(gate.radius / off, 0.36, 0.2);
      const far = ramp(gate.radius, 0.6, 5);
      gate.glow.copy(TUBES).multiplyScalar(closing < 1 ? ramp(gone, 0, 0.08) * (0.7 + 1.5 * far) : 0.55 + 1.7 * clear);
    },
    dispose: () => undefined,
  };
  return {
    act,
    /** Where they stand in it when the show begins. Furniture may have moved since it was built. */
    open(at: THREE.Vector3, yaw: number) {
      venue = officeVenue(office.colliders);
      stay.at.copy(at);
      stay.yaw = yaw;
      after = null;
    },
    /** Where they will stand when it lets them go. `from` is where that finds them: in here before the first note, in a place that is set in this room, or somewhere else. */
    close(at: THREE.Vector3, yaw: number, from: 'here' | 'room' | 'away') {
      venue = officeVenue(office.colliders);
      stay.at.copy(at);
      stay.yaw = yaw;
      after = { low: from === 'here' ? low : from === 'room' ? 0 : DUSK, stays: from !== 'away', gone: 0 };
    },
    lights(gone: number) {
      if (after) after.gone = gone;
    },
  };
}
export type Lobby = ReturnType<typeof lobby>;
