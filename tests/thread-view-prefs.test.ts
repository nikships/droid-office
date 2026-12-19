import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeThreadViewPrefs, THREAD_VIEW_DEFAULTS } from '../src/client/ui/thread-view-prefs.js';

test('saved context choices are kept and unknown ones fall back without touching other settings', () => {
  const cases: [Record<string, unknown>, boolean, number][] = [
    [{ contextMeter: false, contextZone: 0 }, false, 0],
    [{ contextZone: 40 }, true, 40],
    [{ contextZone: 75 }, true, 75],
    [{ contextMeter: 'yes', contextZone: 45 }, THREAD_VIEW_DEFAULTS.contextMeter, THREAD_VIEW_DEFAULTS.contextZone],
    [{ contextZone: '60' }, THREAD_VIEW_DEFAULTS.contextMeter, THREAD_VIEW_DEFAULTS.contextZone],
  ];
  for (const [saved, meter, zone] of cases) {
    const read = normalizeThreadViewPrefs({ ...saved, textSize: 'lg' });
    assert.deepEqual([read.contextMeter, read.contextZone, read.textSize], [meter, zone, 'lg'], JSON.stringify(saved));
  }
});
