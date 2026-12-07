import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { OFFICE_MCP_SESSION_NAME, type DaemonMcpServerInfo, type DaemonMcpSummary } from '../src/shared/daemon.js';
import type { WorkerInfo, WorkerStatus } from '../src/shared/protocol.js';
import type { ScreenFrame } from '../src/server/screen-frame.js';
import type { DaemonSessionListener, LocalDaemon } from '../src/server/local-daemon.js';
import { DaemonSessionRuntime } from '../src/server/worker-runtime/daemon-session.js';
import { WorkerDelivery } from '../src/server/worker-runtime/delivery.js';
import { WorktreeSetupRunner } from '../src/server/worker-runtime/worktree-setup-runner.js';
import type { Worker } from '../src/server/worker-runtime/state.js';

function makeWorker(id = 'w-1'): Worker {
  const info: WorkerInfo = {
    id,
    name: 'Byte',
    kind: 'agent',
    runtime: 'daemon',
    deskId: 'desk-1',
    color: '#ff6600',
    status: 'starting',
    cols: 136,
    rows: 39,
    open: false,
    acked: true,
    sessionId: 'sid-1',
    model: 'claude-opus-4-7',
    effort: 'medium',
  };
  return {
    info,
    hookToken: 'tok-abc',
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
    unsaved: false,
    termSeq: 0,
    taskEpoch: 0,
  };
}

function makeFakeDaemon() {
  const listeners = new Map<string, DaemonSessionListener>();
  const calls: { method: string; args: unknown[] }[] = [];
  const daemon = {
    registerSession(sessionId: string, listener: DaemonSessionListener) {
      listeners.set(sessionId, listener);
      return () => {
        if (listeners.get(sessionId) === listener) listeners.delete(sessionId);
      };
    },
    unregisterSession(sessionId: string, listener?: DaemonSessionListener) {
      if (!listener || listeners.get(sessionId) === listener) listeners.delete(sessionId);
    },
    async closeSession(sessionId: string, opts?: unknown) {
      calls.push({ method: 'closeSession', args: [sessionId, opts] });
    },
    async addUserMessage(sessionId: string, opts: unknown) {
      calls.push({ method: 'addUserMessage', args: [sessionId, opts] });
    },
    async interruptSession(sessionId: string) {
      calls.push({ method: 'interruptSession', args: [sessionId] });
    },
    async resolveQueuedUserMessage(sessionId: string, requestId: string, action: string) {
      calls.push({ method: 'resolveQueuedUserMessage', args: [sessionId, requestId, action] });
    },
    async updateSessionSettings(sessionId: string, settings: unknown) {
      calls.push({ method: 'updateSessionSettings', args: [sessionId, settings] });
    },
    async sendAskUserResponse(requestId: string, answers: unknown, cancelled?: boolean) {
      calls.push({ method: 'sendAskUserResponse', args: [requestId, answers, cancelled] });
    },
    async sendPermissionResponse(requestId: string, outcome: string, extra?: unknown) {
      calls.push({ method: 'sendPermissionResponse', args: [requestId, outcome, extra] });
    },
    async sendPickOptionsResponse(requestId: string, opts: unknown) {
      calls.push({ method: 'sendPickOptionsResponse', args: [requestId, opts] });
    },
    async listMcpServers(sessionId: string) {
      calls.push({ method: 'listMcpServers', args: [sessionId] });
      const servers: DaemonMcpServerInfo[] = [
        { name: OFFICE_MCP_SESSION_NAME, type: 'http', status: 'connected', toolCount: 12 },
        { name: 'github', type: 'http', status: 'needs_auth', requiresAuth: true },
      ];
      return { servers, summary: { total: 2, connected: 1, failing: 0, needsAuth: 1 } };
    },
    async initializeSession(opts: unknown) {
      calls.push({ method: 'initializeSession', args: [opts] });
      return { sessionId: 'sid-fresh', settings: {}, session: {} };
    },
    async loadSession(opts: unknown) {
      calls.push({ method: 'loadSession', args: [opts] });
      return { sessionId: 'sid-1', settings: {}, session: {} };
    },
    async killBackgroundProcess(sessionId: string, processId: string) {
      calls.push({ method: 'killBackgroundProcess', args: [sessionId, processId] });
    },
    async getContextBreakdown(sessionId: string) {
      calls.push({ method: 'getContextBreakdown', args: [sessionId] });
      return {
        modelId: 'claude-opus-4-7',
        usedTokens: 14_500,
        contextBudget: 200_000,
        freeTokens: 185_500,
        categories: [{ name: 'System', tokens: 14_500, colorKey: 'system' }],
      };
    },
    async compactSession(sessionId: string, instructions?: string) {
      calls.push({ method: 'compactSession', args: [sessionId, instructions] });
      return { newSessionId: 'sid-2', removedCount: 5 };
    },
    async getRewindInfo(sessionId: string, messageId: string) {
      calls.push({ method: 'getRewindInfo', args: [sessionId, messageId] });
      return { messageId, filesToRestore: [], filesToDelete: [], evictedCount: 0, totalSnapshots: 0 };
    },
    async executeRewind(sessionId: string, opts: unknown) {
      calls.push({ method: 'executeRewind', args: [sessionId, opts] });
      return { newSessionId: 'sid-rewound', restoredCount: 1, deletedCount: 0 };
    },
  } as unknown as LocalDaemon;
  return { daemon, listeners, calls };
}

