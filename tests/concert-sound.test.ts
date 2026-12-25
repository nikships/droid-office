import assert from 'node:assert/strict';
import test from 'node:test';
import { make, parts, SONG } from '../src/client/sound/concert/bake.js';
import { KINDS } from '../src/client/sound/concert/kinds.js';
import { loudness } from '../src/client/sound/concert/take.js';
import { concertSounds } from '../src/client/sound/concert-sfx.js';
import type { SynthKit } from '../src/client/sound/types.js';

const RATE = 48000;

for (const show of ['bliss', 'whitepill'] as const)
  test(`everything heard in ${show} is as loud as it says, ends in silence and never clips`, () => {
    for (const part of parts(show)) {
      const { l, r } = make(part, show, RATE);
      const name = Object.values(part).join(' ');
      const loud = Math.max(...loudness(l, r, RATE)) - SONG;
      assert.ok(Math.abs(loud - KINDS[part.kind].loud) < 0.2, `${name} is at ${loud.toFixed(1)}`);
      let most = 0;
      for (const x of [l, r]) for (const v of x) most = Math.max(most, Math.abs(v));
      assert.ok(most < 1, `${name} peaks at ${most.toFixed(2)}`);
      assert.ok(Math.abs(l[l.length - 1]) + Math.abs(r[r.length - 1]) < 1e-4, `${name} is cut off`);
    }
  });

test('no two of a kind are the same, and the same one is the same every time', () => {
  const [first, second] = parts('bliss').filter(({ kind, footing }) => kind === 'step' && footing === 'grass');
  assert.notDeepEqual(make(first, 'bliss', RATE).l, make(second, 'bliss', RATE).l);
  assert.deepEqual(make(first, 'bliss', RATE).l, make(first, 'bliss', RATE).l);
});

test('a seek forgets finished and fading takes and cancels the ducking of the old beat', async (t) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'Worker', previous);
    else Reflect.deleteProperty(globalThis, 'Worker');
  });
  class Baker {
    onmessage!: (event: { data: unknown }) => void;
    postMessage() {
      this.onmessage({ data: { part: { kind: 'bow', which: 0 }, l: new Float32Array(RATE), r: new Float32Array(RATE) } });
      this.onmessage({ data: null });
    }
    terminate() {}
  }
  Object.defineProperty(globalThis, 'Worker', { value: Baker, configurable: true });
  const node = { connect: (next: unknown) => next, disconnect() {} };
  const schedules: Map<number, number>[] = [];
  const sources: { stops: number[]; onended?: () => void }[] = [];
  const ctx = {
    state: 'running',
    sampleRate: RATE,
    currentTime: 0,
    createBuffer: () => ({ copyToChannel() {}, duration: 1 }),
    createBiquadFilter: () => ({ ...node, frequency: { setValueAtTime() {} }, Q: {} }),
    createStereoPanner: () => ({ ...node, pan: { setValueAtTime() {} } }),
    createGain() {
      const events = new Map<number, number>();
      schedules.push(events);
      const schedule = (value: number, time: number) => events.set(time, value);
      const cancelScheduledValues = (now: number) => {
        for (const time of events.keys()) if (time >= now) events.delete(time);
      };
      return { ...node, gain: { setTargetAtTime: schedule, setValueAtTime: schedule, cancelScheduledValues } };
    },
    createBufferSource() {
      const stops: number[] = [];
      const source = { ...node, playbackRate: {}, stops, start() {}, stop: (at: number) => stops.push(at) };
      sources.push(source);
      return source;
    },
  };
  const sounds = concertSounds({ ctx, buf: {}, count() {} } as unknown as SynthKit);
  await sounds.ready('bliss', new AbortController().signal);
  sounds.play('bow', 20);
  const fading = sources.at(-1)!;
  const small = schedules.find((events) => events.get(KINDS.bow.lead) === 0.5)!;
  assert.ok(small);
  ctx.currentTime = 0.1;
  sounds.hush();
  assert.deepEqual([...small], [[ctx.currentTime, 1]]);
  assert.ok(fading.stops[0] > ctx.currentTime && fading.stops[0] < 1);
  ctx.currentTime = 1;
  fading.onended?.();
  sounds.play('bow', 50);
  const finished = sources.at(-1)!;
  assert.notEqual(finished, fading);
  assert.equal(fading.stops.length, 1);
  ctx.currentTime = 3;
  sounds.clear();
  await sounds.ready('bliss', new AbortController().signal);
  sounds.play('bow', 20);
  assert.deepEqual(finished.stops, []);
  sounds.clear();
});
