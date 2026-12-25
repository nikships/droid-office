import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import * as THREE from 'three';

// Vite turns a model imported with ?url into its address. Node needs telling.
registerHooks({
  resolve: (specifier, context, next) => (specifier.endsWith('?url') ? { url: `data:text/javascript,export default ${encodeURIComponent(JSON.stringify(specifier))}`, format: 'module', shortCircuit: true } : next(specifier, context)),
});
const { all, along, busiest, comes, comesRound, gather, roundIn, rounds, TABLES, under } = await import('../src/client/world/whitepill/pill/crew.js');
const { Chase } = await import('../src/client/world/whitepill/pill/chase.js');
const { Body } = await import('../src/client/world/concert/body.js');
const { newOwner, wrap } = await import('../src/client/world/concert/owner.js');
const { DESK_SIZE, DESKS, FLOOR } = await import('../src/shared/layout.js');

const walls = [
  { x: FLOOR.minX - 0.25, z: 0, half: [0.25, 14] as const, top: 6 },
  { x: FLOOR.maxX + 0.25, z: 0, half: [0.25, 14] as const, top: 6 },
  { x: 0, z: FLOOR.minZ - 0.25, half: [19, 0.25] as const, top: 6 },
  { x: 0, z: FLOOR.maxZ + 0.25, half: [19, 0.25] as const, top: 6 },
];
const tables = DESKS.map(({ x, z }) => ({ x, z, half: [DESK_SIZE.width / 2 - 0.05, DESK_SIZE.depth / 2 - 0.02] as const, top: DESK_SIZE.height }));
const solids = [...tables, ...walls];
const YAWS = Array.from({ length: 24 }, (_, i) => (i * Math.PI) / 12);
/** Everybody at one table, called over by an owner who stands on either side of it. */
const calls = TABLES.flatMap((table) =>
  [-1, 1].flatMap((side) =>
    YAWS.map((yaw) => {
      const owner = { x: table.x, z: table.z + side * 3.25 };
      const crew = table.desks.map((def) => DESKS.indexOf(def));
      return { owner, yaw, what: `table ${TABLES.indexOf(table)}, side ${side}, yaw ${yaw.toFixed(2)}`, rides: gather(crew, owner, yaw, solids) };
    }),
  ),
);

test('the show comes home beside the table with the most workers', () => {
  assert.equal(
    busiest(() => false),
    TABLES[0],
  );
  const [lone, ...pair] = [TABLES[0].desks[1], TABLES[3].desks[0], TABLES[3].desks[2]].map(({ id }) => id);
  assert.equal(
    busiest((id) => id === lone || pair.includes(id)),
    TABLES[3],
  );
});

test('workers roll over to wherever the owner looks, and leave the middle of the picture free', () => {
  let came = 0;
  for (const { owner, yaw, rides, what } of calls) {
    came += rides.length;
    for (const { way } of rides) {
      const to = way.at(-1)!;
      const aside = wrap(Math.atan2(owner.x - to.x, owner.z - to.z) - yaw);
      assert.ok(Math.abs(aside) < 0.75, `${what}: somebody stops ${aside.toFixed(2)} rad out of the picture`);
      assert.ok(Math.abs(aside) > 0.15, `${what}: somebody stops behind the pill`);
    }
  }
  assert.ok(came > calls.length * 3, `only ${came} came to ${calls.length} calls`);
  for (const { rides, what } of calls) assert.ok(all(rides) < 3.2, `${what}: the last of them takes ${all(rides).toFixed(2)} s`);
});

test('no chair rolls through another, or through the owner', () => {
  const at = new THREE.Vector3();
  const other = new THREE.Vector3();
  for (const { owner, rides, what } of calls)
    for (let ago = 0; ago < all(rides); ago += 1 / 30)
      for (const [n, ride] of rides.entries()) {
        along(ride, under(ride, ago), at);
        assert.ok(Math.hypot(at.x - owner.x, at.z - owner.z) > 0.9, `${what}: ${ago.toFixed(2)} s, over the owner's toes`);
        for (let m = 0; m < n; m++) {
          const gap = at.distanceTo(along(rides[m], under(rides[m], ago), other));
          assert.ok(gap > 0.55, `${what}: ${ago.toFixed(2)} s, ${gap.toFixed(2)} m between ${ride.desk} and ${rides[m].desk}`);
        }
      }
});

/** An owner who is called to at `from` and then goes round these corners, at a run, and stands. */
function walker(from: readonly [number, number], corners: readonly (readonly [number, number])[]) {
  const owner = newOwner(new Body());
  const at = new THREE.Vector3(from[0], 0, from[1]);
  const called = owner.deeds.note('called', 0, at, new THREE.Vector3(0, 0, -1));
  const left = corners.map(([x, z]) => new THREE.Vector3(x, 0, z));
  const been: THREE.Vector3[] = [];
  for (let time = 0; time < 9; time += 1 / 60) {
    const way = left[0]?.clone().sub(at);
    if (way && time > 0.2) {
      at.addScaledVector(way.clone().normalize(), Math.min(way.length(), 7.5 / 60));
      if (way.length() < 0.2) left.shift();
    }
    owner.trail.note({ time, at, yaw: 0, size: 1, grounded: true });
    been.push(at.clone());
  }
  return { owner, called, been };
}
const table = TABLES[0];
const start = [table.x, table.z + 3.25] as const;
const venue = { ground: () => 0, solids };
const crew = [0, 1, 2, 3, 4];

