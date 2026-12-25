import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { heightAt } from '../src/client/world/bliss/hill/shape.js';
import { BLOCKS, BROW, Course, DOUBLINGS, FOOT, lightAt, LIGHTS, loaded, START, STOP, WHOLE } from '../src/client/world/bliss/render/course.js';
import { Body, STILL, type Input } from '../src/client/world/concert/body.js';
import { newOwner, watch } from '../src/client/world/concert/owner.js';

const STEP = 1 / 60;
type Way = (time: number, at: THREE.Vector3) => Partial<Input>;
const ways: Record<string, Way> = {
  still: () => ({}),
  sprint: () => ({ ahead: 1, run: true, jump: true }),
  stroll: () => ({ ahead: 1 }),
  wild: (time) => ({ ahead: Math.sin(time * 0.9), right: Math.cos(time * 1.7), run: true, jump: Math.sin(time * 3) > 0 }),
};

/** Somebody's whole run up the hill, from the first bar line to the stop. */
function run(way: Way, seen: (course: Course, body: Body, time: number) => void = () => {}) {
  const course = new Course();
  const body = new Body(false);
  const owner = newOwner(body);
  owner.here = true;
  const start = START - 0.4;
  body.place(FOOT.clone().setY(course.at({ time: start }, owner).groundAt(FOOT.x, FOOT.z)), 0, 1);
  watch(owner, body);
  for (let time = start; time < STOP; time += STEP) {
    const light = lightAt(owner);
    if (light >= 0) owner.deeds.note('light', time, owner.at, owner.ahead, 1, `${light}`);
    body.step(STEP, { ...STILL, yaw: 0, ...way(time, owner.at) }, course.venue({ time }, owner));
    watch(owner, body);
    owner.trail.note({ time, at: body.pos, yaw: body.yaw, size: 1, grounded: body.grounded });
    seen(course.at({ time }, owner), body, time);
  }
  return { course, body, owner };
}

test('the ground stays under every kind of feet while it settles', () => {
  for (const [name, way] of Object.entries(ways)) {
    let [deep, high] = [0, 0];
    const { body } = run(way, (course, { pos }) => {
      const over = pos.y - course.groundAt(pos.x, pos.z);
      deep = Math.min(deep, over);
      high = Math.max(high, over);
    });
    assert.ok(Number.isFinite(body.pos.y), name);
    assert.ok(deep > -0.75, `${name} sinks ${deep.toFixed(2)} m into the ground`);
    assert.ok(high < 4, `${name} is thrown ${high.toFixed(2)} m up`);
  }
});

test('nobody who backs along the fence sinks into the ground and is put back up in one frame', () => {
  for (const turn of [0, 0.4, 0.6, 0.8, 1, 1.2]) {
    let [last, most] = [Number.NaN, 0];
    run(
      (time) => ({ ahead: -1, yaw: -turn * Math.max(0, 0.75 + 0.52 * (time - START - 0.75)) }),
      (_, { pos }, time) => {
        if (time > START && !Number.isNaN(last)) most = Math.max(most, pos.y - last);
        last = pos.y;
      },
    );
    assert.ok(most < 0.4, `${turn}: ${most.toFixed(2)} m`);
  }
});

test('a runner comes to the brow with the song and a stroller well up the hill', () => {
  const sprinter = run(ways.sprint);
  assert.ok(sprinter.owner.at.z < BROW + 6, `the sprinter stops ${(sprinter.owner.at.z - BROW).toFixed(1)} m short`);
  assert.ok(sprinter.owner.at.z > BROW - 0.5, 'nobody crosses the brow');
  assert.ok(run(ways.stroll).owner.at.z < 50);
});

test('the world is whole when it stops, and rough, blocky ground before that', () => {
  const { course, owner } = run(ways.still);
  for (const [x, z] of [
    [0, 0],
    [60, -200],
    [-300, 90],
    [3, 88],
  ]) {
    assert.equal(course.levelAt(x, z), WHOLE);
    assert.equal(course.groundAt(x, z), heightAt(x, z));
  }
  for (const [x, z] of [
    [3, 88],
    [0, 0],
  ])
    assert.equal(course.at({ time: DOUBLINGS[0] - 0.01 }, owner).levelAt(x, z), 0, 'one colour everywhere until the second beat');
  course.at({ time: DOUBLINGS[2] - 0.05 }, owner);
  const steps = new Set(Array.from({ length: 80 }, (_, i) => course.groundAt(3, 80 - i * 0.5).toFixed(3)));
  assert.ok(steps.size < 30, `${steps.size} heights along the way is no staircase`);
});