test('DaemonSessionRuntime projects notifications to WorkerInfo, ThreadLive, todos, and throttled synthetic screen', async () => {
  const { daemon, listeners, calls } = makeFakeDaemon();
  const worker = makeWorker();
  const statuses: WorkerStatus[] = [];
  const screens: ScreenFrame[] = [];
  let liveBumps = 0;
  let nowMs = 1_000;

  const rt = new DaemonSessionRuntime({
    worker,
    daemon,
    sessionId: 'sid-1',
    initial: {
      sessionId: 'sid-1',
      settings: { modelId: 'claude-opus-4-7', reasoningEffort: 'medium', interactionMode: 'auto' },
      session: {},
    },
    now: () => nowMs,
    callbacks: {
      emitUpdate() {},
      setStatus(w, s) {
        w.info.status = s;
        statuses.push(s);
      },
      emitScreen(_id, frame) {
        screens.push(frame);
      },
      emitThreadLive() {
        liveBumps++;
      },
      persist() {},
      async syncBranch() {},
      modelName: (id) => (id === 'claude-opus-4-7' ? 'Claude Opus 4.7' : undefined),
      mcpConfig: () => ({ hookUrl: 'http://127.0.0.1:4601', workerId: worker.info.id, workerHookToken: worker.hookToken }),
      denyTask: () => true,
      cwd: () => '/tmp/project',
    },
  });

  const listener = listeners.get('sid-1');
  assert.ok(listener, 'session listener registered on LocalDaemon');

  // 1. Working state -> thinking
  nowMs += 200;
  listener.onNotification({ type: 'droid_working_state_changed', newState: 'thinking' });
  assert.equal(worker.info.status, 'working');
  assert.equal(rt.threadLive().working, 'thinking');
  assert.equal(rt.threadLive().status, 'pondering');
  assert.equal(rt.threadLive().settings?.modelName, 'Claude Opus 4.7');

  // 2. Streaming thinking + text deltas
  nowMs += 50;
  listener.onNotification({ type: 'thinking_text_delta', textDelta: 'Planning changes' });
  assert.deepEqual(rt.threadLive().stream?.kind, 'thinking');
  assert.equal(rt.threadLive().stream?.text, 'Planning changes');

  listener.onNotification({ type: 'assistant_text_delta', messageId: 'msg-1', textDelta: 'Hello ' });
  listener.onNotification({ type: 'assistant_text_delta', messageId: 'msg-1', textDelta: 'world' });
  assert.equal(rt.threadLive().stream?.kind, 'text');
  assert.equal(rt.threadLive().stream?.text, 'Hello world');
  assert.equal(rt.threadLive().stream?.messageId, 'msg-1');

  // 3. Tool call + TodoWrite + progress + result
  listener.onNotification({
    type: 'tool_call',
    toolCallId: 'tc-1',
    toolName: 'TodoWrite',
    input: { todos: '1. [completed] Read spec\n2. [in_progress] Build server\n3. [pending] Tests' },
  });
  assert.equal(worker.info.todos?.done, 1);
  assert.equal(worker.info.todos?.total, 3);
  assert.equal(worker.info.todos?.current, 'Build server');
  assert.equal(rt.threadLive().tools.length, 1);

  listener.onNotification({ type: 'tool_progress_update', toolCallId: 'tc-1', output: 'progress line' });
  assert.equal(rt.threadLive().tools[0]?.output, 'progress line');

  listener.onNotification({ type: 'tool_result', toolCallId: 'tc-1', toolName: 'TodoWrite', isError: false });
  assert.equal(rt.threadLive().tools.length, 0);

  // 4. Token usage + queued messages + background processes
  listener.onNotification({
    type: 'session_token_usage_changed',
    tokenUsage: { inputTokens: 12_000, outputTokens: 2_000, cacheReadTokens: 6_000 },
    contextWindow: 200_000,
  });
  assert.equal(rt.threadLive().context?.usedTokens, 20_000);
  assert.equal(rt.threadLive().context?.contextBudget, 200_000);
  assert.equal(rt.threadLive().context?.freeTokens, 180_000);

  listener.onNotification({
    type: 'queued_messages_changed',
    messages: [
      { requestId: 'q-1', text: 'steer me', queuePlacement: 'end_of_turn' },
      { requestId: 'q-2', text: 'later', queuePlacement: 'end_of_loop' },
    ],
  });
  assert.equal(rt.queueSnapshot().steering.length, 1);
  assert.equal(rt.queueSnapshot().queued.length, 1);

  listener.onNotification({
    type: 'background_processes_changed',
    processes: [{ id: 'bg-1', command: 'npm run dev', startedAt: 1000, pid: 999 }],
  });
  assert.equal(rt.threadLive().backgroundProcesses?.length, 1);

  // 5. Turn completes -> status transitions to done & synthetic screen flushes immediately
  nowMs += 500;
  listener.onNotification({ type: 'create_message', message: { id: 'msg-1', role: 'assistant', content: [{ type: 'text', text: 'Hello world' }] } });
  listener.onNotification({ type: 'droid_working_state_changed', newState: 'idle' });
  assert.equal(worker.info.status, 'done');
  assert.ok(screens.length >= 1, 'synthetic screen emitted');
  assert.ok(liveBumps > 0, 'threadLive notified');
  assert.match(rt.plainTail(20), /Hello world/);

  // 6. MCP refresh + settings update
  const mcpRes = await rt.listMcpServers();
  assert.equal(mcpRes.summary.total, 2);
  assert.equal(mcpRes.summary.connected, 1);
  assert.equal(mcpRes.summary.needsAuth, 1);
  assert.equal(rt.threadLive().mcpSummary?.connected, 1);

  await rt.updateSettings({ interactionMode: 'spec', reasoningEffort: 'high' });
  assert.equal(rt.threadLive().settings?.interactionMode, 'spec');
  assert.equal(worker.info.activeEffort, 'high');
  assert.ok(calls.some((c) => c.method === 'updateSessionSettings'));

  rt.detach();
  assert.equal(listeners.has('sid-1'), false);
});

