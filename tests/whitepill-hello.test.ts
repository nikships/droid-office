import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import type { Screen } from '../src/client/world/concert/office/screens';
import { Hails } from '../src/client/world/whitepill/pill/hails';

const PILL = new THREE.Vector3(-1.5, 1.2, 3.22);
const EYE = new THREE.Vector3(-1.5, 1.4, 2.22);
const END = 217.8;
const screens: Screen[] = Array.from({ length: 27 }, (_, i) => {
  const at = new THREE.Vector3(-12 + (i % 9) * 3, 1.4, -8 + Math.floor(i / 9) * 7);
  const matrix = new THREE.Matrix4()
    .makeRotationY(i)
    .scale(new THREE.Vector3(2.1, 1.3, 1))
    .setPosition(at);
  return { matrix, at, facing: new THREE.Vector3(Math.sin(i), 0, Math.cos(i)), width: 2.1, height: 1.3, desk: i };
});
const said = screens.map((_, i) => 214.4 + i * 0.08);
const flown = () => new Hails(screens, () => 2, PILL, new THREE.Texture());

test('every hello is in the pill by the time they grow, and it only ever gets fuller', () => {
  const hails = flown();
  let before = 0;
  let most = 0;
  for (let time = 214; time < END; time += 1 / 60) {
    const { full } = hails.show(time, said, EYE, END);
    assert.ok(full >= before && full <= 1);
    before = full;
    most = Math.max(most, hails.mesh.count);
    assert.ok([...hails.mesh.instanceMatrix.array].every(Number.isFinite));
  }
  assert.ok(most > 40, `only ${most} at once`);
  assert.ok(hails.show(END + 1e-6, said, EYE, END).full > 0.85);
  assert.equal(hails.mesh.count, 0);
});

test('a screen that sleeps says nothing', () => {
  const hails = flown();
  const { full, fresh } = hails.show(
    216,
    screens.map(() => Infinity),
    EYE,
    END,
  );
  assert.deepEqual([full, fresh, hails.mesh.count], [0, 0, 0]);
});

test('a hello goes from its screen into the pill without a jump', () => {
  const hails = flown();
  const only = screens.map((_, i) => (i === 4 ? 214.5 : Infinity));
  const at = new THREE.Vector3();
  const last = new THREE.Vector3();
  const m = new THREE.Matrix4();
  hails.show(214.501, only, EYE, END);
  hails.mesh.getMatrixAt(0, m);
  assert.ok(last.setFromMatrixPosition(m).distanceTo(screens[4].at) < 0.2);
  for (let time = 214.501; ; time += 1 / 120) {
    if (hails.show(time, only, EYE, END).full) break;
    hails.mesh.getMatrixAt(0, m);
    assert.ok(at.setFromMatrixPosition(m).distanceTo(last) < 0.25, `jumped at ${time}`);
    last.copy(at);
  }
  assert.ok(last.distanceTo(PILL) < 0.12);
});
