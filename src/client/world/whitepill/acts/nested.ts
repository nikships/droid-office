import { lens, look, type MakeAct } from '../act';
import { buildGlass } from '../pill/glass';
import { LANDMARK, NO_LANDMARK } from '../pill/landmarks';
import { WEATHER } from '../pill/weather';
import { DURATION, envelope, ramp } from '../score';

/** From the last hull inwards. The camera starts at the far end and leaves through the first. */
const WORLDS = [WEATHER.white, WEATHER.cream, WEATHER.peach, WEATHER.amber, WEATHER.plum, WEATHER.night, WEATHER.white];
/** One thing from the show stands in each, so backing out plays it again from the end to the beginning. */
const STANDING = [LANDMARK.clock, LANDMARK.capsules, LANDMARK.castle, LANDMARK.branch, LANDMARK.fortyTwo, LANDMARK.booster, NO_LANDMARK];
const TILTS = [0, 0.28, -0.24, 0.32, -0.28, 0.22];
const HULL = 121;
const HOLD = 1.42;
const FIRST = 115;

/** Walls left between the eye and space. Whole numbers fall on bar lines, and each wall is passed with a push. */
export function wallsLeft(bar: number) {
  if (bar >= HULL) return -HOLD * (1 - Math.exp(-1.1 * (bar - HULL)));
  // Before the first bar line the eye waits just outside the smallest pill.
  if (bar < FIRST) return HULL - FIRST - 0.004;
  return HULL - bar - 0.004 * (1 - (bar - FIRST) / (HULL - FIRST)) - 0.0875 * Math.sin(2 * Math.PI * (bar - Math.floor(bar)));
}

/** The way back out: a wall per bar, night to white, then the dawn with one small pill above it. */
export const nested: MakeAct = async (kit) => {
  const glass = await buildGlass(kit, (level) => TILTS[level % TILTS.length]);
  const act = look({ bloom: 0.6, bloomThreshold: 1.05, vignette: 0.2, saturation: 1.1 });
  return {
    id: 'nested',
    scene: glass.scene,
    look: act,
    update(cue) {
      const u = glass.uniforms;
      const elevation = -0.3 + 0.075 * ramp(cue.bar, 120.4, 123.1);
      u.sun.value.set(0, Math.sin(elevation), -Math.cos(elevation));
      u.sunColor.value.set('#ffc98a');
      u.drift.value = cue.time;
      u.porcelain.value = ramp(cue.bar, 121.15, 122.1);
      u.veil.value = cue.soft ? envelope(cue.beat, 479, 480, 480, 481.5) : 0;
      act.exposure = 1 - ramp(cue.time, DURATION - 0.75, DURATION - 0.1);
      const at = Math.max(0, wallsLeft(cue.bar));
      glass.weather((level) => WORLDS[level % WORLDS.length], at);
      glass.landmarks((level) => STANDING[level % STANDING.length], at);
    },
    camera(cue, camera) {
      lens(camera, 44);
      if (cue.soft) return glass.pose(camera, cue.bar < HULL ? Math.floor(HULL - cue.bar) + 0.35 : -HOLD, 0, 0, 0.05);
      const at = wallsLeft(cue.bar);
      const within = at - Math.floor(at);
      const loose = at < 0 ? 0 : envelope(within, 0, 0.45, 0.55, 1);
      // Each world is hung at its own angle. The camera arrives rolled and settles level as it leaves.
      const level = Math.floor(at);
      const tilt = at < 0 ? 0 : -TILTS[(level + 1) % TILTS.length] * ramp(within, 0.15, 1);
      glass.pose(camera, at, tilt, 0.12 * loose * (level % 2 ? 1 : -1), 0.08 * loose);
    },
    dispose: () => glass.dispose(),
  };
};