test('DaemonSessionRuntime keeps the turn clock running from the prompt through an answered question', async () => {
  const { daemon, listeners } = makeFakeDaemon();
  const worker = makeWorker('w-clock');
  let nowMs = 10_000;
  const rt = new DaemonSessionRuntime({
    worker,
    daemon,
    sessionId: 'sid-clock',
    now: () => nowMs,
    callbacks: {
      emitUpdate() {},
      setStatus(w, s) {
        w.info.status = s;
      },
      emitScreen() {},
      emitThreadLive() {},
      persist() {},
      async syncBranch() {},
      mcpConfig: () => undefined,
      denyTask: () => true,
      cwd: () => '/tmp/project',
    },
  });
  const listener = listeners.get('sid-clock')!;

  await rt.sendPrompt('Ask me two questions');
  listener.onNotification({ type: 'droid_working_state_changed', newState: 'thinking' });
  assert.equal(rt.threadLive().turnStartedAt, 10_000);

  nowMs = 14_000;
  listener.onAskUser('req-clock', { toolCallId: 'tc-ask', questions: [{ index: 0, question: 'Which colour?', options: ['Red', 'Blue'] }] });
  nowMs = 30_000;
  await rt.replyPrompt('req-clock', 'ask_user', { kind: 'ask_user', answers: [{ index: 0, question: 'Which colour?', answer: 'Red' }] });
  listener.onNotification({ type: 'droid_working_state_changed', newState: 'thinking' });
  // The wait counts toward the turn, as its settled "Worked for" line does.
  assert.equal(rt.threadLive().turnStartedAt, 10_000);

  nowMs = 35_000;
  listener.onNotification({ type: 'agent_turn_completed' });
  listener.onNotification({ type: 'droid_working_state_changed', newState: 'idle' });
  assert.equal(rt.threadLive().turnStartedAt, undefined);

  nowMs = 50_000;
  await rt.sendPrompt('Once more');
  listener.onNotification({ type: 'droid_working_state_changed', newState: 'thinking' });
  assert.equal(rt.threadLive().turnStartedAt, 50_000);
  rt.detach();
});
test('DaemonSessionRuntime handles interactive prompts (ask_user, ExitSpecMode, general tool_permission, pick_options) and resolves them', async () => {
  const { daemon, listeners, calls } = makeFakeDaemon();
  const worker = makeWorker('w-prompts');
  const mcpPushes: { servers: DaemonMcpServerInfo[]; summary: DaemonMcpSummary }[] = [];

  const rt = new DaemonSessionRuntime({
    worker,
    daemon,
    sessionId: 'sid-p',
    callbacks: {
      emitUpdate() {},
      setStatus(w, s) {
        w.info.status = s;
      },
      emitScreen() {},
      emitThreadLive() {},
      persist() {},
      async syncBranch() {},
      onMcpList(_id, servers, summary) {
        mcpPushes.push({ servers, summary });
      },
      mcpConfig: () => undefined,
      denyTask: () => true,
      cwd: () => '/tmp/project',
    },
  });

  const listener = listeners.get('sid-p')!;

  // 1. ask_user
  listener.onAskUser('req-ask-1', {
    toolCallId: 'tc-ask',
    questions: [{ index: 0, topic: 'DB', question: 'Which database?', options: ['Postgres', 'SQLite'] }],
  });
  assert.equal(worker.info.status, 'needs_input');
  assert.equal(rt.pendingPrompt()?.kind, 'ask_user');
  assert.equal(rt.threadLive().waiting?.kind, 'question');
  await rt.replyPrompt('req-ask-1', 'ask_user', {
    kind: 'ask_user',
    answers: [{ index: 0, question: 'Which database?', answer: 'Postgres' }],
  });
  assert.equal(rt.pendingPrompt(), undefined);
  assert.ok(calls.some((c) => c.method === 'sendAskUserResponse' && c.args[0] === 'req-ask-1'));

  // 2. ExitSpecMode special-cased permission prompt
  listener.onRequestPermission('req-spec-1', {
    toolUses: [
      {
        toolUse: { id: 'tc-spec', name: 'ExitSpecMode', input: { plan: '## Plan\n1. Ship it', title: 'Ship plan' } },
        confirmationDetails: { type: 'exit_spec_mode', plan: '## Plan\n1. Ship it', title: 'Ship plan' },
      },
    ],
  });
  assert.equal(worker.info.status, 'needs_input');
  const specPrompt = rt.pendingPrompt();
  assert.equal(specPrompt?.kind, 'exit_spec_mode');
  if (specPrompt?.kind === 'exit_spec_mode') {
    assert.match(specPrompt.plan, /Ship it/);
  }
  assert.equal(rt.threadLive().waiting?.kind, 'spec');
  await rt.replyPrompt('req-spec-1', 'permission', { kind: 'permission', outcome: 'proceed_auto_run_high' });
  assert.equal(rt.pendingPrompt(), undefined);
  assert.ok(calls.some((c) => c.method === 'sendPermissionResponse' && c.args[0] === 'req-spec-1' && (c.args[2] as { outcome?: string })?.outcome === 'proceed_auto_run_high'));

  // 3. General tool_permission prompt
  listener.onRequestPermission('req-perm-1', {
    toolUses: [
      {
        toolUse: { id: 'tc-exec', name: 'Execute', input: { command: 'rm -rf dist' } },
        confirmationDetails: { type: 'exec', command: 'rm -rf dist', options: ['proceed_once', 'cancel'] },
      },
    ],
  });
  assert.equal(rt.pendingPrompt()?.kind, 'tool_permission');
  assert.equal(rt.threadLive().waiting?.kind, 'permission');
  await rt.replyPrompt('req-perm-1', 'permission', { kind: 'permission', outcome: 'proceed_once' });
  assert.equal(rt.pendingPrompt(), undefined);

  // 4. pick_options prompt
  listener.onPickOptions('req-pick-1', {
    title: 'Pick target',
    rows: [
      { id: 'opt-a', label: 'Alpha', detail: 'First' },
      { id: 'opt-b', label: 'Beta' },
    ],
    multi: true,
    preselectedIds: ['opt-a'],
  });
  assert.equal(rt.pendingPrompt()?.kind, 'pick_options');
  await rt.replyPrompt('req-pick-1', 'pick_options', { kind: 'pick_options', selectedIds: ['opt-a', 'opt-b'] });
  assert.equal(rt.pendingPrompt(), undefined);
  assert.ok(calls.some((c) => c.method === 'sendPickOptionsResponse' && c.args[0] === 'req-pick-1'));

  // 5. beforeStop hook injects continuation message on idle transition
  const beforeStopCalls: string[] = [];
  const rtStop = new DaemonSessionRuntime({
    worker: makeWorker('w-stop'),
    daemon,
    sessionId: 'sid-stop',
    callbacks: {
      emitUpdate() {},
      setStatus(w, s) {
        w.info.status = s;
      },
      emitScreen() {},
      emitThreadLive() {},
      persist() {},
      async syncBranch() {},
      beforeStop: () => {
        beforeStopCalls.push('checked');
        return 'Reminder: call team_report before stopping.';
      },
      mcpConfig: () => undefined,
      denyTask: () => true,
      cwd: () => '/tmp/project',
    },
  });
  const stopListener = listeners.get('sid-stop')!;
  stopListener.onNotification({ type: 'droid_working_state_changed', newState: 'thinking' });
  stopListener.onNotification({ type: 'agent_turn_completed' });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(beforeStopCalls.length, 1);
  assert.ok(calls.some((c) => c.method === 'addUserMessage' && c.args[0] === 'sid-stop'));

  rt.detach();
  rtStop.detach();
});

test('WorktreeSetupRunner copies matching files without overwriting, executes setup commands, and reports failures', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'wt-setup-runner-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const srcRepo = path.join(root, 'repo');
  const destTree = path.join(root, 'tree');
  mkdirSync(path.join(srcRepo, 'config'), { recursive: true });
  mkdirSync(path.join(destTree, 'config'), { recursive: true });
  execFileSync('git', ['init', '-b', 'main'], { cwd: srcRepo, stdio: 'ignore' });
  writeFileSync(path.join(srcRepo, 'config', 'secret.env'), 'TOKEN=123\n');
  writeFileSync(path.join(srcRepo, 'config', 'keep.env'), 'FROM_SRC=1\n');
  writeFileSync(path.join(destTree, 'config', 'keep.env'), 'EXISTING=1\n');

  const states: ReturnType<WorktreeSetupRunner['state']>[] = [];
  const planFile = path.join(root, 'plan.json');
  writeFileSync(
    planFile,
    JSON.stringify({
      steps: [
        {
          root: srcRepo,
          dir: destTree,
          copy: ['config/*.env'],
          setup: 'echo "hello from $DROID_OFFICE_WORKTREE_PATH" && touch setup-ok.txt',
          label: 'main-repo',
        },
      ],
    }),
  );
  const runner = new WorktreeSetupRunner(planFile, (s) => states.push(s));
  const res = await runner.run();
  assert.equal(res.ok, true);
  assert.equal(readFileSync(path.join(destTree, 'config', 'secret.env'), 'utf8'), 'TOKEN=123\n');
  assert.equal(readFileSync(path.join(destTree, 'config', 'keep.env'), 'utf8'), 'EXISTING=1\n', 'existing destination files are never overwritten');
  assert.ok(states.some((s) => s.running));
  assert.equal(runner.state().running, false);
  assert.equal(runner.hasError(), false);
  assert.ok(runner.state().lines.some((l) => l.includes(destTree)));

  // Failure path records exit code and error state
  const failPlanFile = path.join(root, 'fail-plan.json');
  writeFileSync(
    failPlanFile,
    JSON.stringify({
      steps: [{ root: srcRepo, dir: destTree, copy: [], setup: 'echo "boom" >&2 && exit 42', label: 'bad-step' }],
    }),
  );
  const failRunner = new WorktreeSetupRunner(failPlanFile, () => {});
  const failRes = await failRunner.run();
  assert.equal(failRes.ok, false);
  assert.equal(failRes.failed.length, 1);
  assert.equal(failRes.failed[0].code, 42);
  assert.equal(failRunner.hasError(), true);
  assert.match(failRunner.state().error ?? '', /exit 42/);
});

