import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { gh, githubPulls } from '../src/server/github.js';
import { GitLab } from '../src/server/gitlab.js';
import { writeFakeNode } from './helpers/fake-node.js';

function isolated(t: test.TestContext) {
  const dir = mkdtempSync(path.join(tmpdir(), 'forge-cli-'));
  const prior = process.env.PATH;
  // The fake wrappers use absolute interpreters. Exclude real provider CLIs.
  process.env.PATH = dir;
  t.after(() => {
    process.env.PATH = prior;
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}
const options = { skip: process.platform === 'win32', timeout: 30000 };
test('read-only requests retry one transient failure and writes are never replayed', options, async (t) => {
  const dir = isolated(t);
  writeFakeNode(
    path.join(dir, 'gh'),
    `
 const fs=require('node:fs');
 const args=process.argv.slice(2);
 const first=!fs.existsSync('calls');
 fs.appendFileSync('calls',JSON.stringify(args)+'\\n');
 if(first||args[1]==='create'){console.error('gh: HTTP 503');process.exit(1)}
 console.log(JSON.stringify([{number:42,url:'https://example.test/pull/42'}]));
 `,
  );
  const branch = 'test; echo not-a-command';
  assert.deepEqual(await githubPulls.findOpenPull(branch, dir), { number: 42, url: 'https://example.test/pull/42' });
  const body = 'literal $(echo hi)\nsecond line';
  await assert.rejects(githubPulls.createPull(dir, branch, 'main', 'title', body), /HTTP 503/);
  const calls = readFileSync(path.join(dir, 'calls'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[0], calls[1]);
  assert.equal(calls[0][3], branch);
  assert.deepEqual(calls[2], ['pr', 'create', '--head', branch, '--base', 'main', '--title', 'title', '--body', body]);
});
test('GitLab pages cannot repeat a cursor and paginated labels parse as a JSON stream', options, async (t) => {
  const dir = isolated(t);
  writeFakeNode(
    path.join(dir, 'glab'),
    `
 const args=process.argv.slice(2);
 if(process.env.GLAB_NO_PROMPT!=='1'||process.env.GLAB_PAGER!=='cat'||args[2]!=='gitlab.example.org')process.exit(1);
 if(args.at(-1)==='projects/g%2Fsub%2Frepo/labels?per_page=100'){
   console.log('[{"name":"one","color":"#111111"}][{"name":"two","color":"#222222"}]');
 }else if(args.at(-1)==='graphql'){
   const issues={nodes:[{iid:1}],pageInfo:{hasNextPage:true,endCursor:'same'}};
   const mergeRequests={nodes:[]};
   console.log(JSON.stringify({data:{project:{issues,mergeRequests}}}));
 }else process.exit(2);
 `,
  );
  const board = new GitLab(
    dir,
    'gitlab.example.org/g/sub/repo',
    () => {},
    () => {},
  );
  assert.deepEqual(
    (await board.repoLabels()).map((l) => l.name),
    ['one', 'two'],
  );
  await board.refresh();
  assert.match(board.issues.error ?? '', /non-advancing/);
  assert.equal(board.pulls.error, undefined);
});
test('CLI failures have bounded lifetimes and useful errors without echoing argument secrets', options, async (t) => {
  const dir = isolated(t);
  await assert.rejects(gh(['api', 'private-token'], dir), /CLI \(gh\) is not installed/);
  writeFakeNode(path.join(dir, 'gh'), 'setInterval(()=>{},1000);');
  await assert.rejects(gh(['api', 'private-token'], dir, 80), (e) => e instanceof Error && /timed out/.test(e.message) && !e.message.includes('private-token'));
});
