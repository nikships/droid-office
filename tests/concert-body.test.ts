import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { Body, STILL, type Input } from '../src/client/world/concert/body.js';
import { air, heard } from '../src/client/world/concert/heard.js';
import { bearing, footprint, newOwner, Trail, watch } from '../src/client/world/concert/owner.js';
import { link, lower } from '../src/client/world/concert/seam.js';
import type { Venue } from '../src/client/world/concert/venue.js';

const DT = 1 / 60;
const FLOOR: Venue = { ground: () => 0 };
const go = (over: Partial<Input> = {}): Input => ({ ...STILL, ...over });
function live(body: Body, venue: Venue | ((time: number) => Venue), seconds: number, input: Input, each?: (time: number) => void) {
  for (let time = 0; time < seconds; time += DT) {
    body.step(DT, input, typeof venue === 'function' ? venue(time) : venue);
    each?.(time);
  }
}

test('the owner walks where they look, jumps, and comes back down onto the same ground', () => {
  const body = new Body();
  body.place(new THREE.Vector3(0, 0, 0), 0);
  live(body, FLOOR, 1, go({ ahead: 1 }));
  assert.ok(body.pos.z < -2 && Math.abs(body.pos.x) < 1e-6, `ended at ${body.pos.toArray()}`);
  let high = 0;
  live(body, FLOOR, 0.1, go({ jump: true }));
  live(body, FLOOR, 1.5, go(), () => (high = Math.max(high, body.pos.y)));
  assert.ok(high > 0.6 && high < 2, `jumped ${high} m`);
  assert.equal(body.pos.y, 0);
  assert.ok(body.grounded);
});

test('a wall stops them at any speed and any size, and they slide along it', () => {
  for (const size of [0.1, 1, 12]) {
    const wall: Venue = { ground: () => 0, size, solids: [{ x: 0, z: -4 * size, half: [50 * size, 0.1 * size], top: 5 * size }] };
    const body = new Body();
    body.place(new THREE.Vector3(0, 0, 0), 0.5, size);
    live(body, wall, 4, go({ ahead: 1, run: true, yaw: 0.5 }));
    assert.ok(body.pos.z > -4 * size, `size ${size} went through to ${body.pos.z}`);
    assert.ok(body.pos.x < -3 * size, `size ${size} stuck to it at ${body.pos.x}`);
  }
});

test('the edge of a place never leads somebody in the air into a wall, where they would come out on top of it', () => {
  for (const size of [0.1, 1, 12]) {
    const step: Venue = { ground: (x) => (x >= 0 ? 2.6 * size : 0), size, bounds: { x: 40 * size, z: 0, radius: 39.5 * size } };
    const body = new Body();
    body.place(new THREE.Vector3(-0.8 * size, 0, 0), 0, size);
    body.launch(0, 6 * size, 0);
    let was = body.pos.y;
    live(body, step, 2, go(), () => {
      assert.ok(body.pos.y - was < 0.15 * size, `size ${size} was put ${(body.pos.y - was) / size} up in a frame`);
      was = body.pos.y;
    });
    assert.ok(body.grounded && body.pos.x < 0 && body.pos.y === 0, `size ${size} ended at ${body.pos.toArray()}`);
  }
});

const SIZES = [0.02, 1, 50];
/** Lives a script and says how high the feet got, in the owner's sizes. */
function leap(body: Body, venue: Venue, seconds: number, act: (time: number) => Partial<Input>) {
  const from = body.pos.y;
  let high = 0;
  for (let time = 0; time < seconds; time += DT) {
    body.step(DT, go(act(time)), venue);
    high = Math.max(high, body.pos.y - from);
  }
  return high / body.size;
}

test('a ceiling stops a jump, and one that slides in over somebody in the air does not slam them down', () => {
  const slab = (x: number): Venue => ({ ground: () => 0, solids: [{ x, z: 0, half: [3, 3], bottom: 2.1, top: 2.4 }] });
  const under = new Body();
  under.place(new THREE.Vector3(), 0);
  assert.ok(leap(under, slab(0), 1, () => ({ jump: true })) < 0.45);
  const beside = new Body();
  beside.place(new THREE.Vector3(), 0);
  let fastest = 0;
  live(
    beside,
    (time) => slab(6 - time * 9),
    0.5,
    go({ jump: true }),
    () => (fastest = Math.max(fastest, -beside.velocity.y)),
  );
  assert.ok(fastest < 6, `knocked down at ${fastest} m/s`);
});

test('something wide that sinks onto the head of somebody in the air takes them down with it, not out at its side', () => {
  for (const size of SIZES)
    for (const mode of ['walk', 'fly'] as const) {
      const body = new Body();
      body.place(new THREE.Vector3(0, mode === 'fly' ? size : 0, 0), 0, size);
      const slab = (time: number): Venue => ({ ground: () => 0, mode, size, solids: [{ x: 0.5 * size, z: 0, half: [4.5 * size, 2.5 * size], bottom: (2.75 - 0.35 * time) * size, top: (3 - 0.35 * time) * size }] });
      let [aside, met] = [0, false];
      const was = body.pos.clone();
      live(body, slab, 0.9, go({ jump: true }), () => {
        aside = Math.max(aside, Math.hypot(body.pos.x - was.x, body.pos.z - was.z));
        met ||= body.cues.some(({ kind }) => kind === 'bump');
        was.copy(body.pos);
      });
      assert.ok(mode === 'fly' || met, `size ${size} never reached it`);
      assert.ok(aside < 1e-3 * size, `size ${size} in ${mode} went ${(aside / size).toFixed(2)} sizes aside in a frame`);
    }
});

