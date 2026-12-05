import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createCipheriv, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { AutonomyLevel, DroidInteractionMode } from '@factory/droid-sdk';
import {
  buildOfficeMcpServers,
  decryptFactoryAuthV2,
  isJwtExpired,
  LocalDaemon,
  readFactoryWorkOsAuth,
  type LocalDaemonAuth,
  type LocalDaemonSdkClient,
  type LocalInitializeSessionOptions,
  type SessionProvisioner,
  type SpawnedDaemonProcess,
} from '../src/server/local-daemon.js';
import { syncOfficeMcpConnection } from '../src/server/office-mcp/index.js';
import { WorkerManager } from '../src/server/workers.js';

function encryptAuthV2(payload: Record<string, unknown>, key: Buffer): string {
  const iv = randomBytes(16);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

function fakeJwt(expSeconds: number): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify({ sub: 'user_1', exp: expSeconds })).toString('base64url');
  return `${header}.${body}.sig`;
}

function fakeClientDouble() {
  let connected = false;
  const calls: { method: string; args: unknown }[] = [];
  const trusted = new Set<string>();
  const closeHandlers: (() => void)[] = [];
  const errorHandlers: ((err: Error) => void)[] = [];
  let sessionSeq = 0;

  const client: LocalDaemonSdkClient = {
    async connect(url: string) {
      calls.push({ method: 'connect', args: url });
      connected = true;
    },
    disconnect() {
      calls.push({ method: 'disconnect', args: undefined });
      connected = false;
    },
    destroy() {
      calls.push({ method: 'destroy', args: undefined });
      connected = false;
    },
    isConnected() {
      return connected;
    },
    async authenticate(params) {
      calls.push({ method: 'authenticate', args: params });
      return { success: true } as Awaited<ReturnType<LocalDaemonSdkClient['authenticate']>>;
    },
    async checkFolderTrust(params) {
      calls.push({ method: 'checkFolderTrust', args: params });
      return { isTrusted: trusted.has(params.path), trustRootPath: trusted.has(params.path) ? params.path : null } as Awaited<ReturnType<LocalDaemonSdkClient['checkFolderTrust']>>;
    },
    async trustFolder(params) {
      calls.push({ method: 'trustFolder', args: params });
      trusted.add(params.path);
      return { success: true, trustRootPath: params.path } as Awaited<ReturnType<LocalDaemonSdkClient['trustFolder']>>;
    },
    async initializeSession(params) {
      calls.push({ method: 'initializeSession', args: params });
      const sessionId = params.sessionId ?? `sid-${++sessionSeq}`;
      return {
        sessionId,
        settings: {
          modelId: params.modelId,
          reasoningEffort: params.reasoningEffort,
          interactionMode: params.interactionMode,
          autonomyLevel: params.autonomyLevel,
          disabledToolIds: params.disabledToolIds,
          systemPrompt: params.systemPrompt,
        },
        session: { id: sessionId, title: params.title, cwd: params.cwd },
      } as unknown as Awaited<ReturnType<LocalDaemonSdkClient['initializeSession']>>;
    },
    async closeSession(params) {
      calls.push({ method: 'closeSession', args: params });
      return { success: true } as unknown as Awaited<ReturnType<LocalDaemonSdkClient['closeSession']>>;
    },
    onConnectionClose(handler) {
      closeHandlers.push(handler);
      return () => {
        const i = closeHandlers.indexOf(handler);
        if (i >= 0) closeHandlers.splice(i, 1);
      };
    },
    onConnectionError(handler) {
      errorHandlers.push(handler);
      return () => {
        const i = errorHandlers.indexOf(handler);
        if (i >= 0) errorHandlers.splice(i, 1);
      };
    },
  };

  return { client, calls, trusted, drop: () => closeHandlers.forEach((h) => h()) };
}

function fakeSpawnedProcess(pid: number): SpawnedDaemonProcess {
  return {
    pid,
    unref() {},
    once() {
      return this;
    },
  };
}

