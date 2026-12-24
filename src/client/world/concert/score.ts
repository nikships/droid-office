/** One word of a lyric and when it is sung, in seconds. */
export type Word = readonly [text: string, start: number, end: number];
export type Line = {
  section: string;
  text: string;
  start: number;
  end: number;
  words: readonly Word[];
  /** The scene itself spells this line out, so the overlay stays silent. */
  inScene?: true;
};

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
export const ramp = (x: number, from: number, to: number) => {
  const k = clamp01((x - from) / (to - from));
  return k * k * (3 - 2 * k);
};
export const envelope = (x: number, a: number, b: number, c: number, d: number) => ramp(x, a, b) * (1 - ramp(x, c, d));

export type Band = 'voice' | 'bass' | 'mid' | 'air';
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
  lyric: { line: Line; index: number; word: number } | null;
};

export type Recording = {
  /** Kicks measured in the file as [seconds, beat]. Beats between two anchors never drift from what is heard. */
  anchors: readonly (readonly [time: number, beat: number])[];
  lyrics: readonly Line[];
  /** Loudness, one character per sample: 0 to 63 above "0". */
  envelopes: Record<Band, string>;
  rate: number;
  /** Bars in which the kick lands on every beat: [first, last). */
  kicks: readonly (readonly [from: number, to: number])[];
};

/** Everything a show asks about its recording. Bars count from 1. */
export function transcribe({ anchors, lyrics, envelopes, rate, kicks }: Recording) {
  function through(x: number, from: 0 | 1, to: 0 | 1): number {
    let i = 1;
    while (i < anchors.length - 1 && x >= anchors[i][from]) i++;
    const a = anchors[i - 1];
    const b = anchors[i];
    return a[to] + ((x - a[from]) / (b[from] - a[from])) * (b[to] - a[to]);
  }
  const beatAt = (time: number) => through(time, 0, 1);
  const timeOfBeat = (beat: number) => through(beat, 1, 0);
  const barAt = (time: number) => beatAt(time) / 4 + 1;
  const timeOfBar = (bar: number) => timeOfBeat((bar - 1) * 4);

  function level(band: Band, time: number): number {
    const data = envelopes[band];
    const x = Math.max(0, Math.min(data.length - 1, time * rate));
    const i = Math.floor(x);
    const a = data.charCodeAt(i) - 48;
    const b = data.charCodeAt(Math.min(data.length - 1, i + 1)) - 48;
    return (a + (b - a) * (x - i)) / 63;
  }

  /** Lyric words arrive with the voice; `word` is the index sung most recently. */
  function lineAt(time: number, lead = 0): Cue['lyric'] {
    for (let i = lyrics.length - 1; i >= 0; i--) {
      const line = lyrics[i];
      if (time < line.start - lead) continue;
      const next = lyrics[i + 1]?.start ?? Infinity;
      if (time > Math.min(next, line.end + 0.9)) return null;
      let word = -1;
      for (let w = 0; w < line.words.length; w++) if (time >= line.words[w][1]) word = w;
      return { line, index: i, word };
    }
    return null;
  }

  /** When a word of a lyric line is sung. Throws on a typo so a cue can't drift silently. */
  function sung(line: string, word: string, occurrence = 0): number {
    const lines = lyrics.filter((l) => l.text.startsWith(line));
    const hit = lines[occurrence]?.words.find(([text]) => text.toLowerCase().startsWith(word.toLowerCase()));
    if (!hit) throw new Error(`No "${word}" in lyric "${line}" #${occurrence}`);
    return hit[1];
  }

  // Everything on stage is a pure function of this, so a seek lands on the same
  // frame that playback would have reached.
  function cueAt(time: number, soft = false): Cue {
    const beat = beatAt(time);
    const bar = beat / 4 + 1;
    const phase = beat - Math.floor(beat);
    const driving = kicks.some(([from, to]) => bar >= from && bar < to);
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
  return { beatAt, timeOfBeat, barAt, timeOfBar, level, lineAt, sung, cueAt };
}
export type Score = ReturnType<typeof transcribe>;