test('they get going and stop with a little weight, and move the same at every size', () => {
  for (const size of SIZES) {
    const venue: Venue = { ground: () => 0, size };
    const body = new Body();
    body.place(new THREE.Vector3(), 0, size);
    body.step(DT, go({ ahead: 1, run: true }), venue);
    const first = body.velocity.length() / size;
    assert.ok(first > 0.5 && first < 4, `set off at ${first} at size ${size}`);
    live(body, venue, 0.3, go({ ahead: 1, run: true }));
    assert.ok(body.velocity.length() / size > 7, `only ${body.velocity.length() / size} after a third of a second`);
    const from = body.pos.z;
    live(body, venue, 0.6, go());
    const slid = (from - body.pos.z) / size;
    assert.ok(slid > 0.1 && slid < 0.8, `slid ${slid}`);
    assert.ok(body.velocity.length() / size < 0.01);
  }
});

test('a jump is as high for a mouse as for a giant, and lower for a tap than for a held key', () => {
  const heights = SIZES.map((size) => {
    const venue: Venue = { ground: () => 0, size };
    const jump = (held: number) => {
      const body = new Body();
      body.place(new THREE.Vector3(), 0, size);
      return leap(body, venue, 1.4, (time) => ({ jump: time < held }));
    };
    return [jump(0.6), jump(0.05)];
  });
  for (const [held, tapped] of heights) {
    assert.ok(held > 1.05 && held < 1.25, `held ${held}`);
    assert.ok(tapped > 0.5 && tapped < 0.75 * held, `tapped ${tapped}`);
  }
});

test('a jump asked for a moment early or a moment late still happens, and a late one only once', () => {
  const early = new Body();
  early.place(new THREE.Vector3());
  let jumps = 0;
  // Down again after 0.71 s. The key goes down and up before that.
  live(early, FLOOR, 0.1, go({ jump: true }));
  for (let time = 0.1; time < 1.4; time += DT) {
    early.step(DT, go({ jump: early.over < 0.45 && early.velocity.y < 0 && early.over > 0.2 }), FLOOR);
    jumps += early.cues.filter(({ kind }) => kind === 'jump').length;
  }
  assert.equal(jumps, 1);

  const ledge: Venue = { ground: (_, z) => (z > -3 ? 5 : 0), edge: 'fall' };
  const late = (wait: number) => {
    const body = new Body();
    body.place(new THREE.Vector3(0, 5, 0));
    let count = 0;
    for (let time = 0; time < 2 && body.pos.y > 1; time += DT) {
      body.step(DT, go({ ahead: 1, run: true, jump: body.air > wait }), ledge);
      count += body.cues.filter(({ kind }) => kind === 'jump').length;
    }
    return count;
  };
  assert.equal(late(0.05), 1);
  assert.equal(late(0.3), 0);
});

test('in the air they keep their speed, can turn it, and cannot steer past a run', () => {
  const body = new Body();
  body.place(new THREE.Vector3(0, 60, 0));
  body.launch(0, 10, -14);
  live(body, FLOOR, 0.5, go());
  assert.ok(body.velocity.z < -11, `lost it: ${body.velocity.z}`);
  live(body, FLOOR, 0.5, go({ ahead: 1, run: true }));
  assert.ok(body.velocity.z > -14.5, `gained ${body.velocity.z}`);
  live(body, FLOOR, 0.8, go({ ahead: -1, run: true }));
  assert.ok(body.velocity.z > 3, `could not turn: ${body.velocity.z}`);
});

test('whoever is thrown at a wall comes back off it, and one press by a wall kicks away from it', () => {
  const wall: Venue = { ground: () => 0, solids: [{ x: 0, z: -6, half: [20, 0.5], top: 30 }] };
  const thrown = new Body();
  thrown.place(new THREE.Vector3(0, 8, 0));
  thrown.launch(0, 6, -20);
  live(thrown, wall, 0.5, go());
  assert.ok(thrown.velocity.z > 2 && thrown.pos.z > -5.2, `stuck at ${thrown.pos.z}, ${thrown.velocity.z}`);

  const body = new Body();
  body.place(new THREE.Vector3(0, 0, -3));
  let kicks = 0;
  let high = 0;
  for (let time = 0; time < 3; time += DT) {
    body.step(DT, go({ ahead: time < 0.8 ? 1 : 0, run: true, jump: Math.floor(time / 0.2) % 2 === 1 }), wall);
    high = Math.max(high, body.pos.y);
    if (body.over > 0.3) kicks += body.cues.filter(({ kind }) => kind === 'jump').length;
  }
  assert.ok(kicks >= 1 && kicks <= 2, `${kicks} kicks`);
  assert.ok(high > 1.3 && high < 4, `climbed ${high}`);
});

