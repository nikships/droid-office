import assert from 'node:assert/strict';
import test from 'node:test';
import type { WorkerInfo } from '../src/shared/protocol.js';
import type { LocalDaemon } from '../src/server/local-daemon.js';
import { PtySpawnAmbiguousError, type PtyHost } from '../src/server/ptys.js';
import { createSessionLaunch } from '../src/server/worker-runtime/session-launch.js';
import { withWorkerSessionGate } from '../src/server/worker-runtime/state.js';
import type { Worktrees } from '../src/server/worktrees.js';
import type { ScrollbackStore } from '../src/server/history.js';
import type { DaemonSessionRuntime } from '../src/server/worker-runtime/daemon-session.js';
import { createHandoffController } from '../src/server/worker-runtime/handoff.js';
import type { Worker } from '../src/server/worker-runtime/state.js';
import type { Pty, PtyExit } from '../src/server/ptys.js';
import type { ServerTerminal } from '../src/server/screen.js';

function makeWorker(runtime: WorkerInfo['runtime']): Worker {
  return {
    info: {
      id: 'w-1',
      name: 'Pixel',
      kind: 'agent',
      runtime,
      deskId: 'desk-1',
      color: '#ff6600',
      status: 'idle',
      cols: 136,
      rows: 39,
      open: false,
      acked: true,
      sessionId: 'sid-handoff-1',
    },
    hookToken: 'tok-1',
    hookAt: 0,
    hookVersion: 0,
    outputAt: 0,
    failStreak: 0,
    activeTool: new Map(),
    lastTool: new Map(),
    subSessions: new Set(),
    inFlight: new Set(),
    outbox: [],
    queued: 0,
    sentQueue: [],
    sentQueueSeq: 0,
    screenDirty: false,
    lastLines: [],
    leftNeedsInputAt: 0,
    keyframeAt: 0,
    needsKeyframe: false,
    unsaved: false,
    termSeq: 0,
    taskEpoch: 0,
  };
}

function makeFakeDaemonSession(opts: { busy?: boolean; onClose?: (o?: unknown) => Promise<void> | void; onInterrupt?: () => Promise<void> | void } = {}) {
  let busy = opts.busy ?? false;
  const closed: unknown[] = [];
  const interrupted: number[] = [];
  const ds = {
    isBusy: () => busy,
    hasPendingPrompt: () => false,
    async interrupt() {
      interrupted.push(Date.now());
      await opts.onInterrupt?.();
      busy = false;
    },
    async close(o?: unknown) {
      closed.push(o);
      await opts.onClose?.(o);
    },
    detach() {},
  } as unknown as DaemonSessionRuntime;
  return { ds, closed, interrupted, setBusy: (b: boolean) => (busy = b) };
}

function makeFakePty(opts: { exitOn?: 'exit_cmd' | 'kill' | 'never' } = {}) {
  const exitOn = opts.exitOn ?? 'kill';
  const writes: string[] = [];
  const exitCbs: ((e: PtyExit) => void)[] = [];
  let killed = false;
  let exited = false;
  const fireExit = () => {
    if (exited) return;
    exited = true;
    for (const cb of exitCbs) cb({ exitCode: 0 });
  };
  const pty = {
    id: 'pty-1',
    pid: 12345,
    write(data: string) {
      writes.push(data);
      if (exitOn === 'exit_cmd' && data.includes('/exit')) queueMicrotask(fireExit);
    },
    resize() {},
    kill() {
      killed = true;
      if (exitOn === 'kill') queueMicrotask(fireExit);
    },
    onData() {},
    onExit(cb: (e: PtyExit) => void) {
      exitCbs.push(cb);
      if (exited) cb({ exitCode: 0 });
    },
  } as unknown as Pty;
  return { pty, writes, isKilled: () => killed, fireExit };
}

