import { ENVELOPE_RATE, ENVELOPES } from './envelopes';
import { LYRICS, type Line } from './lyrics';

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

function through(x: number, from: 0 | 1, to: 0 | 1): number {
  let i = 1;
  while (i < ANCHORS.length - 1 && x >= ANCHORS[i][from]) i++;
  const a = ANCHORS[i - 1];
  const b = ANCHORS[i];
  return a[to] + ((x - a[from]) / (b[from] - a[from])) * (b[to] - a[to]);
}
export const beatAt = (time: number) => through(time, 0, 1);
export const timeOfBeat = (beat: number) => through(beat, 1, 0);
/** Bars count from 1, as in the published bar map. */
export const barAt = (time: number) => beatAt(time) / 4 + 1;
export const timeOfBar = (bar: number) => timeOfBeat((bar - 1) * 4);

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
export const ramp = (x: number, from: number, to: number) => {
  const k = clamp01((x - from) / (to - from));
  return k * k * (3 - 2 * k);
};
export const envelope = (x: number, a: number, b: number, c: number, d: number) => ramp(x, a, b) * (1 - ramp(x, c, d));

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

export function level(band: keyof typeof ENVELOPES, time: number): number {
  const data = ENVELOPES[band];
  const x = Math.max(0, Math.min(data.length - 1, time * ENVELOPE_RATE));
  const i = Math.floor(x);
  const a = data.charCodeAt(i) - 48;
  const b = data.charCodeAt(Math.min(data.length - 1, i + 1)) - 48;
  return (a + (b - a) * (x - i)) / 63;
}

/** Lyric words arrive with the voice; `word` is the index sung most recently. */
export function lineAt(time: number, lead = 0): { line: Line; index: number; word: number } | null {
  for (let i = LYRICS.length - 1; i >= 0; i--) {
    const line = LYRICS[i];
    if (time < line.start - lead) continue;
    const next = LYRICS[i + 1]?.start ?? Infinity;
    if (time > Math.min(next, line.end + 0.9)) return null;
    let word = -1;
    for (let w = 0; w < line.words.length; w++) if (time >= line.words[w][1]) word = w;
    return { line, index: i, word };
  }
  return null;
}

/** When a word of a lyric line is sung. Throws on a typo so a cue can't drift silently. */
export function sung(line: string, word: string, occurrence = 0): number {
  const lines = LYRICS.filter((l) => l.text.startsWith(line));
  const hit = lines[occurrence]?.words.find(([text]) => text.toLowerCase().startsWith(word.toLowerCase()));
  if (!hit) throw new Error(`No "${word}" in lyric "${line}" #${occurrence}`);
  return hit[1];
}

export type Cue = {
  time: number;
  beat: number;
  bar: number;
  /** 0 to 1 through the current beat. */
  phase: number;
  /** 1 on each kick, decaying within the beat. 0 while the kick is out. */
  kick: number;
  /** 1 on beats 2 and 4 while the drums play. */
  clap: number;
  driving: boolean;
  voice: number;
  bass: number;
  mid: number;
  air: number;
  /** Reduced motion: no strobes, held cameras, small movement. */
  soft: boolean;
  /** Word progress of the line being sung. */
  lyric: ReturnType<typeof lineAt>;
};

// Everything on stage is a pure function of this, so a seek lands on the same
// frame that playback would have reached.
export function cueAt(time: number, soft = false): Cue {
  const beat = beatAt(time);
  const bar = beat / 4 + 1;
  const phase = beat - Math.floor(beat);
  const driving = KICKS.some(([from, to]) => bar >= from && bar < to);
  const strength = soft ? 0.15 : 1;
  const count = ((Math.floor(beat) % 4) + 4) % 4;
  return {
    time,
    beat,
    bar,
    phase,
    kick: driving ? Math.exp(-5.2 * phase) * strength : 0,
    clap: driving && count % 2 === 1 ? Math.exp(-6 * phase) * strength : 0,
    driving,
    voice: level('voice', time),
    bass: level('bass', time) * (soft ? 0.4 : 1),
    mid: level('mid', time),
    air: level('air', time) * (soft ? 0.4 : 1),
    soft,
    lyric: lineAt(time),
  };
}
