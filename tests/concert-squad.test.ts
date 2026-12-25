import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { cueAt } from '../src/client/world/bliss/score.js';
import { Body, STILL, type Input } from '../src/client/world/concert/body.js';
import { BONE } from '../src/client/world/concert/crowd/droid.js';
import { newOwner, watch, type Owner } from '../src/client/world/concert/owner.js';
import { company, inView, LENS, Squad } from '../src/client/world/concert/squad.js';
import { ROWS } from '../src/client/world/concert/squad/moves.js';
import { distance, type Venue } from '../src/client/world/concert/venue.js';
import { WORKER_PIVOTS } from '../src/client/world/character/worker-model.js';
import { workers } from './helpers/concert.js';

const FOCUS = new THREE.Vector3(0, 2, -60);
const START = 40;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

type Frame = { time: number; owner: Owner; squad: Squad; body: Body };
/** An owner with friends, living through a script on some ground. */
function outing(venue: Venue, seconds: number, act: (time: number) => Partial<Input>, each: (frame: Frame) => void = () => {}, { dt = 1 / 60, size = 1, at = new THREE.Vector3(), wide = 0 } = {}) {
  const body = new Body();
  const owner = newOwner(body);
  owner.here = true;
  body.place(at, 0, size);
  const squad = new Squad(company(workers), { cueAt });
  const place = { ...venue, size };
  const focus = FOCUS.clone().multiplyScalar(size);
  let time = START;
  const note = () => {
    watch(owner, body);
    owner.trail.note({ time, at: owner.at, yaw: owner.yaw, size: owner.size, grounded: owner.grounded, flying: body.flying, stride: body.stride, carried: body.carried });
  };
  note();
  for (let n = 1; n <= Math.round(seconds / dt); n++) {
    time = START + n * dt;
    body.step(dt, { ...STILL, ...act(time - START) }, place);
    note();
    for (const { kind, strength } of body.cues) owner.deeds.note(kind, time, owner.at, owner.ahead, strength);
    squad.follow(cueAt(time), owner, place, { focus: (_, out) => out.copy(focus), wide: () => wide });
    each({ time: time - START, owner, squad, body });
  }
  return { owner, squad, body, place, focus, time };
}

const YARD: Venue = {
  ground: (x, z) => 0.4 * Math.sin(x * 0.4) * Math.cos(z * 0.3),
  solids: [
    { x: -3, z: -8, half: [1.5, 0.4], top: 3 },
    { x: 3.2, z: -12, radius: 0.8, top: 6 },
    { x: 0, z: -22, half: [4, 0.3], top: 3, yaw: 0.4 },
    { x: 5, z: -4, half: [0.6, 0.6], top: 0.9 },
  ],
};
const wander = (time: number): Partial<Input> => ({ ahead: time % 6 < 4.5 ? 1 : 0, right: time % 3 < 1 ? 0.6 : 0, run: time % 4 > 2, jump: time % 1.7 < 0.05, yaw: 0.9 * Math.sin(time * 0.6) });

test('friends never stand in the owner, in each other, in anything solid or under the ground, at any size', () => {
  for (const size of [0.05, 1, 20]) {
    const venue: Venue = {
      ground: (x, z) => size * YARD.ground(x / size, z / size, 0),
      solids: YARD.solids!.map((s) => ({ ...s, x: s.x * size, z: s.z * size, top: s.top * size, half: s.half && ([s.half[0] * size, s.half[1] * size] as const), radius: s.radius && s.radius * size })),
    };
    let seen = 0;
    outing(
      venue,
      16,
      wander,
      ({ time, owner, squad }) => {
        for (const [i, { at, present }] of squad.friends.entries()) {
          if (present < 0.05) continue;
          seen++;
          const where = `${i} at ${at.toArray().map((v) => (v / size).toFixed(2))}, ${time.toFixed(2)} s, size ${size}`;
          assert.ok(Math.hypot(at.x - owner.at.x, at.z - owner.at.z) > 0.55 * size || Math.abs(at.y - owner.at.y) > 1.4 * size, `inside the owner: ${where}`);
          assert.ok(at.y >= venue.ground(at.x, at.z, at.y) - 1e-3 * size, `under the ground: ${where}`);
          for (const solid of venue.solids!) assert.ok(at.y >= solid.top - 0.35 * size || distance(solid, at.x, at.z) > 0, `inside something: ${where}`);
        }
      },
      { size },
    );
    assert.ok(seen > 3000, `only ${seen} sightings at size ${size}`);
  }
});

