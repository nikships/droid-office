import type { ContextUsage } from '../../shared/thread-live.js';
import type { Worker } from './state.js';
const CONTEXT_SAMPLE_MS = 2000;
type Sampled = Pick<Worker, 'info' | 'transcript' | 'contextSample'>;
export type ContextSampling<W extends Sampled = Sampled> = {
  read(sessionId: string, transcript: string | undefined): Promise<ContextUsage | undefined>;
  /** Whether the worker is still the office's own, so a late read lands nowhere else. */
  current(w: W): boolean;
  changed(w: W): void;
};
/** Reads a local session's context from Droid's settings file: every few seconds while a turn runs, once after it ends, and afresh for each session (a compaction starts one). */
export function sampleContext<W extends Sampled>(w: W, now: number, io: ContextSampling<W>): void {
  const { info } = w;
  const sessionId = info.sessionId;
  if (!sessionId || info.ssh) return;
  const busy = info.status === 'working' || info.status === 'needs_input';
  let sample = w.contextSample;
  if (sample?.sessionId !== sessionId) {
    sample = w.contextSample = { sessionId, at: -Infinity, reading: false, owed: true };
    if (info.context) void (delete info.context, io.changed(w));
  }
  if (busy) sample.owed = true;
  if (sample.reading || !sample.owed || now - sample.at < CONTEXT_SAMPLE_MS) return;
  void ((sample.reading = true), (sample.at = now), (sample.owed = busy));
  const asked = sample;
  void io.read(sessionId, w.transcript).then((seen) => {
    asked.reading = false;
    if (!io.current(w) || w.contextSample !== asked || (seen?.used === info.context?.used && seen?.limit === info.context?.limit)) return;
    void (seen ? (info.context = seen) : delete info.context, io.changed(w));
  });
}