test('DaemonSessionRuntime populates ThreadLive.context via getContextBreakdown when session_token_usage_changed omits contextBudget', async () => {
  const { daemon, listeners, calls } = makeFakeDaemon();
  const worker = makeWorker('w-ctx');
  let liveBumps = 0;

  const rt = new DaemonSessionRuntime({
    worker,
    daemon,
    sessionId: 'sid-ctx',
    callbacks: {
      emitUpdate() {},
      setStatus(w, s) {
        w.info.status = s;
      },
      emitScreen() {},
      emitThreadLive() {
        liveBumps++;
      },
      persist() {},
      async syncBranch() {},
      mcpConfig: () => undefined,
      denyTask: () => true,
      cwd: () => '/tmp/project',
    },
  });

  const listener = listeners.get('sid-ctx')!;
  // Matches real @factory/droid-sdk SessionTokenUsageChangedNotificationSchema (no contextBudget field).
  listener.onNotification({
    type: 'session_token_usage_changed',
    tokenUsage: { inputTokens: 8_000, outputTokens: 1_000, cacheCreationTokens: 4_000, cacheReadTokens: 1_500, thinkingTokens: 0 },
    lastCallTokenUsage: { inputTokens: 5_000, outputTokens: 1_000, cacheCreationTokens: 2_000, cacheReadTokens: 1_500, thinkingTokens: 0 },
  });
  await new Promise((r) => setTimeout(r, 15));

  assert.ok(calls.some((c) => c.method === 'getContextBreakdown' && c.args[0] === 'sid-ctx'));
  assert.equal(rt.threadLive().context?.usedTokens, 14_500);
  assert.equal(rt.threadLive().context?.contextBudget, 200_000);
  assert.equal(rt.threadLive().context?.freeTokens, 185_500);
  assert.ok(liveBumps > 0);

  // Subsequent token updates update immediately from lastCallTokenUsage using cached contextBudget.
  listener.onNotification({
    type: 'session_token_usage_changed',
    tokenUsage: { inputTokens: 20_000, outputTokens: 4_000, cacheCreationTokens: 4_000, cacheReadTokens: 1_500, thinkingTokens: 0 },
    lastCallTokenUsage: { inputTokens: 12_000, outputTokens: 2_000, cacheCreationTokens: 0, cacheReadTokens: 6_000, thinkingTokens: 0 },
  });
  assert.equal(rt.threadLive().context?.usedTokens, 20_000);
  assert.equal(rt.threadLive().context?.contextBudget, 200_000);
  assert.equal(rt.threadLive().context?.freeTokens, 180_000);

  rt.detach();
});

test('DaemonSessionRuntime deduplicates failing PTY-only droid-office MCP entry and surfaces built-in droid-office-session', async () => {
  const { daemon } = makeFakeDaemon();
  (daemon as unknown as { listMcpServers: () => Promise<{ servers: DaemonMcpServerInfo[]; summary: DaemonMcpSummary }> }).listMcpServers = async () => ({
    servers: [
      {
        name: 'droid-office',
        status: 'failed',
        serverType: 'http',
        error: 'MCP server credential references an unset environment variable "DROID_OFFICE_HOOK_TOKEN"',
      },
    ],
    summary: { total: 1, connected: 0, failing: 1, needsAuth: 0 },
  });

  const worker = makeWorker('w-mcp');
  const rt = new DaemonSessionRuntime({
    worker,
    daemon,
    sessionId: 'sid-mcp',
    callbacks: {
      emitUpdate() {},
      setStatus(w, s) {
        w.info.status = s;
      },
      emitScreen() {},
      emitThreadLive() {},
      persist() {},
      async syncBranch() {},
      mcpConfig: () => ({ hookUrl: 'http://127.0.0.1:4601', workerId: worker.info.id, workerHookToken: worker.hookToken }),
      denyTask: () => true,
      cwd: () => '/tmp/project',
    },
  });

  const res = await rt.listMcpServers();
  assert.equal(res.servers.length, 1);
  assert.equal(res.servers[0]?.name, OFFICE_MCP_SESSION_NAME);
  assert.equal(res.servers[0]?.displayName, 'Droid Office');
  assert.equal(res.servers[0]?.status, 'connected');
  assert.equal(res.servers[0]?.builtIn, true);
  assert.deepEqual(res.summary, { total: 1, connected: 1, failing: 0, needsAuth: 0 });
  assert.deepEqual(rt.threadLive().mcpSummary, { total: 1, connected: 1, failing: 0, needsAuth: 0 });

  rt.detach();
});