test('where friends are depends on the way the owner came, not on how often anybody looked', () => {
  const lived = outing(YARD, 7, wander);
  const fresh = new Squad(company(workers), { cueAt });
  fresh.follow(cueAt(lived.time), lived.owner, lived.place, { focus: (_, out) => out.copy(lived.focus) });
  fresh.friends.forEach((friend, i) => assert.deepEqual(friend, lived.squad.friends[i]));
  assert.deepEqual(fresh.bones, lived.squad.bones);
});

test('they run along with the owner, and gather where they can be seen without standing in the view', () => {
  const run = (time: number): Partial<Input> => (time < 4 ? { ahead: 1, run: true } : {});
  let furthest = 0;
  const { squad, owner } = outing({ ground: () => 0 }, 7, run, (frame) => {
    if (frame.time > 1) for (const { at } of frame.squad.friends) furthest = Math.max(furthest, at.distanceTo(frame.owner.at));
  });
  assert.ok(furthest < 6.5, `left ${furthest} m behind`);
  const off = squad.friends.map(({ at }) => wrap(Math.atan2(owner.at.x - at.x, owner.at.z - at.z)));
  assert.ok(
    off.every((angle) => Math.abs(angle) > 0.3),
    `in the way at ${off}`,
  );
  assert.ok(off.filter((angle) => Math.abs(angle) < 0.75).length >= 2, `nobody in sight at ${off}`);
});

test('nobody stands between the owner and what there is to see, whichever way they came', () => {
  const across = (wide: number) => {
    let least = Infinity;
    for (let yaw = -3.1; yaw < 3.2; yaw += 0.1) {
      const { squad, owner } = outing({ ground: () => 0 }, 2.5, () => ({ yaw }), undefined, { dt: 1 / 20, wide });
      for (const { at } of squad.friends) least = Math.min(least, Math.abs(wrap(Math.atan2(owner.at.x - at.x, owner.at.z - at.z))));
    }
    return least;
  };
  const usual = across(0);
  assert.ok(usual > LENS.wide, `${usual.toFixed(2)} off the line to it`);
  const broad = across(70);
  assert.ok(broad > Math.atan(35 / 60), `${broad.toFixed(2)} off the middle of something seventy metres wide`);
});

test('nobody is close up in the view, on foot, among things or thrown into the air, whichever way the owner turns', () => {
  const dt = 1 / 30;
  for (const size of [0.05, 1, 20]) {
    const venue: Venue = {
      ground: (x, z) => size * YARD.ground(x / size, z / size, 0),
      solids: YARD.solids!.map((s) => ({ ...s, x: s.x * size, z: s.z * size, top: s.top * size, half: s.half && ([s.half[0] * size, s.half[1] * size] as const), radius: s.radius && s.radius * size })),
    };
    let since = 0;
    outing(
      venue,
      20,
      (time) => ({ ...wander(time), yaw: 2.4 * Math.sin(time * 0.5), pitch: 0.5 * Math.sin(time * 0.8) }),
      ({ time, owner, squad, body }) => {
        if (time > 9 && time < 9 + dt) body.launch(0, 24 * size, -6 * size);
        const near = squad.friends.filter((friend) => friend.present > 0.1).map((friend) => inView(owner, friend));
        since = near.some(({ far, off }) => far < LENS.near && off < LENS.wide) ? since + dt : 0;
        assert.ok(since < 0.35, `size ${size}, ${time.toFixed(2)} s: ${near.map(({ far, off }) => `${far.toFixed(1)} at ${off.toFixed(2)}`)}`);
      },
      { size, dt },
    );
  }
});