test('createHandoffController performs daemon -> pty handoff cleanly, rejects busy without interrupt, and rolls back on spawn failure', async () => {
  const events: string[] = [];
  let spawnShouldFail = false;
  const fakeDaemon = { handoffEnv: () => ({ FACTORY_API_KEY: 'fk-handoff' }) } as unknown as LocalDaemon;

  const ctrl = createHandoffController({
    localDaemon: () => fakeDaemon,
    emitUpdate: (w) => events.push(`update:${w.info.runtime}`),
    emitThreadLive: (id) => events.push(`live:${id}`),
    persist: () => events.push('persist'),
    attachDaemonSession: async (w) => {
      events.push('reattach-daemon');
      w.daemonSession = makeFakeDaemonSession().ds;
    },
    spawnPtyResume: async (w, sessionId, extraEnv) => {
      if (spawnShouldFail) throw new Error('pty spawn exploded');
      events.push(`spawn-pty:${sessionId}:${extraEnv?.FACTORY_API_KEY ?? ''}`);
      w.pty = makeFakePty().pty;
    },
    saveScrollback: () => events.push('save-scrollback'),
    sleep: async () => {},
  });

  // 1. Busy daemon rejects with code: 'busy' unless interrupt: true
  const w = makeWorker('daemon');
  const busyDs = makeFakeDaemonSession({ busy: true });
  w.daemonSession = busyDs.ds;
  w.info.status = 'working';
  const busyRes = await ctrl.handOff(w, 'pty');
  assert.equal(busyRes.ok, false);
  if (!busyRes.ok) assert.equal(busyRes.code, 'busy');
  assert.equal(w.info.runtime, 'daemon');
  assert.equal(Boolean(w.handoffLock), false);

  // 2. With interrupt: true, interrupts first, closes daemon session strictly with preserveEmptyDraft, spawns PTY resume
  const okRes = await ctrl.handOff(w, 'pty', { interrupt: true });
  assert.equal(okRes.ok, true);
  assert.equal(busyDs.interrupted.length, 1);
  assert.deepEqual(busyDs.closed, [{ preserveEmptyDraft: true, strict: true }]);
  assert.equal(w.info.runtime, 'pty');
  assert.equal(w.daemonSession, undefined);
  assert.ok(w.pty);
  assert.equal(w.handoffLock, false);
  assert.ok(events.includes('spawn-pty:sid-handoff-1:fk-handoff'));

  // 3. Rollback on async PTY spawn failure restores daemon session
  const wFail = makeWorker('daemon');
  wFail.daemonSession = makeFakeDaemonSession().ds;
  spawnShouldFail = true;
  const failRes = await ctrl.handOff(wFail, 'pty');
  assert.equal(failRes.ok, false);
  assert.equal(wFail.info.runtime, 'daemon');
  assert.ok(wFail.daemonSession, 'rolled back to daemon session');
  assert.equal(wFail.handoffLock, false);
});

test('createHandoffController performs pty -> daemon handoff cleanly, saves scrollback, disposes PTY, and rolls back on daemon load failure', async () => {
  const events: string[] = [];
  let daemonLoadFail = false;
  const fakeDaemon = { handoffEnv: () => undefined } as unknown as LocalDaemon;

  const ctrl = createHandoffController({
    localDaemon: () => fakeDaemon,
    emitUpdate: (w) => events.push(`update:${w.info.runtime}`),
    emitThreadLive: (id) => events.push(`live:${id}`),
    persist: () => events.push('persist'),
    attachDaemonSession: async (w, sessionId) => {
      if (daemonLoadFail) throw new Error('daemon loadSession failed');
      events.push(`attach-daemon:${sessionId}`);
      w.daemonSession = makeFakeDaemonSession().ds;
    },
    spawnPtyResume: async (w, sessionId) => {
      events.push(`rollback-pty:${sessionId}`);
      w.pty = makeFakePty().pty;
    },
    saveScrollback: () => events.push('save-scrollback'),
    sleep: async () => {},
  });

  // 1. Busy PTY rejects with code: 'busy' without interrupt
  const w = makeWorker('pty');
  const fp = makeFakePty({ exitOn: 'kill' });
  let disposed = false;
  w.pty = fp.pty;
  w.unsaved = true;
  w.term = { dispose: () => (disposed = true) } as unknown as ServerTerminal;
  w.info.status = 'working';

  const busyRes = await ctrl.handOff(w, 'daemon');
  assert.equal(busyRes.ok, false);
  if (!busyRes.ok) assert.equal(busyRes.code, 'busy');

  // 2. Idle PTY -> daemon saves scrollback, sends /exit, kills fallback if still alive, waits for confirmed exit, attaches daemon, disposes term
  w.info.status = 'idle';
  const okRes = await ctrl.handOff(w, 'daemon');
  assert.equal(okRes.ok, true);
  assert.equal(w.info.runtime, 'daemon');
  assert.ok(w.daemonSession);
  assert.equal(w.pty, undefined);
  assert.equal(w.term, undefined);
  assert.equal(disposed, true);
  assert.equal(w.handoffLock, false);
  assert.ok(fp.writes.some((d) => d.includes('/exit')));
  assert.ok(events.includes('save-scrollback'));
  assert.ok(events.includes('attach-daemon:sid-handoff-1'));

  // 3. Rollback on daemon loadSession failure respawns PTY resume
  const wFail = makeWorker('pty');
  wFail.pty = makeFakePty({ exitOn: 'exit_cmd' }).pty;
  wFail.info.status = 'idle';
  daemonLoadFail = true;
  const failRes = await ctrl.handOff(wFail, 'daemon');
  assert.equal(failRes.ok, false);
  assert.equal(wFail.info.runtime, 'pty');
  assert.ok(wFail.pty, 'rolled back to PTY');
  assert.equal(wFail.handoffLock, false);
  assert.ok(events.includes('rollback-pty:sid-handoff-1'));
});

