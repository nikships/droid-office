import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { Body } from '../src/client/world/concert/body.js';
import { newOwner, type Owner } from '../src/client/world/concert/owner.js';
import { loadModelsFromDisk } from './helpers/models.js';

loadModelsFromDisk();
const { FLOOR, LOFT } = await import('../src/shared/layout.js');
const { cornered, MARK, markFor, MARKS, paperAt, STALL, topAt } = await import('../src/client/world/bliss/desk/ground.js');
const { BIN, capAt, CAPS, capNamed, DESK, toOffice, TURNED } = await import('../src/client/world/bliss/desk/place.js');
const { gait, headFor, ridden, skier, swept } = await import('../src/client/world/bliss/desk/ride.js');
const { haulFrom } = await import('../src/client/world/bliss/desk/drag.js');
const { paneAt, SENT } = await import('../src/client/world/bliss/desk/pane.js');
const { rewind, tale, was } = await import('../src/client/world/bliss/desk/tale.js');
const { typed } = await import('../src/client/world/bliss/desk/typing.js');
const { T } = await import('../src/client/world/bliss/desk/times.js');
const { carried, landing, LIFT, sizeAt } = await import('../src/client/world/bliss/office/lift.js');

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
/** An owner who was wherever `at` says, up to a moment of the song. */
function owner(at: (time: number) => THREE.Vector3, until: number, yaw = 0): Owner {
  const someone = newOwner(new Body(false));
  for (let time = T.lands; time <= until; time += 1 / 60) someone.trail.note({ time, at: at(time), yaw, size: 1, grounded: true });
  someone.at.copy(at(until));
  someone.yaw = yaw;
  return someone;
}
/** Spots all over the desk, with nothing standing on them. */
const spots = [-24, -18, -11, -4, 3, 10, 17, 24].flatMap((x) => [-9, -2, 3, 8, 11].map((z) => v(x, topAt(x, z), z))).filter(({ y }) => y < 1.2);

test('somebody who stays where they were put on the BLISS keyboard is greeted, and whoever walks writes instead', () => {
  const still = owner(() => MARK.clone(), T.wakes);
  // Ctrl is under them from the start, and is not a letter.
  still.deeds.note('key', T.lands + 0.1, MARK, undefined, 1, String(capNamed('ctrl')));
  still.deeds.note('friend', T.lands + 0.3, MARK, undefined, 1, `0:${capNamed('Q')}`);
  assert.equal(typed(still, tale({ time: T.wakes }, still)).line, 'u ok m8');

  still.deeds.note('key', T.wakes + 0.1, MARK, undefined, 1, String(capNamed('H')));
  still.deeds.note('friend', T.wakes + 0.2, MARK, undefined, 1, `0:${capNamed('I')}`);
  assert.match(typed(still, tale({ time: T.wakes + 0.3 }, still)).line, /hi$/);
});

test('every BLISS key is under the foot that stands on it', () => {
  for (const [i, { x, z, half }] of CAPS.entries())
    for (const [dx, dz] of [
      [0, 0],
      [0.8, 0.8],
      [-0.8, 0.8],
    ])
      assert.equal(capAt(x + dx * half[0], z + dz * half[1]), i);
  assert.equal(capAt(MARK.x, MARK.z), capNamed('ctrl'));
});

test('the BLISS mouse finds whoever is on the desk, and pulls their friends along behind it without leaving the desk', () => {
  for (const spot of spots) {
    const someone = owner(() => spot, T.rides);
    headFor(someone);
    let caught = false;
    const friend = v(0, 0, 0);
    for (let time = T.rides + 0.1; time < T.leaps; time += 1 / 60) {
      caught ||= swept(spot, time, false);
      const mouse = gait(time, false).at;
      assert.ok(Math.abs(mouse.x) < DESK.half[0] && Math.abs(mouse.z) < DESK.half[1], `off the desk at ${mouse.toArray()}`);
      skier(0, time, false, friend);
      const gap = Math.hypot(friend.x - mouse.x, friend.z - mouse.z);
      assert.ok(gap > 1.5 && gap < 6, `a friend is ${gap.toFixed(1)} m behind it`);
    }
    // The road stays off the back of the desk and out of its ends, where there is time to walk up to it.
    if (spot.z > -1 && spot.x > -15 && spot.x < 12) assert.ok(caught, `it goes past somebody at ${spot.toArray()}`);
  }
});

function sharpest(from: number, to: number, path: (time: number) => THREE.Vector3) {
  let worst = 0;
  let when = from;
  const prev = v(0, 0, 0);
  let before = path(from);
  for (let time = from + 1 / 60; time < to; time += 1 / 60) {
    const at = path(time);
    const step = at.clone().sub(before);
    const change = step.distanceTo(prev);
    if (change > worst) {
      worst = change;
      when = time;
    }
    before = at;
    prev.copy(step);
  }
  return { worst, when };
}

