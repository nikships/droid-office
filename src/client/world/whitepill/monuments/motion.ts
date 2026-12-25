import { ramp } from '../score';

export const { sin, cos, abs, min, max, exp, PI, floor, sqrt } = Math;

/** 0 to 1 over `length` seconds from `at`. */
export const after = (time: number, at: number, length: number) => max(0, min(1, (time - at) / length));
export const ease = (time: number, at: number, length: number) => ramp(time, at, at + length);
/** A struck spring: 1 at rest, ringing after `at`. */
export const ring = (time: number, at: number, rate = 9, decay = 4) => (time < at ? 0 : sin((time - at) * rate) * exp(-(time - at) * decay));
