import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import * as THREE from 'three';

// Vite turns a model imported with ?url into its address. Node needs telling.
registerHooks({
  resolve: (specifier, context, next) => (specifier.endsWith('?url') ? { url: `data:text/javascript,export default ${encodeURIComponent(JSON.stringify(specifier))}`, format: 'module', shortCircuit: true } : next(specifier, context)),
});
const { wallsLeft } = await import('../src/client/world/whitepill/acts/nested.js');
const { hemmed } = await import('../src/client/world/whitepill/acts/pill.js');

test('a swimmer in the white pill can leave neither through its wall nor through the pill in the middle', () => {
  for (let i = 0; i < 4000; i++) {
    const at = new THREE.Vector3(Math.sin(i * 1.7) * 160, Math.sin(i * 2.3) * 70, Math.cos(i * 0.9) * 70).multiplyScalar((i % 40) / 40);
    const kept = at.clone();
    for (let step = 0; step < 400; step++) hemmed(kept);
    assert.ok(Math.hypot(kept.y, kept.z) < 64 * 0.7, `out through the wall from ${at.toArray()}`);
    const again = kept.clone();
    assert.equal(hemmed(again), false, `still inside the next pill from ${at.toArray()}`);
    assert.ok(again.distanceTo(kept) < 0.05, `never comes to rest from ${at.toArray()}`);
  }
});

test('the wall of the white pill never jerks somebody who arrives too far out', () => {
  for (let out = 30; out < 60; out += 0.5) {
    const at = new THREE.Vector3(-11, 0, out);
    const moved = at.clone();
    hemmed(moved);
    assert.ok(moved.distanceTo(at) < 0.35, `thrown ${moved.distanceTo(at)} m from ${out} m out`);
  }
});

test('the way out of the pills passes a wall on every bar and is in space from bar 121', () => {
  for (let bar = 116; bar <= 121; bar++) assert.ok(Math.abs(wallsLeft(bar) - (121 - bar)) < 0.005, `bar ${bar}`);
  let last = wallsLeft(114.5);
  for (let bar = 114.5; bar <= 124; bar += 0.01) {
    const at = wallsLeft(bar);
    assert.ok(at <= last + 1e-9 && last - at < 0.1, `jumps or backs up at bar ${bar}`);
    last = at;
  }
  assert.ok(wallsLeft(121.5) < 0);
});
