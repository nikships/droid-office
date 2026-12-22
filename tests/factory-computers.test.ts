import test from 'node:test';
import assert from 'node:assert/strict';
import { FactoryApi, FactoryError } from '../src/server/factory/api.js';
import { ComputersFeature } from '../src/server/factory/computers.js';
import { anyComputer, computerOf } from '../src/shared/factory-computers.js';
const ORB = {
  id: 'orb-id',
  hostId: 'h1',
  name: 'orb',
  providerType: 'e2b',
  status: 'active',
  createdAt: 1791043801861,
  relayClientUrl: 'wss://relay.example/client',
  computerIdentity: { publicKey: 'secret-ish' },
  remoteUser: 'factory-user',
  clonedRepoDirectories: ['/home/factory-user/droid-office'],
};
const MAC = { id: 'mac-id', name: 'nikhils-macbook-pro', providerType: 'byom', status: 'active', createdAt: 1790895059911, remoteUser: 'nik' };
const INSTANCE = { id: 'env-id', name: 'office-a7caa037', isListed: false, providerType: 'e2b', status: 'active', remoteUser: 'factory-user', clonedRepoDirectories: ['/home/factory-user/repos/droid-office'] };
function setup(list: () => unknown[], status = 200) {
  const seen: URL[] = [];
  const api = new FactoryApi(
    'fk-test-computers-9876',
    (async (input: string | URL | Request) => (seen.push(new URL(String(input))), new Response(JSON.stringify(status === 200 ? { computers: list() } : { detail: 'no' }), { status }))) as typeof fetch,
  );
  const feature = new ComputersFeature({ changed: () => {}, pollSoon: () => {}, api: () => api, toast: () => {} }, () => 42);
  return { api, seen, feature };
}
test('the poll reads the computers a worker can run on, keeping Environment instances apart and Factory’s relay details out', async () => {
  const s = setup(() => [ORB, INSTANCE, MAC, { name: 'no id' }]);
  await s.feature.poll(s.api);
  const st = s.feature.state();
  void (assert.deepEqual(
    s.seen.map((u) => u.pathname + u.search),
    ['/api/v0/computers?includeUnlisted=true'],
  ),
  assert.equal(st.fetchedAt, 42));
  assert.deepEqual(st.items, [
    { id: 'orb-id', name: 'orb', providerType: 'e2b', status: 'active', remoteUser: 'factory-user', repos: ['/home/factory-user/droid-office'] },
    { id: 'mac-id', name: 'nikhils-macbook-pro', providerType: 'byom', status: 'active', remoteUser: 'nik' },
  ]);
  void (assert.deepEqual(
    st.instances.map((c) => c.name),
    ['office-a7caa037'],
  ),
  assert.equal(anyComputer(st, 'env-id')?.name, 'office-a7caa037'),
  assert.equal(anyComputer(st, 'orb-id')?.name, 'orb'),
  assert.equal(anyComputer(st, 'gone'), undefined));
  assert.ok(!s.feature.busy());
});
test('a computer that is still starting polls fast, listed or not', async () => {
  let list: unknown[] = [{ ...ORB, status: 'provisioning' }];
  const s = setup(() => list);
  void (await s.feature.poll(s.api), assert.ok(s.feature.busy()), (list = [ORB, { ...INSTANCE, status: 'provisioning' }]), await s.feature.poll(s.api), assert.ok(s.feature.busy()));
  void ((list = [ORB, INSTANCE]), await s.feature.poll(s.api), assert.ok(!s.feature.busy()));
});
test('the cloud hire’s own computer is tracked before the next poll, moves when it is listed, and is forgotten when deleted', async () => {
  const s = setup(() => [ORB]);
  await s.feature.poll(s.api);
  void (s.feature.track({ ...computerOf(INSTANCE)!, status: 'provisioning' }),
  assert.equal(s.feature.state().instances[0].status, 'provisioning'),
  s.feature.track(computerOf(INSTANCE)!),
  assert.equal(s.feature.state().instances.length, 1));
  void (assert.equal(s.feature.state().instances[0].status, 'active'), s.feature.track({ ...computerOf(INSTANCE)!, unlisted: false }), assert.deepEqual(s.feature.state().instances, []));
  void (assert.ok(s.feature.state().items.some((c) => c.id === 'env-id')), s.feature.forget('env-id'));
  assert.deepEqual(
    s.feature.state().items.map((c) => c.id),
    ['orb-id'],
  );
});
test('a 401 fails the poll, so the key is marked rejected', async () => {
  const s = setup(() => [], 401);
  await assert.rejects(s.feature.poll(s.api), (err) => err instanceof FactoryError && err.status === 401);
});
