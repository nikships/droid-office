import { WORKER_PIVOTS } from '../../character/worker-model';
import { jog, type Pose } from '../../whitepill/monuments/troupe';

const THIGH = WORKER_PIVOTS.thighL.y - WORKER_PIVOTS.shinL.y;
const SHIN = WORKER_PIVOTS.shinL.y - WORKER_PIVOTS.footL.y;
const LEG = THIGH + SHIN;
/** The part of each leg's cycle its foot is on the ground. Under a half, so there is air between steps. */
const DOWN = 0.36;
const LEAN = 0.2;

/**
 * A run whose feet stay where they land. `steps` is how many steps' worth of ground he has covered, `step` the length
 * of one in droid lengths, and `slope` how much the ground climbs per metre ahead of him.
 * At a whole number of steps one foot is under him and the other is passing it.
 */
export function stride(steps: number, step: number, slope: number): Pose {
  const lift = -0.12 * LEG - 0.05 * LEG * Math.cos(steps * Math.PI * 2);
  const leg = (offset: number) => {
    const cycle = (steps + offset) / 2 + DOWN / 2;
    const at = cycle - Math.floor(cycle);
    const swing = Math.max(0, (at - DOWN) / (1 - DOWN));
    const eased = swing * swing * (3 - 2 * swing);
    const ahead = 2 * step * (swing > 0 ? DOWN * (eased - 0.5) : DOWN / 2 - at);
    const raised = Math.sin(swing * Math.PI);
    const under = LEG + lift - slope * ahead - 0.42 * LEG * raised * (1 - 0.4 * swing);
    const reach = Math.min(LEG * 0.999, Math.hypot(ahead, under));
    const knee = Math.PI - Math.acos((THIGH * THIGH + SHIN * SHIN - reach * reach) / (2 * THIGH * SHIN));
    const hip = -Math.atan2(ahead, under) - Math.asin((SHIN * Math.sin(knee)) / reach);
    return { thigh: hip - LEAN, shin: knee, foot: -(hip + knee) - Math.atan(slope) + 0.5 * raised * (1 - swing) };
  };
  const [left, right] = [leg(0), leg(1)];
  return {
    ...jog(steps + 0.5),
    lift,
    body: [LEAN, 0, 0],
    thighL: [left.thigh, 0, 0],
    shinL: [left.shin, 0, 0],
    footL: [left.foot, 0, 0],
    thighR: [right.thigh, 0, 0],
    shinR: [right.shin, 0, 0],
    footR: [right.foot, 0, 0],
  };
}