test('whoever can’t get out of the way in time is seen through until they can, and is all there anywhere else', () => {
  // A room with no space to step aside in, and an owner who never stops turning and running.
  const walls = [-1, 1].flatMap((side) => [
    { x: side * 3.2, z: 0, half: [0.4, 4] as const, top: 3 },
    { x: 0, z: side * 3.2, half: [4, 0.4] as const, top: 3 },
  ]);
  let [near, thin] = [0, 0];
  outing(
    { ground: () => 0, solids: walls },
    30,
    (time) => ({ ahead: 1, run: true, jump: time % 2 < 0.05, yaw: 2.4 * time }),
    ({ owner, squad }) =>
      squad.friends.forEach((friend) => {
        const { far, off } = inView(owner, friend);
        if (far < LENS.near - 1.1 && off < LENS.wide) near++;
        if (far < LENS.near - 1.1 && off < LENS.wide) assert.ok(friend.solid < 0.01, `${far.toFixed(2)} away in the view and ${friend.solid} there`);
        if (far > LENS.near || off > LENS.wide + 0.36) assert.equal(friend.solid, 1);
        if (friend.solid < 1) thin++;
      }),
  );
  assert.ok(near > 0 && thin > near, `${near} ${thin}`);
});

test('a spin against the wall of a small room does not fling a friend across the view', () => {
  const walls = [-1, 1].flatMap((side) => [
    { x: side * 3.2, z: 0, half: [0.4, 4] as const, top: 3 },
    { x: 0, z: side * 3.2, half: [4, 0.4] as const, top: 3 },
  ]);
  const was = workers.map(() => new THREE.Vector3());
  outing(
    { ground: () => 0, solids: walls },
    10,
    (time) => ({ ahead: 1, run: true, jump: time % 2 < 0.05, yaw: 2.4 * time }),
    ({ time, squad }) =>
      squad.friends.forEach(({ at, present }, i) => {
        if (time > 1 / 60 && present > 0.1) assert.ok(at.distanceTo(was[i]) < 0.3, `${i} moved ${at.distanceTo(was[i])} m at ${time}`);
        was[i].copy(at);
      }),
    { at: new THREE.Vector3(1.6, 0, 1.8) },
  );
});

test('in a room full of desks they stay in it, hop over the desks and move smoothly', () => {
  const walls = [-1, 1].flatMap((side) => [
    { x: side * 7, z: 0, half: [0.2, 7] as const, top: 3 },
    { x: 0, z: side * 7, half: [7, 0.2] as const, top: 3 },
  ]);
  const desks = [-4, 0, 4].flatMap((x) => [-3.5, 0.5, 4].map((z) => ({ x, z, half: [0.8, 0.45] as const, top: 0.75 })));
  const walks: [name: string, keys: (time: number) => Partial<Input>, rare: number][] = [
    ['looking round', (time) => ({ yaw: 1.6 * Math.sin(time * 1.3) }), 0.001],
    ['walking about', wander, 0.04],
  ];
  for (const [name, keys, rare] of walks) {
    const was = workers.map(() => new THREE.Vector3());
    let [frames, quick, over] = [0, 0, 0];
    outing(
      { ground: () => 0, solids: [...walls, ...desks] },
      40,
      keys,
      ({ time, squad }) =>
        squad.friends.forEach(({ at, present }, i) => {
          if (time > 0.1 && present > 0.1) {
            frames++;
            if (at.distanceTo(was[i]) > 0.3) quick++;
            assert.ok(Math.abs(at.x) < 6.8 && Math.abs(at.z) < 6.8, `${name}: outside at ${at.x.toFixed(1)}, ${at.z.toFixed(1)}`);
            const desk = desks.find((solid) => distance(solid, at.x, at.z) < 0);
            if (desk) assert.ok(at.y >= desk.top - 1e-3, `${name}: ${at.y} up, in a desk`);
            if (desk) over++;
          }
          was[i].copy(at);
        }),
      { at: new THREE.Vector3(1.6, 0, 1.8) },
    );
    assert.ok(quick / frames < rare, `${name}: ${quick} of ${frames}`);
    if (name === 'walking about') assert.ok(over > 0);
  }
});

