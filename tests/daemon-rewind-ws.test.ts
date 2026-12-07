import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { ClientMsg, ServerMsg } from '../src/shared/protocol.js';
import type { DaemonRewindFileSnapshot, DaemonRewindInfo } from '../src/shared/daemon.js';
import { WorkerThreadReader } from '../src/server/worker-thread.js';
import { createThreadActions } from '../src/server/server-runtime/ws-thread-actions.js';
import type { WorkerManager } from '../src/server/workers.js';
import type { ThreadWatchHub } from '../src/server/thread-watch.js';
import type { DroidCatalogue } from '../src/server/droid-models.js';
import type { Client } from '../src/server/server-runtime/runtime-types.js';

function writeSessionJsonl(root: string, cwd: string, sessionId: string, lines: unknown[]): string {
  const dir = path.join(root, cwd.replace(/[^a-zA-Z0-9-]/g, '-'));
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${sessionId}.jsonl`);
  writeFileSync(file, `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`);
  return file;
}

test('WorkerThreadReader.daemonRewindMessageId resolves projected entry IDs and raw message IDs (S5)', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'rewind-msg-id-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = path.join(root, 'repo');
  mkdirSync(cwd, { recursive: true });
  const sessionId = 'sid-rewind-test';
  const file = writeSessionJsonl(root, cwd, sessionId, [
    { type: 'session_start', id: sessionId, cwd },
    { type: 'message', id: 'msg-arr-1', seq: 0, message: { role: 'user', content: [{ type: 'text', text: 'First prompt' }] } },
    { type: 'message', id: 'msg-str-2', seq: 1, message: { role: 'user', content: 'Plain string prompt' } },
    { type: 'message', id: 'msg-hook-3', seq: 2, message: { role: 'user', hookName: 'Stop', content: 'Hook reminder' } },
    { type: 'message', id: 'msg-asst-4', seq: 3, message: { role: 'assistant', content: [{ type: 'text', text: 'Done' }] } },
  ]);

  const reader = new WorkerThreadReader(root);
  const source = { sessionId, cwd, transcript: file };

  assert.equal(await reader.daemonRewindMessageId(source, 'msg-arr-1:0'), 'msg-arr-1');
  assert.equal(await reader.daemonRewindMessageId(source, 'msg-arr-1'), 'msg-arr-1');
  assert.equal(await reader.daemonRewindMessageId(source, 'msg-str-2:text'), 'msg-str-2');
  assert.equal(await reader.daemonRewindMessageId(source, 'msg-str-2'), 'msg-str-2');
  assert.equal(await reader.daemonRewindMessageId(source, 'msg-hook-3:text'), undefined, 'rejects hook messages');
  assert.equal(await reader.daemonRewindMessageId(source, 'msg-asst-4:0'), undefined, 'rejects assistant messages');
  assert.equal(await reader.daemonRewindMessageId(source, 'msg-arr-1:5'), undefined, 'rejects out-of-range block suffix');
  assert.equal(await reader.daemonRewindMessageId(source, 'missing-id:0'), undefined, 'rejects unknown message IDs');
});

test('ws-thread-actions resolves projected entryId and validates rewind file targets against server getRewindInfo (S5, S7, S1)', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'ws-rewind-actions-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = path.join(root, 'repo');
  mkdirSync(cwd, { recursive: true });
  const sessionId = 'sid-ws-rewind';
  const file = writeSessionJsonl(root, cwd, sessionId, [
    { type: 'session_start', id: sessionId, cwd },
    { type: 'message', id: 'msg-user-1', seq: 0, message: { role: 'user', content: [{ type: 'text', text: 'Edit files' }] } },
  ]);

  const workerThreads = new WorkerThreadReader(root);
  const sent: ServerMsg[] = [];
  const rewindInfoCalls: string[] = [];
  const executeCalls: { messageId: string; filesToRestore: DaemonRewindFileSnapshot[]; filesToDelete: { filePath: string }[]; forkTitle: string }[] = [];
  let handingOff = false;

  const authoritativeInfo: DaemonRewindInfo = {
    availableFiles: [{ filePath: 'src/a.ts', contentHash: 'sha256-real-server-hash', size: 42 }],
    createdFiles: [{ filePath: 'src/new.ts' }],
    evictedFiles: [],
  };

  const fakeWorkers = {
    handingOff: () => handingOff,
    threadSession: () => ({ sessionId, cwd, transcript: file }),
    daemonSession: () => ({
      async getRewindInfo(messageId: string) {
        rewindInfoCalls.push(messageId);
        return authoritativeInfo;
      },
      async executeRewind(opts: { messageId: string; filesToRestore: DaemonRewindFileSnapshot[]; filesToDelete: { filePath: string }[]; forkTitle: string }) {
        executeCalls.push(opts);
        return { newSessionId: 'sid-forked', restoredCount: opts.filesToRestore.length, deletedCount: opts.filesToDelete.length };
      },
    }),
  } as unknown as WorkerManager;

  const makeActions = createThreadActions({
    sendTo: (_c, msg) => sent.push(msg),
    workerThreads,
    threadWatches: { notifyWorker() {}, notifyLive() {} } as unknown as ThreadWatchHub,
    droidModels: {} as unknown as DroidCatalogue,
  });

  const dispatch = async (m: Extract<ClientMsg, { t: 'worker.daemon.rewind_info' } | { t: 'worker.daemon.rewind' }>) => {
    let settled = false;
    let outcome: { error?: string } = {};
    let resolveWait!: () => void;
    const wait = new Promise<void>((r) => (resolveWait = r));
    const actions = makeActions({
      c: {} as Client,
      requestId: 'req-1',
      defer() {},
      done(error) {
        settled = true;
        outcome = { error };
        resolveWait();
      },
      stop(error) {
        settled = true;
        outcome = { error };
        resolveWait();
      },
      refuse(error) {
        settled = true;
        outcome = { error };
        resolveWait();
      },
    });
    actions.handleWorkerDaemon({ wid: 'w-1', workers: fakeWorkers }, m);
    if (!settled) await wait;
    return outcome;
  };

  // 1. rewind_info resolves projected entryId -> underlying daemon messageId
  const infoRes = await dispatch({ t: 'worker.daemon.rewind_info', workerId: 'w-1', messageId: 'msg-user-1:0' });
  assert.equal(infoRes.error, undefined);
  assert.deepEqual(rewindInfoCalls, ['msg-user-1']);

  // 2. rewind rejects unvalidated restore/delete file paths without calling executeRewind
  const badRestore = await dispatch({
    t: 'worker.daemon.rewind',
    workerId: 'w-1',
    messageId: 'msg-user-1:0',
    filesToRestore: [{ filePath: '/etc/passwd', contentHash: 'forged', size: 1 }],
    filesToDelete: [],
    forkTitle: 'Bad restore',
  });
  assert.match(badRestore.error ?? '', /not valid rewind restore targets/);
  assert.equal(executeCalls.length, 0);

  const badDelete = await dispatch({
    t: 'worker.daemon.rewind',
    workerId: 'w-1',
    messageId: 'msg-user-1:0',
    filesToRestore: [],
    filesToDelete: [{ filePath: 'package.json' }],
    forkTitle: 'Bad delete',
  });
  assert.match(badDelete.error ?? '', /not valid rewind delete targets/);
  assert.equal(executeCalls.length, 0);

  // 3. rewind substitutes server-authoritative contentHash/size and passes resolved messageId
  const goodRes = await dispatch({
    t: 'worker.daemon.rewind',
    workerId: 'w-1',
    messageId: 'msg-user-1:0',
    filesToRestore: [{ filePath: 'src/a.ts', contentHash: 'client-tampered-hash', size: 99999 }],
    filesToDelete: [{ filePath: 'src/new.ts' }],
    forkTitle: 'Valid rewind',
  });
  assert.equal(goodRes.error, undefined);
  assert.equal(executeCalls.length, 1);
  assert.equal(executeCalls[0].messageId, 'msg-user-1');
  assert.deepEqual(executeCalls[0].filesToRestore, [{ filePath: 'src/a.ts', contentHash: 'sha256-real-server-hash', size: 42 }]);
  assert.deepEqual(executeCalls[0].filesToDelete, [{ filePath: 'src/new.ts' }]);

  // 4. S1: daemon actions are refused while worker is handing off runtimes
  handingOff = true;
  const blockedRes = await dispatch({ t: 'worker.daemon.rewind_info', workerId: 'w-1', messageId: 'msg-user-1:0' });
  assert.match(blockedRes.error ?? '', /switching runtimes/);
  assert.equal(sent.at(-1)?.t, 'worker.daemon.rewind_info');
});