test('an awning throws whoever lands on it back up, less each time, and further for a held key', () => {
  const awning: Venue = { ground: () => 0, solids: [{ x: 0, z: 0, half: [3, 3], top: 2, bounce: 0.8 }] };
  const drop = (jump: boolean, soft = false) => {
    const body = new Body(soft);
    body.place(new THREE.Vector3(0, 8, 0));
    body.grounded = false;
    const tops: number[] = [];
    let was = 0;
    live(body, awning, 12, go({ jump }), () => {
      if (was > 0 && body.velocity.y <= 0) tops.push(body.pos.y - 2);
      was = body.velocity.y;
    });
    return { tops, body };
  };
  const { tops, body } = drop(false);
  assert.ok(tops[0] > 3 && tops[0] < 5 && tops[1] < tops[0], `rose ${tops}`);
  assert.ok(body.grounded, 'it has to end');
  assert.ok(drop(true).tops[0] > tops[0] * 1.1);
  assert.ok(drop(false, true).tops[0] < tops[0] * 0.6);
});

test('a mattress takes their feet down at the speed they land with and up again, at any frame rate and with jump held', () => {
  for (const dt of [1 / 30, 1 / 60, 1 / 120])
    for (const jump of [false, true]) {
      const body = new Body();
      body.place(new THREE.Vector3(0, 9, 0));
      body.grounded = false;
      let landed = Number.NaN;
      let speed = 0;
      let lowest = 0;
      for (let time = 0; time < 1.6; time += dt) {
        const age = time - landed;
        const k = age > 0 ? (age * speed) / 3.2 : 0;
        if (k > 1.9) break;
        const deep = 1.6 * (1 - (1 - k) ** 2);
        body.step(dt, go({ jump }), { ground: () => -deep, jump: 0 });
        const hit = body.cues.find(({ kind }) => kind === 'land');
        if (hit && Number.isNaN(landed)) [landed, speed] = [time, hit.strength];
        else if (landed > 0) assert.ok(body.grounded && Math.abs(body.pos.y + deep) < 1e-6, `${body.pos.y + deep} m over it, ${jump}, ${dt}`);
        lowest = Math.min(lowest, body.pos.y);
      }
      assert.ok(speed > 15 && lowest < -1.5, `came down at ${speed} and sank ${lowest}`);
    }
});

test('somebody falling fast comes down on a thin roof, wherever over it they are, and not out of its side', () => {
  const roof: Venue = { ground: () => 0, mode: 'fall', gravity: 4, solids: [{ x: 0, z: 0, half: [3, 3], bottom: 4, top: 4.3 }] };
  for (let from = 90; from < 92; from += 0.1) {
    const body = new Body();
    body.place(new THREE.Vector3(2, from, 0));
    body.grounded = false;
    while (!body.grounded) body.step(DT, go(), roof);
    assert.deepEqual([body.pos.x, body.pos.y], [2, 4.3], `dropped from ${from}`);
  }
});

test('a moving floor and a turning one take them along, and a jump off keeps the speed', () => {
  const lorry: Venue = { ground: () => 0, solids: [{ x: 0, z: 0, half: [40, 40], top: 1, moves: new THREE.Vector3(6, 0, 0) }] };
  const body = new Body();
  body.place(new THREE.Vector3(0, 1, 0));
  live(body, lorry, 0.5, go());
  live(body, lorry, 0.4, go({ jump: true }));
  assert.ok(body.over > 0.3 && body.velocity.x > 5, `left behind at ${body.velocity.x}`);
  while (!body.grounded) body.step(DT, go(), lorry);
  live(body, lorry, 0.1, go());
  assert.ok(Math.abs(body.velocity.x - 6) < 0.5, `skidded on it at ${body.velocity.x}`);

  const table: Venue = { ground: () => 0, solids: [{ x: 0, z: 0, radius: 5, top: 1, turns: Math.PI / 2 }] };
  body.place(new THREE.Vector3(0, 1, -3), 0);
  live(body, table, 1, go());
  assert.ok(body.pos.distanceTo(new THREE.Vector3(-3, 1, 0)) < 0.2, `taken to ${body.pos.toArray()}`);
  assert.equal(body.yaw, 0);
});

test('they slide down what is slick, faster and faster, and stand still on the same slope when it is dry', () => {
  const hill = (slick: number): Venue => ({ ground: (_, z) => 200 + 0.5 * z, slick });
  const body = new Body();
  body.place(new THREE.Vector3(0, 200, 0));
  live(body, hill(0), 1, go());
  assert.ok(body.pos.length() - 200 < 1e-3 && !body.sliding);
  live(body, hill(1), 1, go());
  const early = body.velocity.length();
  live(body, hill(1), 1, go());
  assert.ok(early > 4 && body.velocity.length() > early * 1.5, `${early}, then ${body.velocity.length()}`);
  assert.ok(body.sliding > 0.9 && body.grounded);
});