test('with a wall behind them they slip out of the view to one side', () => {
  const dt = 1 / 30;
  for (const [away, right] of [
    [2.6, -1],
    [2.6, 1],
    [2.3, -1],
    [2, 1],
  ]) {
    let since = 0;
    outing(
      { ground: () => 0, solids: [{ x: away + 0.3, z: 0, half: [0.3, 60], top: 4 }] },
      8,
      // Sidling along it with their eyes on it, a little one way and then the other.
      (time) => ({ right: time % 3 < 2 ? right : 0, yaw: -Math.PI / 2 + 0.35 * Math.sin(time * 1.3) }),
      ({ time, owner, squad }) => {
        const near = squad.friends.filter((friend) => friend.present > 0.1).map((friend) => inView(owner, friend));
        since = near.some(({ far, off }) => far < LENS.near && off < LENS.wide) ? since + dt : 0;
        assert.ok(since < 0.35, `${away} m off, ${time.toFixed(2)} s: ${near.map(({ far, off }) => `${far.toFixed(1)} at ${off.toFixed(2)}`)}`);
      },
      { dt },
    );
  }
});

test('on something too small to step back on they slip out of the view to one side as well', () => {
  const dt = 1 / 30;
  let since = 0;
  outing(
    { ground: () => -Infinity, solids: [{ x: 0, z: 0, half: [2.1, 2.1], top: 0, bottom: -0.7 }] },
    16,
    (time) => ({ yaw: time * 0.9 }),
    ({ time, owner, squad }) => {
      const near = squad.friends.filter((friend) => friend.present > 0.1).map((friend) => inView(owner, friend));
      since = near.some(({ far, off }) => far < LENS.near && off < LENS.wide) ? since + dt : 0;
      assert.ok(since < 0.35, `${time.toFixed(2)} s: ${near.map(({ far, off }) => `${far.toFixed(1)} at ${off.toFixed(2)}`)}`);
    },
    { dt },
  );
});

test('at the edge of a floor they stop as the owner does, and are not left close up in the view', () => {
  const dt = 1 / 60;
  for (const yaw of [-0.7, -0.3, 0, 0.3, 0.7]) {
    let [since, seen] = [0, 0];
    const was = workers.map(() => new THREE.Vector3());
    outing(
      { ground: (_, z) => (z > -14 ? 0 : -Infinity) },
      7,
      // Up to it at a run, along it, and a look round.
      (time) => ({ ahead: time < 3 ? 1 : 0, run: true, right: time > 3 && time < 4 ? 1 : 0, jump: time > 1.9 && time < 1.95, yaw: yaw + (time > 2 ? 0.9 * Math.sin((time - 2) * 1.6) : 0) }),
      ({ time, owner, squad }) => {
        for (const [i, { at, present }] of squad.friends.entries()) {
          if (present > 0.5) {
            seen++;
            assert.ok(at.z > -14.35, `${i} treads on air ${(-14 - at.z).toFixed(2)} m out at ${time.toFixed(2)} s, having come at ${yaw}`);
            if (time > 0.5) assert.ok(at.distanceTo(was[i]) < 0.42, `${i} moved ${at.distanceTo(was[i]).toFixed(2)} m in a frame at ${time.toFixed(2)} s, having come at ${yaw}`);
          }
          was[i].copy(at);
        }
        const near = squad.friends.filter((friend) => friend.present > 0.1 && friend.solid > 0.5).map((friend) => inView(owner, friend));
        since = near.some(({ far, off }) => far < LENS.near && off < LENS.wide) ? since + dt : 0;
        assert.ok(since < 0.35, `${time.toFixed(2)} s, having come at ${yaw}: ${near.map(({ far, off }) => `${far.toFixed(1)} at ${off.toFixed(2)}`)}`);
      },
      { dt },
    );
    assert.ok(seen > 1000, `only ${seen} sightings`);
  }
});