test('createHandoffController acquires handoffLock before interrupt awaits and refuses concurrent handoffs (S1)', async () => {
  const fakeDaemon = { handoffEnv: () => undefined } as unknown as LocalDaemon;
  let releaseInterrupt!: () => void;
  const interruptStarted = new Promise<void>((resolve) => {
    releaseInterrupt = resolve;
  });
  let unblockInterrupt!: () => void;
  const interruptGate = new Promise<void>((resolve) => {
    unblockInterrupt = resolve;
  });

  const ctrl = createHandoffController({
    localDaemon: () => fakeDaemon,
    emitUpdate() {},
    emitThreadLive() {},
    persist() {},
    attachDaemonSession: async () => {},
    spawnPtyResume: async (w) => {
      w.pty = makeFakePty().pty;
    },
    saveScrollback() {},
    sleep: async () => {},
  });

  const w = makeWorker('daemon');
  const ds = makeFakeDaemonSession({
    busy: true,
    onInterrupt: async () => {
      releaseInterrupt();
      await interruptGate;
    },
  });
  w.daemonSession = ds.ds;
  w.info.status = 'working';

  const first = ctrl.handOff(w, 'pty', { interrupt: true });
  await interruptStarted;
  assert.equal(w.handoffLock, true, 'handoffLock must be held during interrupt await');
  assert.equal(w.info.runtime, 'handing_off_to_pty');

  const second = await ctrl.handOff(w, 'pty', { interrupt: true });
  assert.equal(second.ok, false);
  if (!second.ok) assert.equal(second.code, 'busy');

  unblockInterrupt();
  const firstRes = await first;
  assert.equal(firstRes.ok, true);
  assert.equal(w.handoffLock, false);
});

test('createHandoffController aborts daemon -> pty when strict closeSession fails without spawning a PTY (S2)', async () => {
  const fakeDaemon = { handoffEnv: () => undefined } as unknown as LocalDaemon;
  let spawned = false;
  let reattached = false;

  const ctrl = createHandoffController({
    localDaemon: () => fakeDaemon,
    emitUpdate() {},
    emitThreadLive() {},
    persist() {},
    attachDaemonSession: async () => {
      reattached = true;
    },
    spawnPtyResume: async () => {
      spawned = true;
    },
    saveScrollback() {},
    sleep: async () => {},
  });

  const w = makeWorker('daemon');
  const ds = makeFakeDaemonSession({
    onClose: async () => {
      throw new Error('closeSession rejected by daemon');
    },
  });
  w.daemonSession = ds.ds;

  const res = await ctrl.handOff(w, 'pty');
  assert.equal(res.ok, false);
  assert.equal(spawned, false, 'must not spawn PTY when daemon still owns session');
  assert.equal(reattached, false, 'must keep original attached daemon session');
  assert.equal(w.daemonSession, ds.ds);
  assert.equal(w.info.runtime, 'daemon');
  assert.equal(w.handoffLock, false);
});