test('a dive is faster than level flight, pays for itself on the way out, and ends when they let go', () => {
  const sky: Venue = { ground: () => -Infinity, mode: 'fly' };
  const body = new Body();
  body.place(new THREE.Vector3(0, 500, 0));
  live(body, sky, 3, go({ ahead: 1 }));
  const level = body.velocity.length();
  live(body, sky, 2, go({ ahead: 1, pitch: -1.2 }));
  const dive = body.velocity.length();
  assert.ok(dive > level * 1.4, `${level}, then ${dive}`);
  live(body, sky, 0.7, go({ ahead: 1, pitch: 0 }));
  assert.ok(body.velocity.length() > level * 1.1, `threw it away: ${body.velocity.length()}`);
  live(body, sky, 5, go());
  assert.ok(body.velocity.length() < 0.2);
});

test('falling, a tuck drops faster and a spread slower', () => {
  const settled = (over: Partial<Input>) => {
    const body = new Body();
    body.place(new THREE.Vector3(0, 5000, 0));
    live(body, { ground: () => -Infinity, mode: 'fall' }, 6, go(over));
    return -body.velocity.y;
  };
  const plain = settled({});
  assert.ok(settled({ run: true }) > plain * 1.2);
  assert.ok(settled({ jump: true }) < plain * 0.7);
});

test('the view never leaves its place by much, and not at all in reduced motion', () => {
  const camera = new THREE.PerspectiveCamera(60, 1.6);
  const look = (soft: boolean) => {
    const body = new Body(soft);
    body.place(new THREE.Vector3(0, 30, 0));
    body.grounded = false;
    const worst = { drop: 0, rise: 0, bank: 0, nod: 0, step: 0 };
    let last = new THREE.Vector3();
    let was = body.pos.clone();
    for (let time = 0; time < 6; time += DT) {
      const yaw = 2 * Math.sin(time * 3);
      body.step(DT, go({ ahead: 1, run: true, yaw, right: Math.sin(time * 5) }), FLOOR);
      body.see(camera);
      const eye = camera.position.y - body.pos.y;
      worst.drop = Math.max(worst.drop, 1.4 - eye);
      worst.rise = Math.max(worst.rise, eye - 1.4);
      worst.bank = Math.max(worst.bank, Math.abs(camera.rotation.z));
      worst.nod = Math.max(worst.nod, Math.abs(camera.rotation.x));
      if (time > 0) worst.step = Math.max(worst.step, camera.position.clone().sub(last).sub(body.pos).add(was).length());
      last = camera.position.clone();
      was = body.pos.clone();
    }
    return worst;
  };
  const usual = look(false);
  assert.ok(usual.drop > 0.3 && usual.drop < 0.95, `ducked ${usual.drop}`);
  assert.ok(usual.rise < 0.2 && usual.bank < 0.3 && usual.nod < 0.5 && usual.step < 0.12, JSON.stringify(usual));
  const soft = look(true);
  assert.ok(soft.drop < 0.02 && soft.rise < 0.04 && soft.bank === 0 && soft.nod === 0, JSON.stringify(soft));
});

test('jumping as a foot lands on a stair does not stack two rises in a frame', () => {
  const body = new Body();
  const stair = { ground: (x: number) => (x > 0 ? 0.29 : 0) };
  body.place(new THREE.Vector3(-0.005, 0, 0));
  body.step(DT, go({ right: 1, jump: true }), stair);
  assert.ok(body.pos.x > 0 && body.pos.y >= 0.29 && body.pos.y <= 0.3);
  assert.ok(body.cues.some(({ kind }) => kind === 'jump'));
  assert.ok(!body.grounded && !body.cues.some(({ kind }) => kind === 'land'));
  live(body, stair, 0.3, go({ jump: true }));
  assert.ok(body.pos.y > 1.3);
});

test('being pushed over a stair by a moving boundary does not make still ground throw the owner', () => {
  const body = new Body();
  body.place(new THREE.Vector3(-0.1, 0, 0));
  let edge = -0.1;
  const venue: Venue = {
    ground: (x) => (x < 0 ? 0 : 0.5),
    keep(at) {
      at.x = Math.max(at.x, edge);
    },
  };
  body.step(DT, STILL, venue);
  edge = 0.1;
  live(body, venue, 1, STILL, () => {
    assert.ok(body.grounded, `left the stair at ${body.velocity.y} m/s`);
    assert.equal(body.pos.x, edge);
  });
  assert.equal(body.pos.y, 0.5);
});

test('a platform sliding out from under the owner does not carry them down to the floor below', () => {
  const body = new Body();
  const platform = { x: 0, z: 0, half: [1, 1] as const, top: 0.42, moves: new THREE.Vector3() };
  const venue = { ground: () => 0, solids: [platform] };
  body.place(new THREE.Vector3(0, platform.top, 0));
  body.step(DT, STILL, venue);
  assert.ok(body.grounded);
  platform.x = 2;
  body.step(DT, STILL, venue);
  assert.ok(!body.grounded && body.pos.y > 0.4);
  live(body, venue, 0.5, STILL);
  assert.ok(body.grounded && body.pos.y === 0);
});

test('a yielding floor has the rest of the landing frame to give under the feet', () => {
  for (const dt of [1 / 60, 1 / 120]) {
    const body = new Body();
    body.place(new THREE.Vector3(0, 0.05, 0));
    body.launch(0, -24, 0);
    let floor = 0;
    let hits = 0;
    const venue: Venue = {
      ground: () => floor,
      impact(_at, speed, left) {
        hits++;
        assert.ok(left > 0 && left < dt);
        floor -= speed * left * 0.95;
      },
    };
    body.step(dt, STILL, venue);
    assert.equal(hits, 1);
    assert.ok(body.grounded && body.pos.y === floor && body.velocity.y < -22);
    body.step(dt, STILL, venue);
    assert.equal(hits, 1);
    assert.ok(body.grounded && body.velocity.y === 0);
  }
});