test('whoever was given a place to stand slips out of the view to one side when something is at their back', () => {
  const behind = { x: 0, z: -3.05, half: [0.45, 0.3] as const, top: 1.2 };
  const { squad, owner, place, focus, time } = outing({ ground: () => 0, solids: [behind] }, 2, () => ({}));
  for (const i of [0, 1]) {
    const was = new THREE.Vector3();
    let crossing = 0;
    for (let cm = -90; cm <= 90; cm++) {
      const spots = [null, null].map((_, j) => (i === j ? { at: new THREE.Vector3(cm / 100, 0, -2.1), yaw: 0 } : null));
      squad.follow(cueAt(time), owner, place, { focus: (_, out) => out.copy(focus) }, spots);
      const friend = squad.friends[i];
      const { far, off } = inView(owner, friend);
      if (far < LENS.near && off < LENS.wide) {
        crossing++;
        assert.ok(Math.abs(cm) > 20, `${i} is ${far.toFixed(2)} m off and looked straight at, told to stand at ${cm} cm`);
      }
      assert.ok(distance(behind, friend.at.x, friend.at.z) > 0, `${i} is in what is behind them, told to stand at ${cm} cm`);
      if (cm > -90) assert.ok(friend.at.distanceTo(was) < 0.4, `${i} moved ${friend.at.distanceTo(was).toFixed(2)} m for a centimetre at ${cm} cm`);
      was.copy(friend.at);
    }
    assert.ok(crossing < 25, `${i} is in the view for ${crossing} cm of the way from one side to the other`);
  }
});

test('on the way to a seat they go round the view, all of them there the whole way', () => {
  const { squad, owner, place, focus, time } = outing({ ground: () => 0 }, 2, () => ({}));
  const seats = squad.friends.map((_, i) => ({ at: new THREE.Vector3((i - 1.5) * -1.5, 3, -14), yaw: 0, settled: 0, pose: 'sit' as const }));
  const was = squad.friends.map(({ at }) => at.clone());
  for (let settled = 0; settled <= 1; settled += 0.02) {
    for (const seat of seats) seat.settled = settled;
    squad.follow(cueAt(time), owner, place, { focus: (_, out) => out.copy(focus) }, seats);
    for (const [i, friend] of squad.friends.entries()) {
      assert.equal(friend.present, 1);
      if (settled < 0.5) assert.ok(Math.abs(friend.at.x) > 1, `${i} crosses the view at ${friend.at.toArray()}, ${settled.toFixed(2)} of the way`);
      assert.ok(friend.at.distanceTo(was[i]) < 1.2, `${i} jumps at ${settled.toFixed(2)}`);
      was[i].copy(friend.at);
    }
  }
  for (const [i, { at }] of squad.friends.entries()) assert.ok(at.distanceTo(seats[i].at) < 0.6, `${i} never got there`);
});

test('a place can hide the names of friends it has put somewhere, and they are back as soon as it lets go of them', () => {
  const { squad, owner, place, focus, time } = outing({ ground: () => 0 }, 2, () => ({}));
  const names = (spots: Parameters<typeof squad.follow>[4]) => {
    squad.follow(cueAt(time), owner, place, { focus: (_, out) => out.copy(focus) }, spots);
    return squad.figures.map(({ named }) => named);
  };
  const seat = { at: new THREE.Vector3(3, 0, -6), yaw: 0, settled: 0.5 };
  assert.deepEqual(names([{ ...seat, named: 0 }, { ...seat, named: 0.5 }, seat, null]), [0, 0.5, 1, 1]);
  assert.deepEqual(names(null), [1, 1, 1, 1]);
});

test('they jump when the owner jumps, one after another, and land again', () => {
  const high = [0, 0, 0, 0];
  const when = [0, 0, 0, 0];
  const { squad } = outing(
    { ground: () => 0 },
    4,
    (time) => ({ jump: time > 2 && time < 2.05 }),
    ({ time, squad: { friends } }) =>
      friends.forEach(({ at }, i) => {
        if (at.y > high[i]) [high[i], when[i]] = [at.y, time];
      }),
  );
  assert.ok(
    high.every((y) => y > 0.5),
    `rose ${high}`,
  );
  assert.ok(when[0] > 2.1 && when[3] > when[0] && when[3] < 3, `peaked at ${when}`);
  assert.ok(squad.friends.every(({ at }) => Math.abs(at.y) < 1e-3));
});