test('DaemonSessionRuntime handles strict close, fork load on rewind/compact, nested SDK tool shapes, reattach hydration, session exit, image blocks, and one-shot beforeStop (S2, S6, S8, S9, S10, S13, S14)', async () => {
  // 1. S2: strict close propagates errors without detaching listener
  {
    const { daemon, listeners } = makeFakeDaemon();
    (daemon as unknown as { closeSession: () => Promise<void> }).closeSession = async () => {
      throw new Error('daemon refused close');
    };
    const worker = makeWorker('w-s2');
    const rt = new DaemonSessionRuntime({
      worker,
      daemon,
      sessionId: 'sid-s2',
      callbacks: {
        emitUpdate() {},
        setStatus(w, s) {
          w.info.status = s;
        },
        emitScreen() {},
        emitThreadLive() {},
        persist() {},
        async syncBranch() {},
        mcpConfig: () => undefined,
        denyTask: () => true,
        cwd: () => '/tmp/project',
      },
    });
    await assert.rejects(() => rt.close({ preserveEmptyDraft: true, strict: true }), /daemon refused close/);
    assert.ok(listeners.has('sid-s2'), 'listener stays registered when strict close fails');
    rt.detach();
  }

  // 2. S6: executeRewind and compact load the forked session and close the previous session
  {
    const { daemon, listeners, calls } = makeFakeDaemon();
    (daemon as unknown as { loadSession: (opts: { sessionId: string }) => Promise<unknown> }).loadSession = async (opts) => {
      calls.push({ method: 'loadSession', args: [opts] });
      return {
        sessionId: opts.sessionId,
        settings: { modelId: 'claude-opus-4-7' },
        session: { id: opts.sessionId, title: 'Forked session', messages: [] },
        workingState: 'idle',
      };
    };
    const worker = makeWorker('w-s6');
    worker.info.sessionId = 'sid-orig';
    const rt = new DaemonSessionRuntime({
      worker,
      daemon,
      sessionId: 'sid-orig',
      callbacks: {
        emitUpdate() {},
        setStatus(w, s) {
          w.info.status = s;
        },
        emitScreen() {},
        emitThreadLive() {},
        persist() {},
        async syncBranch() {},
        mcpConfig: () => undefined,
        denyTask: () => true,
        cwd: () => '/tmp/project',
      },
    });
    await rt.executeRewind({ messageId: 'm-1', filesToRestore: [], filesToDelete: [], forkTitle: 'Rewind fork' });
    assert.equal(rt.sessionId, 'sid-rewound');
    assert.equal(worker.info.sessionId, 'sid-rewound');
    assert.ok(listeners.has('sid-rewound'));
    assert.equal(listeners.has('sid-orig'), false);
    assert.ok(calls.some((c) => c.method === 'loadSession' && (c.args[0] as { sessionId: string }).sessionId === 'sid-rewound'));
    assert.ok(calls.some((c) => c.method === 'closeSession' && c.args[0] === 'sid-orig'));

    await rt.compact('summarize');
    assert.equal(rt.sessionId, 'sid-2');
    assert.ok(calls.some((c) => c.method === 'loadSession' && (c.args[0] as { sessionId: string }).sessionId === 'sid-2'));
    assert.ok(calls.some((c) => c.method === 'closeSession' && c.args[0] === 'sid-rewound'));
    rt.detach();
  }

  // 3. S8: real SDK nested tool_call (toolUse), tool_progress_update (toolUseId), and tool_result (toolUseId + array content)
  {
    const { daemon, listeners } = makeFakeDaemon();
    const worker = makeWorker('w-s8');
    const rt = new DaemonSessionRuntime({
      worker,
      daemon,
      sessionId: 'sid-s8',
      callbacks: {
        emitUpdate() {},
        setStatus(w, s) {
          w.info.status = s;
        },
        emitScreen() {},
        emitThreadLive() {},
        persist() {},
        async syncBranch() {},
        mcpConfig: () => undefined,
        denyTask: () => true,
        cwd: () => '/tmp/project',
      },
    });
    const listener = listeners.get('sid-s8')!;
    listener.onNotification!({
      type: 'tool_call',
      toolUse: { type: 'tool_use', id: 'tu-42', name: 'Execute', input: { command: 'npm test' } },
    });
    assert.equal(rt.threadLive().tools.length, 1);
    assert.equal(rt.threadLive().tools[0]?.id, 'tool:tu-42');
    assert.equal(rt.threadLive().tools[0]?.name, 'Execute');
    assert.equal(worker.currentTool?.name, 'Execute');

    listener.onNotification!({ type: 'tool_progress_update', toolUseId: 'tu-42', output: 'running suite...' });
    assert.equal(rt.threadLive().tools[0]?.output, 'running suite...');

    listener.onNotification!({
      type: 'tool_result',
      toolUseId: 'tu-42',
      content: [{ type: 'text', text: 'FAIL: assertion error' }],
      isError: true,
    });
    assert.equal(rt.threadLive().tools.length, 0);
    assert.equal(worker.failStreak, 1);
    rt.detach();
  }

  // 4. S9 & S10: reattach hydration overwrites stale busy state with idle, hydrates pending prompts/queue/bg, and handleSessionClosed clears worker.daemonSession
  {
    const { daemon, listeners } = makeFakeDaemon();
    const loadResponse: Record<string, unknown> = {
      sessionId: 'sid-s9',
      settings: {},
      session: { id: 'sid-s9', messages: [] },
      workingState: 'idle',
      queuedMessagesSnapshot: [{ requestId: 'q-1', text: 'queued follow-up', queuePlacement: 'end_of_loop' }],
      backgroundProcesses: { capturedAtMs: 5000, processes: [{ id: 'bg-1', pid: 999, command: 'npm run dev', startedAtMs: 4000 }] },
    };
    (daemon as unknown as { loadSession: () => Promise<unknown> }).loadSession = async () => loadResponse;

    const worker = makeWorker('w-s9');
    const rt = new DaemonSessionRuntime({
      worker,
      daemon,
      sessionId: 'sid-s9',
      initial: {
        sessionId: 'sid-s9',
        settings: {},
        session: { id: 'sid-s9' },
        workingState: 'waiting_for_tool_confirmation',
        pendingPermissions: [
          {
            requestId: 'perm-init-1',
            options: [{ value: 'proceed_once', label: 'Allow once' }],
            toolUses: [
              {
                toolUse: { type: 'tool_use', id: 'tu-p1', name: 'Execute', input: { command: 'rm -rf tmp' } },
                details: { type: 'execute', command: 'rm -rf tmp' },
                confirmationType: 'execute',
              },
            ],
          },
        ],
      },
      callbacks: {
        emitUpdate() {},
        setStatus(w, s) {
          w.info.status = s;
        },
        emitScreen() {},
        emitThreadLive() {},
        persist() {},
        async syncBranch() {},
        mcpConfig: () => undefined,
        denyTask: () => true,
        cwd: () => '/tmp/project',
      },
    });
    worker.daemonSession = rt;
    assert.equal(rt.hasPendingPrompt(), true);
    assert.equal(rt.threadLive().prompt?.kind, 'tool_permission');
    assert.equal(worker.info.status, 'needs_input');

    // Reconnect returns idle state -> must clear stale prompt & busy state, and hydrate queue/backgroundProcesses
    const listener = listeners.get('sid-s9')!;
    listener.onReconnected!();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(rt.currentWorking, 'idle');
    assert.equal(rt.hasPendingPrompt(), false);
    assert.equal(worker.info.status, 'done');
    assert.equal(rt.queueSnapshot().queued.length, 1);
    assert.equal(rt.threadLive().backgroundProcesses?.[0]?.id, 'bg-1');

    // S10: session close clears worker.daemonSession so worker can be resumed
    listener.onSessionClosed!('session_process_exited');
    assert.equal(worker.daemonSession, undefined);
    assert.equal(worker.info.status, 'exited');
  }

  // 5. S13 & S14: sendPrompt with image blocks & one-shot beforeStop reminder does not loop infinitely
  {
    const { daemon, listeners, calls } = makeFakeDaemon();
    const worker = makeWorker('w-s13');
    let beforeStopCount = 0;
    const rt = new DaemonSessionRuntime({
      worker,
      daemon,
      sessionId: 'sid-s13',
      callbacks: {
        emitUpdate() {},
        setStatus(w, s) {
          w.info.status = s;
        },
        emitScreen() {},
        emitThreadLive() {},
        persist() {},
        async syncBranch() {},
        beforeStop: () => {
          beforeStopCount++;
          return 'Please call team_report before stopping.';
        },
        mcpConfig: () => undefined,
        denyTask: () => true,
        cwd: () => '/tmp/project',
      },
    });

    await rt.sendPrompt('Inspect screenshot', {
      images: [{ type: 'image', source: { type: 'base64', data: 'iVBORw0KGgo=', mediaType: 'image/png' } }],
    });
    const sentMsg = calls.find((c) => c.method === 'addUserMessage')?.args[1] as { text: string; content?: unknown[] };
    assert.equal(sentMsg.text, 'Inspect screenshot');
    assert.deepEqual(sentMsg.content, [
      { type: 'text', text: 'Inspect screenshot' },
      { type: 'image', source: { type: 'base64', data: 'iVBORw0KGgo=', mediaType: 'image/png' } },
    ]);

    // Image-only prompt works too
    await rt.sendPrompt('', {
      images: [{ type: 'image', source: { type: 'base64', data: 'iVBORw0KGgo=', mediaType: 'image/png' } }],
    });
    const imgOnlyMsg = calls.filter((c) => c.method === 'addUserMessage')[1]?.args[1] as { text: string; content?: unknown[] };
    assert.equal(imgOnlyMsg.content?.length, 1);

    // S14: first turn completion sends reminder once; second turn completion settles to done instead of looping
    const listener = listeners.get('sid-s13')!;
    listener.onNotification!({ type: 'agent_turn_completed' });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(beforeStopCount, 1);
    assert.equal(calls.filter((c) => c.method === 'addUserMessage').length, 3);

    listener.onNotification!({ type: 'agent_turn_completed' });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(beforeStopCount, 1, 'beforeStop must not re-fire on reminder turn completion');
    assert.equal(calls.filter((c) => c.method === 'addUserMessage').length, 3, 'no second reminder sent');
    assert.equal(worker.info.status, 'done');
    rt.detach();
  }
});

