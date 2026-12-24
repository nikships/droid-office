import * as THREE from 'three';
import { lens, look, type MakeAct } from '../act';
import { buildGlass } from '../pill/glass';
import { WEATHER } from '../pill/weather';
import { envelope, ramp } from '../score';

const WORLDS = [WEATHER.noon, WEATHER.amber, WEATHER.peach, WEATHER.cream];
const TILTS = [0, -0.3, 0.24, -0.2];

const WALL = 51;
const FILLED = 50.36;
const START = 49.5;

/** Walls passed by a bar. The first is met on bar 51 and the second on bar 53. */
export function wallsPassed(bar: number) {
  // Constant in walls per bar, which is a constant pull in a world that shrinks by the same factor each time.
  if (bar >= WALL) return (bar - WALL) / 2;
  // The wipe opens as a growing capsule. Until it fills the frame, this pill grows with it, so its glass is the opening's edge.
  if (bar < FILLED) return -0.227 - 0.35 * (FILLED - bar) - 3 * (FILLED - bar) ** 2;
  const x = (bar - FILLED) / (WALL - FILLED);
  return THREE.MathUtils.lerp(-0.227, 0, x) + (WALL - FILLED) * (x * (1 - x) ** 2 * (0.35 - 0.3547) - x * x * (1 - x) * (0.5 - 0.3547));
}
/** The wipe's capsule starts askew and rights itself over the same beats. */
export function askew(bar: number) {
  const left = THREE.MathUtils.clamp(START + 1 - bar, 0, 1);
  return 1.1 * (left < 0.1 ? left * left * 5 : left - 0.05);
}

/** The bass is gone: one slow, weightless glide through the wall of the white pill towards the pill inside it. */
export const pill: MakeAct = (kit) => {
  const glass = buildGlass(kit, (level) => TILTS[level % TILTS.length]);
  glass.uniforms.sun.value.set(-0.5, 0.52, 0.69).normalize();
  const act = look({ bloom: 0.55, bloomThreshold: 1.05, vignette: 0.2, saturation: 1.12, exposure: 1.04 });
  return {
    id: 'pill',
    scene: glass.scene,
    look: act,
    update(cue) {
      const u = glass.uniforms;
      u.drift.value = cue.time;
      // The chorus ends against the skin of the held pill, so what opens there is already glass: a glint, then the sky inside.
      u.porcelain.value = 1 - ramp(cue.bar, 49.4, 49.8);
      u.caustic.value = 1;
      glass.weather((level) => WORLDS[level % WORLDS.length], cue.soft ? 0 : wallsPassed(cue.bar));
    },
    camera(cue, camera) {
      lens(camera, 44);
      if (cue.soft) return glass.pose(camera, 0.35, 0, 0, 0.05);
      const at = wallsPassed(cue.bar);
      const within = at - Math.floor(at);
      // The drift dies away at each wall, so the eye always goes straight through the glass.
      const loose = at < 0 ? 0 : envelope(within, 0, 0.45, 0.55, 1);
      glass.pose(camera, at, askew(cue.bar), 0.16 * loose * Math.sin(cue.beat * 0.4), 0.1 * loose);
    },
    dispose: () => glass.dispose(),
  };
};