function fakeAgentFixture(t: test.TestContext) {
  const root = mkdtempSync(path.join(tmpdir(), 'local-daemon-worker-'));
  const dataDir = path.join(root, '.droid-office');
  mkdirSync(dataDir, { recursive: true });
  const log = path.join(root, 'launches.jsonl');
  const script = path.join(root, 'fake-droid.mjs');
  writeFileSync(
    script,
    `#!${process.execPath}
import { appendFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(log)}, JSON.stringify({
  args: process.argv.slice(2),
  cwd: process.cwd(),
  workerId: process.env.DROID_OFFICE_WORKER_ID,
  hookUrl: process.env.DROID_OFFICE_HOOK_URL,
  hookToken: process.env.DROID_OFFICE_HOOK_TOKEN,
}) + '\\n');
setInterval(() => {}, 10_000);
`,
  );
  chmodSync(script, 0o755);
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }));
  const launches = (): { args: string[]; cwd: string; workerId?: string; hookUrl?: string; hookToken?: string }[] => {
    if (!existsSync(log)) return [];
    return readFileSync(log, 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  };
  return { root, dataDir, script, launches };
}

async function waitFor<T>(read: () => T, check: (v: T) => boolean, timeoutMs = 8000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const v = read();
    if (check(v)) return v;
    await new Promise((r) => setTimeout(r, 25));
  }
  return read();
}

