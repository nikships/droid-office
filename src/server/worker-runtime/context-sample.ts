import { holdContextFooter, type ContextUsage } from '../../shared/thread-live.js';
import type { Worker } from './state.js';
const CONTEXT_SAMPLE_MS = 2000;
/** How long after a turn ends reading continues, for a last call Droid flushes after its status settles. */
const CONTEXT_SETTLE_MS = 6000;
type Sampled = Pick<Worker, 'info' | 'transcript' | 'contextSample'>;
export type ContextSampling<W extends Sampled = Sampled> = {
  read(sessionId: string, w: W): Promise<ContextUsage | undefined>;
  /** Whether the worker is still the office's own, so a late read lands nowhere else. */
  current(w: W): boolean;
  changed(w: W): void;
};
const sameReading = (a: ContextUsage, b: ContextUsage | undefined) => !!b && a.used === b.used && a.limit === b.limit && a.compacts === b.compacts && a.window === b.window;
/** Reads a local session's context from Droid's settings file every few seconds while a turn runs, and for a few seconds after it ends or a session starts, until the reading lands; never while idle beyond that. A missing, half-written or call-less file keeps the last reading: only a new session clears it. */
export function sampleContext<W extends Sampled>(w: W, now: number, io: ContextSampling<W>): void {
  const { info } = w;
  const sessionId = info.sessionId;
  if (!sessionId || info.ssh) return;
  const busy = info.status === 'working' || info.status === 'needs_input';
  let sample = w.contextSample;
  if (sample?.sessionId !== sessionId) {
    sample = w.contextSample = { sessionId, at: -Infinity, reading: false, busy, settleUntil: now + CONTEXT_SETTLE_MS };
    if (info.context) void (delete info.context, io.changed(w));
  }
  if (sample.busy && !busy) sample.settleUntil = now + CONTEXT_SETTLE_MS;
  sample.busy = busy;
  if (sample.reading || (!busy && now >= sample.settleUntil) || now - sample.at < CONTEXT_SAMPLE_MS) return;
  void ((sample.reading = true), (sample.at = now));
  const asked = sample;
  void io.read(sessionId, w).then((seen) => {
    asked.reading = false;
    if (!seen || !io.current(w) || w.contextSample !== asked || sameReading(seen, info.context)) return;
    // At rest, the reading that changed is the turn's last: stop until the next turn.
    if (!asked.busy) asked.settleUntil = 0;
    void ((info.context = seen), io.changed(w));
  });
}
/** Publishes the share Droid's footer shows (`context: N%`, parsed once per screen by `readLiveScreen`) as the worker's `contextPercent`. A footer covered for a moment (a menu, a dialog) keeps its last share for a minute; a new session starts over. Answers whether it changed. */
export function sampleFooter(w: Pick<Worker, 'info' | 'contextFooter'>, percent: number | undefined, now: number): boolean {
  const { info } = w;
  const sessionId = info.sessionId ?? '';
  const held = holdContextFooter(w.contextFooter?.sessionId === sessionId ? w.contextFooter.held : undefined, percent, now);
  w.contextFooter = { sessionId, held };
  if (held.percent === info.contextPercent) return false;
  if (held.percent === undefined) delete info.contextPercent;
  else info.contextPercent = held.percent;
  return true;
}
/** Drops the footer share when the worker's terminal stops being read. Answers whether there was one. */
export function clearFooter(w: Pick<Worker, 'info' | 'contextFooter'>): boolean {
  w.contextFooter = undefined;
  return w.info.contextPercent !== undefined && (delete w.info.contextPercent, true);
}
