import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bend, ground, heightAt } from '../src/client/world/whitepill/colony/survey.js';

test('the ground the owner walks on is the land that is drawn, from the boulevard to as far up the sides as they can climb', () => {
  for (let s = -200; s <= 200; s += 3.7)
    for (const z of [-900, -430, -61, 0, 118, 700]) {
      const [x, y] = bend(s, z, ground(s, z));
      assert.ok(Math.abs(heightAt(x, z) - y) < 0.03, `${(heightAt(x, z) - y).toFixed(3)} m out at ${s.toFixed()}, ${z}`);
    }
  assert.ok(Math.abs(heightAt(12, -300)) < 1e-9, 'the boulevard is level');
});