test('at a fence they stand along it at the owner’s sides, whether the owner walked there or began there', () => {
  const pen: Venue = { ground: () => 0, bounds: { x: 0, z: 20, radius: 20 } };
  for (const z of [0, 20]) {
    const { squad, owner } = outing(pen, 9, (time) => (time < 6 ? { ahead: 1, run: true } : {}), undefined, { at: new THREE.Vector3(0, 0, z) });
    assert.ok(owner.at.z < 0.1, `never reached the fence from ${z}`);
    for (const [i, { at, present }] of squad.friends.entries()) {
      const off = Math.abs(wrap(Math.atan2(owner.at.x - at.x, owner.at.z - at.z)));
      assert.equal(present, 1, `${i} is missing, having set off from ${z}`);
      assert.ok(off < 2.2, `${i} is behind the owner at ${off}, having set off from ${z}`);
      assert.ok(Math.hypot(at.x, at.z - 20) < 20.8, `${i} is over the fence at ${at.toArray()}`);
    }
  }
});

test('over a bridge too narrow for five they come in single file, and nobody treads on air', () => {
  const bridge: Venue = { ground: (x, z) => (Math.abs(x) < 0.7 || z > -2 || z < -30 ? 0 : -Infinity) };
  let crossing = 0;
  outing(
    bridge,
    5,
    () => ({ ahead: 1 }),
    ({ owner, squad }) => {
      if (owner.at.z > -14 || owner.at.z < -26) return;
      for (const { at, present } of squad.friends) {
        if (present < 0.5 || at.z > -4) continue;
        crossing++;
        assert.ok(Math.abs(at.x) < 1.05, `off the side at ${at.toArray()}`);
      }
    },
    { at: new THREE.Vector3(0, 0, 4) },
  );
  assert.ok(crossing > 60, `only ${crossing} sightings on the bridge`);
});

test('over the edge of a floor in mid-air nobody is pushed under it, whatever is or isn’t below', () => {
  for (const below of [-Infinity, -30]) {
    const venue: Venue = { ground: () => below, solids: [{ x: 0, z: 0, half: [6, 6], top: 3, bottom: -0.7 }], edge: 'fall' };
    let [lowest, over] = [Infinity, 0];
    outing(
      venue,
      1.6,
      (time) => ({ ahead: 1, run: true, jump: time > 0.35 && time < 0.4 }),
      ({ squad, owner }) => {
        for (const { at, present } of squad.friends) {
          if (present < 0.1 || owner.at.y < 1.5) continue;
          if (Math.abs(at.z) > 6 || Math.abs(at.x) > 6) over++;
          lowest = Math.min(lowest, at.y);
        }
      },
      { at: new THREE.Vector3(0, 3, -1.5) },
    );
    assert.ok(over > 20, `they are out over the edge with the owner, in ${over} frames`);
    assert.ok(lowest > 0, `somebody was at ${lowest.toFixed(2)}`);
  }
});

test('nobody pops from one frame to the next, whatever the owner does', () => {
  const was = workers.map(() => new THREE.Vector3());
  outing({ ground: () => 0 }, 14, wander, ({ time, squad }) => {
    squad.friends.forEach(({ at }, i) => {
      if (time > 0.5) assert.ok(at.distanceTo(was[i]) < 0.42, `${i} moved ${at.distanceTo(was[i]).toFixed(2)} m in a frame at ${time.toFixed(2)} s`);
      was[i].copy(at);
    });
  });
});

