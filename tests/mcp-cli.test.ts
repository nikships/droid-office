import './helpers/neutral-shell.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { text } from 'node:stream/consumers';
import { officeFunction } from '../src/server/mcp-guide.js';
import { REMOTE_MCP_FILE, RemoteMcp } from '../src/server/remote-mcp-http.js';
import { RemoteOffice } from '../src/server/remote-office.js';
import { RemoteWorkers } from '../src/server/remote-workers.js';
import { TailscaleCli } from '../src/server/tailscale.js';
import { SUBAGENT_DEFAULTS } from '../src/shared/protocol.js';

type Cleanup = { after(fn: () => void | Promise<void>): void };

async function office(t: Cleanup, prefix = 'mcp-cli-') {
  const home = mkdtempSync(path.join(os.tmpdir(), prefix));
  const dataDir = path.join(home, '.droid-office');
  mkdirSync(dataDir);
  const store = new RemoteWorkers(dataDir);
  const settings = { ...SUBAGENT_DEFAULTS };
  const noTailscale = new TailscaleCli(async () => ({ ok: false, stdout: '', stderr: 'not running' }), ['tailscale']);
  const mcp = new RemoteMcp({ dataDir, office: new RemoteOffice(store, () => []), mcp: { settings: () => settings, floor: () => undefined }, cli: noTailscale, backendPort: 0, log() {} });
  t.after(async () => {
    await mcp.stop();
    rmSync(home, { recursive: true, force: true });
  });
  assert.equal((await mcp.start()).status, 'unavailable');
  const { localPort } = JSON.parse(readFileSync(path.join(dataDir, REMOTE_MCP_FILE), 'utf8')) as { localPort: number };
  return { home, dataDir, store, mcp, settings, localPort };
}

async function cli(home: string, args: string[], input = '') {
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/server/cli.ts', 'mcp', ...args, '--home', home], { stdio: 'pipe' });
  child.stdin.end(input);
  const [stdout, stderr] = await Promise.all([text(child.stdout), text(child.stderr), once(child, 'close')]);
  return { code: child.exitCode, stdout, stderr };
}

test('a local client calls the office as its bot while Tailscale is down', async (t) => {
  const { home, store } = await office(t);
  const { worker, token } = store.add('Dot');

  const me = await cli(home, ['call', 'office_whoami']);
  assert.equal(me.code, 0, me.stderr);
  assert.match(me.stdout, new RegExp(worker.id));

  assert.equal((await cli(home, ['call', 'office_status', '-'], '{"status":"working","activity":"it\'s \\"fine\\""}')).code, 0);
  assert.equal(store.identity(worker.id)?.activity, 'it\'s "fine"');

  store.enqueue(worker.id, 'hello', 'alpha');
  const inbox = JSON.parse((await cli(home, ['call', 'office_inbox'])).stdout) as { messages: Array<{ id: string; text: string }> };
  assert.equal(inbox.messages[0].text, 'hello');
  await cli(home, ['call', 'office_inbox', JSON.stringify({ ack: [inbox.messages[0].id] })]);
  assert.equal(store.inbox(worker.id).messages.length, 0);

  const tools = JSON.parse((await cli(home, ['tools'])).stdout) as Array<{ name: string }>;
  assert.ok(tools.some((tool) => tool.name === 'team_hire'));
  assert.ok(JSON.parse((await cli(home, ['tools', 'team_hire'])).stdout).inputSchema.properties.brief);

  const refused = await cli(home, ['call', 'office_status', '{"status":"nonsense"}']);
  assert.equal(refused.code, 1);
  assert.ok(JSON.parse(refused.stderr).error);
  assert.doesNotMatch(me.stdout + me.stderr + refused.stderr, new RegExp(token));
});