test('DaemonSessionRuntime serializes distinct concurrent rewinds under one gate leaving a single active fork and listener (S6)', async () => {
  const listeners = new Map<string, DaemonSessionListener>();
  const closedSessions: string[] = [];
  const loadedSessions: string[] = [];
  let releaseLoadForkA!: () => void;
  const loadForkAGate = new Promise<void>((r) => (releaseLoadForkA = r));
  let loadForkAStarted!: () => void;
  const forkAStarted = new Promise<void>((r) => (loadForkAStarted = r));

  const daemon = {
    registerSession(sid: string, listener: DaemonSessionListener) {
      listeners.set(sid, listener);
    },
    unregisterSession(sid: string, listener: DaemonSessionListener) {
      if (listeners.get(sid) === listener) listeners.delete(sid);
    },
    async executeRewind(_sid: string, opts: { forkTitle: string }) {
      return { newSessionId: opts.forkTitle === 'Fork A' ? 'sid-fork-A' : 'sid-fork-B', restoredCount: 1, deletedCount: 0 };
    },
    async loadSession(opts: { sessionId: string }) {
      loadedSessions.push(opts.sessionId);
      if (opts.sessionId === 'sid-fork-A') {
        loadForkAStarted();
        await loadForkAGate;
      }
      return { sessionId: opts.sessionId, settings: {}, session: {}, workingState: 'idle' };
    },
    async closeSession(sid: string) {
      closedSessions.push(sid);
    },
    async listMcpServers() {
      return { servers: [] };
    },
    async getContextBreakdown() {
      return { modelId: 'claude-opus-4-6', totalTokens: 100, contextWindow: 200_000, freeTokens: 199_900, categories: [] };
    },
  } as unknown as LocalDaemon;

  const worker = makeWorker('w-s6-race');
  const rt = new DaemonSessionRuntime({
    worker,
    daemon,
    sessionId: 'sid-base',
    callbacks: {
      emitUpdate() {},
      setStatus(w, s) {
        w.info.status = s;
      },
      emitScreen() {},
      emitThreadLive() {},
      persist() {},
      async syncBranch() {},
      mcpConfig: () => undefined,
      denyTask: () => true,
      cwd: () => '/tmp/project',
    },
  });
  worker.daemonSession = rt;

  const rewindA = rt.executeRewind({ messageId: 'm1', filesToRestore: [], filesToDelete: [], forkTitle: 'Fork A' });
  await forkAStarted;
  // Launch a second concurrent rewind to a different fork while Fork A is still loading
  const rewindB = rt.executeRewind({ messageId: 'm2', filesToRestore: [], filesToDelete: [], forkTitle: 'Fork B' });

  releaseLoadForkA();
  const resA = await rewindA;
  assert.equal(resA.newSessionId, 'sid-fork-A');
  await assert.rejects(rewindB, /active conversation changed/i);

  assert.equal(rt.sessionId, 'sid-fork-A');
  assert.deepEqual(loadedSessions, ['sid-fork-A'], 'second rewind must not load a second fork');
  assert.deepEqual([...listeners.keys()], ['sid-fork-A'], 'exactly one active session listener remains');
  assert.deepEqual(closedSessions, ['sid-base'], 'previous session was closed cleanly');
  rt.detach();
});

test('DaemonSessionRuntime reconciles reconnect snapshot fields independently when settings_updated arrives mid-load (S9)', async () => {
  const listeners = new Map<string, DaemonSessionListener>();
  let releaseLoad!: () => void;
  let loadStarted!: () => void;
  let loadResult: Record<string, unknown> = {};

  const daemon = {
    registerSession(sid: string, listener: DaemonSessionListener) {
      listeners.set(sid, listener);
    },
    unregisterSession(sid: string, listener: DaemonSessionListener) {
      if (listeners.get(sid) === listener) listeners.delete(sid);
    },
    async loadSession(opts: { sessionId: string }) {
      loadStarted();
      await new Promise<void>((r) => (releaseLoad = r));
      return { sessionId: opts.sessionId, ...loadResult };
    },
    async listMcpServers() {
      return { servers: [] };
    },
    async getContextBreakdown() {
      return { modelId: 'claude-opus-4-6', totalTokens: 100, contextWindow: 200_000, freeTokens: 199_900, categories: [] };
    },
  } as unknown as LocalDaemon;

  const worker = makeWorker('w-s9-fields');
  const rt = new DaemonSessionRuntime({
    worker,
    daemon,
    sessionId: 'sid-s9-fields',
    initial: { sessionId: 'sid-s9-fields', settings: { modelId: 'old-model' }, session: {}, workingState: 'thinking' },
    callbacks: {
      emitUpdate() {},
      setStatus(w, s) {
        w.info.status = s;
      },
      emitScreen() {},
      emitThreadLive() {},
      persist() {},
      async syncBranch() {},
      mcpConfig: () => undefined,
      denyTask: () => true,
      cwd: () => '/tmp/project',
    },
  });
  worker.daemonSession = rt;
  assert.equal(rt.currentWorking, 'thinking');
  assert.equal(worker.info.status, 'working');

  const listener = listeners.get('sid-s9-fields')!;

  // Case A: settings_updated arrives while loadSession is in flight; snapshot carries pending AskUser
  let started = new Promise<void>((r) => (loadStarted = r));
  loadResult = {
    settings: { modelId: 'stale-snapshot-model' },
    session: {},
    workingState: 'idle',
    pendingAskUserRequests: [{ requestId: 'ask-reconn-1', questions: [{ question: 'Proceed?', options: ['Yes', 'No'] }] }],
  };
  listener.onReconnected!();
  await started;
  listener.onNotification!({ type: 'settings_updated', settings: { modelId: 'live-updated-model' } });
  releaseLoad();
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(rt.threadLive().settings?.model, 'live-updated-model', 'preserves live settings_updated model');
  assert.equal(rt.hasPendingPrompt(), true, 'still hydrates pending AskUser despite unrelated settings_updated');
  assert.equal(rt.threadLive().prompt?.kind, 'ask_user');
  assert.equal(rt.currentWorking, 'waiting_for_tool_confirmation');
  assert.equal(worker.info.status, 'needs_input');

  // Case B: settings_updated arrives while loadSession returns idle + no pending prompt -> clears stale working/prompt
  listener.onNotification!({ type: 'droid_working_state_changed', newState: 'thinking' });
  assert.equal(rt.currentWorking, 'thinking');
  started = new Promise<void>((r) => (loadStarted = r));
  loadResult = {
    settings: { modelId: 'stale-snapshot-model-2' },
    session: {},
    workingState: 'idle',
    pendingAskUserRequests: [],
  };
  listener.onReconnected!();
  await started;
  listener.onNotification!({ type: 'settings_updated', settings: { modelId: 'live-updated-model-2' } });
  releaseLoad();
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(rt.threadLive().settings?.model, 'live-updated-model-2');
  assert.equal(rt.currentWorking, 'idle', 'resets stale thinking -> idle despite unrelated settings_updated');
  assert.equal(rt.hasPendingPrompt(), false);
  assert.equal(worker.info.status, 'done');

  // Case C (Round 3 S9): Live working_state -> idle arrives during loadSession, followed by older snapshot carrying pendingAskUserRequests -> must stay idle with NO resurrected AskUser!
  listener.onNotification!({ type: 'droid_working_state_changed', newState: 'thinking' });
  assert.equal(rt.currentWorking, 'thinking');
  started = new Promise<void>((r) => (loadStarted = r));
  loadResult = {
    settings: {},
    session: {},
    workingState: 'waiting_for_tool_confirmation',
    pendingAskUserRequests: [{ requestId: 'stale-ask-99', questions: [{ question: 'Stale?', options: ['A', 'B'] }] }],
  };
  listener.onReconnected!();
  await started;
  listener.onNotification!({ type: 'droid_working_state_changed', newState: 'idle' });
  assert.equal(rt.currentWorking, 'idle');
  releaseLoad();
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(rt.currentWorking, 'idle', 'newer live idle must NOT be overwritten by stale snapshot prompt');
  assert.equal(rt.hasPendingPrompt(), false, 'stale snapshot AskUser must NOT resurrect after live idle');
  assert.notEqual(worker.info.status, 'needs_input');
  rt.detach();
});

