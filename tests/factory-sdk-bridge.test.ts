import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { FactoryCatalogue } from '../src/server/factory/sdk/catalogue.js';
import { createDroidModelCatalogue } from '../src/server/droid-models.js';
import { createDroidCommandCatalogue } from '../src/server/droid-commands.js';
import { FactoryBridge } from '../src/server/factory/sdk/bridge.js';
import { writeFakeNode } from './helpers/fake-node.js';

test('Factory SDK sidecar supports fragmented requests, CLI discovery and EOF teardown over private pipes', { timeout: 20_000, skip: process.platform === 'win32' }, async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sdk bridge '));
  const droid = path.join(dir, 'fake droid');
  writeFakeNode(
    droid,
    `
    require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
      const req=JSON.parse(line);
      if(req.method==='droid.list_skills') return;
      process.stdout.write(JSON.stringify({...req,type:'response', result:{method:req.method,params:req.params}})+'\\n');
    });
    setInterval(()=>{},1000);
  `,
  );
  const entry = fileURLToPath(new URL('../src/server/factory/sdk/sidecar.ts', import.meta.url));
  const child = spawn(process.execPath, ['--import', import.meta.resolve('tsx'), entry], { stdio: 'pipe', cwd: dir });
  t.after(() => {
    child.kill();
    rmSync(dir, { recursive: true, force: true });
  });
  const exit = once(child, 'close');
  let errors = '';
  child.stderr.on('data', (chunk) => (errors += chunk));
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const receive = async () => {
    const line = await lines.next();
    assert.equal(line.done, false, errors);
    return JSON.parse(line.value);
  };
  const send = (id: number, method: string, params: unknown) => {
    const frame = JSON.stringify({ id, method, params });
    child.stdin.write(frame.slice(0, 8));
    child.stdin.write(`${frame.slice(8)}\n`);
  };
  const apiKey = 'never-echo-this-key';
  send(1, 'open', { droid, dataDir: dir, apiKey });
  assert.deepEqual(await receive(), { id: 1, result: null });
  send(2, 'discover', { cwd: dir, lists: ['models', 'commands'] });
  assert.deepEqual(await receive(), {
    id: 2,
    result: [
      { method: 'droid.list_models', params: { includeDisabled: true } },
      { method: 'droid.list_commands', params: {} },
    ],
  });
  send(3, 'discover', { cwd: dir, lists: ['skills'] });
  send(4, 'discover', { cwd: dir, lists: [apiKey] });
  assert.deepEqual(await receive(), { id: 4, error: 'Factory SDK request failed' });
  child.stdin.end();
  const [code] = await exit;
  assert.equal(errors.includes(apiKey), false);
  assert.equal(code, 0, errors);
});

test('SDK session handle, cloud stream and isolated label lifetime stay within the bridge', async () => {
  const events: string[] = [];
  const cleanup: string[] = [];
  let signal: AbortSignal | undefined;
  const session = { sessionId: 'session', settings: {}, session: {}, env: { FACTORY_API_KEY: 'do not echo' } };
  const bridge = new FactoryBridge((event) => events.push(event), {
    local: () => ({
      initializeSession: async () => session,
      provisionSession: async (opts) => {
        assert.equal(opts.denyTask, true);
        return session;
      },
      ensureFolderTrusted: async () => {},
      closeSession: async (id) => {
        cleanup.push(id);
      },
      disconnect: () => cleanup.push('local'),
    }),
    cloud: (opts) => ({
      start() {
        opts.notification('cloud', { message: 'hi' });
      },
      stop() {
        cleanup.push('cloud');
      },
      async sync() {
        assert.deepEqual([...opts.sources()], [{ computerId: 'machine', sessionId: 'cloud' }]);
      },
      healthy: () => true,
      workingState: async () => undefined,
      answer: async () => 'sent',
      threadLive: () => undefined,
    }),
    label: () => ({
      generate: async (input, _settings, abort) => {
        signal = abort;
        return { name: 'task', summary: input.text };
      },
    }),
  });
  const cwd = process.cwd();
  await bridge.call('open', { droid: process.execPath, dataDir: cwd, apiKey: 'fake' });
  assert.deepEqual(await bridge.call('local.provision', { cwd, denyTask: true }), { sessionId: 'session', settings: {}, session: {} });
  await bridge.call('local.close', { sessionId: 'session' });
  assert.deepEqual(await bridge.call('cloud.sync', { sources: [{ computerId: 'machine', sessionId: 'cloud' }] }), ['cloud']);
  assert.deepEqual(events, ['notification']);
  await assert.rejects(bridge.call('cloud.answer', { sessionId: 'unsubscribed', requestId: 'r', answers: [] }));
  assert.equal(await bridge.call('cloud.answer', { sessionId: 'cloud', requestId: 'r', answers: [] }), 'sent');
  assert.deepEqual(await bridge.call('label', { text: 'visible', effort: 'low', model: 'model', system: 'summarize' }), { name: 'task', summary: 'visible' });
  bridge.disconnect();
  assert.equal(signal?.aborted, true);
  assert.deepEqual(cleanup, ['session', 'cloud', 'local']);
  await assert.rejects(bridge.call('local.initialize', { cwd }));
});

test('Mac catalogue discovers models and skills via the compiled SDK sidecar without exposing raw model settings', { timeout: 45_000, skip: process.platform === 'win32' }, async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'catalogue sdk '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const command = path.join(dir, 'fake droid');
  writeFakeNode(
    command,
    `
    if(process.argv.slice(2).join(' ')!=='exec --input-format stream-jsonrpc --output-format stream-jsonrpc')process.exit(2);
    const replies={
      'droid.list_models':{models:[{id:'visible',apiKey:'private'},{id:'disabled',disabled:true,credentials:'never'}]},
      'droid.list_commands':{commands:[{name:'project',secret:'private'}]},
      'droid.list_skills':{skills:[{name:'review'},{name:'hidden',userInvocable:false}]}
    };
    require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
      const req=JSON.parse(line);
      if(!replies[req.method])process.exit(3);
      if(req.method==='droid.list_models'&&!req.params.includeDisabled)process.exit(4);
      process.stdout.write(JSON.stringify({...req,type:'response',result:replies[req.method]})+'\\n');
    });
  `,
  );
  const entry = fileURLToPath(new URL('../dist/server/server/factory/sdk/sidecar.js', import.meta.url));
  const bridge = new FactoryCatalogue(dir, entry);
  const models = createDroidModelCatalogue({ bridge, command, cwd: dir, settingsPath: path.join(dir, 'settings.json') });
  const commands = createDroidCommandCatalogue({ bridge, command });
  const [list, menu] = await Promise.all([models.get(), commands.get(dir)]);
  assert.deepEqual(list, { models: [{ id: 'visible', displayName: 'visible' }], disabledModels: [{ id: 'disabled', displayName: 'disabled', disabled: true }] });
  assert.deepEqual(menu, [
    { name: 'project', description: '', source: 'command' },
    { name: 'review', description: '', source: 'skill' },
  ]);
});
