import assert from 'node:assert/strict';
import test from 'node:test';
import { type ConcertDriver, type ConcertState, createConcertAutomation, type Steering } from '../src/client/concert-automation.js';

/** A show with nothing drawn, whose song goes on a tenth of a second every time somebody looks at it. */
function theatre() {
  const held: (Steering | null)[] = [];
  const sought: number[] = [];
  let windows = 0;
  let presses = 0;
  let starts = true;
  const now: ConcertState = {
    show: null,
    phase: 'off',
    blocked: false,
    time: null,
    place: null,
    prompt: null,
    owner: null,
    seam: null,
    gpuMs: null,
    places: [
      { id: 'desk', title: 'Dancing on your desktop', at: 10.123 },
      { id: 'windows', title: 'Close all your windows', at: 40 },
      { id: 'closing', title: 'Close all your windows', at: 140 },
    ],
  };
  const driver: ConcertDriver = {
    state: () => {
      if (now.phase === 'playing') now.time = (now.time ?? 0) + 0.1;
      return { ...now };
    },
    async open(show) {
      if (starts) Object.assign(now, { show, phase: 'playing', time: 0, owner: { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, size: 1, speed: 0, mode: 'walk', grounded: true, riding: false } });
    },
    seek: (time) => void sought.push(time),
    steer: (steering) => void held.push(steering),
    focus: () => ({ yaw: 1, pitch: 0.2 }),
    look: ({ yaw, pitch }) => void Object.assign(now.owner!, { yaw, pitch }),
    press: () => void presses++,
    pause: () => void (now.phase = 'paused'),
    resume: () => void (now.phase = 'playing'),
    leave: () => void Object.assign(now, { show: null, phase: 'off', owner: null }),
  };
  const concert = createConcertAutomation(driver, {
    busy: () => null,
    closeAll: () => void windows++,
    settle: async () => undefined,
    async until(done) {
      for (let i = 0; i < 1000; i++) {
        if (done()) return true;
        await null;
      }
      return false;
    },
  });
  return { concert, now, held, sought, presses: () => presses, windows: () => windows, wontStart: () => void (starts = false) };
}

test('a script goes to a place by id, by title or by the second, and is told what there is when it asks wrong', async () => {
  const { concert, sought } = theatre();
  await assert.rejects(concert.goTo('desk'), /No show is on/);
  await concert.open('bliss');
  await concert.goTo('desk', { after: 2 });
  await concert.goTo('dancing on your desktop');
  await concert.goTo(31.5);
  assert.deepEqual(sought, [12.123, 10.123, 31.5]);
  await assert.rejects(concert.goTo('Close all your windows'), /windows or closing: use the id/);
  await assert.rejects(concert.goTo('kitchen'), /one of desk, windows, closing/);
});

test('invalid concert commands never reach the camera, clock or movement keys', async () => {
  const { concert, now, held, sought } = theatre();
  await concert.open('bliss');
  await assert.rejects(concert.look(JSON.parse('{"yaw":"left"}')), /angle/);
  await assert.rejects(concert.look({ pitch: NaN }), /angle/);
  await assert.rejects(concert.walk(JSON.parse('{"right":"up"}')), /direction/);
  await assert.rejects(concert.walk({ seconds: Infinity }), /seconds/);
  await assert.rejects(concert.goTo('desk', { after: -12 }), /seconds/);
  await assert.rejects(concert.goTo('desk', JSON.parse('{"after":"2"}')), /seconds/);
  assert.equal(now.owner!.yaw, 0);
  assert.equal(now.owner!.pitch, 0);
  assert.deepEqual(held, []);
  assert.deepEqual(sought, []);
  await concert.goTo('windows', { after: -2 });
  assert.deepEqual(sought, [38]);
});

test('a script walks for seconds of the song, and always lets go of the keys', async () => {
  const { concert, now, held } = theatre();
  await concert.open('bliss');
  const from = now.time!;
  await concert.walk({ run: true, seconds: 3 });
  assert.ok(now.time! >= from + 3 && now.time! < from + 5, `walked until ${now.time}`);
  assert.deepEqual(held, [{ ahead: 1, right: 0, run: true, jump: false, down: false }, null]);
  await concert.pause();
  await assert.rejects(concert.walk(), /paused/);
  await concert.resume();
  const walking = concert.walk({ seconds: 1e6 });
  now.phase = 'paused';
  await assert.rejects(walking, /paused/);
  assert.equal(held.at(-1), null);
});

test('a show that does not start, or is already on, is an error and not a silence', async () => {
  const { concert, wontStart } = theatre();
  await concert.open('whitepill');
  await assert.rejects(concert.open('bliss'), /One show at a time: whitepill is playing/);
  assert.equal((await concert.leave()).phase, 'off');
  wontStart();
  await assert.rejects(concert.open('bliss'), /did not start/);
});