test('the mouse rounds its corners under a rider without throwing them sideways', () => {
  let peak = { worst: 0, when: 0 };
  for (const spot of spots) {
    headFor(owner(() => spot, T.rides));
    const turn = sharpest(T.rides, T.roof, (time) => ridden(spot, T.rides, time, false, v(0, 0, 0)));
    if (turn.worst > peak.worst) peak = turn;
  }
  assert.ok(peak.worst < 0.3, `${peak.worst} m at ${peak.when}`);
});

test('the BLISS arrow drags people to the bin over everything on the desk', () => {
  const at = v(0, 0, 0);
  const before = v(0, 0, 0);
  for (const from of [...spots, STALL]) {
    const haul = haulFrom(from);
    before.copy(from);
    for (let time = T.drags; time <= T.binned + 1e-6; time += 1 / 120) {
      haul.at(time, at);
      const under = topAt(at.x, at.z);
      const gone = at.distanceTo(from);
      if (Number.isFinite(under) && gone > 2) assert.ok(at.y > under - 0.35, `from ${from.toArray()}: ${(under - at.y).toFixed(2)} m inside something at ${at.toArray().map((n) => n.toFixed(1))}`);
      assert.ok(at.distanceTo(before) < 0.75, `from ${from.toArray()}: jumps ${at.distanceTo(before).toFixed(2)} m`);
      before.copy(at);
    }
    haul.at(T.binned, at);
    assert.ok(Math.hypot(at.x - BIN.x, at.z - BIN.z) < 0.5 && Math.abs(at.y - paperAt(at.x, at.z)) < 0.3);
  }
});

test('Ctrl+Z runs the owner back over the very way they came, for the whole of its bar', () => {
  /** Whatever they were up to, and then the arrow. */
  const then = (free: (time: number) => THREE.Vector3) => (time: number) => (time < T.drags ? free(time) : haulFrom(free(T.drags)).at(time, v(0, 0, 0)));
  const ways = {
    still: then(() => v(4, 13, -6)),
    wild: then((time) => v(8 * Math.sin(time * 1.7), 2 + 2 * Math.sin(time * 5), 6 * Math.cos(time * 2.3))),
  };
  for (const [name, path] of Object.entries(ways)) {
    const someone = owner(path, T.undo);
    const at = v(0, 0, 0);
    const before = v(0, 0, 0);
    let last = T.undo;
    was(someone, T.undo, before);
    const share: number[] = [];
    for (let time = T.undo; time < T.home; time += 1 / 120) {
      const story = tale({ time }, someone);
      assert.ok(story.undoing && story.t <= last + 1e-9, `${name}: goes forward again at ${time.toFixed(2)}`);
      last = story.t;
      was(someone, story.t, at);
      assert.ok(at.distanceTo(path(story.t)) < 0.2, `${name}: is where they never were`);
      assert.ok(at.distanceTo(before) < 90 / 120, `${name}: flung back at ${(at.distanceTo(before) * 120).toFixed()} m/s`);
      before.copy(at);
      share.push(story.t);
    }
    const early = share[Math.floor(share.length * 0.35)];
    const late = share[Math.floor(share.length * 0.9)];
    const reach = T.undo - share.at(-1)!;
    assert.ok(T.undo - early < 0.5 * reach, `${name}: is most of the way back at once`);
    assert.ok(T.undo - late < 0.99 * reach, `${name}: is back long before the bar line`);
    const home = tale({ time: T.home + 0.01 }, someone);
    assert.ok(home.undone && Math.abs(home.kept - share.at(-1)!) < 0.1);
  }
});

test('Ctrl+Z rounds the landing of a jump and a fall without cutting either out of the tape', () => {
  const jump = T.undo - 1.6;
  const path = (t: number) => {
    const dt = t - jump;
    return v(3 * dt, Math.max(0, 24 * dt * (1 - dt)), 0);
  };
  const someone = owner(path, T.undo);
  for (const time of [T.undo, T.home]) {
    const end = time === T.undo ? time : tale({ time }, someone).kept;
    assert.ok(rewind(someone, time, v(0, 0, 0)).distanceTo(was(someone, end, v(0, 0, 0))) < 1e-6);
  }
  let high = 0;
  const peak = sharpest(T.undo, T.home + 0.05, (time) => {
    const at = rewind(someone, time, v(0, 0, 0));
    high = Math.max(high, at.y);
    return at;
  });
  assert.ok(high > 5);
  assert.ok(peak.worst < 0.3, `${peak.worst} m at ${peak.when}`);
});