test('ground that heaves up throws whoever stands on it, and only when it stops', () => {
  const body = new Body();
  body.place(new THREE.Vector3(0, 0, 0));
  let high = 0;
  // A drum skin: up 0.6 m in a tenth of a second, then away again.
  live(
    body,
    (time) => ({ ground: () => (time < 0.1 ? time * 6 : Math.max(0, 0.6 - (time - 0.1) * 6)) }),
    2,
    go(),
    () => (high = Math.max(high, body.pos.y)),
  );
  assert.ok(high > 1.5, `only reached ${high} m`);
  assert.ok(body.grounded && body.pos.y === 0);
});

test('a smooth wave running under the feet throws whoever stands still, and a slow swell only carries them', () => {
  const ride = (seconds: number) => {
    const body = new Body();
    body.place(new THREE.Vector3());
    const swell = (time: number) => {
      const e = (time - 0.5 - seconds) / seconds;
      return 1.8 * Math.max(0, 1 - e * e) ** 2;
    };
    let clear = 0;
    live(
      body,
      (time) => ({ ground: () => swell(time) }),
      0.5 + 2 * seconds + 2,
      go(),
      (time) => (clear = Math.max(clear, body.pos.y - swell(time))),
    );
    assert.ok(body.grounded && Math.abs(body.pos.y) < 1e-6);
    return clear;
  };
  assert.ok(ride(0.24) > 2, 'a kick has to throw them');
  assert.ok(ride(2) < 0.05, 'a swell has to hold them');
});

test('nobody can walk off an edge they were not meant to, and whoever falls out of the world is put back', () => {
  const island: Venue = { ground: (x, z) => (Math.hypot(x, z) < 5 ? 0 : -Infinity) };
  const body = new Body();
  body.place(new THREE.Vector3());
  live(body, island, 5, go({ ahead: 1, run: true }));
  assert.ok(Math.hypot(body.pos.x, body.pos.z) < 5.5 && body.pos.y > -1, `left at ${body.pos.toArray()}`);
  assert.equal(body.rescues, 0);
  live(body, { ...island, edge: 'fall' }, 8, go({ ahead: 1, run: true }));
  live(body, island, 3, go());
  assert.ok(body.rescues > 0);
  assert.ok(Math.hypot(body.pos.x, body.pos.z) < 5.5 && body.pos.y >= 0, `lost at ${body.pos.toArray()}`);
});

test('a launch is felt in the frame after the place asks for it, once, and comes down where it was sent', () => {
  for (const size of SIZES)
    for (const soft of [false, true])
      for (const [x, y, high] of [
        [12, 0, 4],
        [-5, 3, 1.5],
        [8, -6, 2],
      ]) {
        const to = new THREE.Vector3(x, y, -9).multiplyScalar(size);
        // Whatever is under them until they are nearly there, they land on the thing itself.
        const place: Venue = { size, ground: (px, pz) => (Math.hypot(px - to.x, pz - to.z) < 1.2 * size ? to.y : -30 * size), edge: 'fall' };
        const body = new Body(soft);
        body.place(new THREE.Vector3(), 0, size);
        body.lob(to, high * size);
        const [launches, landings]: [number[], THREE.Vector3[]] = [[], []];
        live(body, place, 3, go(), () => {
          for (const { kind, strength } of body.cues) {
            if (kind === 'launch') launches.push(strength);
            if (kind === 'land') landings.push(body.pos.clone());
          }
        });
        assert.equal(launches.length, 1, `${launches.length} launches at size ${size}`);
        assert.ok(launches[0] > 5, `${launches[0]}`);
        assert.ok(
          landings.length === 1 && landings[0].distanceTo(to) < 0.3 * size,
          `size ${size}, soft ${soft}: ${landings.map((at) =>
            at
              .divideScalar(size)
              .toArray()
              .map((v) => v.toFixed(2)),
          )} for ${x}, ${y}, -9`,
        );
      }
});

test('a ride carries the body, and letting go keeps its speed', () => {
  const body = new Body();
  body.place(new THREE.Vector3());
  const seat = new THREE.Vector3();
  for (let time = 0; time < 2; time += DT) {
    body.hold(seat.set(0, 3, -10 * time));
    body.step(DT, go({ yaw: 1.2 }), FLOOR);
  }
  assert.ok(body.pos.distanceTo(seat) < 0.3);
  assert.equal(body.yaw, 1.2);
  body.step(DT, go(), FLOOR);
  assert.ok(body.velocity.z < -8, `lost its speed: ${body.velocity.z}`);
});