test('decryptFactoryAuthV2, isJwtExpired, and readFactoryWorkOsAuth handle keychain and keyfile credentials', async (t) => {
  const home = mkdtempSync(path.join(tmpdir(), 'factory-auth-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const factoryDir = path.join(home, '.factory');
  mkdirSync(factoryDir, { recursive: true });

  const key = randomBytes(32);
  const accessToken = fakeJwt(Math.floor(Date.now() / 1000) + 3600);
  const expiredToken = fakeJwt(Math.floor(Date.now() / 1000) - 30);
  assert.equal(isJwtExpired(accessToken), false);
  assert.equal(isJwtExpired(expiredToken), true);

  const cipher = encryptAuthV2({ access_token: accessToken, refresh_token: 'ref_1', active_organization_id: 'org_42' }, key);
  const decrypted = decryptFactoryAuthV2(cipher, key);
  assert.equal(decrypted.access_token, accessToken);
  assert.equal(decrypted.active_organization_id, 'org_42');

  writeFileSync(path.join(factoryDir, 'auth.v2.file'), cipher);
  writeFileSync(path.join(factoryDir, 'auth.v2.key'), key.toString('base64'));
  const fromFile = await readFactoryWorkOsAuth({ home, platform: 'darwin', disableKeyring: true });
  assert.equal(fromFile?.access_token, accessToken);
  assert.equal(fromFile?.active_organization_id, 'org_42');

  const keychainKey = randomBytes(32);
  const keychainToken = fakeJwt(Math.floor(Date.now() / 1000) + 7200);
  writeFileSync(path.join(factoryDir, 'auth.v2.loginkeychain'), encryptAuthV2({ access_token: keychainToken }, keychainKey));
  const fromKeychain = await readFactoryWorkOsAuth({
    home,
    platform: 'darwin',
    readKeychainKey: async () => keychainKey.toString('base64'),
  });
  assert.equal(fromKeychain?.access_token, keychainToken);
});

test('buildOfficeMcpServers matches syncOfficeMcpConnection server name and omits oauth', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'office-mcp-contract-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const mcpFile = path.join(dir, 'mcp.json');
  const hookUrl = 'http://127.0.0.1:4601';

  const err = await syncOfficeMcpConnection(mcpFile, hookUrl, true);
  assert.equal(err, undefined);
  const profile = JSON.parse(readFileSync(mcpFile, 'utf8')) as { mcpServers: Record<string, { url: string; type: string }> };

  const daemonServers = buildOfficeMcpServers({
    hookUrl,
    workerHookToken: 'tok-123',
    workerId: 'w-1',
    enabled: true,
  });
  assert.ok(daemonServers && daemonServers.length === 1);
  assert.equal(daemonServers[0].name, 'droid-office');
  assert.ok(profile.mcpServers[daemonServers[0].name], 'daemon MCP server name matches profile mcp.json entry for zero-churn TUI resume');
  assert.equal(daemonServers[0].url, profile.mcpServers['droid-office'].url);
  assert.equal('oauth' in daemonServers[0], false, 'oauth key must be omitted for @factory/droid-sdk');
  assert.equal(buildOfficeMcpServers({ hookUrl, workerHookToken: 'tok-123', workerId: 'w-1', enabled: false }), undefined);
});

test('LocalDaemon provisions 0-turn sessions with full settings, disabledToolIds, and preserveEmptyDraft closeSession before handoff', async (t) => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'local-daemon-prov-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const cwd = path.join(dataDir, 'worktree');
  mkdirSync(cwd, { recursive: true });

  const spawned: { droidPath: string; args: string[]; env: Record<string, string> }[] = [];
  const killed: number[] = [];
  const alivePids = new Set<number>();
  const clients: ReturnType<typeof fakeClientDouble>[] = [];
  let nextPid = 41000;

  const makeDaemon = (apiKey: string) =>
    new LocalDaemon({
      dataDir,
      agentCmd: '/usr/local/bin/droid',
      apiKey: () => apiKey,
      resolveDroidPath: (cmd) => cmd,
      pickPort: async () => 49123,
      isPidAlive: (pid) => alivePids.has(pid),
      killPid: (pid) => {
        killed.push(pid);
        alivePids.delete(pid);
      },
      spawnDaemon: (droidPath, args, env) => {
        spawned.push({ droidPath, args, env });
        const pid = ++nextPid;
        alivePids.add(pid);
        return fakeSpawnedProcess(pid);
      },
      createClient: (_auth: LocalDaemonAuth) => {
        const d = fakeClientDouble();
        clients.push(d);
        return d.client;
      },
    });

  const daemon = makeDaemon('fk-test-key');
  const provisioned = await daemon.provisionSession({
    cwd,
    modelId: 'claude-haiku-5-5',
    reasoningEffort: 'medium',
    title: 'Byte',
    workerSystemPrompt: 'You are Byte.',
    mcp: { hookUrl: 'http://127.0.0.1:4699', workerHookToken: 'secret-tok', workerId: 'w-byte', enabled: true },
    denyTask: true,
  });

  assert.equal(provisioned.sessionId, 'sid-1');
  assert.equal(spawned.length, 1);
  assert.deepEqual(spawned[0].args, ['daemon', '--port', '49123', '--host', '127.0.0.1']);
  assert.equal(spawned[0].env.FACTORY_API_KEY, 'fk-test-key');
  assert.equal(existsSync(daemon.stateFile), true);

  const methodOrder = clients[0].calls.map((c) => c.method);
  assert.deepEqual(methodOrder, ['connect', 'authenticate', 'checkFolderTrust', 'trustFolder', 'initializeSession', 'closeSession']);

  const initCall = clients[0].calls.find((c) => c.method === 'initializeSession')?.args as Record<string, unknown>;
  assert.equal(initCall.cwd, path.resolve(cwd));
  assert.equal(initCall.modelId, 'claude-haiku-5-5');
  assert.equal(initCall.reasoningEffort, 'medium');
  assert.equal(initCall.title, 'Byte');
  assert.equal(initCall.interactionMode, DroidInteractionMode.Auto);
  assert.equal(initCall.autonomyLevel, AutonomyLevel.High);
  assert.equal(initCall.skipPermissionsUnsafe, true);
  assert.deepEqual(initCall.disabledToolIds, ['Task']);
  assert.deepEqual(initCall.systemPrompt, { type: 'preset', preset: 'droid', append: 'You are Byte.' });
  assert.deepEqual(initCall.mcpServers, [
    {
      type: 'http',
      name: 'droid-office',
      url: 'http://127.0.0.1:4699/office/mcp',
      headers: [
        { name: 'Authorization', value: 'Bearer secret-tok' },
        { name: 'x-droid-office-worker-id', value: 'w-byte' },
        { name: 'x-droid-office-url', value: 'http://127.0.0.1:4699' },
      ],
    },
  ]);

  const closeCall = clients[0].calls.find((c) => c.method === 'closeSession')?.args as Record<string, unknown>;
  assert.deepEqual(closeCall, { sessionId: 'sid-1', preserveEmptyDraft: true });

  // Second provision with denyTask: false and officeMcp disabled omits disabledToolIds & mcpServers and reuses cached trust.
  await daemon.provisionSession({
    cwd,
    denyTask: false,
    mcp: { hookUrl: 'http://127.0.0.1:4699', workerHookToken: 'secret-tok', workerId: 'w-2', enabled: false },
  });
  const secondInit = clients[0].calls.filter((c) => c.method === 'initializeSession')[1].args as Record<string, unknown>;
  assert.equal(secondInit.disabledToolIds, undefined);
  assert.equal(secondInit.mcpServers, undefined);
  assert.equal(clients[0].calls.filter((c) => c.method === 'trustFolder').length, 1, 'folder trust is cached');

  // disconnect() leaves the daemon alive so a new LocalDaemon reuses it without respawning.
  daemon.disconnect();
  assert.equal(alivePids.has(41001), true);
  const reattached = makeDaemon('fk-test-key');
  await reattached.ensureStarted();
  assert.equal(spawned.length, 1, 'reattached to existing persisted daemon');

  // stop() kills the daemon PID and removes droid-daemon.json.
  reattached.stop();
  assert.deepEqual(killed, [41001]);
  assert.equal(existsSync(daemon.stateFile), false);
});