test('DaemonSessionRuntime gates handleReconnected and discards old-session load after rewind switch (S6)', async () => {
  const listeners = new Map<string, DaemonSessionListener>();
  const loadCalls: string[] = [];
  let releaseRewind!: () => void;
  const rewindGate = new Promise<void>((r) => (releaseRewind = r));
  let rewindStarted!: () => void;
  const rewindEntered = new Promise<void>((r) => (rewindStarted = r));

  const daemon = {
    registerSession(sid: string, listener: DaemonSessionListener) {
      listeners.set(sid, listener);
    },
    unregisterSession(sid: string, listener: DaemonSessionListener) {
      if (listeners.get(sid) === listener) listeners.delete(sid);
    },
    async executeRewind() {
      rewindStarted();
      await rewindGate;
      return { newSessionId: 'sid-fork-clean', restoredCount: 0, deletedCount: 0 };
    },
    async loadSession(opts: { sessionId: string }) {
      loadCalls.push(opts.sessionId);
      if (opts.sessionId === 'sid-old') {
        return {
          sessionId: 'sid-old',
          settings: {},
          session: {},
          workingState: 'waiting_for_tool_confirmation',
          pendingAskUserRequests: [{ requestId: 'old-ask-1', questions: [{ question: 'Old question?', options: ['Yes'] }] }],
        };
      }
      return { sessionId: opts.sessionId, settings: {}, session: {}, workingState: 'idle', pendingAskUserRequests: [] };
    },
    async closeSession() {},
    async listMcpServers() {
      return { servers: [] };
    },
    async getContextBreakdown() {
      return { modelId: 'claude-opus-4-6', totalTokens: 0, contextWindow: 200_000, freeTokens: 200_000, categories: [] };
    },
  } as unknown as LocalDaemon;

  const worker = makeWorker('w-s6-reconn');
  const rt = new DaemonSessionRuntime({
    worker,
    daemon,
    sessionId: 'sid-old',
    callbacks: {
      emitUpdate() {},
      setStatus(w, s) {
        w.info.status = s;
      },
      emitScreen() {},
      emitThreadLive() {},
      persist() {},
      async syncBranch() {},
      mcpConfig: () => undefined,
      denyTask: () => true,
      cwd: () => '/tmp/project',
    },
  });
  worker.daemonSession = rt;

  const oldListener = listeners.get('sid-old')!;
  const rewindPromise = rt.executeRewind({ messageId: 'm1', filesToRestore: [], filesToDelete: [], forkTitle: 'Fork' });
  await rewindEntered;

  // Trigger reconnect for the old session while rewind is in progress
  oldListener.onReconnected!();

  releaseRewind();
  await rewindPromise;
  await new Promise((r) => setTimeout(r, 15));

  assert.equal(rt.sessionId, 'sid-fork-clean');
  assert.equal(rt.hasPendingPrompt(), false, 'old-session reconnect MUST NOT install stale AskUser onto forked session');
  assert.deepEqual(loadCalls, ['sid-fork-clean'], 'gated reconnect discards stale sid-old load after rewind switched sessions');
  rt.detach();
});

test('DaemonSessionRuntime seeds rev past initialRev and updates onRev across handoffs', () => {
  const seenRevs: number[] = [];
  const listenerMap = new Map<string, DaemonSessionListener>();
  const fakeDaemon = {
    registerSession(sid: string, listener: DaemonSessionListener) {
      listenerMap.set(sid, listener);
    },
    unregisterSession(sid: string) {
      listenerMap.delete(sid);
    },
    async closeSession() {},
    async loadSession() {
      throw new Error('unused');
    },
    async listMcpServers() {
      return { servers: [] };
    },
    async getContextBreakdown() {
      return { modelId: 'claude-haiku-5-5', totalTokens: 0, contextWindow: 200_000, freeTokens: 200_000, categories: [] };
    },
  } as unknown as LocalDaemon;

  const worker = makeWorker('w-rev');
  const rt = new DaemonSessionRuntime({
    worker,
    daemon: fakeDaemon,
    sessionId: 'sid-rev',
    initialRev: 41,
    onRev: (r) => seenRevs.push(r),
    callbacks: {
      emitUpdate() {},
      setStatus(w, s) {
        w.info.status = s;
      },
      emitScreen() {},
      emitThreadLive() {},
      persist() {},
      async syncBranch() {},
      mcpConfig: () => undefined,
      denyTask: () => true,
      cwd: () => '/tmp/project',
    },
  });

  const initial = rt.threadLive();
  assert.equal(initial.rev, 42, 'reattached runtime starts strictly above prior worker liveRev');
  listenerMap.get('sid-rev')!.onAskUser?.('req-ask-1', {
    toolCallId: 'call-ask-1',
    questions: [{ question: 'Pick one?', options: ['A', 'B'] }],
  });
  const afterAsk = rt.threadLive();
  assert.equal(afterAsk.rev, 43);
  assert.equal(afterAsk.prompt?.kind, 'ask_user');
  assert.deepEqual(seenRevs, [42, 43]);
  rt.detach();
});

