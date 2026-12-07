import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { ClientMsg, ServerMsg } from '../src/shared/protocol.js';
import type { DaemonRewindFileSnapshot, DaemonRewindInfo } from '../src/shared/daemon.js';
import { WorkerThreadReader } from '../src/server/worker-thread.js';
import { createThreadActions } from '../src/server/server-runtime/ws-thread-actions.js';
import { createMissionHandler } from '../src/server/server-runtime/ws-mission.js';
import { ORCHESTRATOR_ID } from '../src/shared/mission-control.js';
import type { Orchestrator } from '../src/server/orchestrator.js';
import type { Answers } from '../src/server/answers.js';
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

  let activeSessionId = sessionId;
  let onGetRewindInfo: (() => Promise<void> | void) | undefined;
  const fakeDs = {
    get sessionId() {
      return activeSessionId;
    },
    withSessionGate: <T>(fn: () => Promise<T>) => fn(),
    async getRewindInfo(messageId: string) {
      rewindInfoCalls.push(messageId);
      await onGetRewindInfo?.();
      return authoritativeInfo;
    },
    async executeRewind(opts: { messageId: string; filesToRestore: DaemonRewindFileSnapshot[]; filesToDelete: { filePath: string }[]; forkTitle: string; expectedSessionId?: string }) {
      executeCalls.push(opts);
      return { newSessionId: 'sid-forked', restoredCount: opts.filesToRestore.length, deletedCount: opts.filesToDelete.length };
    },
  };
  const fakeWorkers = {
    handingOff: () => handingOff,
    threadSession: () => ({ sessionId: activeSessionId, cwd, transcript: file }),
    daemonSession: () => fakeDs,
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

  // 4. S7: if active sessionId switches between getRewindInfo and executeRewind, reject without submitting stale files
  onGetRewindInfo = () => {
    activeSessionId = 'sid-switched-concurrently';
  };
  const staleRes = await dispatch({
    t: 'worker.daemon.rewind',
    workerId: 'w-1',
    messageId: 'msg-user-1:0',
    filesToRestore: [{ filePath: 'src/a.ts', contentHash: 'sha256-real-server-hash', size: 42 }],
    filesToDelete: [],
    forkTitle: 'Stale rewind',
  });
  assert.match(staleRes.error ?? '', /active conversation changed/i);
  assert.equal(executeCalls.length, 1, 'must NOT submit files validated on old session to newer session');
  onGetRewindInfo = undefined;
  activeSessionId = sessionId;

  // 5. S1: daemon actions are refused while worker is handing off runtimes
  handingOff = true;
  const blockedRes = await dispatch({ t: 'worker.daemon.rewind_info', workerId: 'w-1', messageId: 'msg-user-1:0' });
  assert.match(blockedRes.error ?? '', /switching runtimes/);
  assert.equal(sent.at(-1)?.t, 'worker.daemon.rewind_info');
});

test('ws-mission awaits daemon promptAsync on Orchestrator worker.prompt and orchestrator.prompt, preserving images on failure (S12)', async () => {
  const unstaged: string[][] = [];
  let promptResult: string | undefined = 'daemon addUserMessage rejected';
  let syncPromptCalled = 0;

  const fakeOrchestrator = {
    blocked: () => undefined,
    prompt() {
      syncPromptCalled++;
      return undefined;
    },
    async promptAsync() {
      await new Promise((r) => setTimeout(r, 5));
      return promptResult;
    },
    workers: {
      daemonSession: (id: string) => (id === ORCHESTRATOR_ID ? ({ sessionId: 'orch-sid' } as never) : undefined),
      unstage: (ids: readonly string[]) => {
        if (ids.length) unstaged.push([...ids]);
      },
    },
  } as unknown as Orchestrator;

  const handleMission = createMissionHandler({
    transport: { sendTo() {} },
    floorOf: () => undefined,
    orchestrator: fakeOrchestrator,
    warn() {},
    answers: {} as Answers,
    workerThreads: {} as WorkerThreadReader,
    threadWatches: {} as ThreadWatchHub,
    toastAll() {},
    threadActions: (() => ({})) as unknown as ReturnType<typeof createThreadActions>,
  });

  const send = async (msg: ClientMsg, workerTarget: boolean) => {
    let deferred = false;
    let doneCalled = false;
    let doneErr: string | undefined;
    let doneId: string | undefined;
    let resolveWait!: () => void;
    const wait = new Promise<void>((r) => (resolveWait = r));
    handleMission(
      {
        c: { id: 'c-1', attached: new Set(), stale: new Set() } as unknown as Client,
        who: 'owner',
        defer() {
          deferred = true;
        },
        done(err, wid) {
          doneCalled = true;
          doneErr = err;
          doneId = wid;
          resolveWait();
        },
        unanswered() {},
        stop() {},
        refuse() {},
      },
      msg,
      workerTarget,
    );
    if (!doneCalled) await wait;
    return { deferred, doneErr, doneId };
  };

  // Both orchestrator.prompt and worker.prompt on daemon Orchestrator must defer, surface error, and keep images staged
  const r1 = await send({ t: 'orchestrator.prompt', prompt: 'Hello', images: ['aabbccddeeff0011'] }, false);
  assert.equal(r1.deferred, true);
  assert.equal(r1.doneErr, 'daemon addUserMessage rejected');
  assert.equal(r1.doneId, ORCHESTRATOR_ID);
  assert.equal(unstaged.length, 0, 'must NOT unstage images on failed orchestrator.prompt');

  const r2 = await send({ t: 'worker.prompt', workerId: ORCHESTRATOR_ID, prompt: 'Hello again', images: ['1122334455667788'] }, true);
  assert.equal(r2.deferred, true);
  assert.equal(r2.doneErr, 'daemon addUserMessage rejected');
  assert.equal(r2.doneId, ORCHESTRATOR_ID);
  assert.equal(unstaged.length, 0, 'must NOT unstage images on failed worker.prompt');
  assert.equal(syncPromptCalled, 0);

  // On success, unstage images and report undefined error
  promptResult = undefined;
  const r3 = await send({ t: 'orchestrator.prompt', prompt: 'Retry', images: ['aabbccddeeff0011'] }, false);
  assert.equal(r3.deferred, true);
  assert.equal(r3.doneErr, undefined);
  assert.deepEqual(unstaged, [['aabbccddeeff0011']]);
});
