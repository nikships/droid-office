import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { STILL, type Input } from '../src/client/world/concert/body.js';
import { host, visit, workers } from './helpers/concert.js';
import { loadModelsFromDisk } from './helpers/models.js';

loadModelsFromDisk();
const { saver } = await import('../src/client/world/bliss/acts/saver.js');
const { buildCrowd } = await import('../src/client/world/bliss/crowd.js');
const { buildEx } = await import('../src/client/world/bliss/ex.js');
const { buildHill } = await import('../src/client/world/bliss/hill.js');
const { buildPerformer } = await import('../src/client/world/bliss/performer.js');
const { TURNS } = await import('../src/client/world/bliss/saver/way.js');
const { barAt, cueAt, timeOfBeat } = await import('../src/client/world/bliss/score.js');

const FIRST = 28 * 4;
const FRAME = 1 / 60;
const beatOf = (time: number) => (barAt(time) - 29) * 4;

async function ride(soft: boolean) {
  const hill = await buildHill(soft);
  const [performer, double, ex] = await Promise.all([buildPerformer(soft), buildPerformer(soft), buildEx(soft)]);
  const kit = { host, soft, hill, performer, double, ex, crowd: buildCrowd(workers, hill.heightAt, soft) };
  return { performer, ...(await visit(saver, kit, soft)) };
}

test('holding jump cannot repeatedly bounce off the rising saver cap before it throws the owner', async () => {
  const { act, body, enter, live } = await ride(false);
  const from = timeOfBeat(FIRST + 0.3);
  enter(cueAt(from, false));
  let jumps = 0;
  for (let time = from; time < timeOfBeat(FIRST + TURNS.thrown); time += FRAME) {
    live(cueAt(time, false), FRAME, { ...STILL, jump: true });
    if (body.cues.some(({ kind }) => kind === 'jump')) jumps++;
  }
  assert.ok(jumps <= 1, `jumped ${jumps} times on the cap`);
  act.dispose();
});

for (const soft of [false, true]) {
  const how = soft ? ' in reduced motion' : '';

  test(`BLISS saver carries somebody who does nothing through all four wonders, and sets them down on the beat${how}`, async () => {
    const { act, body, owner, enter, live } = await ride(soft);
    const from = timeOfBeat(FIRST) + 0.02;
    enter(cueAt(from, soft));
    const last = owner.at.clone();
    const landings: number[] = [];
    for (let time = from; time < timeOfBeat(FIRST + 31.9); time += FRAME) {
      live(cueAt(time, soft), FRAME);
      const moved = owner.at.distanceTo(last) / FRAME;
      assert.ok(moved < 90, `beat ${beatOf(time).toFixed(2)}: ${moved.toFixed(0)} m/s`);
      last.copy(owner.at);
      if (body.cues.some(({ kind, strength }) => kind === 'land' && strength > 1) && beatOf(time) > TURNS.lands - 0.5) landings.push(beatOf(time));
    }
    assert.ok(landings.length >= 6, `only ${landings.length} landings`);
    for (const beat of landings) assert.ok(Math.abs(beat - Math.round(beat)) < 0.18, `came down on beat ${beat.toFixed(2)}`);
    const through = act.focus(cueAt(timeOfBeat(FIRST + 31.9), soft), new THREE.Vector3());
    assert.ok(owner.at.distanceTo(through) < 90, `left ${owner.at.distanceTo(through).toFixed(0)} m from the bow`);
    act.dispose();
  });

  test(`one tap of the jump key around a kick is a leap over the BLISS street that ends on a beat${how}`, async () => {
    const { act, body, owner, enter, live } = await ride(soft);
    const from = timeOfBeat(FIRST + TURNS.lands - 1);
    const leap = (tap: number) => {
      enter(cueAt(from, soft));
      let top = -Infinity;
      let down = 0;
      let tapped = false;
      for (let time = from; beatOf(time) < 13.6; time += FRAME) {
        const jump = !tapped && beatOf(time) >= tap;
        tapped ||= jump;
        live(cueAt(time, soft), FRAME, { ...STILL, yaw: 0, jump });
        if (beatOf(time) < 11.6 || down) continue;
        top = Math.max(top, owner.at.y);
        if (body.cues.some(({ kind }) => kind === 'land')) down = beatOf(time);
      }
      return { top, down };
    };
    const still = leap(99);
    for (const tap of [10.9, 11, 11.2, 11.45]) {
      const { top, down } = leap(tap);
      assert.ok(top > still.top + (soft ? 0.8 : 2), `tapped on ${tap}: ${top.toFixed(1)} m up, against ${still.top.toFixed(1)} without`);
      assert.ok(!down || Math.abs(down - Math.round(down)) < 0.18, `tapped on ${tap}: came down on beat ${down.toFixed(2)}`);
    }
    act.dispose();
  });

  test(`the BLISS headliner stays out of the owner's face all the way down saver${how}`, async () => {
    const { act, owner, enter, live, performer } = await ride(soft);
    const from = timeOfBeat(FIRST) + 0.02;
    const leans: Partial<Input>[] = [{}, { ahead: 1, run: true }, { right: 1 }];
    for (const lean of leans) {
      enter(cueAt(from, soft));
      for (let time = from; time < timeOfBeat(FIRST + 31.5); time += FRAME) {
        const cue = cueAt(time, soft);
        live(cue, FRAME, { ...STILL, yaw: 0, ...lean });
        act.update(cue, owner);
        const { globe, group } = performer;
        const away = globe.center.distanceTo(owner.eye) - globe.radius * group.scale.x;
        assert.ok(away > 1, `beat ${beatOf(time).toFixed(2)}: ${away.toFixed(2)} m from the owner's eyes, leaning ${JSON.stringify(lean)}`);
      }
    }
    act.dispose();
  });
}