test('WorkerManager routes fresh local hires and subagents through sessionProvisioner -> droid resume, keeps shell/resume untouched, and handles abort/error', async (t) => {
  const f = fakeAgentFixture(t);
  const workers = new WorkerManager(f.root, f.dataDir, f.script, [], { url: 'http://127.0.0.1:4777', token: '' }, { update() {}, remove() {}, data() {}, screen() {}, toast() {} }, undefined, undefined, undefined, true);
  t.after(() => workers.shutdown());

  const calls: { opts: LocalInitializeSessionOptions; authedDuringProvision: boolean }[] = [];
  let seq = 0;
  let holdPending: ((sid: string) => void) | undefined;
  let holdNext = false;
  let failNext: Error | undefined;

  const provisioner: SessionProvisioner = {
    async provisionSession(opts) {
      const authedDuringProvision = Boolean(opts.mcp && workers.authenticate(opts.mcp.workerId, opts.mcp.workerHookToken));
      calls.push({ opts, authedDuringProvision });
      if (failNext) {
        const err = failNext;
        failNext = undefined;
        throw err;
      }
      if (holdNext) {
        holdNext = false;
        const sid = await new Promise<string>((resolve) => {
          holdPending = resolve;
        });
        return { sessionId: sid, settings: {}, session: {} };
      }
      return { sessionId: `sdk-sid-${++seq}`, settings: {}, session: {} };
    },
  };
  workers.sessionProvisioner = provisioner;

  // 1. Fresh local Droid hire
  const rootWorker = workers.spawn('desk-1', 'owner', 'Build feature', false, 'agent', 'claude-haiku-5-5', 'medium');
  assert.notEqual(typeof rootWorker, 'string');
  if (typeof rootWorker === 'string') return;

  const afterRoot = await waitFor(f.launches, (l) => l.length === 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].authedDuringProvision, true, 'Office MCP authenticates the worker token during daemon provisioning');
  assert.equal(calls[0].opts.modelId, 'claude-haiku-5-5');
  assert.equal(calls[0].opts.reasoningEffort, 'medium');
  assert.equal(calls[0].opts.denyTask, true);
  assert.match(calls[0].opts.workerSystemPrompt ?? '', /Droid Office MCP tools/);
  assert.equal(workers.get(rootWorker.id)?.sessionId, 'sdk-sid-1');
  assert.equal(afterRoot[0].args[0], 'resume');
  assert.equal(afterRoot[0].args[1], 'sdk-sid-1');
  assert.equal(afterRoot[0].args[2], '--settings');
  assert.equal(afterRoot[0].args.includes('--append-system-prompt-file'), false, 'systemPrompt is already baked into session state');
  assert.equal(afterRoot[0].args.includes('--auto'), false, 'autonomy is already baked into session state');
  assert.equal(afterRoot[0].hookToken, calls[0].opts.mcp?.workerHookToken, 'daemon and TUI share the same worker hook token');

  // 2. Subagent hire (lead set) uses the exact same provisioning -> droid resume path
  const sub = workers.spawn('desk-2', 'lead', 'Subtask brief', false, 'agent', 'claude-haiku-5-5', undefined, [], rootWorker.id);
  assert.notEqual(typeof sub, 'string');
  if (typeof sub === 'string') return;

  const afterSub = await waitFor(f.launches, (l) => l.length === 2);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].opts.denyTask, true);
  assert.match(calls[1].opts.workerSystemPrompt ?? '', /team_report/);
  assert.equal(afterSub[1].args[0], 'resume');
  assert.equal(afterSub[1].args[1], 'sdk-sid-2');

  // 3. Shell worker skips sessionProvisioner completely
  const shellWorker = workers.spawn('desk-3', 'owner', undefined, false, 'shell');
  assert.notEqual(typeof shellWorker, 'string');
  assert.equal(calls.length, 2, 'shell hires never touch LocalDaemon');

  // 4. Provisioning failure transitions worker cleanly without launching PTY
  failNext = new Error('daemon unavailable');
  const failed = workers.spawn('desk-4', 'owner', 'Will fail');
  assert.notEqual(typeof failed, 'string');
  if (typeof failed === 'string') return;
  await waitFor(
    () => workers.get(failed.id)?.status,
    (status) => status === 'exited',
  );
  assert.equal(workers.get(failed.id)?.status, 'exited');
  assert.equal(f.launches().length, 2, 'failed provisioning spawns no PTY');

  // 5. Worker dismissed mid-provisioning aborts cleanly without launching PTY
  holdNext = true;
  const aborted = workers.spawn('desk-5', 'owner', 'Aborted mid-provision');
  assert.notEqual(typeof aborted, 'string');
  if (typeof aborted === 'string') return;
  await waitFor(
    () => calls.length,
    (n) => n === 4,
  );
  await workers.kill(aborted.id);
  holdPending?.('sdk-sid-aborted');
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(f.launches().length, 2, 'killed worker does not spawn a PTY after provisioning resolves');
});