test('createHandoffController aborts pty -> daemon without clearing w.pty or attaching daemon if PTY never exits (S3)', async () => {
  const fakeDaemon = { handoffEnv: () => undefined } as unknown as LocalDaemon;
  let attachedDaemon = false;
  let respawnedPty = false;

  const ctrl = createHandoffController({
    localDaemon: () => fakeDaemon,
    emitUpdate() {},
    emitThreadLive() {},
    persist() {},
    attachDaemonSession: async () => {
      attachedDaemon = true;
    },
    spawnPtyResume: async () => {
      respawnedPty = true;
    },
    saveScrollback() {},
    sleep: async () => {},
  });

  const w = makeWorker('pty');
  const stuck = makeFakePty({ exitOn: 'never' });
  w.pty = stuck.pty;

  const res = await ctrl.handOff(w, 'daemon');
  assert.equal(res.ok, false);
  assert.equal(stuck.isKilled(), true, 'attempts kill before giving up');
  assert.equal(w.pty, stuck.pty, 'retains live PTY handle when exit is unconfirmed');
  assert.equal(attachedDaemon, false, 'never attaches daemon while PTY is still alive');
  assert.equal(respawnedPty, false, 'never spawns a second PTY beside a live one');
  assert.equal(w.info.runtime, 'pty');
  assert.equal(w.handoffLock, false);
});

test('createHandoffController treats onExit({ lost: true }) as unconfirmed exit and aborts pty -> daemon without loading daemon (S3)', async () => {
  const fakeDaemon = { handoffEnv: () => undefined } as unknown as LocalDaemon;
  let attachedDaemon = false;
  let respawnedPty = false;
  let exitCb: ((e: { exitCode: number; lost?: boolean }) => void) | undefined;
  let killed = false;

  const ctrl = createHandoffController({
    localDaemon: () => fakeDaemon,
    emitUpdate() {},
    emitThreadLive() {},
    persist() {},
    attachDaemonSession: async () => {
      attachedDaemon = true;
    },
    spawnPtyResume: async () => {
      respawnedPty = true;
    },
    saveScrollback() {},
    sleep: async () => {},
  });

  const w = makeWorker('pty');
  w.pty = {
    pid: 777,
    write(data: string) {
      if (data.includes('/exit')) exitCb?.({ exitCode: -1, lost: true });
    },
    resize() {},
    kill() {
      killed = true;
    },
    onData() {},
    onExit(cb) {
      exitCb = cb;
    },
  };

  const res = await ctrl.handOff(w, 'daemon');
  assert.equal(res.ok, false);
  if (!res.ok) assert.match(res.error, /host disconnected|could not be confirmed/i);
  assert.equal(killed, false, 'does not attempt kill on disconnected host');
  assert.equal(attachedDaemon, false, 'must NOT load daemon when host disconnect leaves PTY state unknown');
  assert.equal(respawnedPty, false, 'must NOT spawn a rollback PTY on lost host');
  assert.equal(w.ptyExitUnconfirmed, true, 'sets durable ptyExitUnconfirmed fence');
  assert.equal(w.info.runtime, 'pty');
  assert.equal(w.handoffLock, false);

  // Even after terminal.ts clears w.pty, a second Switch to Native MUST still be refused until confirmed exit/adoption!
  w.pty = undefined;
  const second = await ctrl.handOff(w, 'daemon');
  assert.equal(second.ok, false);
  if (!second.ok) assert.equal(second.code, 'pty_exit_unconfirmed');
  assert.equal(attachedDaemon, false, 'second Switch to Native must NOT load daemon while ptyExitUnconfirmed is true');
});

