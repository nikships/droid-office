import assert from 'node:assert/strict';
import test from 'node:test';
import { workerRepos } from '../src/client/ui/repos.js';
import type { GhPull, WorkerInfo, WorkerRepo } from '../src/shared/protocol.js';

test('secondary pull requests appear by floor and branch without a recorded PR or a home pull request', () => {
  const branch = 'dependabot/npm_and_yarn/windows-wip/undici-6.29.1';
  const dir = '/tmp/droidproxy';
  const repo: WorkerRepo = { floor: 'droidproxy', name: 'DroidProxy', dir, path: 'workspace/droidproxy', branch, base: 'main' };
  const other = { ...repo, floor: 'other', name: 'Other' };
  const worker = { worktree: { branch, path: 'workspace/home' }, repos: [repo, other] } as WorkerInfo;
  const pull = { number: 391, url: 'https://github.com/nikships/droidproxy/pull/391' };
  const candidate = { ...pull, headRefName: branch, state: 'OPEN' } as GhPull;
  const pulls = new Map<string, GhPull[]>();
  const rows = () => workerRepos(worker, (floor) => pulls.get(floor) ?? []);

  assert.deepEqual(
    rows().map((r) => r.pr),
    [undefined, undefined, undefined],
  );
  pulls.set(repo.floor, [{ ...candidate, headRefName: 'another-branch' }, candidate]);
  assert.deepEqual(
    rows().map((r) => r.pr),
    [undefined, pull, undefined],
  );
  pulls.set(repo.floor, [{ ...candidate, state: 'CLOSED' }]);
  assert.deepEqual(
    rows().map((r) => r.pr),
    [undefined, undefined, undefined],
  );
  repo.pr = pull;
  assert.deepEqual(
    rows().map((r) => r.pr),
    [undefined, pull, undefined],
  );
});
