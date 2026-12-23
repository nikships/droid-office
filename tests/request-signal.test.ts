import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import test from 'node:test';
import { requestSignal } from '../src/client/request-signal.js';

for (const legacy of [false, true]) {
  test(`request cancellation and timeout preserve the first reason ${legacy ? 'without' : 'with'} AbortSignal.any`, (t) => {
    if (legacy) {
      const descriptor = Object.getOwnPropertyDescriptor(AbortSignal, 'any')!;
      t.after(() => void Object.defineProperty(AbortSignal, 'any', descriptor));
      Reflect.deleteProperty(AbortSignal, 'any');
    }
    const deadline = new AbortController();
    t.mock.method(AbortSignal, 'timeout', (milliseconds: number) => {
      assert.equal(milliseconds, 8000);
      return deadline.signal;
    });
    const first = new AbortController();
    const second = new AbortController();
    const cancelled = requestSignal(first.signal, 8000);
    const expired = requestSignal(second.signal, 8000);
    first.abort(new Error('closed'));
    assert.equal(cancelled.reason, first.signal.reason);
    assert.equal(requestSignal(first.signal, 8000).reason, first.signal.reason);
    assert.equal(expired.aborted, false);
    deadline.abort(new DOMException('expired', 'TimeoutError'));
    assert.equal(getEventListeners(second.signal, 'abort').length, 0);
    second.abort();
    assert.equal(expired.reason, deadline.signal.reason);
    assert.equal(cancelled.reason, first.signal.reason);
  });
}
