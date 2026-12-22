import test from 'node:test';
import assert from 'node:assert/strict';
import { FactoryApi } from '../src/server/factory/api.js';
import { EnvironmentsFeature } from '../src/server/factory/environments.js';
import type { FeatureHost } from '../src/server/factory/feature.js';
import { computerOf } from '../src/shared/factory-computers.js';
import { canStartFrom, environmentOf, environmentPhase, instanceName, repoFolder, repoName, type FactoryEnvironment } from '../src/shared/factory-environments.js';
const KEY = 'fk-test-environments-4321';
const json = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ENV_ID = 'cf248f8e-05ce-4fa4-9769-84d85d19792e';
const REPO_SCRIPT =
  "# droid-office: install, build, and the Whiteboard renderer's Chromium. Runs in the clone.\n# Electron is only for the Mac app; a Linux computer never runs it.\nexport ELECTRON_SKIP_BINARY_DOWNLOAD=1\n# prepare installs the pre-commit hook and builds the client and server (dist/).\nnpm ci --no-audit --no-fund\nnode bin/droid-office.js browser install\n";
const SOURCE = { provider: { id: 'factory-managed', name: 'Factory managed' }, id: 'factory-default', name: 'Factory default', supportsRepositories: true, supportsSetupScripts: true };
const REAL_ENV = {
  id: ENV_ID,
  name: 'droid-office-default',
  scope: 'organization',
  repositories: [{ url: 'https://github.com/nikships/droid-office', script: REPO_SCRIPT }],
  activeRepositories: [{ url: 'https://github.com/nikships/droid-office', script: REPO_SCRIPT }],
  setupScript: 'export DEBIAN_FRONTEND=noninteractive\n\necho "==> apt: Pillow and fonts for screenshots"\n',
  latestBuild: {
    id: '25128393-78d5-4841-a8db-2c2c442f9bc0',
    status: 'succeeded',
    trigger: 'edit',
    repositories: [{ url: 'https://github.com/nikships/droid-office', name: 'droid-office', defaultBranch: 'main', commitSha: '9bacc73d61e6d743206cd2548ac653df28562845' }],
    excerpt: '[validation] environment check passed (9648ms)\n[validation] temporary Computer teardown started\n[validation] temporary Computer teardown completed',
    truncated: true,
    withheld: false,
    createdAt: 1791868403886,
    startedAt: 1791868406593,
    finishedAt: 1791868529007,
    promotedAt: 1791868529007,
  },
  lastSuccessfulBuildAt: 1791868529007,
  status: 'ready',
  isDefault: true,
  createdAt: 1791867364265,
  updatedAt: 1791868529007,
  source: SOURCE,
  activeSource: SOURCE,
};
const REAL_LIST = { environments: [REAL_ENV], defaultEnvironmentId: ENV_ID };
const REAL_INSTANCE = {
  id: 'a3283d44-f68a-4fdb-b7b6-a8ec87ff0ceb',
  hostId: 'ee5c2252-1516-4f5a-81a4-35176cbca595',
  name: 'droid-office-default-probe01',
  isListed: false,
  providerType: 'e2b',
  status: 'provisioning',
  createdAt: 1791871271173,
  remoteUser: 'factory-user',
  clonedRepoDirectories: ['/home/factory-user/repos/droid-office'],
  ownerPrincipalKind: 'human',
  ownerId: 'user_test',
  computerSource: { kind: 'template', templateId: ENV_ID },
};
const env = (patch: Partial<FactoryEnvironment> = {}): FactoryEnvironment => ({ ...environmentOf(REAL_ENV)!, ...patch });
const build = (status: string) => ({ status });
test('an Environment from the real list: what the hire form shows, without its scripts, repositories’ commits or build log', () => {
  const e = environmentOf(REAL_ENV)!;
  assert.deepEqual(e, {
    id: ENV_ID,
    name: 'droid-office-default',
    isDefault: true,
    status: 'ready',
    repositories: [{ url: 'https://github.com/nikships/droid-office' }],
    source: {},
    latestBuild: { status: 'succeeded' },
    lastSuccessfulBuildAt: 1791868529007,
  });
  void (assert.equal(environmentOf({ name: 'no id' }), undefined), assert.equal(environmentOf(null), undefined), assert.deepEqual(environmentOf({ id: 'x' }), { id: 'x', name: 'x', isDefault: false, status: 'building', repositories: [] }));
  assert.deepEqual(environmentOf({ ...REAL_ENV, source: { ...SOURCE, unavailable: true } })?.source, { unavailable: true });
  const blank = environmentOf({ ...REAL_ENV, source: { ...REAL_ENV.source, id: '' }, latestBuild: { ...REAL_ENV.latestBuild, id: '' } })!;
  assert.deepEqual([blank.source, blank.latestBuild], [undefined, undefined], 'an empty id is no source or build');
});
test('phases: a built Environment keeps serving while it builds again or after a rebuild fails', () => {
  assert.equal(environmentPhase(env()), 'ready');
  const fresh = { lastSuccessfulBuildAt: undefined, status: 'building' };
  void (assert.equal(environmentPhase(env({ ...fresh, latestBuild: build('queued') })), 'queued'), assert.equal(environmentPhase(env({ ...fresh, latestBuild: build('building') })), 'building'));
  void (assert.equal(environmentPhase(env({ ...fresh, latestBuild: build('validating') })), 'building'), assert.equal(environmentPhase(env({ ...fresh, latestBuild: undefined })), 'building'));
  assert.equal(environmentPhase(env({ lastSuccessfulBuildAt: undefined, status: 'failed', latestBuild: build('failed') })), 'failed');
  void (assert.equal(environmentPhase(env({ latestBuild: build('building') })), 'updating'), assert.equal(environmentPhase(env({ latestBuild: build('failed') })), 'update-failed'));
  void (assert.equal(environmentPhase(env({ status: 'failed', latestBuild: build('superseded') })), 'failed'), assert.equal(environmentPhase(env({ source: { unavailable: true } })), 'unavailable'));
  void (assert.equal(canStartFrom(env()), true), assert.equal(canStartFrom(env({ latestBuild: build('building') })), true), assert.equal(canStartFrom(env({ latestBuild: build('failed') })), true));
  void (assert.equal(canStartFrom(env({ ...fresh, latestBuild: build('building') })), false), assert.equal(canStartFrom(env({ source: { unavailable: true } })), false));
});
test('an instance’s name, and the folder of the floor’s repository on it', () => {
  assert.equal(instanceName('droid-office-default', 'a7caa037ffff'), 'droid-office-default-a7caa037');
  const long = instanceName(`a${'b'.repeat(61)}c`, '12345678');
  void (assert.equal(long.length, 63), assert.match(long, /^ab+-12345678$/), assert.equal(instanceName(`${'a'.repeat(53)}--x`, '12345678'), `${'a'.repeat(53)}-12345678`, 'no double hyphen where it was cut'));
  const dirs = ['/home/factory-user/repos/droid-office', '/home/factory-user/repos/gemdex'];
  void (assert.equal(repoFolder(dirs, 'nikships/gemdex'), '/home/factory-user/repos/gemdex'), assert.equal(repoFolder(dirs, 'https://github.com/nikships/Droid-Office.git'), '/home/factory-user/repos/droid-office'));
  assert.equal(repoFolder(dirs, 'nikships/other'), undefined, 'two clones and neither is it: the home folder');
  void (assert.equal(repoFolder(dirs.slice(0, 1), 'nikships/other'), '/home/factory-user/repos/droid-office', 'the only clone there is'), assert.equal(repoFolder(undefined, 'x/y'), undefined));
  assert.equal(repoFolder(['/home/factory-user/repos/Gemdex/', ...dirs.slice(0, 1)], 'nikships/gemdex.git'), '/home/factory-user/repos/Gemdex/');
  assert.deepEqual(['nikships/Droid-Office', 'https://github.com/nikships/droid-office.git/', '/home/u/repos/droid-office/', undefined].map(repoName), ['droid-office', 'droid-office', 'droid-office', undefined]);
});
test('a computer the office started from an Environment is unlisted, with its clones', () => {
  const c = computerOf(REAL_INSTANCE)!;
  void (assert.equal(c.unlisted, true), assert.deepEqual(c.repos, ['/home/factory-user/repos/droid-office']), assert.equal(computerOf({ ...REAL_INSTANCE, isListed: true })!.unlisted, undefined));
});
test('the poll reads the list; a build in flight polls fast', async () => {
  const seen: string[] = [];
  let list: unknown = REAL_LIST;
  const api = new FactoryApi(KEY, (async (input: string | URL | Request) => (seen.push(new URL(String(input)).pathname), json(200, list))) as typeof fetch);
  const host: FeatureHost = { changed: () => {}, pollSoon: () => {}, api: () => api, toast: () => {} };
  const feature = new EnvironmentsFeature(host, () => 7);
  await feature.poll(api);
  void (assert.deepEqual(
    feature.state().items.map((e) => [e.name, e.isDefault]),
    [['droid-office-default', true]],
  ),
  assert.equal(feature.state().fetchedAt, 7),
  assert.deepEqual(seen, ['/api/v0/environments']),
  assert.equal(feature.busy(), false));
  list = { environments: [{ ...REAL_ENV, latestBuild: { ...REAL_ENV.latestBuild, status: 'building' } }] };
  void (await feature.poll(api), assert.equal(feature.busy(), true), feature.reset(), assert.deepEqual(feature.state().items, []));
});
