import { gather, type Assembly, type Crowd as Shared } from '../concert/crowd/crowd';
import { PALETTE, type Kit } from './act';
import { VALLEY } from './crowd/land';
import { KICKS } from './score';

export type Gathering = Omit<Assembly, 'shape' | 'lie' | 'stroll' | 'run' | 'barefoot'> & {
  /** 'ring' surrounds the stage, 'field' faces it from +z, 'float' drifts weightless around it. */
  shape: 'ring' | 'field' | 'float';
};
export type Crowd = Shared<Gathering>;

const STRANGERS = [PALETTE.orange, PALETTE.poppy, PALETTE.gold, PALETTE.wheat, PALETTE.cream, PALETTE.white, '#d9622b', '#f08a4b', '#c4141c', PALETTE.mint, PALETTE.sky, '#f7b2a0'];

// A white pill held up like a lighter: a capsule and its halo.
const PILL = /* glsl */ `
vec3 lampTint(vec4 dice) { return dice.y < 0.14 ? vec3(1.0, 0.36, 0.2) : dice.y > 0.88 ? vec3(0.45, 0.85, 1.0) : mix(vec3(1.0, 0.62, 0.26), vec3(1.0, 0.88, 0.68), dice.z); }
float lampCore(vec2 q) { q.y -= clamp(q.y, -0.09, 0.09); return 1.0 - smoothstep(0.05, 0.1, length(q)); }
`;

export const buildCrowd = (workers: Kit['host']['workers'], soft: boolean): Crowd => gather({ workers, strangers: STRANGERS, glow: PALETTE.gold, kicks: KICKS, ground: VALLEY, lamp: PILL, soft });
