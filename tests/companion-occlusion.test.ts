import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import { CompanionOcclusion, companionVisibilityScript, OCCLUSION_RECHECK_MS } from '../src/desktop/companion-occlusion.js';

test('CompanionOcclusion combines native occlusion, minimize and hide and rechecks while occluded', () => {
  const applied: boolean[] = [];
  let visible = true;
  let intervalFn: (() => void) | undefined;
  let intervalMs = 0;
  let stopped = 0;
  const occ = new CompanionOcclusion({
    apply: (occluded) => applied.push(occluded),
    readVisible: () => visible,
    repeat: (fn, ms) => {
      intervalFn = fn;
      intervalMs = ms;
      return () => {
        stopped++;
        intervalFn = undefined;
      };
    },
  });

  assert.equal(occ.isOccluded(), false);
  occ.reapply();
  assert.deepEqual(applied, [], 'reapply is a no-op while visible');

  // Occluded behind another window or on another Space.
  visible = false;
  occ.setVisible(false);
  occ.setVisible(false);
  assert.equal(occ.isOccluded(), true);
  assert.deepEqual(applied, [true]);
  assert.equal(intervalMs, OCCLUSION_RECHECK_MS);
  assert.ok(intervalFn, 'recheck timer starts while occluded');

  // Reloading while occluded re-applies the paused state immediately.
  occ.reapply();
  assert.deepEqual(applied, [true, true]);

  // A missed notification is caught by the 1s recheck once native visibility returns.
  visible = true;
  intervalFn!();
  assert.equal(occ.isOccluded(), false);
  assert.deepEqual(applied, [true, true, false]);
  assert.equal(intervalFn, undefined);
  assert.equal(stopped, 1);

  // Minimize + hide keep the page occluded even when native occlusion flips back to visible.
  visible = false;
  occ.setVisible(false);
  occ.setMinimized(true);
  assert.equal(intervalFn, undefined, 'no recheck timer needed while minimized');
  visible = true;
  occ.setVisible(true);
  assert.equal(occ.isOccluded(), true, 'still occluded because minimized');
  occ.setHidden(true);
  occ.setMinimized(false);
  assert.equal(occ.isOccluded(), true, 'still occluded because hidden');
  occ.setHidden(false);
  assert.equal(occ.isOccluded(), false);
  assert.deepEqual(applied, [true, true, false, true, false]);

  // Dispose stops timers and ignores late events.
  visible = false;
  occ.setVisible(false);
  assert.ok(intervalFn);
  occ.dispose();
  assert.equal(intervalFn, undefined);
  occ.setVisible(true);
  occ.reapply();
  assert.deepEqual(applied, [true, true, false, true, false, true]);
});

test('companionVisibilityScript patches Document visibility idempotently and combines with native hidden', () => {
  let nativeHidden = false;
  let events = 0;
  class FakeDocument {
    get hidden() {
      return nativeHidden;
    }
    get visibilityState() {
      return nativeHidden ? 'hidden' : 'visible';
    }
    dispatchEvent(event: { type: string }) {
      if (event.type === 'visibilitychange') events++;
      return true;
    }
  }
  const doc = new FakeDocument();
  const win: Record<string | symbol, unknown> = {};
  const ctx = vm.createContext({
    window: win,
    document: doc,
    Document: FakeDocument,
    Event: class {
      constructor(public readonly type: string) {}
    },
    Symbol,
    Object,
    Boolean,
  });

  const run = (occluded: boolean) => vm.runInContext(companionVisibilityScript(occluded), ctx);

  assert.equal(doc.hidden, false);
  assert.equal(doc.visibilityState, 'visible');

  // Occluded: flips to hidden and fires once, without mutating Document.prototype for other documents.
  const otherDoc = new FakeDocument();
  run(true);
  assert.equal(doc.hidden, true);
  assert.equal(doc.visibilityState, 'hidden');
  assert.equal(otherDoc.hidden, false);
  assert.equal(otherDoc.visibilityState, 'visible');
  assert.equal(events, 1);

  // Repeated occluded calls do not fire extra events.
  run(true);
  assert.equal(events, 1);

  // Native hidden becomes true while occluded, then host occlusion clears: stays hidden with no event.
  nativeHidden = true;
  run(false);
  assert.equal(doc.hidden, true);
  assert.equal(doc.visibilityState, 'hidden');
  assert.equal(events, 1);

  // Native hidden clears, then occluded flips true -> false cleanly.
  nativeHidden = false;
  assert.equal(doc.hidden, false);
  assert.equal(doc.visibilityState, 'visible');
  run(true);
  assert.equal(events, 2);
  run(false);
  assert.equal(doc.hidden, false);
  assert.equal(doc.visibilityState, 'visible');
  assert.equal(events, 3);
});