test('the local client says what to fix', async (t) => {
  const { home, dataDir, store, mcp, settings } = await office(t);
  const fails = async (code: number, args: string[], message: RegExp) => {
    const run = await cli(home, args);
    assert.equal(run.code, code, run.stderr);
    assert.equal(run.stdout, '');
    assert.match((JSON.parse(run.stderr) as { error: string }).error, message);
  };
  await fails(1, ['call', 'office_whoami'], /no bots/);
  const dot = store.add('Dot');
  store.add('Grok');
  await fails(1, ['call', 'office_whoami'], /Choose a bot with --bot.*Dot.*Grok/);
  await fails(1, ['call', 'office_whoami', '--bot', 'Nobody'], /No bot is called Nobody/);
  assert.match((await cli(home, ['call', 'office_whoami', '--bot', 'dot'])).stdout, new RegExp(dot.worker.id));
  await fails(2, ['call', 'office_whoami', '[]'], /one JSON object/);
  await fails(2, ['call', 'office_whoami', '{'], /not valid JSON/);
  await fails(2, ['call'], /tool name/);
  await fails(2, ['hire'], /unknown command/);
  await fails(2, ['tools', '--nope'], /nope/);
  settings.officeMcp = false;
  await fails(1, ['call', 'office_whoami', '--bot', 'dot'], /enable Office MCP/);
  await mcp.set(false);
  await fails(1, ['call', 'office_whoami', '--bot', 'dot'], /External workers are off/);
  writeFileSync(path.join(dataDir, REMOTE_MCP_FILE), JSON.stringify({ on: true, localPort: 1, pid: process.pid }));
  await fails(1, ['call', 'office_whoami', '--bot', 'dot'], /did not answer/);
  const gone = spawn(process.execPath, ['-e', '']);
  await once(gone, 'close');
  writeFileSync(path.join(dataDir, REMOTE_MCP_FILE), JSON.stringify({ on: true, localPort: 1, pid: gone.pid }));
  await fails(1, ['call', 'office_whoami', '--bot', 'dot'], /No running office/);
});

test('a dot’s prompt connects as exactly its bot, and nothing Settings gets for it holds a key', async (t) => {
  const { home, dataDir, store, mcp, settings } = await office(t, "mcp cli's-");
  const dot = store.add('Dot');
  const other = store.add('Other');
  store.add('Grok', { webhookUrl: 'https://example.com/hook', webhookToken: 'grok-secret' });
  const script = path.join(home, 'office.mjs');
  const tsx = import.meta.resolve('tsx/esm/api');
  writeFileSync(script, `import { register } from ${JSON.stringify(tsx)};\nregister();\nawait import(${JSON.stringify(new URL('../src/server/cli.ts', import.meta.url).href)});\n`);
  const own = process.argv[1];
  process.argv[1] = script;
  t.after(() => void (process.argv[1] = own));

  const state = mcp.dots('Studio\n Mac');
  assert.deepEqual([state.on, state.listening, state.officeMcp], [true, true, true]);
  assert.deepEqual(
    state.bots.map((b) => b.name),
    ['Dot', 'Other'],
    'a Grok Bot is woken by its webhook instead',
  );
  for (const secret of [...readFileSync(path.join(dataDir, 'remote-workers.json'), 'utf8').matchAll(/[a-f0-9]{64}|grok-secret/g)]) assert.ok(!JSON.stringify(state).includes(secret[0]));

  const { prompt } = state.bots[0];
  assert.ok(prompt.includes('"Studio Mac"') && prompt.includes(dot.worker.id) && !prompt.includes(other.worker.id));
  const setup = prompt.split('\n').find((line) => line.startsWith('office() {'));
  assert.ok(setup);
  const run = async (command: string) => {
    const child = spawn('/bin/sh', ['-c', `${setup}\n${command}`], { stdio: 'pipe', cwd: os.tmpdir() });
    child.stdin.end();
    const [stdout, stderr] = await Promise.all([text(child.stdout), text(child.stderr), once(child, 'close')]);
    return { code: child.exitCode, stdout, stderr };
  };
  assert.equal(mcp.dots('Mac').bots[0].lastUsedAt, undefined);
  const me = await run('office call office_whoami');
  assert.equal(me.code, 0, me.stderr);
  const { you: who } = JSON.parse(me.stdout) as { you: { id: string; name: string } };
  assert.deepEqual([who.id, who.name], [dot.worker.id, 'Dot'], 'the fields the prompt tells the dot to compare');
  const [used, unused] = mcp.dots('Mac').bots;
  assert.ok(used.lastUsedAt && !unused.lastUsedAt, 'only the bot that called shows a call');

  for (const command of prompt.matchAll(/office call (\w+)/g)) assert.ok((await run(`office tools ${command[1]}`)).code === 0, command[1]);
  store.enqueue(dot.worker.id, 'hello');
  const [{ id }] = store.inbox(dot.worker.id).messages;
  const ack = /office call office_inbox '\{.*?\}'/.exec(prompt)?.[0].replace('<id>', id);
  assert.equal((await run(ack!)).code, 0);
  assert.equal(store.inbox(dot.worker.id).messages.length, 0);

  settings.officeMcp = false;
  assert.equal(mcp.dots('Mac').officeMcp, false);
  store.remove(dot.worker.id);
  assert.match((await run('office call office_whoami')).stderr, /No bot is called remote-/);
  await mcp.set(false);
  assert.deepEqual([mcp.dots('Mac').on, mcp.dots('Mac').listening], [false, false]);
});

