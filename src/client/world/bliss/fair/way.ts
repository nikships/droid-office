import * as THREE from 'three';
import { heightAt, liftAt, type Mound } from '../hill/shape';
import { beatAt, sung, timeOfBar } from '../score';

/** The finale on the clock. */
export const T = {
  start: timeOfBar(79),
  touch: sung('Go touch', 'touch', 2),
  grass: sung('Go touch', 'grass', 2),
  kites: sung('Close all', 'windows', 5),
  dance: timeOfBar(83),
  /** It starts to come down, and is on its knees. */
  down: sung('Close all', 'windows', 6),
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

/** The hollow the pond lies in, and the height its water stands at. */
export const POND: Mound & { level: number } = { at: { x: 20, z: 47 }, radius: 15, high: 1.3, level: -0.56 };
/** The ground of the festival, before the second hill comes up. */
export const land = (x: number, z: number) => heightAt(x, z) - liftAt(POND, x, z);
export const on = (x: number, z: number, y = 0) => new THREE.Vector3(x, land(x, z) + y, z);

/** Where the owner finds themselves: at the foot of the hill, with all of it in front of them. */
export const START = on(3, 77);
/** The meadow they have to themselves: from there to just over the crest. */
export const ROOM = { x: 3, z: 40, radius: 47 } as const;
/** Behind the hill, up to its knees in the next valley. */
export const STAGE = on(-4, -66);

/** Four springy leaves on the way in, each with somewhere of its own to throw people. */
export const CLOVER = { x: 3, z: 64.5 } as const;
/** The top of the slide and of the stairs: the middle of a landing, `y` metres above the sea. */
export const PERCH = { x: -18, y: 15.6, z: 3.4, radius: 1.7 } as const;
