import * as THREE from 'three';
import type { Host } from '../concert/act';
import { gather, type Assembly } from '../concert/crowd/crowd';
import { surveyed } from '../concert/crowd/ground';
import { PALETTE } from './act';
import type { Mound } from './hill/shape';
import { KICKS, type Cue } from './score';

export type Gathering = Pick<
  Assembly,
  | 'present'
  | 'hype'
  | 'center'
  | 'clear'
  | 'lights'
  | 'lane'
  | 'wave'
  | 'crest'
  | 'behold'
  | 'glow'
  | 'glowColor'
  | 'daylight'
  | 'sea'
  | 'lie'
  | 'stroll'
  | 'run'
  | 'barefoot'
  | 'coarse'
  | 'front'
  | 'kerb'
  | 'detail'
  | 'owner'
  | 'bears'
  | 'fives'
  | 'room'
> & {
  /** 'field' faces the stage from +z, 'ring' surrounds it, 'lawn' lies about on the grass looking up. */
  shape: 'field' | 'ring' | 'lawn';
  /** What they stand on: the hill unless given. Pass the same function every frame; each new one is surveyed (about 20 ms) when first seen. */
  ground?: 'flat' | ((x: number, z: number) => number);
  /** A second hill that lifts whoever stands on it. */
  mound?: Mound;
};
/** The owner's own workers, by colour, standing on whatever ground the act has. */
export type Crowd = {
  group: THREE.Group;
  update(cue: Cue, gathering: Gathering): void;
  dispose(): void;
};

// The candy shells of 2001, without the headliner's tangerine.
export const STRANGERS = [PALETTE.silver, '#3f8fe8', PALETTE.lime, '#f4f7fb', PALETTE.aqua, '#7b5bd6', PALETTE.lemon, '#d8456b', PALETTE.start, '#9fc6f5'];

// A little pane of light with a title bar.
const PANE = /* glsl */ `
vec3 lampTint(vec4 dice) { return dice.y < 0.2 ? vec3(1.0, 0.86, 0.45) : mix(vec3(0.42, 0.72, 1.0), vec3(0.8, 0.93, 1.0), dice.z); }
float lampCore(vec2 q) {
  vec2 d = abs(q) - vec2(0.13, 0.1);
  float pane = 1.0 - smoothstep(0.0, 0.03, max(d.x, d.y));
  return pane * (1.0 - 0.75 * smoothstep(0.045, 0.055, q.y) * (1.0 - smoothstep(0.065, 0.075, q.y)));
}
`;

/** Only the headliner is orange in this show, so workers who are get the nearest colour that isn't. */
export function unorange(color: string): string {
  const hsl = { h: 0, s: 0, l: 0 };
  const c = new THREE.Color(color);
  c.getHSL(hsl);
  if (hsl.s < 0.35 || hsl.h < 0.015 || hsl.h > 0.145) return color;
  return `#${c.setHSL(hsl.h < 0.065 ? 0.965 : 0.158, hsl.s, hsl.l).getHexString()}`;
}

export function buildCrowd(workers: Host['workers'], heightAt: (x: number, z: number) => number, soft: boolean): Crowd {
  const ground = surveyed(heightAt);
  const crowd = gather({
    workers: workers.map(({ name, color }) => ({ name, color: unorange(color) })),
    strangers: STRANGERS.map(unorange),
    glow: PALETTE.lemon,
    kicks: KICKS,
    ground,
    lamp: PANE,
    trim: PALETTE.silver,
    budget: [22, 70, 170, 900, 1800],
    soft,
  });
  return {
    group: crowd.group,
    update(cue, { ground: on, mound, ...gathering }) {
      ground.swell(mound);
      if (on !== 'flat') ground.use(on ?? heightAt);
      crowd.update(cue, { sea: 120, ...gathering, land: on !== 'flat' });
    },
    dispose: crowd.dispose,
  };
}
