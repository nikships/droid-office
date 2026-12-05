export type Pos = { x: number; y: number; z: number };

/** What the office-wide jukebox plays: a tune or a stream, and when it started on performance.now()'s clock. */
export interface JukeboxPlay {
  track: string;
  url?: string;
  /** When it started on the office's clock, which tells one play of a track from the next. */
  startedAt: number;
  since: number;
}

/** Where you hear from: your head, facing where the camera looks. */
export interface Listener extends Pos {
  fx: number;
  fz: number;
}

export type AlertKind = 'needs_input' | 'done' | 'error';

export interface Typist {
  x: number;
  z: number;
  on: boolean;
  panner: PannerNode | null;
  /** When (audio clock) the next key lands. */
  next: number;
  /** Keys left in this burst; 0 means a pause is running and the next key starts a new burst. */
  left: number;
  /** Keys left in this word. */
  word: number;
}

export interface Buffers {
  keys: AudioBuffer[];
  spaces: AudioBuffer[];
  mouse: AudioBuffer;
  steps: AudioBuffer[];
  rustle: AudioBuffer;
  brown: AudioBuffer;
  white: AudioBuffer;
}

export interface SynthKit {
  ctx: AudioContext;
  ambience: AudioNode;
  buf: Buffers;
  count(what: string): void;
}
