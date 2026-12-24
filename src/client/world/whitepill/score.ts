import { transcribe } from '../concert/score';
import { ENVELOPE_RATE, ENVELOPES } from './envelopes';
import { LYRICS } from './lyrics';

export { envelope, ramp, type Cue } from '../concert/score';

export const DURATION = 234.8;
export const TITLE = 'WHITEPILL';

// The recording speeds up from 124 to 126 BPM. Each anchor is a kick measured in
// the file, so a beat between two anchors never drifts from what is heard.
const ANCHORS = [
  [0.089, 0],
  [15.564, 32],
  [31.04, 64],
  [73.592, 152],
  [100.532, 208],
  [123.6, 256],
  [146.084, 303],
  [157.552, 327],
  [188.512, 392],
  [218.956, 456],
  [234.18, 488],
] as const;

/** Bars in which the four-on-the-floor kick is playing: [first, last). */
export const KICKS = [
  [9, 15],
  [17, 33],
  [39, 50],
  [53, 67],
  [77, 81],
  [83, 89],
  [99, 111],
  [115, 121],
] as const;

/** Bars count from 1, as in the published bar map. */
export const { beatAt, timeOfBeat, barAt, timeOfBar, level, lineAt, sung, cueAt } = transcribe({ anchors: ANCHORS, lyrics: LYRICS, envelopes: ENVELOPES, rate: ENVELOPE_RATE, kicks: KICKS });