test('a place can seat them, or go without them', () => {
  const { squad, owner, place, focus, time } = outing({ ground: () => 0 }, 2, () => ({}));
  const seat = new THREE.Vector3(4, 7, -9);
  squad.follow(cueAt(time), owner, place, { focus: (_, out) => out.copy(focus) }, [{ at: seat, yaw: 1, pose: 'sit' }, null]);
  assert.ok(squad.friends[0].at.distanceTo(seat) < 1e-6 && Math.abs(wrap(squad.friends[0].yaw - 1)) < 1e-6);
  assert.ok(squad.friends[1].at.y === 0 && squad.friends[1].present === 1);
  squad.follow(cueAt(time), owner, place, { focus: (_, out) => out.copy(focus) }, 'away');
  assert.ok(squad.friends.every(({ present }) => present === 0));
});

test('a seated friend stays on their perch but clears the view when approached', () => {
  const { squad, owner, place, focus, time } = outing({ ground: () => 0 }, 2, () => ({}));
  const seat = owner.eye.clone().addScaledVector(owner.ahead, 1.6);
  squad.follow(cueAt(time), owner, place, { focus: (_, out) => out.copy(focus) }, [{ at: seat, yaw: 0, pose: 'sit' }]);
  assert.ok(squad.friends[0].at.distanceTo(seat) < 1e-6);
  assert.ok(squad.friends[0].solid < 0.01);
});

test('whoever clings keeps their hands where they were told, however their feet fly', () => {
  const { squad, owner, place, focus, time } = outing({ ground: () => 0 }, 1, () => ({}));
  const palm = (bone: number, { x, y, z }: THREE.Vector3) => {
    const row = (n: number) => new THREE.Vector4().fromArray(squad.bones, (bone * ROWS + n) * 4).dot(new THREE.Vector4(x, y - 0.3, z, 1));
    return new THREE.Vector3(row(0), row(1), row(2));
  };
  const feet: number[] = [];
  for (const tip of [-0.8, 0, 0.8])
    for (const later of [0, 0.3, 0.9]) {
      const at = new THREE.Vector3(4, 0.8, -3);
      squad.follow(cueAt(time + later), owner, place, { focus: (_, out) => out.copy(focus) }, [{ at, yaw: Math.PI / 2, pose: 'cling', tip }]);
      const middle = palm(BONE.foreL, WORKER_PIVOTS.forearmL).add(palm(BONE.foreR, WORKER_PIVOTS.forearmR)).multiplyScalar(0.5);
      assert.ok(middle.distanceTo(at) < 1e-3, `their hands are ${middle.distanceTo(at).toFixed(3)} m off`);
      assert.ok(squad.friends[0].at.x > at.x + 0.3, 'they stream out behind it');
      if (!later) feet.push(palm(BONE.footL, WORKER_PIVOTS.footL).y);
    }
  assert.ok(feet[0] < feet[1] && feet[1] < feet[2], 'their feet go up with the tip');
});

test('up to four of the owner’s own workers come, or strangers when there are none', () => {
  const crew = Array.from({ length: 9 }, (_, i) => ({ name: `Worker ${i}`, color: '#ff8800' }));
  assert.deepEqual(
    company(crew, { tint: () => '#00ff00' }).map(({ name, color }) => [name, color]),
    crew.slice(0, 4).map(({ name }) => [name, '#00ff00']),
  );
  assert.ok(company([]).length > 1 && company([]).every(({ name }) => name === null));
});

test('friends go up and down with the ground when a hill comes up under everybody', () => {
  let high = 0;
  const venue: Venue = { ground: (x, z) => high * Math.max(0, 1 - (x * x + z * z) / 3000) };
  outing(
    venue,
    8,
    (time) => {
      const k = Math.min(1, Math.max(0, (time - 2) / 3));
      high = 24 * k * k * (3 - 2 * k);
      return {};
    },
    ({ time, squad }) => {
      if (time < 1) return;
      for (const [i, { at, present }] of squad.friends.entries()) {
        assert.ok(present > 0.95, `${i} is gone at ${time.toFixed(2)} s`);
        assert.ok(Math.abs(at.y - venue.ground(at.x, at.z, at.y)) < 0.3, `${i} is ${(at.y - venue.ground(at.x, at.z, at.y)).toFixed(2)} m off the ground at ${time.toFixed(2)} s`);
      }
    },
  );
});
