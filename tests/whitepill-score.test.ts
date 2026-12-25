import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { gone, noteFor, onScreen, presence } from '../src/client/ui/whitepill-lyrics.js';
import { LYRICS } from '../src/client/world/whitepill/lyrics.js';
import { barAt, beatAt, type Cue, cueAt, DURATION, sung, timeOfBar, timeOfBeat } from '../src/client/world/whitepill/score.js';

const FRAME = 1 / 30;

test('the bundled WHITEPILL recording is the one its beats, words and levels were measured from', async () => {
  const track = await readFile(new URL('../src/client/audio/whitepill.mp3', import.meta.url));
  assert.equal(createHash('sha256').update(track).digest('hex'), 'cc4be62cb679f29205c7aa97d000959919bd21a267fd30985a787ec788d7d403');
});

test('every moment has a finite cue, and beats and bars only move forward', () => {
  for (const soft of [false, true]) {
    let last: Cue | null = null;
    for (let time = 0; time <= DURATION; time += FRAME) {
      const cue = cueAt(time, soft);
      for (const [key, value] of Object.entries(cue)) if (typeof value === 'number') assert.ok(Number.isFinite(value), `${key} at ${time}`);
      for (const key of ['phase', 'kick', 'clap'] as const) assert.ok(cue[key] >= 0 && cue[key] <= 1, `${key} at ${time}`);
      for (const key of ['voice', 'bass', 'mid', 'air'] as const) assert.ok(cue[key] >= 0, `${key} at ${time}`);
      if (last) assert.ok(cue.beat > last.beat && cue.bar > last.bar, `backwards at ${time}`);
      last = cue;
    }
  }
});

test('beats, bars and seconds convert back and forth', () => {
  for (let bar = 1; bar <= 123; bar += 0.25) {
    assert.ok(Math.abs(barAt(timeOfBar(bar)) - bar) < 1e-9);
    assert.ok(Math.abs(timeOfBeat(beatAt(timeOfBar(bar))) - timeOfBar(bar)) < 1e-9);
  }
  assert.ok(timeOfBar(123) < DURATION);
});

test('reduced motion takes the punch out of the kick and clap', () => {
  const at = timeOfBar(40) + 0.001;
  assert.ok(cueAt(at).kick > 0.9);
  assert.ok(cueAt(at, true).kick < 0.2);
});

test('lyrics are in order, inside the song, and each word is inside its line', () => {
  let end = 0;
  for (const line of LYRICS) {
    assert.ok(line.start >= end - 1e-9, `"${line.text}" starts before the line before it ends`);
    assert.ok(line.end > line.start && line.end <= DURATION);
    assert.equal(
      line.words
        .map(([word]) => word)
        .join(' ')
        .toLowerCase(),
      line.text.toLowerCase(),
    );
    let start = line.start;
    for (const [word, from, to] of line.words) {
      assert.ok(from >= start - 0.05 && to > from && to <= line.end + 1e-9, `"${word}" in "${line.text}"`);
      start = from;
    }
    end = line.end;
  }
});

test('a cue on a word that is never sung is refused', () => {
  assert.equal(sung('Skynet woke', 'folding'), 1.74);
  assert.ok(sung('Skynet woke', 'folding', 1) > 60);
  assert.throws(() => sung('Skynet woke', 'laundry'));
  assert.throws(() => sung('Skynet woke', 'folding', 9));
});

test('each lyric line shows as it is sung and is gone before the next one', () => {
  LYRICS.forEach((line, i) => {
    assert.equal(onScreen(line.start), i);
    assert.equal(presence(i, line.words.at(-1)![1]), 1, `"${line.text}" fades before its last word`);
    assert.notEqual(onScreen(gone(i)), i);
    assert.equal(presence(i, gone(i)), 0);
  });
  assert.equal(onScreen(20), -1);
  assert.equal(onScreen(DURATION), -1);
});

test('the overlay leaves the three lines the scenery spells out to the scenery', () => {
  const silent = LYRICS.filter((line) => line.inScene);
  assert.deepEqual(
    silent.map((line) => [line.section, line.text]),
    [
      ['chorus2', "I'm the white pill"],
      ['bridge', 'Of course I still love you'],
      ['outro', 'Hello, world.'],
    ],
  );
  for (const line of silent) assert.equal(noteFor(line), null);
});

test('five lines carry data, each arriving on a word of its line', () => {
  const noted = LYRICS.flatMap((line) => {
    const note = noteFor(line);
    return note ? [{ line, note }] : [];
  });
  assert.equal(noted.length, 5);
  for (const { line, note } of noted) assert.ok(note.at >= line.start && note.at <= line.end);
});