test('loopback needs a bot key and refuses browsers and forwarded requests', async (t) => {
  const { store, localPort } = await office(t);
  const { token } = store.add('Dot');
  const status = (headers: Record<string, string>) =>
    new Promise<number | undefined>((resolve, reject) => {
      const body = '{"jsonrpc":"2.0","id":1,"method":"tools/list"}';
      const req = request(
        { port: localPort, host: '127.0.0.1', path: '/office/mcp', method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', ...headers } },
        (res) => (res.resume(), resolve(res.statusCode)),
      );
      req.on('error', reject).end(body);
    });
  const authorization = `Bearer ${token}`;
  assert.equal(await status({ authorization }), 200);
  assert.equal(await status({}), 401);
  assert.equal(await status({ authorization: `Bearer ${'0'.repeat(64)}` }), 401);
  for (const extra of [{ origin: 'http://localhost' }, { host: 'evil.example' }, { 'tailscale-funnel-request': '?1' }, { 'tailscale-user-login': 'other@example.com' }, { 'x-forwarded-for': '100.64.0.9' }])
    assert.notEqual(await status({ authorization, ...extra }), 200, JSON.stringify(extra));
});

test('the guide needs no running office, repeats the caller’s own flags, and its examples match the real tools', async () => {
  const nowhere = path.join(os.tmpdir(), 'my office');
  const printed = await cli(nowhere, ['guide', '--bot', 'Dot']);
  assert.equal(printed.code, 0, printed.stderr);
  assert.match(printed.stdout, /office\(\) \{ .*src\/server\/cli\.ts mcp "\$@" --bot Dot --home '.*my office'; \}/);

  // remote-mcp.test.ts holds this reference to the tools a bot is really offered.
  const reference = readFileSync('docs/guide/remote-mcp.md', 'utf8');
  const calls = [...printed.stdout.matchAll(/office call ([a-z_]+)(?: '(\{.*?\})'| - <<'JSON'\n(\{.*\})\nJSON\n)?/g)];
  assert.ok(calls.length > 20);
  for (const [, name, inline, piped] of calls) {
    if (name === 'team_hire') assert.ok(piped, 'the hire example must paste as a heredoc');
    const section = reference.split(`\n### \`${name}\`\n`)[1]?.split('\n### ')[0];
    assert.ok(section, `${name} is not a documented tool`);
    for (const arg of Object.keys(JSON.parse(inline ?? piped ?? '{}') as object)) assert.ok(section.includes(`| \`${arg}\` |`), `${name} takes no ${arg}`);
  }
});

test('the guide’s shell function runs the Mac app’s own Node and quotes its paths', () => {
  assert.equal(
    officeFunction({ bot: 'Nik’s Dot', project: '/Users/nik' }, { exec: '/Applications/Droid Office.app/Contents/MacOS/Droid Office', script: '/Applications/Droid Office.app/x.js', electron: true }),
    `office() { ELECTRON_RUN_AS_NODE=1 '/Applications/Droid Office.app/Contents/MacOS/Droid Office' '/Applications/Droid Office.app/x.js' mcp "$@" --bot 'Nik’s Dot' --project /Users/nik; }`,
  );
});