test('LocalDaemon resolves inherited FACTORY_API_KEY from env when no stored key or WorkOS file exists', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'local-daemon-env-key-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dataDir = path.join(root, 'data');
  const home = path.join(root, 'empty-home');
  const cwd = path.join(root, 'worktree');
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(home, { recursive: true });
  mkdirSync(cwd, { recursive: true });

  const spawned: { env: Record<string, string> }[] = [];
  const clients: ReturnType<typeof fakeClientDouble>[] = [];
  const alivePids = new Set<number>();
  let pidSeq = 42000;

  const daemon = new LocalDaemon({
    dataDir,
    home,
    agentCmd: '/usr/local/bin/droid',
    resolveDroidPath: (cmd) => cmd,
    env: () => ({ PATH: '/usr/bin:/bin', FACTORY_API_KEY: '  fk-env-only-secret  ' }),
    pickPort: async () => 49222,
    isPidAlive: (pid) => alivePids.has(pid),
    killPid: (pid) => {
      alivePids.delete(pid);
    },
    spawnDaemon: (_droidPath, _args, env) => {
      spawned.push({ env });
      const pid = ++pidSeq;
      alivePids.add(pid);
      return fakeSpawnedProcess(pid);
    },
    createClient: () => {
      const d = fakeClientDouble();
      clients.push(d);
      return d.client;
    },
  });
  t.after(() => daemon.stop());

  const auth = await daemon.resolveAuth();
  assert.equal(auth.kind, 'api-key');
  if (auth.kind === 'api-key') {
    assert.equal(auth.apiKey, 'fk-env-only-secret');
    assert.equal(auth.token, 'fk-env-only-secret');
  }

  const provisioned = await daemon.provisionSession({ cwd });
  assert.equal(provisioned.sessionId, 'sid-1');
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0].env.FACTORY_API_KEY, 'fk-env-only-secret');
  const initCall = clients[0].calls.find((c) => c.method === 'initializeSession')?.args as Record<string, unknown>;
  assert.equal(initCall.token, 'fk-env-only-secret');
});