test('a ride takes hold of somebody a little way off without a jump, also in the next place, and then has them exactly', () => {
  for (const size of SIZES) {
    const body = new Body();
    body.place(new THREE.Vector3(), 0, size);
    const seat = new THREE.Vector3();
    const was = body.pos.clone();
    const ride = (from: number, seconds: number, x: number) => {
      let most = 0;
      for (let time = 0; time < seconds; time += DT) {
        was.copy(body.pos);
        body.hold(seat.set(x, 3, -10 * (from + time)).multiplyScalar(size));
        body.step(DT, go(), { ...FLOOR, size });
        most = Math.max(most, was.distanceTo(body.pos) / size);
      }
      return most;
    };
    assert.ok(ride(0, 1, 5) < 0.7, `size ${size}`);
    assert.ok(body.pos.distanceTo(seat) < 0.01 * size, 'on it');
    body.shift(new THREE.Matrix4().makeTranslation(0, -4 * size, 0), 0.5, 1);
    assert.ok(ride(1, 1, -2) < 1, `into the next place at size ${size}`);
    assert.ok(body.pos.distanceTo(seat) < 0.01 * size, 'on that one too');
  }
  const cut = new Body();
  cut.place(new THREE.Vector3());
  cut.hold(new THREE.Vector3(0, 0, -300));
  cut.step(DT, go(), FLOOR);
  assert.ok(cut.pos.z < -299, 'far away is a cut, and nobody flies there');
  assert.ok(cut.velocity.length() < 1e-6, 'and the way there is not a speed');
  assert.equal(cut.cuts, 1, 'and it can be told');
  live(cut, FLOOR, 1, go());
  assert.ok(cut.pos.z > -301, `let go at once they stay there, not at ${cut.pos.z}`);
});

test('a ride that catches somebody in full flight does not stop them for a frame', () => {
  for (const size of [0.2, 1, 9]) {
    const body = new Body();
    const venue: Venue = { ground: () => -Infinity, size };
    body.place(new THREE.Vector3(0, 0, 0), 0, size);
    body.launch(0, 30 * size, 0);
    body.step(DT, go(), venue);
    const from = body.pos.y;
    const speeds: number[] = [];
    for (let i = 1; i < 20; i++) {
      body.hold(new THREE.Vector3(0, from + 30 * size * DT * i, 0));
      body.step(DT, go(), venue);
      speeds.push(body.velocity.y / size);
    }
    assert.ok(Math.min(...speeds) > 25 && Math.max(...speeds) < 35, `size ${size} went ${speeds.map((v) => v.toFixed(1))}`);
  }
});

test('somebody who runs into the next place from higher up or lower down stands on its ground, and their eyes follow', () => {
  for (const size of SIZES)
    for (const off of [-1, 0.8]) {
      const body = new Body();
      body.place(new THREE.Vector3(), 0, size);
      const place = { ...FLOOR, size };
      live(body, place, 1, go({ ahead: 1, run: true }));
      const [was, eye] = [body.eye(new THREE.Vector3()), new THREE.Vector3()];
      was.y += off * size;
      body.shift(new THREE.Matrix4().makeTranslation(0, off * size, 0), 0, 1);
      live(body, place, 0.6, go({ ahead: 1, run: true }), () => {
        body.eye(eye);
        assert.ok(eye.distanceTo(was) < 0.24 * size, `from ${off} at size ${size}: ${eye.distanceTo(was) / size}`);
        assert.ok(body.grounded && Math.abs(body.velocity.y) < 0.1 * size, 'and nothing throws them there');
        was.copy(eye);
      });
    }
});

test('a ride hears what the owner asks for while it carries them, and goes where it wants all the same', () => {
  const body = new Body();
  body.place(new THREE.Vector3());
  for (let i = 1; i <= 60; i++) {
    body.hold(new THREE.Vector3(0, 0, -i * 0.5));
    body.step(DT, { ...go(), right: 1, jump: true }, FLOOR);
  }
  assert.ok(body.wish.right === 1 && body.wish.jump && body.wish.way.distanceTo(new THREE.Vector3(1, 0, 0)) < 1e-9);
  assert.ok(Math.abs(body.pos.x) < 1e-6 && Math.abs(body.pos.y) < 1e-6);
});

test('reduced motion throws less hard and never shakes', () => {
  const thrown = (soft: boolean) => {
    const body = new Body(soft);
    body.place(new THREE.Vector3());
    body.launch(0, 12, 0);
    body.shake(1);
    let high = 0;
    live(body, FLOOR, 3, go(), () => (high = Math.max(high, body.pos.y)));
    return high;
  };
  assert.ok(thrown(true) < 0.7 * thrown(false));
});

test('a seam puts the owner on their mark with their eyes on the focus, at the new size, and back again', () => {
  const body = new Body();
  const owner = newOwner(body);
  body.place(new THREE.Vector3(3, 0, 8), 0.7);
  watch(owner, body);
  const at = new THREE.Vector3(-20, 2, 5);
  const focus = new THREE.Vector3(-20, 2, -40);
  const { to, back, turn, scale } = link(owner, { at }, focus, 0.1, 0, 0);
  body.shift(to, turn, scale);
  assert.ok(body.pos.distanceTo(at) < 1e-6);
  assert.ok(Math.abs(Math.sin(body.yaw - bearing(at, focus))) < 1e-6);
  assert.ok(Math.abs(body.size - 0.1) < 1e-9);
  body.shift(back, -turn, 1 / scale);
  assert.ok(body.pos.distanceTo(new THREE.Vector3(3, 0, 8)) < 1e-6 && Math.abs(body.yaw - 0.7) < 1e-6);
});