test('spawnPtyResume lost-host callback leaves durable ptyExitUnconfirmed fence blocking subsequent Switch to Native (S4)', async () => {
  const fakeDaemon = { handoffEnv: () => undefined } as unknown as LocalDaemon;
  let attachCalls = 0;
  const exitCbs: ((e: { exitCode: number; lost?: boolean }) => void)[] = [];

  const fakeProc: Pty = {
    id: 'remote-lost',
    pid: 0,
    write() {},
    resize() {},
    kill() {},
    onData() {},
    onExit(cb) {
      exitCbs.push(cb);
    },
    waitForSpawn: async () => {
      // Simulate real PtyHost socket close: terminal.ts's onExit clears w.pty, and waitForSpawn rejects ambiguously
      for (const cb of exitCbs) cb({ exitCode: -1, lost: true });
      throw new PtySpawnAmbiguousError('PTY host disconnected during spawn', false);
    },
  };

  const workers = new Map<string, Worker>();
  const w = makeWorker('daemon');
  workers.set(w.info.id, w);

  const launcher = createSessionLaunch({
    agentArgs: [],
    agentCmd: 'droid',
    agentPath: () => '/usr/local/bin/droid',
    attachDaemonSession: () => {
      throw new Error('unused');
    },
    beforeLaunch() {},
    checkLost: () => false,
    closing: () => false,
    cwd: () => '/tmp/project',
    denyTask: () => true,
    emitScreen() {},
    emitThreadLive() {},
    emitUpdate() {},
    follow(worker, proc, term) {
      worker.pty = proc;
      worker.term = term;
      // Mirrors terminal.ts follow(): clears w.pty and marks ptyExitUnconfirmed on lost exit
      proc.onExit(({ lost }) => {
        if (worker.pty !== proc) return;
        worker.pty = undefined;
        if (lost) worker.ptyExitUnconfirmed = true;
      });
    },
    hook: { url: 'http://127.0.0.1:4779', token: '' },
    host: { spawn: () => fakeProc } as unknown as PtyHost,
    localDaemon: () => fakeDaemon,
    mcpConfig: () => undefined,
    newTerm: () => ({ write() {}, dispose() {} }) as unknown as ServerTerminal,
    officeMcpOn: () => true,
    persist() {},
    scrollback: { load: () => undefined } as unknown as ScrollbackStore,
    sessionProvisioner: () => undefined,
    setStatus() {},
    settings: {
      droidSettings: () => '/tmp/settings.json',
      systemPromptFile: () => undefined,
      systemPromptText: () => '',
      sshDroidSettings: () => ({}),
    } as never,
    setupScript: undefined,
    shellIntegration: () => false,
    sshApiKey: () => undefined,
    startFailed() {},
    toast() {},
    trees: {} as Worktrees,
    workers,
    ptyKillWaitMs: 20,
  });

  w.daemonSession = makeFakeDaemonSession().ds;
  const ctrl = createHandoffController({
    localDaemon: () => fakeDaemon,
    emitUpdate() {},
    emitThreadLive() {},
    persist() {},
    attachDaemonSession: async () => {
      attachCalls++;
    },
    spawnPtyResume: (worker, sid, extraEnv) => launcher.spawnPtyResume(worker, sid, extraEnv),
    saveScrollback() {},
    sleep: async () => {},
  });

  const first = await ctrl.handOff(w, 'pty');
  assert.equal(first.ok, false);
  assert.equal(attachCalls, 0, 'must NOT roll back to daemon on lost-host spawn');
  assert.equal(w.pty, undefined, 'terminal.ts cleared w.pty on lost exit');
  assert.equal(w.ptyExitUnconfirmed, true, 'durable fence persists after w.pty was cleared');

  // Subsequent Switch to Native MUST still be blocked
  const second = await ctrl.handOff(w, 'daemon');
  assert.equal(second.ok, false);
  if (!second.ok) assert.equal(second.code, 'pty_exit_unconfirmed');
  assert.equal(attachCalls, 0, 'must NOT load daemon on subsequent Switch to Native while ptyExitUnconfirmed');
});

