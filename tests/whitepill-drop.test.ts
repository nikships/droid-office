import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import * as THREE from 'three';
import { Body, STILL } from '../src/client/world/concert/body.js';
import { newOwner, watch } from '../src/client/world/concert/owner.js';
import { type Link, link } from '../src/client/world/concert/seam.js';
import type { Venue } from '../src/client/world/concert/venue.js';
import { AT } from '../src/client/world/whitepill/clockout/times.js';
import { beatAt, timeOfBeat } from '../src/client/world/whitepill/score.js';
import { lift, read } from '../src/client/world/whitepill/street/shape.js';

// Vite turns a model imported with ?url into its address. Node needs telling.
registerHooks({
  resolve: (specifier, context, next) => (specifier.endsWith('?url') ? { url: `data:text/javascript,export default ${encodeURIComponent(JSON.stringify(specifier))}`, format: 'module', shortCircuit: true } : next(specifier, context)),
});
const { dropped } = await import('../src/client/world/whitepill/acts/chorus1.js');
const { RUNNING_ORDER } = await import('../src/client/world/whitepill/show.js');

const { lead = 0, tail = 0 } = RUNNING_ORDER.find(({ id }) => id === 'chorus1')!;
const opens = timeOfBeat(beatAt(AT.end) - lead);
const closes = timeOfBeat(beatAt(AT.end) + tail);
const flat: Venue = { ground: () => 0 };
const middle = new THREE.Vector3();

/** The lowest their feet are over the old street until the ring has closed, for somebody who lets go of the string at `lets`. */
function lowest(lets: number) {
  const body = new Body(false);
  const owner = newOwner(body);
  body.place(new THREE.Vector3(0, 0, 0));
  let joined: Link | null = null;
  let crossed = false;
  let low = Infinity;
  const dt = 1 / 60;
  for (let time = AT.tonight; time < closes; time += dt) {
    watch(owner, body);
    if (time >= opens) joined ??= link(owner, dropped(owner), middle, 1, body.safe.y, AT.end - time);
    if (time >= AT.end && !crossed) {
      body.shift(joined!.to, joined!.turn, joined!.scale);
      crossed = true;
    }
    if (time >= lets && !owner.deeds.last('let go')) owner.deeds.note('let go', time, owner.at, owner.ahead);
    if (!crossed) lift(owner, read(owner, time), time, dt);
    body.step(dt, { ...STILL, ahead: 1, run: true, yaw: body.yaw }, flat);
    if (time > AT.tonight + 1) low = Math.min(low, crossed ? body.pos.clone().applyMatrix4(joined!.back).y : body.pos.y);
  }
  return low;
}

test('whenever they let go of the balloon, nobody falls through the street while the ring still shows it', () => {
  for (let lets = AT.end - 1; lets <= AT.end + 0.2; lets += 0.05) assert.ok(lowest(lets) > -0.01, `let go at ${lets.toFixed(2)} s: ${lowest(lets).toFixed(2)} m`);
});