test('DaemonSessionRuntime.clearSession starts a fresh session preserving model/effort and resetting state', async () => {
  let initSeq = 0;
  let releaseOldContext!: () => void;
  const oldContextBlocked = new Promise<void>((resolve) => {
    releaseOldContext = resolve;
  });
  const initCalls: Record<string, unknown>[] = [];
  const closedSessions: string[] = [];
  const listeners = new Map<string, DaemonSessionListener>();

  const fakeDaemon = {
    registerSession(sid: string, listener: DaemonSessionListener) {
      listeners.set(sid, listener);
    },
    unregisterSession(sid: string, listener?: DaemonSessionListener) {
      if (!listener || listeners.get(sid) === listener) listeners.delete(sid);
    },
    async initializeSession(opts: Record<string, unknown>) {
      initCalls.push(opts);
      const nextId = `sid-fresh-${++initSeq}`;
      return {
        sessionId: nextId,
        settings: { modelId: opts.modelId, reasoningEffort: opts.reasoningEffort, interactionMode: 'auto' },
        session: {},
      };
    },
    async closeSession(sid: string) {
      closedSessions.push(sid);
    },
    async listMcpServers() {
      return { servers: [] };
    },
    async getContextBreakdown(sid: string) {
      if (sid === 'sid-1') {
        await oldContextBlocked;
        return { modelId: 'claude-opus-4-7', usedTokens: 99_000, contextBudget: 200_000, freeTokens: 101_000, categories: [] };
      }
      return { modelId: 'claude-opus-4-7', usedTokens: 1_200, contextBudget: 200_000, freeTokens: 198_800, categories: [] };
    },
  } as unknown as LocalDaemon;

  const worker = makeWorker('w-clear');
  worker.info.status = 'done';
  worker.info.activeModel = 'claude-opus-4-7';
  worker.info.activeEffort = 'high';
  worker.info.task = { name: 'Old task', summary: 'Old summary' };
  worker.info.title = 'Old title';
  worker.info.activity = 'Old activity';
  worker.info.prompt = 'Old initial prompt';
  worker.info.todos = { done: 1, total: 3, current: 'Step 2' };
  worker.todoSteps = [{ text: 'Step 1', status: 'completed' }];
  worker.transcript = '/tmp/old/sid-1.jsonl';
  worker.failStreak = 3;

  let nowMs = 5_000;
  const statuses: WorkerStatus[] = [];
  let persistCount = 0;
  let updateCount = 0;
  const rt = new DaemonSessionRuntime({
    worker,
    daemon: fakeDaemon,
    sessionId: 'sid-1',
    initial: {
      sessionId: 'sid-1',
      settings: { modelId: 'claude-opus-4-7', reasoningEffort: 'high', interactionMode: 'spec' },
      session: {},
      messages: [{ role: 'user', content: 'old message' }],
    },
    now: () => nowMs,
    callbacks: {
      emitUpdate() {
        updateCount++;
      },
      setStatus(w, s) {
        w.info.status = s;
        statuses.push(s);
      },
      emitScreen() {},
      emitThreadLive() {},
      persist() {
        persistCount++;
      },
      async syncBranch() {},
      mcpConfig: () => ({ hookUrl: 'http://127.0.0.1:1', workerId: worker.info.id, workerHookToken: worker.hookToken }),
      denyTask: () => true,
      cwd: () => '/tmp/project',
      systemPrompt: () => 'Worker system instructions',
      modelName: (id) => (id === 'claude-opus-4-7' ? 'Opus 4.7' : undefined),
    },
  });
  worker.daemonSession = rt;

  // Start an in-flight context refresh on the old session before clearing.
  rt.refreshContextUsage();
  nowMs = 6_000;
  const res = await rt.clearSession();
  releaseOldContext();
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(res.newSessionId, 'sid-fresh-1');
  assert.equal(rt.sessionId, 'sid-fresh-1');
  assert.equal(worker.info.sessionId, 'sid-fresh-1');
  assert.equal(worker.info.status, 'idle');
  assert.equal(statuses.at(-1), 'idle');
  assert.equal(worker.info.task, undefined);
  assert.equal(worker.info.todos, undefined);
  assert.equal(worker.todoSteps, undefined);
  assert.equal(worker.info.title, undefined);
  assert.equal(worker.info.activity, undefined);
  assert.equal(worker.info.prompt, undefined);
  assert.equal(worker.info.taskSince, 6_000);
  assert.equal(worker.taskEpoch, 1);
  assert.equal(worker.transcript, undefined);
  assert.equal(worker.failStreak, 0);
  assert.equal(listeners.has('sid-1'), false);
  assert.equal(listeners.has('sid-fresh-1'), true);
  assert.deepEqual(closedSessions, ['sid-1']);
  assert.equal(initCalls.length, 1);
  assert.equal(initCalls[0].modelId, 'claude-opus-4-7');
  assert.equal(initCalls[0].reasoningEffort, 'high');
  assert.equal(initCalls[0].cwd, '/tmp/project');
  assert.equal(initCalls[0].workerSystemPrompt, 'Worker system instructions');
  assert.equal(initCalls[0].title, undefined);
  assert.equal(initCalls[0].denyTask, true);
  assert.ok(updateCount >= 1);
  assert.ok(persistCount >= 1);

  const live = rt.threadLive();
  assert.equal(live.status, 'idle');
  assert.equal(live.settings?.model, 'claude-opus-4-7');
  assert.equal(live.settings?.reasoningEffort, 'high');
  assert.equal(live.settings?.interactionMode, 'auto');
  // Stale 99k context from sid-1 must not overwrite the fresh 1.2k context from sid-fresh-1.
  assert.equal(live.context?.usedTokens, 1_200);
  assert.equal(rt.plainTail(10).includes('old message'), false);

  // Busy sessions refuse clearSession.
  listeners.get('sid-fresh-1')!.onNotification({ type: 'droid_working_state_changed', newState: 'executing_tool' });
  await assert.rejects(() => rt.clearSession(), /busy/i);

  rt.detach();
});

test('WorkerDelivery routes /clear and /new to clearSession on daemon workers instead of sendPrompt', async () => {
  const { daemon, calls } = makeFakeDaemon();
  const worker = makeWorker('w-delivery-clear');
  worker.info.status = 'idle';
  const rt = new DaemonSessionRuntime({
    worker,
    daemon,
    sessionId: 'sid-1',
    initial: { sessionId: 'sid-1', settings: { modelId: 'claude-opus-4-7', reasoningEffort: 'medium' }, session: {} },
    callbacks: {
      emitUpdate() {},
      setStatus(w, s) {
        w.info.status = s;
      },
      emitScreen() {},
      emitThreadLive() {},
      persist() {},
      async syncBranch() {},
      mcpConfig: () => undefined,
      denyTask: () => true,
      cwd: () => '/tmp/project',
    },
  });
  worker.daemonSession = rt;

  const notedPrompts: string[] = [];
  const delivery = new WorkerDelivery({
    get: (id) => (id === worker.info.id ? worker : undefined),
    closing: () => false,
    persist: () => {},
    update: () => {},
    notePrompt: (_w, text) => notedPrompts.push(text),
    resume: () => undefined,
    drops: { adopt: (_id, ids) => ids.map((i) => `/tmp/${i}.png`) },
  });

  // /clear invokes initializeSession instead of addUserMessage and leaves prompt/activity clean.
  assert.equal(await delivery.promptAsync(worker.info.id, ' /clear '), undefined);
  assert.equal(calls.filter((c) => c.method === 'initializeSession').length, 1);
  assert.equal(calls.filter((c) => c.method === 'addUserMessage').length, 0);
  assert.deepEqual(notedPrompts, []);
  assert.equal(worker.info.activity, undefined);

  // /new is an alias for /clear and invokes initializeSession too.
  assert.equal(await delivery.promptAsync(worker.info.id, '/NEW'), undefined);
  assert.equal(calls.filter((c) => c.method === 'initializeSession').length, 2);
  assert.equal(calls.filter((c) => c.method === 'addUserMessage').length, 0);

  // Queued /clear and /new are refused.
  assert.match((await delivery.promptAsync(worker.info.id, '/clear', undefined, true)) ?? '', /can’t be queued/);
  assert.match((await delivery.promptAsync(worker.info.id, '/new', undefined, true)) ?? '', /can’t be queued/);

  // Non-bare /clear text still sends as a normal prompt.
  assert.equal(await delivery.promptAsync(worker.info.id, '/clear something'), undefined);
  assert.equal(calls.filter((c) => c.method === 'addUserMessage').length, 1);

  rt.detach();
});
