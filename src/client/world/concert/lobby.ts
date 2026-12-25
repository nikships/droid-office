import * as THREE from 'three';
import { JUKEBOX } from '../../../shared/layout';
import { look, type Act, type Host } from './act';
import { ramp } from './score';
import { officeVenue, type Venue } from './venue';

/** The hands' own light, which the office turns down indoors. */
export const shade = (level: number) => 0.25 + 0.75 * level;

/** The live office as it is, for the moments either side of a show. Nothing in it is borrowed or changed. */
export function lobby(office: NonNullable<Host['office']>, opens: number) {
  let venue: Venue = officeVenue(office.colliders);
  /** How far down the lights still were when they left, and how much of the way back is behind them. */
  let after: { low: number; gone: number } | null = null;
  let low = 0;
  const eye = new THREE.Vector3();
  const grade = look();
  const stay = { at: new THREE.Vector3(), yaw: 0 };
  const act: Act = {
    id: 'office',
    scene: office.scene,
    look: grade,
    spawn: () => stay,
    venue: () => venue,
    focus: (_, out) => out.set(JUKEBOX.x, 1.2, JUKEBOX.z),
    press: () => !!after,
    update(cue, owner) {
      // The house lights go down before the first note, and are already up for whoever comes back.
      low = after ? after.low * (1 - after.gone) : ramp(cue.time, opens, opens * 0.55) * (cue.soft ? 0.6 : 1);
      Object.assign(grade, { film: low, exposure: 1 - 0.74 * low, bloom: 1.6 * low, bloomThreshold: 0.55, saturation: 1 + 0.1 * low, vignette: 0.5 * low, grain: 0 });
      grade.tint.setRGB(1, 1 - 0.07 * low, 1 - 0.16 * low);
      grade.hands.setScalar(shade(office.sky.lightAt(eye.copy(owner.eye))) * (1 - 0.6 * low));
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
    /** Where they will stand when it lets them go. `here` when they never got out of the office. */
    close(at: THREE.Vector3, yaw: number, here: boolean) {
      venue = officeVenue(office.colliders);
      stay.at.copy(at);
      stay.yaw = yaw;
      after = { low: here ? low : 0, gone: 0 };
    },
    lights(gone: number) {
      if (after) after.gone = gone;
    },
  };
}
export type Lobby = ReturnType<typeof lobby>;
