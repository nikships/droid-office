import * as THREE from 'three';
import { heightAt } from '../hill/shape';
import { beatAt, sung, timeOfBar } from '../score';

/** The finale on the clock. */
export const T = {
  start: timeOfBar(79),
  touch: sung('Go touch', 'touch', 2),
  grass: sung('Go touch', 'grass', 2),
  kites: sung('Close all', 'windows', 5),
  dance: timeOfBar(83),
  kneel: timeOfBar(87),
  touch2: sung('Go touch', 'touch', 3),
  plant: sung('Go touch', 'grass', 3),
  shut: timeOfBar(89),
  shuts: sung('Close all', 'windows', 7),
  bliss: sung('Bliss is', 'Bliss', 3),
  home: timeOfBar(91),
  place: sung('Bliss is', 'place', 3),
  end: timeOfBar(93),
} as const;
export const START_BEAT = beatAt(T.start);

export const on = (x: number, z: number, y = 0) => new THREE.Vector3(x, heightAt(x, z) + y, z);

/** Where the owner finds themselves: at the foot of the hill, with all of it in front of them. */
export const START = on(3, 80);
/** The meadow they have to themselves: from there to just over the crest. */
export const ROOM = { x: 3, z: 40, radius: 47 } as const;
/** Behind the hill, up to its waist in the next valley. */
export const STAGE = on(-4, -92);