test('LocalDaemon does not signal unverified stale PIDs from droid-daemon.json on stop() or reattach failure', async (t) => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'local-daemon-stale-pid-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const stateFile = path.join(dataDir, 'droid-daemon.json');

  const killed: number[] = [];
  const alivePids = new Set<number>([55555, 55556]);
  let nextPid = 43000;

  const makeDaemon = () =>
    new LocalDaemon({
      dataDir,
      agentCmd: '/usr/local/bin/droid',
      apiKey: () => 'fk-test-key',
      resolveDroidPath: (cmd) => cmd,
      pickPort: async () => 49333,
      isPidAlive: (pid) => alivePids.has(pid),
      verifyDaemonPid: () => false,
      killPid: (pid) => {
        killed.push(pid);
        alivePids.delete(pid);
      },
      spawnDaemon: () => {
        const pid = ++nextPid;
        alivePids.add(pid);
        return fakeSpawnedProcess(pid);
      },
      createClient: () => fakeClientDouble().client,
    });

  // Case 1: stop() refuses to signal an unverified PID from disk, but still removes the stale state file.
  writeFileSync(stateFile, JSON.stringify({ pid: 55555, port: 49999, droidPath: '/usr/local/bin/droid', authFingerprint: 'stale', startedAt: Date.now() }));
  const first = makeDaemon();
  first.stop();
  assert.deepEqual(killed, [], 'unverified PID must not be signaled on stop()');
  assert.equal(existsSync(stateFile), false, 'stale droid-daemon.json is cleaned up');

  // Case 2: reattach mismatch/failure refuses to signal an unverified recycled PID before spawning a fresh daemon.
  writeFileSync(stateFile, JSON.stringify({ pid: 55556, port: 49998, droidPath: '/usr/local/bin/droid', authFingerprint: 'mismatch', startedAt: Date.now() }));
  const second = makeDaemon();
  await second.ensureStarted();
  assert.deepEqual(killed, [], 'unverified stale PID must not be signaled when replacing daemon');
  assert.equal(alivePids.has(55556), true);

  // Stopping the daemon this instance spawned DOES signal its own tracked PID.
  second.stop();
  assert.deepEqual(killed, [43001], 'PID spawned by this LocalDaemon is tracked and signaled on stop()');
});