test('a floor opening under a falling owner meets their feet and stays down when they jump', () => {
  const body = new Body();
  const owner = newOwner(body);
  body.place(new THREE.Vector3(2, 11, -4), 0.5);
  watch(owner, body);
  const at = new THREE.Vector3(-3, 2, 7);
  const crossing = link(owner, { at }, new THREE.Vector3(), 0.2, body.safe.y, 1);
  crossing.floor = at.y;
  for (const feet of [11, 9, 4, 0, 0.5]) {
    lower(crossing, feet);
    const here = body.pos.clone().setY(feet);
    const there = here.clone().applyMatrix4(crossing.to);
    assert.ok(Math.abs(there.y - at.y - (feet === 0.5 ? 0.1 : 0)) < 1e-6);
    assert.ok(there.applyMatrix4(crossing.back).distanceTo(here) < 1e-6);
  }
});

test('the eyes stay over the feet of whoever leans on the fence beside a stair', () => {
  const stair: Venue = { ground: (x) => (x < 27 ? 1.04 : 0.735), bounds: { x: 0, z: 50, radius: 45 } };
  const eye = new THREE.Vector3();
  for (let yaw = 0.3; yaw < 1.6; yaw += 0.02) {
    const body = new Body();
    body.place(new THREE.Vector3(26.8, 1.04, 13.85), yaw);
    live(body, stair, 3, go({ right: 1, run: true, yaw }), () => {
      const over = body.eye(eye).y - body.pos.y;
      assert.ok(over > 1.2 && over < 2.1, `yaw ${yaw.toFixed(2)}: eyes ${over.toFixed(2)} m over the feet at x ${body.pos.x.toFixed(3)}`);
    });
  }
});

test('whoever comes down just under an edge is put up on it, and the eyes glide there', () => {
  const body = new Body();
  const eye = new THREE.Vector3();
  body.place(new THREE.Vector3(0, 3, 0), 0);
  body.grounded = false;
  let ground = 0;
  let was = body.eye(eye).y;
  live(
    body,
    () => ({ ground: () => ground }),
    1.5,
    go(),
    () => {
      // The edge is there from one frame to the next, as it is for somebody who drifts in over it.
      if (body.pos.y < 0.7 && !body.grounded) ground = 1;
      const { y } = body.eye(eye);
      assert.ok(y - was < 0.12, `up ${(y - was).toFixed(2)} m in a frame`);
      was = y;
    },
  );
  assert.equal(body.pos.y, 1);
});

test('a step that is gone from one frame to the next is a stair down for the eyes, also beside a lower one', () => {
  for (const dt of [1 / 60, 1 / 120])
    for (let edge = -0.6; edge <= 0.6; edge += 0.05) {
      const body = new Body();
      const eye = new THREE.Vector3();
      body.place(new THREE.Vector3(0, 0.41, 0), 0);
      let was = body.eye(eye).y;
      for (let time = 0; time < 1.5; time += dt) {
        const there = time < 0.5;
        body.step(dt, go({ ahead: 1 }), { ground: (_, z) => (there ? 0.41 : z < edge - 1.5 ? 0.28 : 0) });
        const { y } = body.eye(eye);
        assert.ok(Math.abs(y - was) < 7.5 * dt, `edge ${edge.toFixed(2)}: ${(y - was).toFixed(2)} m in a frame at ${time.toFixed(2)} s`);
        was = y;
      }
      assert.ok(Math.abs(was - body.pos.y - 1.4) < 0.12, `edge ${edge.toFixed(2)}: eyes ${(was - body.pos.y).toFixed(2)} m over the feet`);
    }
});

test('ground that sinks takes the eyes down with it', () => {
  for (const dt of [1 / 30, 1 / 60, 1 / 120]) {
    const body = new Body();
    const eye = new THREE.Vector3();
    body.place(new THREE.Vector3(0, 0, 0), 0);
    const over = body.eye(eye).y;
    let [speed, height] = [0, 0];
    for (let time = 0; time < 1; time += dt) {
      speed = Math.min(12, speed + 40 * dt);
      height -= speed * dt;
      const y = height;
      body.step(dt, go(), { ground: () => y });
      assert.ok(Math.abs(body.eye(eye).y - y - over) < 0.05, `${(body.eye(eye).y - y - over).toFixed(2)} m behind at ${time.toFixed(2)} s, ${dt}`);
    }
  }
});

test('ground that shoots up and stops, or slows down, takes the eyes along with the feet', () => {
  for (const slows of [Infinity, 200, 60, 30])
    for (const jump of [false, true]) {
      const body = new Body();
      const eye = new THREE.Vector3();
      body.place(new THREE.Vector3(0, 0, 0), 0);
      // Up to 40 m/s, on at that, and then slower by so many metres a second squared, or still from one frame to the next.
      let [speed, height] = [0, 0];
      const lift = (time: number): Venue => {
        speed = time < 0.6 ? Math.min(40, speed + 130 * DT) : Math.max(0, speed - slows * DT);
        height += speed * DT;
        const y = height;
        return { ground: () => y };
      };
      let [feet, was] = [0, body.eye(eye).y];
      live(body, lift, 2.5, go({ jump }), (time) => {
        const { y } = body.eye(eye);
        const [eyes, gone] = [Math.abs(y - was), Math.abs(body.pos.y - feet)];
        assert.ok(eyes < gone + 0.12, `slows ${slows}, jump ${jump}: eyes ${eyes.toFixed(2)} m and feet ${gone.toFixed(2)} m at ${time.toFixed(2)} s`);
        assert.ok(gone < 0.3 || eyes > gone - 0.12, `slows ${slows}, jump ${jump}: eyes ${eyes.toFixed(2)} m and feet ${gone.toFixed(2)} m at ${time.toFixed(2)} s`);
        [feet, was] = [body.pos.y, y];
      });
    }
});