/** Where everybody is, every frame. */
function followed(corners: readonly (readonly [number, number])[], yaw = 0) {
  const { owner, called, been } = walker(start, corners);
  const rides = gather(crew, called.at, yaw, solids);
  const chase = new Chase();
  const frames = been.map((toes, i) => {
    const at = rides.map(() => new THREE.Vector3());
    chase.follow(i / 60, owner, called);
    comes(rides, i / 60, chase, venue, at);
    return { time: i / 60, toes, at };
  });
  return { rides, frames };
}

test('they come after somebody who walks off, round every table and never through each other, and are there when they turn round', () => {
  const walks = {
    'to the far corner': [
      [4, 0],
      [16, -11.5],
    ],
    'round the table': [
      [start[0] - 3.4, start[1]],
      [start[0] - 3.4, -11],
      [4, -11],
    ],
    'a little way': [[start[0] + 4.5, start[1]]],
    'there and back': [[4, 0], start],
  } as const;
  for (const [walk, corners] of Object.entries(walks))
    for (const yaw of [0, 1.5, 3.1, -1.5]) {
      const { rides, frames } = followed(corners, yaw);
      assert.ok(rides.length >= 4);
      for (const [i, { time, toes, at }] of frames.entries())
        for (const [n, one] of at.entries()) {
          const where = `${walk}, ${n}, ${time.toFixed(2)} s after the call`;
          if (i) assert.ok(one.distanceTo(frames[i - 1].at[n]) < 0.7, `${where}: a jump`);
          assert.ok(
            at.slice(0, n).every((other) => one.distanceTo(other) > 0.45),
            `${where}: through somebody`,
          );
          assert.ok(time < 1 || solids.every((solid) => Math.abs(one.x - solid.x) > solid.half[0] || Math.abs(one.z - solid.z) > solid.half[1]), `${where}: through a table`);
          // Everybody has been standing for a second by then.
          if (time > 6) assert.ok(one.distanceTo(toes) > 1.2 && one.distanceTo(toes) < 3.6, `${where}: ${one.distanceTo(toes).toFixed(1)} m away`);
        }
    }
});

test('nobody is come after for a few steps', () => {
  const { rides, frames } = followed([[start[0] + 1.8, start[1]]]);
  for (const [n, { way }] of rides.entries()) assert.ok(frames.at(-1)!.at[n].distanceTo(way.at(-1)!) < 1e-6);
});

test('whoever ran off and stands with their back to everybody has them come round into the picture, and on with their eyes', () => {
  /** Where they stop, where they look, where they look a little later, and how many there is room for in that picture. */
  const stands = {
    'along a wall': [[-17.68, 8.68], 3, 3.69, 3],
    'into the wall, and then along it': [[-17.68, 8.68], 2.9, 3.69, 3],
    'out into the room': [[4, 4], -2.7, -2.9, 3],
    'over the tables': [[4, 0], -1.5, -1.5, 3],
    'by the far wall': [[14, -12.4], -0.9, -1.4, 2],
  } as const;
  for (const [stand, [to, yaw, later, fit]] of Object.entries(stands)) {
    const { owner, called, been } = walker(start, [[to[0], start[1]], to]);
    const rides = gather(crew, called.at, 0, solids);
    const chase = new Chase();
    const from = 5;
    const { steps } = owner.trail;
    for (const one of steps) one.yaw = one.time < from + 0.1 ? yaw : later;
    const ends = rides.map(() => new THREE.Vector3());
    const toes = been.at(-1)!;
    owner.deeds.note('round', from, toes, new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw)));
    chase.follow(from, owner, called);
    comes(rides, 1e4, chase, venue, ends);
    const behind = ends.map(({ x, z }) => Math.abs(wrap(Math.atan2(toes.x - x, toes.z - z) - yaw)));
    assert.ok(Math.min(...behind) > 0.6, `${stand}: somebody is in the picture as it is, ${behind.map((by) => by.toFixed(1))}`);
    const round = rounds(
      rides,
      ends.map((end) => end.clone()),
      toes,
      yaw,
      solids,
    );
    assert.ok(roundIn(round) < 2, `${stand}: that takes ${roundIn(round).toFixed(1)} s`);
    let was: THREE.Vector3[] = [];
    for (let time = from - 0.1; time < from + 3; time += 1 / 60) {
      chase.follow(time, owner, called);
      comes(rides, time, chase, venue, ends);
      comesRound(round, rides, time, time - from, chase, owner, venue, ends);
      const where = `${stand}, ${(time - from).toFixed(2)} s`;
      for (const [n, end] of ends.entries()) {
        if (was.length) assert.ok(end.distanceTo(was[n]) < 0.25, `${where}: ${n} jumps ${end.distanceTo(was[n]).toFixed(2)} m`);
        assert.ok(Math.hypot(end.x - toes.x, end.z - toes.z) > 0.9, `${where}: ${n} over the owner's toes`);
        assert.ok(end.x > FLOOR.minX && end.x < FLOOR.maxX && end.z > FLOOR.minZ && end.z < FLOOR.maxZ, `${where}: ${n} in the wall`);
        for (const other of ends.slice(0, n)) assert.ok(end.distanceTo(other) > 0.4, `${where}: ${n} through somebody, ${end.distanceTo(other).toFixed(2)} m`);
      }
      was = ends.map((end) => end.clone());
    }
    const seen = was.filter(({ x, z }) => Math.abs(wrap(Math.atan2(toes.x - x, toes.z - z) - later)) < 0.7);
    assert.ok(seen.length >= fit, `${stand}: ${seen.length} in the picture`);
  }
});
