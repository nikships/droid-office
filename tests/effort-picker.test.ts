import assert from 'node:assert/strict';
import test from 'node:test';
import { EFFORT_LABEL } from '../src/client/ui/effort-label.js';
import { buildEffortOptions, nearestStopIndex, orderEfforts, pointerStepFraction, stopFraction } from '../src/shared/effort-picker.js';

test('orderEfforts deduplicates and sorts efforts along the canonical Low → Max ladder', () => {
  assert.deepEqual(orderEfforts(undefined), ['low', 'medium', 'high', 'xhigh', 'max']);
  assert.deepEqual(orderEfforts(['max', 'low', 'high', 'low']), ['low', 'high', 'max']);
  assert.deepEqual(orderEfforts([]), []);
});

test('buildEffortOptions prepends Default with optional runs hint and disables empty lists', () => {
  const full = buildEffortOptions(undefined, EFFORT_LABEL, 'high');
  assert.equal(full.disabled, false);
  assert.deepEqual(full.options, [
    { value: '', label: 'Default', runs: 'High' },
    { value: 'low', label: 'Low' },
    { value: 'medium', label: 'Medium' },
    { value: 'high', label: 'High' },
    { value: 'xhigh', label: 'Extra high' },
    { value: 'max', label: 'Max' },
  ]);

  const subset = buildEffortOptions(['high', 'low'], EFFORT_LABEL);
  assert.equal(subset.disabled, false);
  assert.deepEqual(
    subset.options.map((o) => [o.value, o.label]),
    [
      ['', 'Default'],
      ['low', 'Low'],
      ['high', 'High'],
    ],
  );

  // Models whose reasoning ladder caps at Extra high (no Max stop).
  const xhighOnly = buildEffortOptions(['low', 'medium', 'high', 'xhigh'], EFFORT_LABEL, 'medium');
  assert.equal(xhighOnly.disabled, false);
  assert.deepEqual(xhighOnly.options, [
    { value: '', label: 'Default', runs: 'Medium' },
    { value: 'low', label: 'Low' },
    { value: 'medium', label: 'Medium' },
    { value: 'high', label: 'High' },
    { value: 'xhigh', label: 'Extra high' },
  ]);
  assert.equal(stopFraction(xhighOnly.options.length - 1, xhighOnly.options.length), 1);

  const none = buildEffortOptions([], EFFORT_LABEL);
  assert.equal(none.disabled, true);
  assert.deepEqual(none.options, [{ value: '', label: 'Default' }]);
});

test('stopFraction, pointerStepFraction, and nearestStopIndex map stops symmetrically across the capsule track', () => {
  assert.equal(stopFraction(0, 1), 0);
  assert.equal(stopFraction(0, 6), 0);
  assert.equal(stopFraction(3, 6), 0.6);
  assert.equal(stopFraction(5, 6), 1);
  assert.equal(stopFraction(9, 6), 1);

  // Track at x=100, width=236, height=36 => radius=18, usable centers from 118 to 318 (span=200).
  assert.equal(pointerStepFraction(90, 100, 236, 36), 0);
  assert.equal(pointerStepFraction(118, 100, 236, 36), 0);
  assert.equal(pointerStepFraction(218, 100, 236, 36), 0.5);
  assert.equal(pointerStepFraction(318, 100, 236, 36), 1);
  assert.equal(pointerStepFraction(400, 100, 236, 36), 1);
  assert.equal(pointerStepFraction(150, 100, 20, 36), 0);

  assert.equal(nearestStopIndex(0, 6), 0);
  assert.equal(nearestStopIndex(0.21, 6), 1);
  assert.equal(nearestStopIndex(0.58, 6), 3);
  assert.equal(nearestStopIndex(1, 6), 5);
  assert.equal(nearestStopIndex(0.7, 1), 0);
});