test('whoever lets go of a ride inside something solid is put out at its side, and the eyes glide there', () => {
  for (const size of SIZES)
    for (const [mode, jumps] of [
      ['walk', false],
      ['walk', true],
      ['fly', false],
      ['fall', false],
    ] as const) {
      const post: Venue = { ground: () => 0, size, mode, solids: [{ x: 0.4 * size, z: 0, half: [2 * size, 3 * size], top: 30 * size }] };
      const body = new Body();
      const eye = new THREE.Vector3();
      const was = new THREE.Vector3();
      body.place(new THREE.Vector3(0, 8 * size, 0), 0, size);
      for (let i = 0; i < 90; i++) {
        if (i < 30) body.hold(new THREE.Vector3(0, 8 * size, -0.01 * i * size));
        if (i === 30 && jumps) body.launch(0, 6 * size, 0);
        body.step(DT, go(), post);
        body.eye(eye);
        const gone = Math.hypot(eye.x - was.x, eye.z - was.z) / size;
        if (i > 20) assert.ok(gone < 0.36, `size ${size}, ${mode}: the eyes went ${gone.toFixed(2)} aside in a frame`);
        assert.ok(Math.hypot(body.velocity.x, body.velocity.z) < 12 * size, `size ${size}, ${mode}: ${body.velocity.length() / size} sizes a second`);
        was.copy(eye);
      }
      assert.ok(body.pos.x < -1.6 * size, `size ${size}, ${mode} is still in it at ${body.pos.x / size}`);
      assert.ok(Math.hypot(eye.x - body.pos.x, eye.z - body.pos.z) < 0.02 * size, `size ${size}, ${mode}: the eyes never got there`);
    }
});

test('the way they came can be walked back, also from the far side of a seam', () => {
  const trail = new Trail();
  for (let i = 0; i <= 120; i++) trail.note({ time: 10 + i / 60, at: new THREE.Vector3(i / 60, 0, 0), yaw: 0, size: 1, grounded: true });
  const was = trail.when(11.255, footprint())!;
  assert.ok(Math.abs(was.at.x - 1.255) < 1e-6);
  assert.equal(trail.when(9, footprint()), null);
  const there = new Trail();
  there.bring(trail, new THREE.Matrix4().makeTranslation(0, 5, 0), 1, 0.5);
  const seen = there.when(11, footprint())!;
  assert.ok(seen.at.distanceTo(new THREE.Vector3(1, 5, 0)) < 1e-6 && seen.yaw === 1 && seen.size === 0.5);
  trail.rewind(10.5);
  assert.ok(trail.steps.at(-1)!.time <= 10.501);
});

test('a jump, a fall and a run sound the same at every size, on whatever the ground is made of', () => {
  for (const size of [0.02, 1, 50]) {
    const place: Venue = { ground: () => 0, size, footing: 'sand', solids: [{ x: 0, z: 0, radius: 2 * size, top: size, footing: 'metal' }] };
    const body = new Body();
    const listen = (seconds: number, input: Input) => {
      const all: ReturnType<typeof heard> = [];
      live(body, place, seconds, input, () => void all.push(...heard(body)));
      return all;
    };
    body.place(new THREE.Vector3(0, size, 0), 0, size);
    listen(0.1, go());
    assert.equal(body.footing, 'metal');
    const steps = listen(3, go({ ahead: 1, run: true })).filter(({ kind }) => kind === 'step');
    assert.ok(steps.length >= 10 && steps.length <= 16, `${steps.length} steps at size ${size}`);
    assert.equal(body.footing, 'sand');
    assert.equal(air(body).rush, 0);
    body.place(new THREE.Vector3(0, 40 * size, 30 * size), 0, size);
    body.grounded = false;
    let rush = 0;
    const loud: number[] = [];
    live(body, place, 4, go(), () => {
      rush = Math.max(rush, air(body).rush);
      for (const { kind, strength } of heard(body)) if (kind === 'land') loud.push(strength);
    });
    assert.ok(rush > 0.8, `no wind at size ${size}: ${rush}`);
    assert.ok(loud.length === 1 && loud[0] > 1, `landed ${loud} at size ${size}`);
  }
});

test('the wind is louder in the ear that goes first', () => {
  const across = (yaw: number) => air({ velocity: new THREE.Vector3(20, 0, 0), size: 1, yaw }).from;
  assert.ok(across(0) > 0.99 && across(Math.PI) < -0.99 && Math.abs(across(-Math.PI / 2)) < 1e-6);
});
