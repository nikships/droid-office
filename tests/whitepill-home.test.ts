import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import * as THREE from 'three';

// Vite turns a model imported with ?url into its address. Node needs telling.
registerHooks({
  resolve: (specifier, context, next) => (specifier.endsWith('?url') ? { url: `data:text/javascript,export default ${encodeURIComponent(JSON.stringify(specifier))}`, format: 'module', shortCircuit: true } : next(specifier, context)),
});
const { all, along, busiest, gather, TABLES, under } = await import('../src/client/world/whitepill/pill/crew.js');
const { wrap } = await import('../src/client/world/concert/owner.js');
const { DESK_SIZE, DESKS } = await import('../src/shared/layout.js');

const solids = DESKS.map(({ x, z }) => ({ x, z, half: [DESK_SIZE.width / 2 - 0.05, DESK_SIZE.depth / 2 - 0.02] as const, top: DESK_SIZE.height }));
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
