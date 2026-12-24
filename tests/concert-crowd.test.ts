import assert from 'node:assert/strict';
import test from 'node:test';
import { colourful, dressed } from '../src/client/world/concert/crowd/crowd';
import { surveyed } from '../src/client/world/concert/crowd/ground';
import { seat } from '../src/client/world/concert/crowd/seating';

test('a lawn keeps its clearing, faces nobody into anybody and seats everyone', () => {
  const seats = seat('lawn', 2400, 6);
  assert.equal(seats.length, 2400 * 4);
  const heads = Array.from({ length: 2400 }, (_, i) => {
    const [x, , z, yaw] = seats.subarray(i * 4, i * 4 + 4);
    return { x: x - Math.sin(yaw) * 0.55, z: z - Math.cos(yaw) * 0.55, away: Math.hypot(x, z) };
  });
  assert.ok(Math.min(...heads.map((h) => h.away)) > 6);
  let closest = Infinity;
  for (let i = 0; i < heads.length; i++) for (let j = 0; j < i; j++) closest = Math.min(closest, Math.hypot(heads[i].x - heads[j].x, heads[i].z - heads[j].z));
  assert.ok(closest > 0.3, `two heads ${closest.toFixed(2)} m apart`);
});

test('a surveyed ground agrees with the height it was given, and swaps back to an earlier one', () => {
  const hill = (x: number, z: number) => 6 * Math.exp(-((x / 30) ** 2) - (z / 24) ** 2);
  const flat = () => 0;
  const ground = surveyed(hill);
  const first = ground.version();
  for (const [x, z] of [
    [0, 0],
    [13.3, -7.1],
    [-41, 60],
  ]) {
    assert.equal(ground.stand(x, 0.8, z)[1], hill(x, z) + 0.8);
    assert.ok(Math.abs(ground.uneven(x, z)) < 0.02);
  }
  ground.use(flat);
  assert.notEqual(ground.version(), first);
  assert.equal(ground.stand(4, 0, 4)[1], 0);
  ground.use(hill);
  assert.equal(ground.version(), first);
  ground.dispose();
});

test('a front row keeps every worker colour and is never short of others', () => {
  const strangers = ['#d8456b', '#7b5bd6', '#3f8fe8', '#3cbf48', '#fff04a', '#7fe3f5', '#ff5f8f', '#b4e33f', '#2f6bff'];
  const wear = (...colors: string[]) =>
    dressed(
      colors.map((color) => ({ color })),
      strangers,
    );
  assert.deepEqual(['#8b95a5', '#9aa0a6', '#ffffff'].filter(colourful), []);
  for (const own of [[], ['#8b95a5'], ['#e0913f'], ['#8b95a5', '#e0913f', '#8b95a5']]) assert.ok(new Set(wear(...own)).size >= 8, `${own.length} workers`);
  assert.deepEqual(wear('#8b95a5', '#e0913f').slice(0, 1), ['#e0913f']);
  const full = [...strangers].reverse();
  assert.deepEqual(wear(...full), full);
});
