import * as THREE from 'three';
import type { Owner } from '../../concert/owner';
import { AT } from '../clockout/times';
import { ease, max, min } from '../monuments/motion';
import type { Pose } from '../monuments/troupe';
import { local, turned, world, type Frame } from './plan';
import { COMES, LAST } from './row';
import type { Street } from './shape';

/** Metres a second at which everybody runs from the clock. */
export const PANIC = 9;
/** Arms in the air, over whatever the legs are doing. */
export const PANICKED: Pose = { armL: [-2.75, 0, -0.34], armR: [-2.75, 0, 0.34], forearmL: [-0.35, 0, 0], forearmR: [-0.35, 0, 0] };

/** Moves whoever stands in the world where the last domino is about to come down out to the nearer side of it, `more` metres clear. Null while there is nothing to fear. */
export function fromUnder(street: Street, time: number): ((at: THREE.Vector3, side: number, more: number) => void) | null {
  const years = street.find('dominoes');
  const k = years && time < AT.absolutely + 1 ? ease(time, COMES - 0.4, 0.6) : 0;
  if (!years || k <= 0) return null;
  const { last } = street.dominoes()!;
  const { x, z } = world(years, new THREE.Vector3(last.x, 0, last.z));
  const wall: Frame = { x, z, yaw: years.yaw + last.yaw };
  return (at, side, more) => {
    local(wall, at);
    const out = LAST.width / 2 + 1.4 + more;
    if (at.z > -2 && at.z < LAST.height + 2 && Math.abs(at.x) < out) at.x += (Math.sign(at.x || side) * out - at.x) * k;
    world(wall, at);
  };
}

const away = new THREE.Vector3();
const them = new THREE.Vector3();

/**
 * For whoever is still at a monument when the last domino comes down on it, or the clock goes up. `run` moves somebody standing at `feet`, in the monument's
 * own metres, away from the clock and round the owner, and says how far they have got into running, 0 to 1.
 */
export function panic(street: Street, site: Frame, owner: Owner, time: number) {
  const clock = street.find('clock');
  const fled = clock ? max(0, min(time, AT.absolutely + 0.3) - clock.since - 0.2) : 0;
  if (clock) turned(clock.yaw - site.yaw, away.set(0, 0, 1));
  local(site, them.copy(owner.at));
  const aside = fromUnder(street, time);
  return {
    bearing: Math.atan2(away.x, away.z),
    run(feet: THREE.Vector3, late: number) {
      if (aside) {
        const { y } = feet;
        aside(world(site, feet), 1, 4 * late);
        local(site, feet).setY(y);
      }
      const gone = max(0, fled - late);
      if (gone <= 0) return 0;
      feet.addScaledVector(away, PANIC * gone * ease(gone, 0, 0.5));
      const [dx, dz] = [feet.x - them.x, feet.z - them.z];
      const d = max(0.01, Math.hypot(dx, dz));
      const room = 1 + (Math.sqrt(d * d + 1) / d - 1) * ease(gone, 0, 0.3);
      feet.set(them.x + dx * room, feet.y, them.z + dz * room);
      return ease(gone, 0, 0.25);
    },
  };
}
