import { transcribe } from '../concert/score';
import { ENVELOPE_RATE, ENVELOPES } from './envelopes';
import { LYRICS } from './lyrics';

export { envelope, ramp, type Cue } from '../concert/score';

export const DURATION = 181.28;
export const TITLE = 'BLISS (WINDOWS XP)';

// A fixed 130 BPM. The first downbeat is a kick measured in the file.
const BEAT = 60 / 130;
const FIRST = 0.4542;

/** Bars in which the four-on-the-floor kick is playing: [first, last). */
export const KICKS = [
  [9, 17],
  [21, 37],
  [39, 49],
  [53, 61],
  [69, 77],
  [79, 93],
] as const;
/** Bars count from 1. */
export const { beatAt, timeOfBeat, barAt, timeOfBar, level, lineAt, sung, cueAt } = transcribe({
  anchors: [
    [FIRST, 0],
    [FIRST + BEAT * 392, 392],
  ],
  lyrics: LYRICS,
  envelopes: ENVELOPES,
  rate: ENVELOPE_RATE,
  kicks: KICKS,
});