test('it is finer behind the owner than ahead, and finer again round a light', () => {
  let checked = 0;
  run(ways.sprint, (course, { pos }, time) => {
    if (time < DOUBLINGS[3] + 1.6 || checked++) return;
    assert.ok(course.levelAt(pos.x, pos.z + 9) > course.levelAt(pos.x, pos.z - 16), 'behind is finer');
  });
  assert.ok(checked > 0);
  const { course, owner } = run(ways.still);
  const [{ x, z }] = [LIGHTS[5]];
  const time = DOUBLINGS[2] + 1.5;
  const before = course.at({ time }, owner).levelAt(x, z);
  owner.deeds.note('light', DOUBLINGS[2], new THREE.Vector3(x, 0, z), undefined, 1, '5');
  assert.ok(course.at({ time }, owner).levelAt(x, z) >= before + 1.9);
});

test('the headliner keeps out of the way of the owner, waits under the brow and never jumps about', () => {
  for (const [name, way] of Object.entries(ways)) {
    const last = new THREE.Vector3();
    let [fastest, spun, yaw] = [0, 0, Number.NaN];
    let nearest = Infinity;
    const { course } = run(way, ({ hero }, { pos }, time) => {
      if (time < START) return;
      if (pos.y < hero.at.y + 1) nearest = Math.min(nearest, Math.hypot(hero.at.x - pos.x, hero.at.z - pos.z));
      if (last.lengthSq()) fastest = Math.max(fastest, Math.hypot(hero.at.x - last.x, hero.at.z - last.z) / STEP);
      last.copy(hero.at);
      if (!Number.isNaN(yaw)) spun = Math.max(spun, Math.abs(Math.atan2(Math.sin(hero.yaw - yaw), Math.cos(hero.yaw - yaw))));
      yaw = hero.yaw;
      assert.ok(hero.at.z > BROW - 3, `${name}: it crosses the brow`);
    });
    assert.ok(fastest < 16, `${name}: it moves at ${fastest.toFixed(1)} m/s`);
    assert.ok(spun < 0.45, `${name}: it turns ${spun.toFixed(2)} radians in a frame`);
    assert.ok(nearest > 0.75, `${name}: it comes within ${nearest.toFixed(2)} m of the owner`);
    assert.ok(Number.isFinite(course.hero.at.y) && Number.isFinite(course.hero.steps));
  }
});

test('any moment looks the same however it is come to', () => {
  const { course, owner } = run(ways.wild);
  const time = DOUBLINGS[4] + 0.7;
  const look = () => {
    course.at({ time }, owner);
    return JSON.stringify([course.hero, course.levelAt(5, 40), course.groundAt(-8, 61.3), course.detail.discCount]);
  };
  const once = look();
  course.at({ time: STOP }, owner);
  assert.equal(look(), once);
});

test('the sun is loaded on the bar line that lights the world, with or without help', () => {
  const { owner } = run(ways.still);
  const alone = loaded(DOUBLINGS[3], owner);
  assert.ok(loaded(START, owner) < 0.01);
  assert.equal(loaded(DOUBLINGS[6], owner), BLOCKS);
  owner.deeds.note('light', DOUBLINGS[1], owner.at, undefined, 1, '0');
  assert.ok(loaded(DOUBLINGS[3], owner) > alone);
  assert.equal(loaded(DOUBLINGS[6], owner), BLOCKS);
});

test('a runner draws level with the headliner, never loses sight of it, is left behind again, and sees its face at the end', () => {
  let [level, widest, last] = [Infinity, 0, 0];
  const { course, owner } = run(ways.sprint, ({ hero }, { pos }, time) => {
    const [aside, ahead] = [hero.at.x - pos.x, pos.z - hero.at.z];
    if (time > DOUBLINGS[4] && time < DOUBLINGS[6]) {
      level = Math.min(level, ahead);
      widest = Math.max(widest, Math.abs(Math.atan2(aside, ahead)));
    }
    if (time < DOUBLINGS[7]) last = ahead;
  });
  assert.ok(level < 3.1, `it is never nearer than ${level.toFixed(1)} m ahead`);
  assert.ok(widest < THREE.MathUtils.degToRad(43), `${THREE.MathUtils.radToDeg(widest).toFixed(0)} degrees to one side, out of the picture`);
  assert.ok(last > level + 2, `${last.toFixed(1)} m ahead when the grass comes`);
  const { hero } = course.at({ time: STOP }, owner);
  const theirs = Math.atan2(owner.at.x - hero.at.x, owner.at.z - hero.at.z);
  assert.ok(Math.cos(hero.yaw - theirs) > 0.99, 'it is turned to the owner when everything stops');
  assert.ok(hero.hop > 0.6);
});
