import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { LYRICS } from '../src/client/world/bliss/lyrics.js';
import { barAt, beatAt, type Cue, cueAt, DURATION, sung, timeOfBar, timeOfBeat } from '../src/client/world/bliss/score.js';

test('the bundled BLISS recording is the one its beats, words and levels were measured from', async () => {
  const track = await readFile(new URL('../src/client/audio/bliss.mp3', import.meta.url));
  assert.equal(createHash('sha256').update(track).digest('hex'), '2d0e9c810432777c0da97e964eb67b9fc4656f36cc81b19459e8cd3091777436');
});

test('every BLISS moment has a finite cue, and beats and bars only move forward', () => {
  for (const soft of [false, true]) {
    let last: Cue | null = null;
    for (let time = 0; time <= DURATION; time += 1 / 30) {
      const cue = cueAt(time, soft);
      for (const [key, value] of Object.entries(cue)) if (typeof value === 'number') assert.ok(Number.isFinite(value), `${key} at ${time}`);
      if (last) assert.ok(cue.beat > last.beat && cue.bar > last.bar, `backwards at ${time}`);
      last = cue;
    }
  }
  for (let bar = 1; bar <= 98; bar += 0.25) {
    assert.ok(Math.abs(barAt(timeOfBar(bar)) - bar) < 1e-9);
    assert.ok(Math.abs(timeOfBeat(beatAt(timeOfBar(bar))) - timeOfBar(bar)) < 1e-9);
  }
});

test('the kick drops out where the recording does', () => {
  const kick = (bar: number) => cueAt(timeOfBar(bar) + 0.001).kick;
  for (const bar of [9, 21, 39, 53, 69, 79, 92]) assert.ok(kick(bar) > 0.9, `bar ${bar}`);
  for (const bar of [8, 18, 37, 50, 61, 68, 77, 78, 93]) assert.equal(kick(bar), 0, `bar ${bar}`);
  assert.ok(cueAt(timeOfBar(40) + 0.001, true).kick < 0.2);
});

test('every BLISS word begins after the one before it, inside its line, and lasts long enough to hear', () => {
  let end = 0;
  for (const line of LYRICS) {
    assert.ok(line.start >= end - 1e-9, `"${line.text}" starts before the line before it ends`);
    assert.ok(line.end > line.start && line.end <= DURATION);
    assert.equal(line.words.map(([word]) => word).join(' '), line.text);
    let start = -1;
    for (const [word, from, to] of line.words) {
      assert.ok(from > start && to - from > 0.055 && to <= line.end + 1e-9, `"${word}" in "${line.text}" at ${from}`);
      start = from;
    }
    end = line.end;
  }
});

test('the hook lands in the same place in its bar every time', () => {
  for (const [line, word] of [
    ['Close all your windows', 'windows'],
    ['Go touch the grass', 'grass'],
    ['Bliss is a real place', 'place'],
  ]) {
    const count = LYRICS.filter(({ text, section }) => text === line && section !== 'stop').length;
    const first = barAt(sung(line, word));
    for (let i = 1; i < count; i++) {
      const at = LYRICS.filter(({ text, section }) => text === line && section !== 'stop')[i].words.find(([text]) => text === word)![1];
      const off = ((((barAt(at) - first) % 2) + 3) % 2) - 1;
      assert.ok(Math.abs(off) < 0.16, `${line} #${i} is ${off.toFixed(2)} bars out`);
    }
  }
});