test('WorkerManager.halt cancels in-flight provisioning and fences stale completions across off->on races', async (t) => {
  const f = fakeAgentFixture(t);
  const workers = new WorkerManager(f.root, f.dataDir, f.script, [], { url: 'http://127.0.0.1:4778', token: '' }, { update() {}, remove() {}, data() {}, screen() {}, toast() {} }, undefined, undefined, undefined, true);
  t.after(() => workers.shutdown());

  const resolvers: ((sid: string) => void)[] = [];
  workers.sessionProvisioner = {
    async provisionSession() {
      const sid = await new Promise<string>((resolve) => {
        resolvers.push(resolve);
      });
      return { sessionId: sid, settings: {}, session: {} };
    },
  };

  // Start worker #1 -> provisioning attempt 1 is in flight.
  const worker = workers.spawn('desk-1', 'owner', 'Task 1');
  assert.notEqual(typeof worker, 'string');
  if (typeof worker === 'string') return;
  await waitFor(
    () => resolvers.length,
    (n) => n === 1,
  );

  // halt() succeeds mid-provisioning and moves the worker to exited.
  assert.equal(workers.halt(worker.id), true);
  assert.equal(workers.get(worker.id)?.status, 'exited');

  // Immediately resume (off -> on) -> starts attempt 2 while attempt 1 is still pending.
  assert.equal(workers.resume(worker.id, 'Task 2'), undefined);
  await waitFor(
    () => resolvers.length,
    (n) => n === 2,
  );
  assert.equal(workers.get(worker.id)?.status, 'starting');

  // Stale attempt 1 resolves first -> must be ignored without spawning a PTY or recording its sessionId.
  resolvers[0]('sdk-sid-stale');
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(f.launches().length, 0, 'stale provisioning completion must not spawn a PTY');
  assert.equal(workers.get(worker.id)?.sessionId, undefined, 'stale provisioning completion must not set sessionId');

  // Live attempt 2 resolves -> spawns the single expected PTY with sdk-sid-live.
  resolvers[1]('sdk-sid-live');
  const launched = await waitFor(f.launches, (l) => l.length === 1);
  assert.equal(workers.get(worker.id)?.sessionId, 'sdk-sid-live');
  assert.equal(launched[0].args[0], 'resume');
  assert.equal(launched[0].args[1], 'sdk-sid-live');

  // Pure halt mid-provisioning (without resuming) also prevents any PTY spawn when the promise resolves.
  const second = workers.spawn('desk-2', 'owner', 'Task 3');
  assert.notEqual(typeof second, 'string');
  if (typeof second === 'string') return;
  await waitFor(
    () => resolvers.length,
    (n) => n === 3,
  );
  assert.equal(workers.halt(second.id), true);
  assert.equal(workers.get(second.id)?.status, 'exited');
  resolvers[2]('sdk-sid-halted');
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(f.launches().length, 1, 'halted worker never spawns a PTY');
  assert.equal(workers.get(second.id)?.status, 'exited');
});

test('WorkerManager preserves worktree setupPlan after provisioning failure so resume() still runs setup', async (t) => {
  const f = fakeAgentFixture(t);
  const git = (args: string[]) => execFileSync('git', args, { cwd: f.root, encoding: 'utf8', stdio: 'pipe' });
  git(['init', '-b', 'main']);
  git(['config', 'user.email', 'test@example.com']);
  git(['config', 'user.name', 'Test User']);
  writeFileSync(path.join(f.root, '.droid-office.json'), JSON.stringify({ worktree: { setup: 'echo setup-ok > setup-ran.txt' } }));
  git(['add', '.droid-office.json']);
  git(['commit', '-m', 'init']);

  const workers = new WorkerManager(f.root, f.dataDir, f.script, [], { url: 'http://127.0.0.1:4779', token: '' }, { update() {}, remove() {}, data() {}, screen() {}, toast() {} });
  t.after(() => workers.shutdown());

  let failFirst = true;
  workers.sessionProvisioner = {
    async provisionSession() {
      if (failFirst) {
        failFirst = false;
        throw new Error('transient daemon error');
      }
      return { sessionId: 'sdk-sid-retry', settings: {}, session: {} };
    },
  };

  const w = workers.spawn('desk-1', 'owner', 'Worktree task', true, 'agent');
  assert.notEqual(typeof w, 'string');
  if (typeof w === 'string') return;
  assert.ok(w.worktree, 'worktree created for fresh hire');
  const worktreeDir = path.join(f.root, w.worktree.path);
  const marker = path.join(worktreeDir, 'setup-ran.txt');

  await waitFor(
    () => workers.get(w.id)?.status,
    (status) => status === 'exited',
  );
  assert.equal(f.launches().length, 0);
  assert.equal(existsSync(marker), false, 'setup did not run during failed provisioning');

  // Retry via resume(): setupPlan must still be present and run before droid resume launches.
  assert.equal(workers.resume(w.id), undefined);
  const launched = await waitFor(f.launches, (l) => l.length === 1);
  assert.equal(launched[0].args[0], 'resume');
  assert.equal(launched[0].args[1], 'sdk-sid-retry');
  assert.equal(
    await waitFor(
      () => existsSync(marker),
      (ok) => ok,
    ),
    true,
    'worktree setup command ran on resume() retry after failed provisioning',
  );
  assert.equal(readFileSync(marker, 'utf8').trim(), 'setup-ok');
});
