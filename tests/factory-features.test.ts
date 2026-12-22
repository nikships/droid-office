import test from 'node:test';
import assert from 'node:assert/strict';
import { ciRunOf, workflowOf } from '../src/shared/factory-ci.js';
import { computerOf } from '../src/shared/factory-computers.js';
import { isFactoryFeature } from '../src/shared/factory.js';
test('the shared shapes skip what isn’t there', () => {
  void (assert.equal(computerOf(null), undefined), assert.equal(computerOf({ name: 'x' }), undefined), assert.deepEqual(computerOf({ id: 'a' }), { id: 'a', name: 'a', providerType: '', status: 'active' }));
  void (assert.equal(workflowOf('x'), undefined), assert.equal(ciRunOf({ id: '' }), undefined), assert.equal(ciRunOf(null), undefined), assert.equal(ciRunOf({ runId: 'r', workflowName: 'w', createdAt: 'never' })?.createdAt, undefined));
  void (assert.ok(isFactoryFeature('ci')), assert.ok(!isFactoryFeature('serviceAccounts')), assert.ok(!isFactoryFeature(3)));
});