test('the BLISS reply goes over whoever it was sent to on the bar line, wherever they run', () => {
  const held = { at: v(0, 0, 0), yaw: 0, half: new THREE.Vector2() };
  for (const yaw of [0, 1.3, Math.PI, -2])
    for (const speed of [0, 7.5]) {
      const path = (time: number) => v(speed * Math.max(0, time - SENT.off), 1, 3);
      const someone = owner(path, SENT.off, yaw);
      /** How far in front of the pane they are, on the side it came to them on. */
      const side = (time: number) => {
        someone.at.copy(path(time));
        paneAt(time, someone, held);
        return (someone.at.x - held.at.x) * Math.sin(held.yaw) + (someone.at.z - held.at.z) * Math.cos(held.yaw);
      };
      assert.ok(side(SENT.near) > 2, `it is on top of them at once, ${side(SENT.near)}`);
      assert.ok(side(SENT.over - 0.2) > 0 && side(SENT.over + 0.2) < 0, 'it misses the bar line');
      assert.ok(side(SENT.over) < 1.2);
    }
});

test('the arrow sets the owner down on their keyboard from anywhere in the office, in one move and at one size', () => {
  const from = [-15, -6, 3, 10, 16].flatMap((x) => [-11, -3, 5, 11].map((z) => v(x, 0, z)));
  for (const start of [...from, v(LOFT.minX + 2, LOFT.y, LOFT.minZ + 2)])
    for (const yaw of [0, 1, 2, 3, 4, 5, 6]) {
      const taken = { at: start, yaw };
      const at = carried(taken, LIFT.up, v(0, 0, 0)).clone();
      assert.ok(at.distanceTo(start) < 0.05, `taken ${at.distanceTo(start).toFixed(2)} m from where they stood`);
      const next = v(0, 0, 0);
      let size = sizeAt(LIFT.up);
      for (let time = LIFT.up; time <= LIFT.land; time += 1 / 120) {
        carried(taken, time, next);
        assert.ok(next.distanceTo(at) < 45 / 120, `from ${start.toArray()} looking ${yaw}: jumps ${next.distanceTo(at).toFixed(2)} m`);
        assert.ok(sizeAt(time) <= size + 1e-9 && next.y > -0.01 && Math.abs(next.x) < FLOOR.maxX && Math.abs(next.z) < FLOOR.maxZ, `out of the office at ${next.toArray()}`);
        size = sizeAt(time);
        at.copy(next);
      }
      assert.ok(carried(taken, LIFT.land, next).distanceTo(landing(yaw)) < 0.01, 'set down somewhere else');
    }
});

test('whoever is flown to the BLISS desk finds it, its keyboard and the headliner in front of them without turning', () => {
  for (let yaw = -3; yaw <= 3; yaw += 0.25) {
    const ahead = v(-Math.sin(yaw), 0, -Math.cos(yaw));
    const down = landing(yaw);
    for (const start of [v(12.6, 0, 5.4), v(-8, 0, 2)]) {
      const before = carried({ at: start, yaw }, LIFT.land - 0.7, v(0, 0, 0));
      const way = down.clone().sub(before).setY(0).normalize();
      assert.ok(way.dot(ahead) > 0.5, `looking ${yaw}, flown in at ${way.toArray()}`);
    }
    const mark = markFor(yaw - TURNED);
    assert.ok(mark.at.clone().applyMatrix4(toOffice).distanceTo(down) < 1e-6);
    const toward = v(CAPS[mark.waits].x, 0, CAPS[mark.waits].z).sub(v(mark.at.x, 0, mark.at.z));
    assert.ok(toward.length() > 4 && toward.length() < 8, `it waits ${toward.length().toFixed(1)} m away`);
    assert.ok(toward.normalize().dot(v(-Math.sin(yaw - TURNED), 0, -Math.cos(yaw - TURNED))) > 0.4, `looking ${yaw}, it waits out of sight`);
  }
  assert.equal(new Set(MARKS.map(({ at }) => at.x)).size, MARKS.length);
});

test('whoever comes along into a corner of the BLISS desk has room there', () => {
  for (const x of [-25.6, 25.6])
    for (const z of [-11.6, 11.6]) {
      const { into, places } = cornered(v(x, 0, z));
      assert.equal(into, 1);
      for (const [i, place] of places.entries()) {
        assert.ok(place.distanceTo(v(x, 0, z)) > 2.5, 'right in their face');
        assert.ok(Math.abs(place.x) < DESK.half[0] - 0.35 && Math.abs(place.z) < DESK.half[1] - 0.35 && topAt(place.x, place.z) === place.y);
        for (const other of places.slice(i + 1)) assert.ok(other.distanceTo(place) > 0.9, 'on each other’s toes');
      }
    }
  assert.equal(cornered(v(0, 0, 0)).into, 0);
  assert.equal(cornered(v(25, 0, 0)).into, 0);
});