test('spawnPtyResume + createHandoffController prevents dual ownership on spawn-ack timeout unless kill confirms exit (S4)', async () => {
  const fakeDaemon = { handoffEnv: () => undefined } as unknown as LocalDaemon;

  const runScenario = async (confirmExitOnKill: boolean) => {
    let reattachedDaemon = 0;
    let killed = 0;
    let termDisposed = 0;
    let exitCb: ((e: { exitCode: number; lost?: boolean }) => void) | undefined;

    const fakeProc: Pty = {
      id: 'remote-1',
      pid: 0,
      write() {},
      resize() {},
      kill() {
        killed++;
        if (confirmExitOnKill) exitCb?.({ exitCode: 143 });
      },
      onData() {},
      onExit(cb) {
        exitCb = cb;
      },
      waitForSpawn: async () => {
        throw new PtySpawnAmbiguousError('Timed out waiting for PTY host to spawn terminal', false);
      },
    };

    const workers = new Map<string, Worker>();
    const w = makeWorker('daemon');
    workers.set(w.info.id, w);

    const launcher = createSessionLaunch({
      agentArgs: [],
      agentCmd: 'droid',
      agentPath: () => '/usr/local/bin/droid',
      attachDaemonSession: () => {
        throw new Error('unused');
      },
      beforeLaunch() {},
      checkLost: () => false,
      closing: () => false,
      cwd: () => '/tmp/project',
      denyTask: () => true,
      emitScreen() {},
      emitThreadLive() {},
      emitUpdate() {},
      follow(worker, proc, term) {
        worker.pty = proc;
        worker.term = term;
      },
      hook: { url: 'http://127.0.0.1:4779', token: '' },
      host: { spawn: () => fakeProc } as unknown as PtyHost,
      localDaemon: () => fakeDaemon,
      mcpConfig: () => undefined,
      newTerm: () =>
        ({
          write() {},
          dispose() {
            termDisposed++;
          },
        }) as unknown as ServerTerminal,
      officeMcpOn: () => true,
      persist() {},
      scrollback: { load: () => undefined } as unknown as ScrollbackStore,
      sessionProvisioner: () => undefined,
      setStatus() {},
      settings: {
        droidSettings: () => '/tmp/settings.json',
        systemPromptFile: () => undefined,
        systemPromptText: () => '',
        sshDroidSettings: () => ({}),
      } as never,
      setupScript: undefined,
      shellIntegration: () => false,
      sshApiKey: () => undefined,
      startFailed() {},
      toast() {},
      trees: {} as Worktrees,
      workers,
      ptyKillWaitMs: 30,
    });

    const ds = makeFakeDaemonSession();
    w.daemonSession = ds.ds;

    const ctrl = createHandoffController({
      localDaemon: () => fakeDaemon,
      emitUpdate() {},
      emitThreadLive() {},
      persist() {},
      attachDaemonSession: async (worker) => {
        reattachedDaemon++;
        worker.daemonSession = makeFakeDaemonSession().ds;
      },
      spawnPtyResume: (worker, sid, extraEnv) => launcher.spawnPtyResume(worker, sid, extraEnv),
      saveScrollback() {},
      sleep: async () => {},
    });

    const res = await ctrl.handOff(w, 'pty');
    return { res, w, fakeProc, reattachedDaemon, killed, termDisposed };
  };

  // Case 1: Timeout where kill does NOT confirm exit -> keep pending PTY, do NOT roll back to daemon (no dual ownership)
  const unconfirmed = await runScenario(false);
  assert.equal(unconfirmed.res.ok, false);
  assert.equal(unconfirmed.killed, 1, 'attempts to kill pending PTY on timeout');
  assert.equal(unconfirmed.reattachedDaemon, 0, 'MUST NOT roll back onto daemon while pending PTY exit is unconfirmed');
  assert.equal(unconfirmed.w.daemonSession, undefined);
  assert.equal(unconfirmed.w.pty, unconfirmed.fakeProc, 'keeps pending PTY handle instead of dropping it');
  assert.equal(unconfirmed.w.info.runtime, 'pty');
  assert.equal(unconfirmed.w.handoffLock, false);

  // Case 2: Timeout where kill DOES confirm exit -> dispose mirror and safely roll back to daemon
  const confirmed = await runScenario(true);
  assert.equal(confirmed.res.ok, false);
  assert.equal(confirmed.killed, 1);
  assert.equal(confirmed.termDisposed, 1);
  assert.equal(confirmed.w.pty, undefined);
  assert.equal(confirmed.reattachedDaemon, 1, 'safe to roll back to daemon once pending PTY exit is confirmed');
  assert.equal(confirmed.w.info.runtime, 'daemon');
  assert.equal(confirmed.w.handoffLock, false);
});

test('createHandoffController refuses handoff while a serialized session op holds the worker gate (S6)', async () => {
  const fakeDaemon = { handoffEnv: () => undefined } as unknown as LocalDaemon;
  const ctrl = createHandoffController({
    localDaemon: () => fakeDaemon,
    emitUpdate() {},
    emitThreadLive() {},
    persist() {},
    attachDaemonSession: async () => {},
    spawnPtyResume: async () => {},
    saveScrollback() {},
    sleep: async () => {},
  });

  const w = makeWorker('daemon');
  w.daemonSession = makeFakeDaemonSession().ds;

  let releaseGate!: () => void;
  let gateEntered!: () => void;
  const entered = new Promise<void>((r) => (gateEntered = r));
  const hold = withWorkerSessionGate(w, async () => {
    gateEntered();
    await new Promise<void>((r) => (releaseGate = r));
  });

  await entered;
  const blocked = await ctrl.handOff(w, 'pty');
  assert.equal(blocked.ok, false);
  if (!blocked.ok) assert.equal(blocked.code, 'busy');

  releaseGate();
  await hold;
});
