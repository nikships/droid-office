import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { steadyPhase, truePhase, type SteadyPhase, type TruePhase } from '../../src/server/thread-phase.js';
import type { ThreadLivePhase, ThreadPending } from '../../src/shared/thread-live.js';
import type { ThreadEntry } from '../../src/shared/worker-thread.js';

export type LiveFacts = { working: string; label?: string; waiting?: { kind: string }; tools: { id?: string; name: string; session?: string }[]; pending?: ThreadPending[] };
type Step = { at: number; entries?: ThreadEntry[]; live: LiveFacts };
/** `ms`: how long the line stayed that way. */
export type FeedMoment = { at: number; ms: number; live: LiveFacts; entries: readonly ThreadEntry[]; phase?: ThreadLivePhase };

/** What a real turn sent its Thread: the raw facts and the entries that came with them, without the phase chosen then. */
export const loadFeed = (name: string): Step[] => JSON.parse(gunzipSync(readFileSync(new URL(`../fixtures/thread-feed/${name}.json.gz`, import.meta.url))).toString());
/** Feeds each phase at its time, and publishes again when the steadier asks for it, as the hub does. */
export function playPhases<T>(steps: readonly { at: number; now: TruePhase; from: T }[], end: number): { at: number; ms: number; from: T; phase?: ThreadLivePhase }[] {
  let state: SteadyPhase = {};
  return steps.flatMap(({ at: start, now, from }, i) => {
    const until = steps[i + 1]?.at ?? end;
    const moments = [];
    for (let at = start; at < until; ) {
      const { dueMs, ...next } = steadyPhase(state, now, at);
      state = next;
      const ms = Math.min(dueMs ?? Infinity, until - at);
      moments.push({ at, ms, from, phase: next.shown });
      at += ms;
    }
    return moments;
  });
}
export function playFeed(name: string): FeedMoment[] {
  const page = new Map<string, ThreadEntry>();
  const steps = loadFeed(name).map(({ at, entries: added = [], live }) => {
    for (const entry of added) page.set(entry.id, entry);
    const entries = [...page.values()].sort((a, b) => a.seq - b.seq);
    return { at, now: truePhase(live, entries, 0), from: { live, entries } };
  });
  return playPhases(steps, steps.at(-1)!.at + 1).map(({ from, ...moment }) => ({ ...moment, ...from }));
}
