import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createCipheriv, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { AutonomyLevel, DaemonDroidEvent, DroidInteractionMode } from '@factory/droid-sdk';
import { OFFICE_MCP_SESSION_NAME } from '../src/shared/daemon.js';
import {
  buildOfficeMcpServers,
  decryptFactoryAuthV2,
  isJwtExpired,
  LocalDaemon,
  matchesDaemonCommand,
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

function fakeSpawnedProcess(pid: number): SpawnedDaemonProcess & { emitExit(code: number | null, signal: NodeJS.Signals | null): void } {
  const exitHandlers: ((...args: unknown[]) => void)[] = [];
  return {
    pid,
    unref() {},
    once(event, listener) {
      if (event === 'exit') exitHandlers.push(listener);
      return this;
    },
    emitExit(code, signal) {
      for (const h of exitHandlers.splice(0)) h(code, signal);
    },
  };
}

function fakeAgentFixture(t: test.TestContext) {
  const root = mkdtempSync(path.join(tmpdir(), 'local-daemon-worker-'));
  const dataDir = path.join(root, '.droid-office');
  mkdirSync(dataDir, { recursive: true });
  const log = path.join(root, 'launches.jsonl');
  const body = path.join(root, 'fake-droid.mjs');
  const script = path.join(root, 'fake-droid');
  writeFileSync(
    body,
    `import { appendFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(log)}, JSON.stringify({
  args: process.argv.slice(2),
  cwd: process.cwd(),
  workerId: process.env.DROID_OFFICE_WORKER_ID,
  hookUrl: process.env.DROID_OFFICE_HOOK_URL,
  hookToken: process.env.DROID_OFFICE_HOOK_TOKEN,
  factoryApiKey: process.env.FACTORY_API_KEY,
}) + '\\n');
setInterval(() => {}, 10_000);
`,
  );
  writeFileSync(script, `#!/bin/sh\nunset NODE_V8_COVERAGE\nexec '${process.execPath}' '${body}' "$@"\n`, { mode: 0o755 });
  chmodSync(script, 0o755);
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }));
  const launches = (): { args: string[]; cwd: string; workerId?: string; hookUrl?: string; hookToken?: string; factoryApiKey?: string }[] => {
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

test('buildOfficeMcpServers uses OFFICE_MCP_SESSION_NAME with matching endpoint URL and omits oauth', async (t) => {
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
  assert.equal(daemonServers[0].name, OFFICE_MCP_SESSION_NAME);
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

  const emptyHome = path.join(dataDir, 'empty-home');
  mkdirSync(emptyHome, { recursive: true });
  const makeDaemon = (apiKey: string) =>
    new LocalDaemon({
      dataDir,
      home: emptyHome,
      env: () => ({ PATH: '/usr/bin:/bin' }),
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
  assert.equal(initCall.mcpServers, undefined, '0-turn provisionSession skips throwaway MCP handshake because closeSession discards in-memory MCP before droid resume');

  const closeCall = clients[0].calls.find((c) => c.method === 'closeSession')?.args as Record<string, unknown>;
  assert.deepEqual(closeCall, { sessionId: 'sid-1', preserveEmptyDraft: true });

  // Second provision in a child worktree with denyTask: false omits disabledToolIds and reuses cached ancestor folder trust.
  const nestedWorktree = path.join(cwd, '.droid-office', 'worktrees', 'w-2');
  mkdirSync(nestedWorktree, { recursive: true });
  await daemon.provisionSession({
    cwd: nestedWorktree,
    denyTask: false,
    mcp: { hookUrl: 'http://127.0.0.1:4699', workerHookToken: 'secret-tok', workerId: 'w-2', enabled: false },
  });
  const secondInit = clients[0].calls.filter((c) => c.method === 'initializeSession')[1].args as Record<string, unknown>;
  assert.equal(secondInit.disabledToolIds, undefined);
  assert.equal(secondInit.mcpServers, undefined);
  assert.equal(clients[0].calls.filter((c) => c.method === 'checkFolderTrust').length, 1, 'ancestor folder trust skips child worktree checkFolderTrust RPCs');
  assert.equal(clients[0].calls.filter((c) => c.method === 'trustFolder').length, 1, 'folder trust is cached');

  // Direct initializeSession() (without immediate close) still passes mcpServers when enabled.
  await daemon.initializeSession({
    cwd: nestedWorktree,
    mcp: { hookUrl: 'http://127.0.0.1:4699', workerHookToken: 'secret-tok', workerId: 'w-direct', enabled: true },
  });
  const directInit = clients[0].calls.filter((c) => c.method === 'initializeSession')[2].args as Record<string, unknown>;
  assert.deepEqual(directInit.mcpServers, [
    {
      type: 'http',
      name: OFFICE_MCP_SESSION_NAME,
      url: 'http://127.0.0.1:4699/office/mcp',
      headers: [
        { name: 'Authorization', value: 'Bearer secret-tok' },
        { name: 'x-droid-office-worker-id', value: 'w-direct' },
        { name: 'x-droid-office-url', value: 'http://127.0.0.1:4699' },
      ],
    },
  ]);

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

  const calls: { opts: LocalInitializeSessionOptions }[] = [];
  let seq = 0;
  let holdPending: ((sid: string) => void) | undefined;
  let holdNext = false;
  let failNext: Error | undefined;

  const provisioner: SessionProvisioner = {
    async provisionSession(opts) {
      calls.push({ opts });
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
  assert.equal(calls[0].opts.mcp, undefined, '0-turn provisioning omits throwaway daemon MCP config');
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
  assert.ok(afterRoot[0].hookToken, 'resumed TUI receives its worker hook token');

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

test('LocalDaemon matches executable + --port before signaling persisted PIDs and forgets exited children', async (t) => {
  // Direct command-line identity checks for matchesDaemonCommand.
  assert.equal(matchesDaemonCommand('/usr/local/bin/droid daemon --port 49123 --host 127.0.0.1', '/usr/local/bin/droid', 49123), true);
  assert.equal(matchesDaemonCommand('/Applications/My App/droid daemon --port 49123 --host 127.0.0.1', '/Applications/My App/droid', 49123), true);
  assert.equal(matchesDaemonCommand('/usr/bin/python3 watch.py --droid daemon --port 49123', '/usr/local/bin/droid', 49123), false, 'unrelated process mentioning droid and daemon is rejected');
  assert.equal(matchesDaemonCommand('/usr/local/bin/droid daemon --port 37643 --host 127.0.0.1', '/usr/local/bin/droid', 49123), false, 'daemon on another port is rejected');
  assert.equal(matchesDaemonCommand('/usr/local/bin/droid resume sid-1 --port 49123', '/usr/local/bin/droid', 49123), false, 'non-daemon subcommand is rejected');
  assert.equal(matchesDaemonCommand('/usr/local/bin/droid-other daemon --port 49123', '/usr/local/bin/droid', 49123), false, 'prefix-spoofed executable is rejected');

  const dataDir = mkdtempSync(path.join(tmpdir(), 'local-daemon-stale-pid-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const emptyHome = path.join(dataDir, 'empty-home');
  mkdirSync(emptyHome, { recursive: true });
  const stateFile = path.join(dataDir, 'droid-daemon.json');

  const killed: number[] = [];
  const alivePids = new Set<number>([55555, 55556]);
  const fakePs = new Map<number, string>([
    [55555, '/usr/bin/python3 helper.py --droid daemon --port 49999'],
    [55556, '/usr/local/bin/droid daemon --port 37643 --host 127.0.0.1'],
  ]);
  const spawnedChildren: ReturnType<typeof fakeSpawnedProcess>[] = [];
  const clientDoubles: ReturnType<typeof fakeClientDouble>[] = [];
  let nextPid = 43000;

  const makeDaemon = () =>
    new LocalDaemon({
      dataDir,
      home: emptyHome,
      env: () => ({ PATH: '/usr/bin:/bin' }),
      agentCmd: '/usr/local/bin/droid',
      apiKey: () => 'fk-test-key',
      resolveDroidPath: (cmd) => cmd,
      pickPort: async () => 49333,
      isPidAlive: (pid) => alivePids.has(pid),
      verifyDaemonPid: (info) => matchesDaemonCommand(fakePs.get(info.pid) ?? '', info.droidPath, info.port),
      killPid: (pid) => {
        killed.push(pid);
        alivePids.delete(pid);
      },
      spawnDaemon: () => {
        const pid = ++nextPid;
        alivePids.add(pid);
        const child = fakeSpawnedProcess(pid);
        spawnedChildren.push(child);
        return child;
      },
      createClient: () => {
        const d = fakeClientDouble();
        clientDoubles.push(d);
        return d.client;
      },
    });

  // Case 1: stop() refuses to signal an unrelated process whose args contain both "droid" and "daemon".
  writeFileSync(stateFile, JSON.stringify({ pid: 55555, port: 49999, droidPath: '/usr/local/bin/droid', authFingerprint: 'stale', startedAt: Date.now() }));
  const first = makeDaemon();
  first.stop();
  assert.deepEqual(killed, [], 'unrelated process with droid/daemon in args must not be signaled on stop()');
  assert.equal(existsSync(stateFile), false, 'stale droid-daemon.json is cleaned up');

  // Case 2: reattach mismatch refuses to signal a daemon on a different port before spawning a fresh daemon.
  writeFileSync(stateFile, JSON.stringify({ pid: 55556, port: 49998, droidPath: '/usr/local/bin/droid', authFingerprint: 'mismatch', startedAt: Date.now() }));
  const second = makeDaemon();
  await second.ensureStarted();
  assert.deepEqual(killed, [], 'mismatched-port daemon must not be signaled when replacing daemon');
  assert.equal(alivePids.has(55556), true);

  // Stopping a live daemon this instance spawned DOES signal its tracked PID.
  second.stop();
  assert.deepEqual(killed, [43001], 'live PID spawned by this LocalDaemon is tracked and signaled on stop()');

  // Case 3: once a spawned child exits, its PID is removed from verifiedPids so a recycled PID is not signaled.
  const third = makeDaemon();
  await third.ensureStarted();
  const child = spawnedChildren.at(-1)!;
  const exitedPid = child.pid!;
  assert.equal(exitedPid, 43002);
  child.emitExit(0, null);
  clientDoubles.at(-1)!.drop();
  // Simulate the OS recycling exitedPid to an unrelated process.
  alivePids.add(exitedPid);
  fakePs.set(exitedPid, '/usr/bin/sleep 60');
  third.stop();
  assert.deepEqual(killed, [43001], 'exited child PID is cleared from verifiedPids and not signaled after recycling');
});

test('LocalDaemon aligns credential precedence with local CLI and hands off saved Office API key to resumed TUI', async (t) => {
  const f = fakeAgentFixture(t);
  const home = mkdtempSync(path.join(tmpdir(), 'local-daemon-precedence-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const factoryDir = path.join(home, '.factory');
  mkdirSync(factoryDir, { recursive: true });

  const prevAmbient = process.env.FACTORY_API_KEY;
  delete process.env.FACTORY_API_KEY;
  t.after(() => {
    if (prevAmbient === undefined) delete process.env.FACTORY_API_KEY;
    else process.env.FACTORY_API_KEY = prevAmbient;
  });

  // Write valid local WorkOS CLI credentials into isolated home.
  const workosKey = randomBytes(32);
  const workosJwt = fakeJwt(Math.floor(Date.now() / 1000) + 3600);
  writeFileSync(path.join(factoryDir, 'auth.v2.file'), encryptAuthV2({ access_token: workosJwt, active_organization_id: 'org_cli' }, workosKey));
  writeFileSync(path.join(factoryDir, 'auth.v2.key'), workosKey.toString('base64'));

  let ambientEnv: Record<string, string> = { PATH: process.env.PATH ?? '/usr/bin:/bin', FACTORY_DISABLE_KEYRING: '1', FACTORY_API_KEY: 'fk-ambient-env' };
  let savedOfficeKey: string | undefined = 'fk-office-saved';
  const spawnedEnvs: Record<string, string>[] = [];
  const alivePids = new Set<number>();
  let pidSeq = 44000;

  const makeDaemon = (daemonHome: string) =>
    new LocalDaemon({
      dataDir: path.join(daemonHome, 'daemon-data'),
      home: daemonHome,
      platform: 'darwin',
      agentCmd: '/usr/local/bin/droid',
      apiKey: () => savedOfficeKey,
      env: () => ambientEnv,
      resolveDroidPath: (cmd) => cmd,
      pickPort: async () => 49444,
      isPidAlive: (pid) => alivePids.has(pid),
      killPid: (pid) => alivePids.delete(pid),
      spawnDaemon: (_droidPath, _args, env) => {
        spawnedEnvs.push({ ...env });
        const pid = ++pidSeq;
        alivePids.add(pid);
        return fakeSpawnedProcess(pid);
      },
      createClient: () => fakeClientDouble().client,
    });

  // 1. Ambient FACTORY_API_KEY wins over both local WorkOS and saved Office key, and omits handoff env.
  const envDaemon = makeDaemon(home);
  t.after(() => envDaemon.stop());
  const envAuth = await envDaemon.resolveAuth();
  assert.equal(envAuth.kind, 'api-key');
  if (envAuth.kind === 'api-key') {
    assert.equal(envAuth.apiKey, 'fk-ambient-env');
    assert.equal(envAuth.source, 'env');
  }
  const envProv = await envDaemon.provisionSession({ cwd: f.root });
  assert.equal(envProv.env, undefined, 'ambient FACTORY_API_KEY is already in child env');

  // 2. Without ambient FACTORY_API_KEY, valid local WorkOS wins over saved Office key so daemon and TUI stay aligned.
  ambientEnv = { PATH: process.env.PATH ?? '/usr/bin:/bin', FACTORY_DISABLE_KEYRING: '1' };
  const workosDaemon = makeDaemon(home);
  t.after(() => workosDaemon.stop());
  const workosAuth = await workosDaemon.resolveAuth();
  assert.equal(workosAuth.kind, 'workos');
  assert.equal(workosAuth.token, workosJwt);

  const workers = new WorkerManager(f.root, f.dataDir, f.script, [], { url: 'http://127.0.0.1:4780', token: '' }, { update() {}, remove() {}, data() {}, screen() {}, toast() {} }, undefined, undefined, undefined, true);
  t.after(() => workers.shutdown());
  workers.sessionProvisioner = workosDaemon;

  const workosWorker = workers.spawn('desk-1', 'owner', 'WorkOS hire');
  assert.notEqual(typeof workosWorker, 'string');
  const afterWorkos = await waitFor(f.launches, (l) => l.length === 1);
  assert.equal(spawnedEnvs.at(-1)?.FACTORY_API_KEY, undefined, 'WorkOS daemon strips FACTORY_API_KEY');
  assert.equal(afterWorkos[0].factoryApiKey, undefined, 'WorkOS-provisioned TUI launches without saved Office key');

  // 3. With isolated empty home (no ambient env, no WorkOS), saved Office key is used for BOTH daemon and resumed TUI.
  const emptyHome = mkdtempSync(path.join(tmpdir(), 'local-daemon-office-only-'));
  t.after(() => rmSync(emptyHome, { recursive: true, force: true }));
  const officeDaemon = makeDaemon(emptyHome);
  t.after(() => officeDaemon.stop());
  const officeAuth = await officeDaemon.resolveAuth();
  assert.equal(officeAuth.kind, 'api-key');
  if (officeAuth.kind === 'api-key') {
    assert.equal(officeAuth.apiKey, 'fk-office-saved');
    assert.equal(officeAuth.source, 'office');
  }
  workers.sessionProvisioner = officeDaemon;

  const officeWorker = workers.spawn('desk-2', 'owner', 'Office-key-only hire');
  assert.notEqual(typeof officeWorker, 'string');
  const afterOffice = await waitFor(f.launches, (l) => l.length === 2);
  assert.equal(spawnedEnvs.at(-1)?.FACTORY_API_KEY, 'fk-office-saved', 'saved-key fallback daemon receives FACTORY_API_KEY');
  assert.equal(afterOffice[1].args[0], 'resume');
  assert.equal(afterOffice[1].factoryApiKey, 'fk-office-saved', 'resumed TUI receives FACTORY_API_KEY from provisioned handoff env');

  savedOfficeKey = undefined;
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

test('LocalDaemon demuxes notifications and interactive prompts per session, enforces skipPermissionsUnsafe on loadSession, and supports daemon-first WorkerManager launch', async (t) => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'local-daemon-mux-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const emptyHome = path.join(dataDir, 'empty-home');
  const cwd = path.join(dataDir, 'project');
  mkdirSync(emptyHome, { recursive: true });
  mkdirSync(cwd, { recursive: true });

  const transportHandlers: ((msg: unknown) => void)[] = [];
  const rpcCalls: { method: string; args: unknown }[] = [];
  const alivePids = new Set<number>();
  let pidSeq = 45000;
  let sidSeq = 0;

  const daemon = new LocalDaemon({
    dataDir,
    home: emptyHome,
    env: () => ({ PATH: '/usr/bin:/bin' }),
    agentCmd: '/usr/local/bin/droid',
    apiKey: () => 'fk-mux-key',
    resolveDroidPath: (cmd) => cmd,
    pickPort: async () => 49555,
    isPidAlive: (pid) => alivePids.has(pid),
    killPid: (pid) => alivePids.delete(pid),
    spawnDaemon: () => {
      const pid = ++pidSeq;
      alivePids.add(pid);
      return fakeSpawnedProcess(pid);
    },
    createClient: () => {
      let connected = false;
      const client: LocalDaemonSdkClient = {
        async connect() {
          connected = true;
        },
        disconnect() {
          connected = false;
        },
        destroy() {
          connected = false;
        },
        isConnected: () => connected,
        async authenticate() {
          return { success: true } as Awaited<ReturnType<LocalDaemonSdkClient['authenticate']>>;
        },
        async checkFolderTrust(p) {
          return { isTrusted: true, trustRootPath: p.path } as Awaited<ReturnType<LocalDaemonSdkClient['checkFolderTrust']>>;
        },
        async trustFolder(p) {
          return { success: true, trustRootPath: p.path } as Awaited<ReturnType<LocalDaemonSdkClient['trustFolder']>>;
        },
        async initializeSession(params) {
          rpcCalls.push({ method: 'initializeSession', args: params });
          const sessionId = params.sessionId ?? `mux-sid-${++sidSeq}`;
          return {
            sessionId,
            settings: { modelId: params.modelId, reasoningEffort: params.reasoningEffort, interactionMode: 'auto' },
            session: { id: sessionId, cwd: params.cwd },
          } as unknown as Awaited<ReturnType<LocalDaemonSdkClient['initializeSession']>>;
        },
        async loadSession(params) {
          rpcCalls.push({ method: 'loadSession', args: params });
          return {
            settings: { modelId: 'claude-haiku-5-5', reasoningEffort: 'medium', interactionMode: 'auto' },
            session: { id: params.sessionId, cwd: params.cwd },
          } as unknown as Awaited<ReturnType<NonNullable<LocalDaemonSdkClient['loadSession']>>>;
        },
        async addUserMessage(params) {
          rpcCalls.push({ method: 'addUserMessage', args: params });
          return {} as Awaited<ReturnType<NonNullable<LocalDaemonSdkClient['addUserMessage']>>>;
        },
        async listMcpServers() {
          return { servers: [] } as unknown as Awaited<ReturnType<NonNullable<LocalDaemonSdkClient['listMcpServers']>>>;
        },
        async closeSession(params) {
          rpcCalls.push({ method: 'closeSession', args: params });
          return { success: true } as unknown as Awaited<ReturnType<LocalDaemonSdkClient['closeSession']>>;
        },
        onTransportMessage(handler) {
          transportHandlers.push(handler);
          return () => {
            const i = transportHandlers.indexOf(handler);
            if (i >= 0) transportHandlers.splice(i, 1);
          };
        },
        onConnectionClose: () => () => {},
        onConnectionError: () => () => {},
      };
      return client;
    },
  });
  t.after(() => daemon.stop());

  // 1. Verify loadSession enforces skipPermissionsUnsafe: true
  await daemon.loadSession({ sessionId: 'existing-1', cwd });
  const loadArgs = rpcCalls.find((c) => c.method === 'loadSession')?.args as Record<string, unknown>;
  assert.equal(loadArgs.skipPermissionsUnsafe, true);
  assert.equal(loadArgs.disableInactivityTimeout, true);

  // 2. Verify session listener multiplexing
  const seenA: string[] = [];
  const seenB: string[] = [];
  daemon.registerSession('sess-A', {
    onNotification: (n) => seenA.push(`notif:${String(n.type)}`),
    onAskUser: (reqId) => seenA.push(`ask:${reqId}`),
    onRequestPermission: () => {},
    onPickOptions: () => {},
    onSessionClosed: () => {},
    onDisconnect: () => {},
    onReconnected: () => {},
  });
  daemon.registerSession('sess-B', {
    onNotification: (n) => seenB.push(`notif:${String(n.type)}`),
    onAskUser: (reqId) => seenB.push(`ask:${reqId}`),
    onRequestPermission: () => {},
    onPickOptions: () => {},
    onSessionClosed: () => {},
    onDisconnect: () => {},
    onReconnected: () => {},
  });
  for (const h of transportHandlers) {
    h({ method: DaemonDroidEvent.SESSION_NOTIFICATION, params: { sessionId: 'sess-A', notification: { type: 'assistant_text_delta', textDelta: 'hi' } } });
    h({ id: 'req-b-1', method: DaemonDroidEvent.ASK_USER, params: { sessionId: 'sess-B', questions: [] } });
  }
  assert.deepEqual(seenA, ['notif:assistant_text_delta']);
  assert.deepEqual(seenB, ['ask:req-b-1']);
  daemon.unregisterSession('sess-A');
  daemon.unregisterSession('sess-B');

  // 3. Verify daemon-first WorkerManager launch, Office MCP auth, and daemonThreadLive
  const wmData = path.join(dataDir, 'wm-data');
  mkdirSync(wmData, { recursive: true });
  const workers = new WorkerManager(cwd, wmData, '/usr/local/bin/droid', [], { url: 'http://127.0.0.1:4790', token: '' }, { update() {}, remove() {}, data() {}, screen() {}, toast() {} }, undefined, undefined, undefined, true);
  t.after(() => workers.shutdown());
  workers.localDaemon = daemon;

  const w = workers.spawn('desk-1', 'owner', 'Hello daemon', false, 'agent', 'claude-haiku-5-5', 'medium');
  assert.notEqual(typeof w, 'string');
  if (typeof w === 'string') return;
  await waitFor(
    () => workers.daemonSession(w.id),
    (ds) => !!ds,
  );
  assert.equal(workers.get(w.id)?.runtime, 'daemon');
  assert.equal(workers.running(w.id), true);
  assert.equal(workers.daemonThreadLive(w.id)?.runtime, 'daemon');
  const initArgs = rpcCalls.find((c) => c.method === 'initializeSession')?.args as Record<string, unknown>;
  assert.equal(initArgs.skipPermissionsUnsafe, true);
  const mcpArr = initArgs.mcpServers as { name: string; headers: { name: string; value: string }[] }[];
  assert.equal(mcpArr[0].name, OFFICE_MCP_SESSION_NAME);
  const token = mcpArr[0].headers.find((h) => h.name === 'Authorization')?.value.replace(/^Bearer /, '') ?? '';
  assert.equal(workers.authenticate(w.id, token)?.id, w.id, 'daemon worker authenticates to Office MCP with injected hook token');
});

test('LocalDaemon loadSession hydrates top-level state, dispatches session_process_exited notifications, enforces S11/S12/S13/S15 on WorkerManager', async (t) => {
  const f = fakeAgentFixture(t);
  const git = (args: string[]) => execFileSync('git', args, { cwd: f.root, encoding: 'utf8', stdio: 'pipe' });
  git(['init', '-b', 'main']);
  git(['config', 'user.email', 'test@example.com']);
  git(['config', 'user.name', 'Test User']);
  writeFileSync(path.join(f.root, '.droid-office.json'), JSON.stringify({ worktree: { setup: 'test -f "$DROID_OFFICE_WORKTREE_PATH/allow-setup.ok" || exit 7' } }));
  git(['add', '.droid-office.json']);
  git(['commit', '-m', 'init']);

  const dataDir = mkdtempSync(path.join(tmpdir(), 'local-daemon-sol-fixes-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const emptyHome = path.join(dataDir, 'empty-home');
  mkdirSync(emptyHome, { recursive: true });

  const transportHandlers: ((msg: unknown) => void)[] = [];
  const rpcCalls: { method: string; args: unknown }[] = [];
  let failAddUserMessage = false;
  const alivePids = new Set<number>();
  let pidSeq = 46000;
  let sidSeq = 0;

  const daemon = new LocalDaemon({
    dataDir,
    home: emptyHome,
    env: () => ({ PATH: process.env.PATH ?? '/usr/bin:/bin' }),
    agentCmd: '/usr/local/bin/droid',
    apiKey: () => 'fk-sol-key',
    resolveDroidPath: (cmd) => cmd,
    pickPort: async () => 49666,
    isPidAlive: (pid) => alivePids.has(pid),
    killPid: (pid) => alivePids.delete(pid),
    spawnDaemon: () => {
      const pid = ++pidSeq;
      alivePids.add(pid);
      return fakeSpawnedProcess(pid);
    },
    createClient: () => {
      let connected = false;
      const client: LocalDaemonSdkClient = {
        async connect() {
          connected = true;
        },
        disconnect() {
          connected = false;
        },
        destroy() {
          connected = false;
        },
        isConnected: () => connected,
        async authenticate() {
          return { success: true } as Awaited<ReturnType<LocalDaemonSdkClient['authenticate']>>;
        },
        async checkFolderTrust(p) {
          return { isTrusted: true, trustRootPath: p.path } as Awaited<ReturnType<LocalDaemonSdkClient['checkFolderTrust']>>;
        },
        async trustFolder(p) {
          return { success: true, trustRootPath: p.path } as Awaited<ReturnType<LocalDaemonSdkClient['trustFolder']>>;
        },
        async initializeSession(params) {
          rpcCalls.push({ method: 'initializeSession', args: params });
          const sessionId = params.sessionId ?? `sol-sid-${++sidSeq}`;
          return {
            sessionId,
            settings: { modelId: params.modelId, interactionMode: 'auto' },
            session: { id: sessionId, cwd: params.cwd },
          } as unknown as Awaited<ReturnType<LocalDaemonSdkClient['initializeSession']>>;
        },
        async loadSession(params) {
          rpcCalls.push({ method: 'loadSession', args: params });
          return {
            settings: { modelId: 'claude-haiku-5-5' },
            session: { id: params.sessionId, cwd: params.cwd, messages: [{ id: 'm1', role: 'user', content: 'hi' }] },
            workingState: 'thinking',
            pendingAskUserRequests: [{ requestId: 'ask-1', toolCallId: 'tc-1', questions: [] }],
            queuedMessagesSnapshot: [{ requestId: 'q-1', text: 'later', queuePlacement: 'end_of_loop', imageCount: 0, fileCount: 0 }],
            backgroundProcesses: { capturedAtMs: 1234, processes: [{ id: 'p-1', pid: 42, command: 'vite', startedAtMs: 1200 }] },
          } as unknown as Awaited<ReturnType<NonNullable<LocalDaemonSdkClient['loadSession']>>>;
        },
        async addUserMessage(params) {
          rpcCalls.push({ method: 'addUserMessage', args: params });
          if (failAddUserMessage) throw new Error('daemon rejected prompt');
          return {} as Awaited<ReturnType<NonNullable<LocalDaemonSdkClient['addUserMessage']>>>;
        },
        async listMcpServers() {
          return { servers: [] } as unknown as Awaited<ReturnType<NonNullable<LocalDaemonSdkClient['listMcpServers']>>>;
        },
        async closeSession(params) {
          rpcCalls.push({ method: 'closeSession', args: params });
          return { success: true } as Awaited<ReturnType<LocalDaemonSdkClient['closeSession']>>;
        },
        onTransportMessage(handler) {
          transportHandlers.push(handler);
          return () => {
            const i = transportHandlers.indexOf(handler);
            if (i >= 0) transportHandlers.splice(i, 1);
          };
        },
        onConnectionClose: () => () => {},
        onConnectionError: () => () => {},
      };
      return client;
    },
  });
  t.after(() => daemon.stop());

  // 1. S9: loadSession preserves top-level runtime state and session.messages
  const loaded = await daemon.loadSession({ sessionId: 'hydrate-1', cwd: f.root });
  assert.equal(loaded.workingState, 'thinking');
  assert.equal(loaded.messages?.length, 1);
  assert.equal(loaded.pendingAskUserRequests?.length, 1);
  assert.equal(loaded.queuedMessagesSnapshot?.length, 1);
  assert.equal(loaded.backgroundProcesses?.processes?.length, 1);

  // 2. S10: session_process_exited inside daemon.session_notification triggers onSessionClosed
  const closedReasons: string[] = [];
  daemon.registerSession('sess-close', {
    onSessionClosed: (reason) => closedReasons.push(reason),
  });
  for (const h of transportHandlers) {
    h({
      method: DaemonDroidEvent.SESSION_NOTIFICATION,
      params: { sessionId: 'sess-close', notification: { type: 'session_process_exited' } },
    });
  }
  assert.deepEqual(closedReasons, ['session_process_exited']);
  daemon.unregisterSession('sess-close');

  // 3. S11 + S12 + S13 + S15 on daemon-first WorkerManager
  const wmData = path.join(dataDir, 'wm-sol');
  mkdirSync(wmData, { recursive: true });
  const workers = new WorkerManager(f.root, wmData, '/usr/local/bin/droid', [], { url: 'http://127.0.0.1:4791', token: '' }, { update() {}, remove() {}, data() {}, screen() {}, toast() {} });
  t.after(() => workers.shutdown());
  workers.localDaemon = daemon;

  // Stage a valid PNG before spawn (S13)
  const tinyPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  const imgId = workers.stageImage('shot.png', tinyPng);
  assert.ok(imgId);

  // Spawn with worktree -> setup fails (allow-setup.ok missing) -> S11 halts launch without calling initializeSession
  const w = workers.spawn('desk-1', 'owner', 'Check this shot', true, 'agent', 'claude-haiku-5-5', 'medium', [], undefined, [imgId]);
  assert.notEqual(typeof w, 'string');
  if (typeof w === 'string') return;
  // Simulate ws-workers unstaging immediately after spawn returns
  workers.unstage([imgId]);

  await waitFor(
    () => workers.get(w.id)?.status,
    (status) => status === 'exited',
  );
  assert.equal(rpcCalls.filter((c) => c.method === 'initializeSession').length, 0, 'failed setup must not launch daemon session');
  assert.equal(workers.daemonSession(w.id), undefined);

  // Fix setup condition and retry via daemonRetrySetup -> resumes saved launch + image blocks!
  const wtDir = path.join(f.root, w.worktree!.path);
  writeFileSync(path.join(wtDir, 'allow-setup.ok'), 'ok');
  const retryRes = await workers.daemonRetrySetup(w.id);
  assert.equal(retryRes.ok, true);
  await waitFor(
    () => workers.daemonSession(w.id),
    (ds) => !!ds,
  );
  await waitFor(
    () => rpcCalls.filter((c) => c.method === 'addUserMessage').length,
    (n) => n >= 1,
  );
  const firstPrompt = rpcCalls.find((c) => c.method === 'addUserMessage')?.args as { text: string; content?: { type: string; source?: { mediaType?: string } }[] };
  assert.match(firstPrompt.text, /^Check this shot\n\nImage 1: .*shot\.png$/);
  assert.equal(firstPrompt.content, undefined);

  // S15: terminal write() refuses keystrokes (including Escape) on daemon workers
  assert.equal(workers.write(w.id, '\x1b'), false);

  // S12: promptAsync awaits addUserMessage rejection and returns error string
  failAddUserMessage = true;
  const err = await workers.promptAsync(w.id, 'Follow up that fails');
  assert.match(err ?? '', /daemon rejected prompt/);
  failAddUserMessage = false;

  // S13: normal promptAsync with staged image passes adopted file path (never inline base64)
  const imgId2 = workers.stageImage('shot2.png', tinyPng)!;
  const okErr = await workers.promptAsync(w.id, 'Second shot', [imgId2]);
  assert.equal(okErr, undefined);
  const lastMsg = rpcCalls.filter((c) => c.method === 'addUserMessage').at(-1)?.args as { text: string; content?: { type: string }[] };
  assert.match(lastMsg.text, /^Second shot\n\nImage 1: .*shot2\.png$/);
  assert.equal(lastMsg.content, undefined);

  // S10 end-to-end: session_process_exited clears worker.daemonSession so resume() succeeds
  const sid = workers.get(w.id)!.sessionId!;
  for (const h of transportHandlers) {
    h({
      method: DaemonDroidEvent.SESSION_NOTIFICATION,
      params: { sessionId: sid, notification: { type: 'session_process_exited' } },
    });
  }
  assert.equal(workers.daemonSession(w.id), undefined);
  assert.equal(workers.get(w.id)?.status, 'exited');
  const imgId3 = workers.stageImage('shot3.png', tinyPng)!;
  assert.equal(workers.resume(w.id, 'Resume with shot', [imgId3]), undefined);
  await waitFor(
    () => workers.daemonSession(w.id),
    (ds) => !!ds,
  );
});

test('WorkerManager fences resume during handoffLock and settingUp, and persists failed worktree setup across restart (S1, S11)', async (t) => {
  const f = fakeAgentFixture(t);
  const git = (args: string[]) => execFileSync('git', args, { cwd: f.root, encoding: 'utf8', stdio: 'pipe' });
  git(['init', '-b', 'main']);
  git(['config', 'user.email', 'test@example.com']);
  git(['config', 'user.name', 'Test User']);
  // Setup command fails until allow-setup.ok exists, and sleeps briefly when slow-setup.ok exists
  writeFileSync(path.join(f.root, '.droid-office.json'), JSON.stringify({ worktree: { setup: 'if [ -f "$DROID_OFFICE_WORKTREE_PATH/slow-setup.ok" ]; then sleep 0.25; fi; test -f "$DROID_OFFICE_WORKTREE_PATH/allow-setup.ok" || exit 7' } }));
  git(['add', '.droid-office.json']);
  git(['commit', '-m', 'init']);

  const rpcCalls: { method: string; args: unknown }[] = [];
  let loadSessionHold: Promise<void> | undefined;
  let releaseLoadSession: (() => void) | undefined;
  let loadSessionEntered: (() => void) | undefined;

  const dataDir = path.join(f.dataDir, 'daemon-s1-s11');
  const emptyHome = path.join(f.dataDir, 'home-s1-s11');
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(emptyHome, { recursive: true });
  const alivePids = new Set<number>();
  let pidSeq = 47000;
  const daemon = new LocalDaemon({
    dataDir,
    home: emptyHome,
    env: () => ({ PATH: process.env.PATH ?? '/usr/bin:/bin' }),
    agentCmd: '/usr/local/bin/droid',
    apiKey: () => 'fk-test',
    resolveDroidPath: (cmd) => cmd,
    pickPort: async () => 49667,
    isPidAlive: (pid) => alivePids.has(pid),
    killPid: (pid) => alivePids.delete(pid),
    spawnDaemon: () => {
      const pid = ++pidSeq;
      alivePids.add(pid);
      return fakeSpawnedProcess(pid);
    },
    createClient: () => {
      let connected = false;
      const client: LocalDaemonSdkClient = {
        async connect() {
          connected = true;
        },
        disconnect() {
          connected = false;
        },
        destroy() {
          connected = false;
        },
        isConnected: () => connected,
        async authenticate() {
          return { success: true } as Awaited<ReturnType<LocalDaemonSdkClient['authenticate']>>;
        },
        async checkFolderTrust(p) {
          return { isTrusted: true, trustRootPath: p.path } as Awaited<ReturnType<LocalDaemonSdkClient['checkFolderTrust']>>;
        },
        async trustFolder(p) {
          return { success: true, trustRootPath: p.path } as Awaited<ReturnType<LocalDaemonSdkClient['trustFolder']>>;
        },
        async initializeSession(params) {
          rpcCalls.push({ method: 'initializeSession', args: params });
          return {
            sessionId: 'sess-s11-persisted',
            settings: { modelId: params.modelId, interactionMode: 'auto' },
            session: { id: 'sess-s11-persisted', cwd: params.cwd },
          } as unknown as Awaited<ReturnType<LocalDaemonSdkClient['initializeSession']>>;
        },
        async loadSession(params) {
          rpcCalls.push({ method: 'loadSession', args: params });
          loadSessionEntered?.();
          if (loadSessionHold) await loadSessionHold;
          return {
            settings: { modelId: 'claude-haiku-5-5' },
            session: { id: params.sessionId, cwd: params.cwd },
            workingState: 'idle',
          } as unknown as Awaited<ReturnType<NonNullable<LocalDaemonSdkClient['loadSession']>>>;
        },
        async listOpenedSessions() {
          return { sessions: [] } as unknown as Awaited<ReturnType<NonNullable<LocalDaemonSdkClient['listOpenedSessions']>>>;
        },
        async addUserMessage(params) {
          rpcCalls.push({ method: 'addUserMessage', args: params });
          return {} as Awaited<ReturnType<NonNullable<LocalDaemonSdkClient['addUserMessage']>>>;
        },
        async listMcpServers() {
          return { servers: [] } as unknown as Awaited<ReturnType<NonNullable<LocalDaemonSdkClient['listMcpServers']>>>;
        },
        async getContextBreakdown() {
          return { modelId: 'claude-haiku-5-5', totalTokens: 0, contextWindow: 200_000, freeTokens: 200_000, categories: [] } as unknown as Awaited<ReturnType<NonNullable<LocalDaemonSdkClient['getContextBreakdown']>>>;
        },
        async closeSession() {
          return { success: true } as Awaited<ReturnType<LocalDaemonSdkClient['closeSession']>>;
        },
        onTransportMessage: () => () => {},
        onConnectionClose: () => () => {},
        onConnectionError: () => () => {},
      };
      return client;
    },
  });
  t.after(() => daemon.stop());

  // Part 1 (S11): Spawn daemon worker whose worktree setup fails -> persist -> restart office -> wakeAll MUST NOT bypass setup
  const wmData = path.join(dataDir, 'wm-state');
  mkdirSync(wmData, { recursive: true });
  const workers1 = new WorkerManager(f.root, wmData, '/usr/local/bin/droid', [], { url: 'http://127.0.0.1:4792', token: '' }, { update() {}, remove() {}, data() {}, screen() {}, toast() {} });
  workers1.localDaemon = daemon;

  const tinyPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  const imgId = workers1.stageImage('persisted.png', tinyPng)!;
  const w = workers1.spawn('desk-1', 'owner', 'Persisted first prompt', true, 'agent', 'claude-haiku-5-5', 'medium', [], undefined, [imgId]);
  assert.notEqual(typeof w, 'string');
  if (typeof w === 'string') return;
  workers1.unstage([imgId]);

  await waitFor(
    () => workers1.get(w.id)?.status,
    (s) => s === 'exited',
  );
  assert.equal(rpcCalls.filter((c) => c.method === 'initializeSession').length, 0);

  // While daemonRetrySetup is actively running (settingUp === true), resume() MUST be refused
  const wtDir = path.join(f.root, w.worktree!.path);
  writeFileSync(path.join(wtDir, 'slow-setup.ok'), '1');
  const retryFailPromise = workers1.daemonRetrySetup(w.id);
  await waitFor(
    () => workers1.get(w.id)?.activity,
    (a) => a === 'Retrying worktree setup…',
  );
  const resumeDuringSetup = workers1.resume(w.id);
  assert.match(resumeDuringSetup ?? '', /already setting up/i);
  const retryFailRes = await retryFailPromise;
  assert.equal(retryFailRes.ok, false);
  rmSync(path.join(wtDir, 'slow-setup.ok'), { force: true });

  // Shut down workers1 and start a brand-new WorkerManager (simulating office restart)
  workers1.shutdown(true);

  const workers2 = new WorkerManager(f.root, wmData, '/usr/local/bin/droid', [], { url: 'http://127.0.0.1:4792', token: '' }, { update() {}, remove() {}, data() {}, screen() {}, toast() {} });
  t.after(() => workers2.shutdown());
  workers2.localDaemon = daemon;
  await workers2.start();

  // wakeAll() must NOT bypass failed worktree setup
  assert.equal(rpcCalls.filter((c) => c.method === 'initializeSession').length, 0, 'wakeAll must not launch daemon while setupFailed is persisted');
  assert.equal(workers2.get(w.id)?.status, 'exited');
  assert.ok(workers2.daemonThreadLive(w.id)?.setup?.error, 'Retry Setup state remains visible after restart');

  // Now fix setup condition and call daemonRetrySetup on restarted WorkerManager -> launches daemon with persisted prompt + image!
  writeFileSync(path.join(wtDir, 'allow-setup.ok'), 'ok');
  const retryOk = await workers2.daemonRetrySetup(w.id);
  assert.equal(retryOk.ok, true);
  await waitFor(
    () => rpcCalls.filter((c) => c.method === 'addUserMessage').length,
    (n) => n >= 1,
  );
  const delivered = rpcCalls.find((c) => c.method === 'addUserMessage')?.args as { text: string; content?: { type: string }[] };
  assert.match(delivered.text, /^Persisted first prompt\n\nImage 1: .*persisted\.png$/);
  assert.equal(delivered.content, undefined, 'persisted launch image is passed by file path, not inline base64');

  // Part 2 (S1): While pty -> daemon handoff has exited PTY and is awaiting loadSession, resume() MUST be refused and not start a second load
  const internalMap = (workers2 as unknown as { workers: Map<string, { pty?: unknown; daemonSession?: unknown; info: { runtime?: string; sessionId?: string; status: string } }> }).workers;
  const internalW = internalMap.get(w.id)!;
  internalW.daemonSession = undefined;
  internalW.info.runtime = 'pty';
  internalW.info.status = 'idle';
  let exitCb: ((e: { exitCode: number }) => void) | undefined;
  internalW.pty = {
    pid: 999,
    write(data: string) {
      if (data.includes('/exit')) exitCb?.({ exitCode: 0 });
    },
    resize() {},
    kill() {
      exitCb?.({ exitCode: 0 });
    },
    onData() {},
    onExit(cb: (e: { exitCode: number }) => void) {
      exitCb = cb;
    },
  };

  const loadEnteredPromise = new Promise<void>((r) => (loadSessionEntered = r));
  loadSessionHold = new Promise<void>((r) => (releaseLoadSession = r));
  const loadCountBefore = rpcCalls.filter((c) => c.method === 'loadSession').length;

  const handoffPromise = workers2.handOff(w.id, 'daemon');
  await loadEnteredPromise;
  // At this exact moment: PTY has exited (w.pty === undefined), daemonSession not attached yet, handoffLock === true
  assert.equal(internalW.pty, undefined);
  assert.equal(internalW.daemonSession, undefined);

  const resumeDuringHandoff = workers2.resume(w.id);
  assert.match(resumeDuringHandoff ?? '', /switching runtimes/i);
  assert.equal(rpcCalls.filter((c) => c.method === 'loadSession').length, loadCountBefore + 1, 'resume must NOT start a second loadSession during handoff');

  releaseLoadSession!();
  loadSessionHold = undefined;
  const hoRes = await handoffPromise;
  assert.equal(hoRes.ok, true);
});

test('WorkerManager fences handOffToPty against halt() and fences daemonRetrySetup against halt()+resume() (S1, S11)', async (t) => {
  const f = fakeAgentFixture(t);
  const git = (args: string[]) => execFileSync('git', args, { cwd: f.root, encoding: 'utf8', stdio: 'pipe' });
  git(['init', '-b', 'main']);
  git(['config', 'user.email', 'test@example.com']);
  git(['config', 'user.name', 'Test User']);
  writeFileSync(path.join(f.root, '.droid-office.json'), JSON.stringify({ worktree: { setup: 'if [ -f "$DROID_OFFICE_WORKTREE_PATH/slow.ok" ]; then sleep 0.35; fi; test -f "$DROID_OFFICE_WORKTREE_PATH/allow.ok" || exit 7' } }));
  git(['add', '.droid-office.json']);
  git(['commit', '-m', 'init']);

  let closeSessionHold: Promise<void> | undefined;
  let releaseCloseSession: (() => void) | undefined;
  let closeSessionEntered: (() => void) | undefined;

  const dataDir = path.join(f.dataDir, 'daemon-r3');
  const emptyHome = path.join(f.dataDir, 'home-r3');
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(emptyHome, { recursive: true });
  const alivePids = new Set<number>();
  let pidSeq = 48000;

  const daemon = new LocalDaemon({
    dataDir,
    home: emptyHome,
    env: () => ({ PATH: process.env.PATH ?? '/usr/bin:/bin' }),
    agentCmd: '/usr/local/bin/droid',
    apiKey: () => 'fk-test',
    resolveDroidPath: (cmd) => cmd,
    pickPort: async () => 49668,
    isPidAlive: (pid) => alivePids.has(pid),
    killPid: (pid) => alivePids.delete(pid),
    spawnDaemon: () => {
      const pid = ++pidSeq;
      alivePids.add(pid);
      return fakeSpawnedProcess(pid);
    },
    createClient: () => {
      let connected = false;
      const client: LocalDaemonSdkClient = {
        async connect() {
          connected = true;
        },
        disconnect() {
          connected = false;
        },
        destroy() {
          connected = false;
        },
        isConnected: () => connected,
        async authenticate() {
          return { success: true } as Awaited<ReturnType<LocalDaemonSdkClient['authenticate']>>;
        },
        async checkFolderTrust(p) {
          return { isTrusted: true, trustRootPath: p.path } as Awaited<ReturnType<LocalDaemonSdkClient['checkFolderTrust']>>;
        },
        async trustFolder(p) {
          return { success: true, trustRootPath: p.path } as Awaited<ReturnType<LocalDaemonSdkClient['trustFolder']>>;
        },
        async initializeSession(params) {
          return {
            sessionId: 'sess-r3',
            settings: { modelId: params.modelId, interactionMode: 'auto' },
            session: { id: 'sess-r3', cwd: params.cwd },
          } as unknown as Awaited<ReturnType<LocalDaemonSdkClient['initializeSession']>>;
        },
        async loadSession(params) {
          return {
            settings: { modelId: 'claude-haiku-5-5' },
            session: { id: params.sessionId, cwd: params.cwd },
            workingState: 'idle',
          } as unknown as Awaited<ReturnType<NonNullable<LocalDaemonSdkClient['loadSession']>>>;
        },
        async addUserMessage() {
          return {} as Awaited<ReturnType<NonNullable<LocalDaemonSdkClient['addUserMessage']>>>;
        },
        async interruptSession() {
          return {} as Awaited<ReturnType<NonNullable<LocalDaemonSdkClient['interruptSession']>>>;
        },
        async listMcpServers() {
          return { servers: [] } as unknown as Awaited<ReturnType<NonNullable<LocalDaemonSdkClient['listMcpServers']>>>;
        },
        async getContextBreakdown() {
          return { modelId: 'claude-haiku-5-5', totalTokens: 0, contextWindow: 200_000, freeTokens: 200_000, categories: [] } as unknown as Awaited<ReturnType<NonNullable<LocalDaemonSdkClient['getContextBreakdown']>>>;
        },
        async closeSession() {
          closeSessionEntered?.();
          if (closeSessionHold) await closeSessionHold;
          return { success: true } as Awaited<ReturnType<LocalDaemonSdkClient['closeSession']>>;
        },
        onTransportMessage: () => () => {},
        onConnectionClose: () => () => {},
        onConnectionError: () => () => {},
      };
      return client;
    },
  });
  t.after(() => daemon.stop());

  const wmData = path.join(dataDir, 'wm-r3');
  mkdirSync(wmData, { recursive: true });
  const workers = new WorkerManager(f.root, wmData, f.script, [], { url: 'http://127.0.0.1:4793', token: '' }, { update() {}, remove() {}, data() {}, screen() {}, toast() {} });
  t.after(() => workers.shutdown());
  workers.localDaemon = daemon;

  // Part 1 (S11): Spawn -> setup fails -> start slow daemonRetrySetup -> halt() + resume() -> old cancelled retry must NOT clobber new attempt's settingUp or setupFailed!
  const w = workers.spawn('desk-1', 'owner', 'Build it', true, 'agent', 'claude-haiku-5-5', 'medium');
  assert.notEqual(typeof w, 'string');
  if (typeof w === 'string') return;
  await waitFor(
    () => workers.get(w.id)?.status,
    (s) => s === 'exited',
  );

  const wtDir = path.join(f.root, w.worktree!.path);
  writeFileSync(path.join(wtDir, 'slow.ok'), '1');
  const oldRetryPromise = workers.daemonRetrySetup(w.id);
  await waitFor(
    () => workers.get(w.id)?.activity,
    (a) => a === 'Retrying worktree setup…',
  );

  // Halt the worker while oldRetryPromise is running, fix setup, then resume() to start a new attempt
  assert.equal(workers.halt(w.id), true);
  writeFileSync(path.join(wtDir, 'allow.ok'), '1');
  assert.equal(workers.resume(w.id), undefined);

  const oldRetryRes = await oldRetryPromise;
  assert.equal(oldRetryRes.ok, false);
  assert.match(oldRetryRes.error ?? '', /cancelled/i);

  // Wait for the resumed attempt to finish setup and attach daemon cleanly (proving oldRetry did not clobber it!)
  await waitFor(
    () => workers.daemonSession(w.id),
    (ds) => !!ds,
  );
  const internalW = (workers as unknown as { workers: Map<string, { setupFailed?: boolean; pty?: unknown }> }).workers.get(w.id)!;
  assert.notEqual(internalW.setupFailed, true, 'cancelled retry must NOT mark setupFailed on new attempt');

  // Part 2 (S1): Start daemon -> pty handoff; halt() while closeSession is awaiting -> must NOT spawn PTY and must keep worker exited
  const closeEnteredPromise = new Promise<void>((r) => (closeSessionEntered = r));
  closeSessionHold = new Promise<void>((r) => (releaseCloseSession = r));
  const launchesBefore = f.launches().length;

  const handoffPromise = workers.handOff(w.id, 'pty', { interrupt: true });
  await closeEnteredPromise;
  assert.equal(workers.halt(w.id), true, 'halt succeeds while handoff awaits closeSession');
  assert.equal(workers.get(w.id)?.status, 'exited');

  releaseCloseSession!();
  closeSessionHold = undefined;
  const hoRes = await handoffPromise;
  assert.equal(hoRes.ok, false);
  if (!hoRes.ok) assert.equal(hoRes.code, 'cancelled');
  assert.equal(workers.get(w.id)?.status, 'exited', 'cancelled handoff must not clobber exited status');
  assert.equal(internalW.pty, undefined, 'cancelled handoff must not spawn PTY');
  assert.equal(f.launches().length, launchesBefore, 'no PTY process launched after halt');
});
test('WorkerManager.start() reattaches open daemon sessions out of offline status on office restart', async (t) => {
  const f = fakeAgentFixture(t);
  const dataDir = path.join(f.dataDir, 'daemon-reattach');
  const emptyHome = path.join(f.dataDir, 'home-reattach');
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(emptyHome, { recursive: true });
  const alivePids = new Set<number>();
  let pidSeq = 49000;
  let seq = 0;
  const openedSessions = new Set<string>();
  const workingBySession = new Map<string, string>();
  const promptsDelivered: { sessionId: string; text: string }[] = [];

  const daemon = new LocalDaemon({
    dataDir,
    home: emptyHome,
    env: () => ({ PATH: process.env.PATH ?? '/usr/bin:/bin' }),
    agentCmd: '/usr/local/bin/droid',
    apiKey: () => 'fk-test',
    resolveDroidPath: (cmd) => cmd,
    pickPort: async () => 49669,
    isPidAlive: (pid) => alivePids.has(pid),
    killPid: (pid) => alivePids.delete(pid),
    spawnDaemon: () => {
      const pid = ++pidSeq;
      alivePids.add(pid);
      return fakeSpawnedProcess(pid);
    },
    createClient: () => {
      let connected = false;
      const client: LocalDaemonSdkClient = {
        async connect() {
          connected = true;
        },
        disconnect() {
          connected = false;
        },
        destroy() {
          connected = false;
        },
        isConnected: () => connected,
        async authenticate() {
          return { success: true } as Awaited<ReturnType<LocalDaemonSdkClient['authenticate']>>;
        },
        async checkFolderTrust(p) {
          return { isTrusted: true, trustRootPath: p.path } as Awaited<ReturnType<LocalDaemonSdkClient['checkFolderTrust']>>;
        },
        async trustFolder(p) {
          return { success: true, trustRootPath: p.path } as Awaited<ReturnType<LocalDaemonSdkClient['trustFolder']>>;
        },
        async initializeSession(params) {
          const sessionId = `sess-reattach-${++seq}`;
          openedSessions.add(sessionId);
          workingBySession.set(sessionId, 'idle');
          return {
            sessionId,
            settings: { modelId: params.modelId, interactionMode: 'auto' },
            session: { id: sessionId, cwd: params.cwd },
            workingState: 'idle',
          } as unknown as Awaited<ReturnType<LocalDaemonSdkClient['initializeSession']>>;
        },
        async loadSession(params) {
          return {
            settings: { modelId: 'claude-haiku-5-5' },
            session: { id: params.sessionId, cwd: params.cwd },
            workingState: workingBySession.get(params.sessionId) ?? 'idle',
          } as unknown as Awaited<ReturnType<NonNullable<LocalDaemonSdkClient['loadSession']>>>;
        },
        async listOpenedSessions() {
          return {
            sessions: [...openedSessions].map((sessionId) => ({ sessionId })),
          } as unknown as Awaited<ReturnType<NonNullable<LocalDaemonSdkClient['listOpenedSessions']>>>;
        },
        async addUserMessage(params) {
          promptsDelivered.push({ sessionId: params.sessionId, text: params.text });
          return {} as Awaited<ReturnType<NonNullable<LocalDaemonSdkClient['addUserMessage']>>>;
        },
        async listMcpServers() {
          return { servers: [] } as unknown as Awaited<ReturnType<NonNullable<LocalDaemonSdkClient['listMcpServers']>>>;
        },
        async getContextBreakdown() {
          return { modelId: 'claude-haiku-5-5', totalTokens: 0, contextWindow: 200_000, freeTokens: 200_000, categories: [] } as unknown as Awaited<ReturnType<NonNullable<LocalDaemonSdkClient['getContextBreakdown']>>>;
        },
        async closeSession(params) {
          openedSessions.delete(params.sessionId);
          return { success: true } as Awaited<ReturnType<LocalDaemonSdkClient['closeSession']>>;
        },
        onTransportMessage: () => () => {},
        onConnectionClose: () => () => {},
        onConnectionError: () => () => {},
      };
      return client;
    },
  });
  t.after(() => daemon.stop());

  const wmData = path.join(dataDir, 'wm-reattach');
  mkdirSync(wmData, { recursive: true });
  const workers1 = new WorkerManager(f.root, wmData, '/usr/local/bin/droid', [], { url: 'http://127.0.0.1:4794', token: '' }, { update() {}, remove() {}, data() {}, screen() {}, toast() {} });
  workers1.localDaemon = daemon;

  const idleWorker = workers1.spawn('desk-1', 'owner', undefined, false, 'agent', 'claude-haiku-5-5', 'low');
  const busyWorker = workers1.spawn('desk-2', 'owner', undefined, false, 'agent', 'claude-haiku-5-5', 'low');
  assert.notEqual(typeof idleWorker, 'string');
  assert.notEqual(typeof busyWorker, 'string');
  if (typeof idleWorker === 'string' || typeof busyWorker === 'string') return;

  await waitFor(
    () => Boolean(workers1.daemonSession(idleWorker.id) && workers1.daemonSession(busyWorker.id)),
    (ready) => ready,
  );
  const idleSid = workers1.get(idleWorker.id)?.sessionId;
  const busySid = workers1.get(busyWorker.id)?.sessionId;
  assert.ok(idleSid && busySid);

  // Simulate office restart keeping daemon sessions open; busyWorker is mid-turn when office comes back.
  workers1.shutdown(true);
  workingBySession.set(idleSid, 'idle');
  workingBySession.set(busySid, 'thinking');

  const updates: { id: string; status: string }[] = [];
  const workers2 = new WorkerManager(
    f.root,
    wmData,
    '/usr/local/bin/droid',
    [],
    { url: 'http://127.0.0.1:4794', token: '' },
    {
      update(w) {
        updates.push({ id: w.id, status: w.status });
      },
      remove() {},
      data() {},
      screen() {},
      toast() {},
    },
  );
  t.after(() => workers2.shutdown());
  workers2.localDaemon = daemon;
  await workers2.start();

  assert.ok(workers2.daemonSession(idleWorker.id), 'idle worker reattached to open daemon session');
  assert.equal(workers2.get(idleWorker.id)?.status, 'idle', 'reattached idle daemon worker must transition out of offline');
  assert.equal(updates.filter((u) => u.id === idleWorker.id).at(-1)?.status, 'idle', 'clients must receive idle status update after reattach');
  assert.equal(workers2.prompt(idleWorker.id, 'Follow-up after restart'), undefined, 'reattached idle worker accepts prompts immediately');
  await waitFor(
    () => promptsDelivered.some((p) => p.sessionId === idleSid && p.text === 'Follow-up after restart'),
    (ok) => ok,
  );

  assert.ok(workers2.daemonSession(busyWorker.id), 'busy worker reattached to open daemon session');
  assert.equal(workers2.get(busyWorker.id)?.status, 'working', 'reattached working daemon worker keeps working status');
});
