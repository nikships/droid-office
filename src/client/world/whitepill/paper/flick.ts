import type * as THREE from 'three';

/** What the concerts pull with, and what the air takes from whoever flies through it. */
const [GRAVITY, AIR] = [18, 0.3];
/** Metres over the higher end that the throw goes, where nothing is in the way. */
const OVER = 4.6;
/** Metres that the boots clear the sheet by. */
const CLEAR = 0.4;
const STEPS = 80;

/**
 * The throw that has somebody at `to` in so many seconds. It goes over whatever the sheet has in the way: whoever is down
 * in a fold would otherwise fly into the next one. The higher it goes the harder it has to pull, as `gravity`, to be in time.
 */
export function flung(from: THREE.Vector3, to: THREE.Vector3, takes: number, ground: (x: number, z: number) => number) {
  const air = AIR / (1 - Math.exp(-AIR * takes));
  const [x, z] = [(to.x - from.x) * air, (to.z - from.z) * air];
  const least = Math.max(from.y, to.y) + OVER;
  for (let top = least; ; top += 0.5) {
    const pull = (2 * (Math.sqrt(top - from.y) + Math.sqrt(top - to.y)) ** 2) / takes ** 2;
    const y = Math.sqrt(2 * pull * (top - from.y));
    const clears = (_: unknown, n: number) => {
      const t = (takes * (n + 1)) / (STEPS + 1);
      const gone = (1 - Math.exp(-AIR * t)) / AIR;
      return from.y + y * t - (pull * t * t) / 2 > ground(from.x + x * gone, from.z + z * gone) + CLEAR * Math.min(1, 6 * t);
    };
    // The last third is over the place they come down on, which has made room for them by then.
    if (top > least + 20 || Array.from({ length: Math.ceil(STEPS * 0.66) }).every(clears)) return { x, y, z, gravity: pull / GRAVITY };
  }
}

/** The push that keeps somebody who steers on the way from coming down more than `reach` metres from `to`, with so many seconds left. */
export function steadied(at: THREE.Vector3, velocity: THREE.Vector3, to: THREE.Vector3, left: number, reach: number) {
  const more = (1 - Math.exp(-AIR * left)) / AIR;
  const [x, z] = [at.x + velocity.x * more - to.x, at.z + velocity.z * more - to.z];
  const off = Math.hypot(x, z);
  const back = off > reach ? (reach / off - 1) / more : 0;
  return { x: x * back, z: z * back };
}
