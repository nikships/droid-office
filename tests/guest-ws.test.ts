// Share-link guests on the WebSocket, end to end: a real office pinned to a stubbed Tailscale CLI
// (--tailscale-bin: no PATH lookup, no fallback to an installed one), and guest sockets through the real guest backend listener with
// the Host and Origin Funnel would send. Worker visibility is checked against what arrives on the wire.
import './helpers/neutral-shell.js';
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { request, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { loadConfig } from '../src/server/config.js';
import { ChatProfile } from '../src/server/chat-profile.js';
import { startServer } from '../src/server/server.js';
import { readMenu } from '../src/shared/asks.js';
import { CHAT_ATTACHMENT_PATH, CHAT_BATCH_MAX, CHAT_FILE_BYTES, CHAT_PROFILE_PATH, type ChatAttachment, type ChatOwnerProfile } from '../src/shared/floor-chat.js';
import { GUEST_WS_PROTOCOL, type GuestAuditPage, type GuestLinkCreated, type GuestLinksState, type GuestPreset } from '../src/shared/guest-links.js';
import type { ClientMsg, ServerMsg, WorkerInfo } from '../src/shared/protocol.js';

const DNS = 'office.guest-test.ts.net';
const GUEST_ORIGIN = `https://${DNS}:10000`;

/** The `tailscale` calls the office makes for guest sharing; the stub answers only these. */
const EXPECTED_TAILSCALE = [/^status --json$/, /^(serve|funnel) status --json$/, /^funnel --bg --yes --https=10000 http:\/\/127\.0\.0\.1:\d+$/, /^funnel --yes --https=10000 off$/];

/**
 * A `tailscale` that answers like a signed-in machine (status trimmed from the real capture in
 * remote-mcp.test.ts) and keeps the one Funnel mapping the office makes, in `serve status --json`'s
 * shape, so turning sharing off finds and removes it. It logs every call; anything else exits non-zero,
 * logged UNEXPECTED.
 */
function stubTailscale(dir: string): { bin: string; log: string } {
  const bin = path.join(dir, 'tailscale');
  const log = path.join(dir, 'tailscale.log');
  const mapping = path.join(dir, 'tailscale-serve.json');
  const status = JSON.stringify({ BackendState: 'Running', Self: { DNSName: `${DNS}.`, TailscaleIPs: ['100.101.102.103'] }, CurrentTailnet: { MagicDNSEnabled: true } });
  const key = `${DNS}:10000`;
  writeFileSync(
    bin,
    `#!/bin/sh
case "$*" in
  "status --json") echo "$*" >> '${log}'; printf '%s' '${status}'; exit 0 ;;
  "serve status --json"|"funnel status --json") echo "$*" >> '${log}'; if [ -f '${mapping}' ]; then cat '${mapping}'; else printf '{}'; fi; exit 0 ;;
  "funnel --bg --yes --https=10000 http://127.0.0.1:"*)
    echo "$*" >> '${log}'
    printf '{"TCP":{"10000":{"HTTPS":true}},"Web":{"${key}":{"Handlers":{"/":{"Proxy":"%s"}}}},"AllowFunnel":{"${key}":true}}' "$5" > '${mapping}'
    exit 0 ;;
  "funnel --yes --https=10000 off") echo "$*" >> '${log}'; rm -f '${mapping}'; exit 0 ;;
esac
echo "UNEXPECTED $*" >> '${log}'
echo "tailscale stub: unexpected call: $*" >&2
exit 64
`,
  );
  chmodSync(bin, 0o755);
  writeFileSync(log, '');
  return { bin, log };
}
/** Every call the stub saw, each one asserted to be one the office is expected to make. */
function tailscaleCalls(log: string): string[] {
  const calls = readFileSync(log, 'utf8').split('\n').filter(Boolean);
  for (const call of calls)
    assert.ok(
      EXPECTED_TAILSCALE.some((re) => re.test(call)),
      `unexpected tailscale call: ${call}`,
    );
  return calls;
}

type Sock = ReturnType<typeof watch>;
function watch(t: TestContext, ws: WebSocket) {
  t.after(() => ws.terminate());
  const messages: ServerMsg[] = [];
  const listeners = new Set<() => void>();
  let closed: { code: number; reason: string } | undefined;
  ws.on('message', (data) => {
    messages.push(JSON.parse(String(data)));
    for (const fn of listeners) fn();
  });
  ws.on('close', (code, reason) => {
    closed = { code, reason: String(reason) };
    for (const fn of listeners) fn();
  });
  ws.on('error', () => undefined);
  const until = <T>(find: () => T | undefined, what: string, ms = 10_000): Promise<T> =>
    new Promise((resolve, reject) => {
      const check = () => {
        const found = find();
        if (found === undefined) return;
        clearTimeout(timer);
        listeners.delete(check);
        resolve(found);
      };
      const timer = setTimeout(() => {
        listeners.delete(check);
        reject(new Error(`Timed out waiting for ${what}`));
      }, ms);
      listeners.add(check);
      check();
    });
  function wait<T extends ServerMsg['t']>(type: T, pred: (m: Extract<ServerMsg, { t: T }>) => boolean = () => true) {
    return until(() => messages.find((m): m is Extract<ServerMsg, { t: T }> => m.t === type && pred(m as Extract<ServerMsg, { t: T }>)), type);
  }
  let n = 0;
  // A refused upgrade rejects this; tests that expect a refusal wait on 'error' instead.
  const opened = once(ws, 'open');
  opened.catch(() => undefined);
  const send = (msg: ClientMsg) => ws.send(JSON.stringify(msg));
  /** Sends with a receipt and resolves with its action.result. */
  const act = (msg: ClientMsg) => {
    const requestId = `r${++n}-${Math.random().toString(36).slice(2)}`;
    send({ ...msg, requestId });
    return wait('action.result', (m) => m.requestId === requestId);
  };
  return { ws, messages, wait, until, send, act, closed: () => closed, opened };
}

/** `commits`: each project gets a first commit, so a worker can have worktrees of them. */
async function rig(t: TestContext, { commits = false, session = 'process.stdin.resume();' } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'guest-ws-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }));
  const { bin, log } = stubTailscale(root);
  const home = path.join(root, 'home');
  const projects = path.join(root, 'projects');
  const alpha = path.join(projects, 'alpha');
  const beta = path.join(projects, 'beta');
  for (const dir of [home, alpha, beta]) {
    mkdirSync(dir, { recursive: true });
    if (dir !== home) execFileSync('git', ['init', '-q'], { cwd: dir });
    if (dir !== home && commits) execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'init'], { cwd: dir });
  }
  const cfg = loadConfig([alpha, '--home', home, '--projects', projects, '--weather', 'clear', '--host', '127.0.0.1', '--tailscale-bin', bin]);
  assert.equal(cfg.tailscaleBin, bin);
  cfg.port = 0;
  if (commits) {
    // A stand-in Droid: checks find it not installed, while interactive sessions run inside a real PTY.
    const fake = path.join(root, 'fake-droid');
    writeFileSync(fake, `#!/usr/bin/env node\nif (process.argv[2] === '--version' || process.argv[2] === 'doctor') process.exit(1);\n${session}\n`, { mode: 0o755 });
    cfg.agentCmd = fake;
  }
  // Unset in tests so they never publish; this one publishes to the stub only.
  cfg.guestSharing = true;
  const office = await startServer(cfg);
  t.after(async () => {
    const closing = once(office.server, 'close');
    await office.shutdown();
    office.server.closeAllConnections();
    await closing;
    await delay(100);
  });
  const base = `http://127.0.0.1:${(office.server.address() as AddressInfo).port}`;
  const api = async <T>(method: string, p: string, body?: unknown): Promise<{ status: number; body: T }> => {
    const res = await fetch(`${base}${p}`, { method, headers: { origin: base, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as T };
  };
  const owner = watch(t, new WebSocket(`${base.replace('http:', 'ws:')}/ws?client=dashboard&name=Owner`, { origin: base }));
  const welcome = await owner.wait('welcome');
  const alphaId = welcome.floor!;
  const added = await owner.act({ t: 'floor.add', dir: beta });
  assert.equal(added.ok, true, added.error);
  const betaId = (await owner.wait('floor.added', (m) => m.dir === beta)).floor!;
  const hire = async () => {
    const r = await owner.act({ t: 'worker.spawn', deskId: 'auto', kind: 'shell' });
    assert.equal(r.ok, true, r.error);
    return r.workerId!;
  };
  const a1 = await hire();
  const a2 = await hire();
  const a3 = await hire();
  owner.send({ t: 'floor.go', floor: betaId });
  await owner.wait('floor.enter', (m) => m.floor === betaId);
  const b1 = await hire();
  owner.send({ t: 'floor.go', floor: alphaId });
  await owner.wait('floor.enter', (m) => m.floor === alphaId && m.workers.length === 3);

  const on = await api<GuestLinksState>('PUT', '/api/guest-links', { on: true });
  assert.equal(on.status, 200);
  for (let i = 0; i < 100; i++) {
    const s = await api<GuestLinksState>('GET', '/api/guest-links');
    if (s.body.transport.status === 'serving') break;
    await delay(50);
  }
  const backend = (JSON.parse(readFileSync(path.join(cfg.dataDir, 'guest-funnel.json'), 'utf8')) as { backendPort: number }).backendPort;
  assert.ok(tailscaleCalls(log).includes(`funnel --bg --yes --https=10000 http://127.0.0.1:${backend}`));

  const link = async (label: string, preset: GuestPreset, extra: { floorId?: string; floorIds?: string[]; workerId?: string } = {}) => {
    const r = await api<GuestLinkCreated>('POST', '/api/guest-links', { label, preset, expiry: 'never', ...extra });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return { id: r.body.link.id, token: new URL(r.body.url).hash.slice('#g='.length) };
  };
  const guest = (token: string, query = 'client=dashboard') => watch(t, new WebSocket(`ws://127.0.0.1:${backend}/ws?${query}`, [GUEST_WS_PROTOCOL, token], { headers: { host: `${DNS}:10000`, origin: GUEST_ORIGIN } }));
  return { office, root, dataDir: cfg.dataDir, base, backend, api, owner, tailscaleLog: log, alphaId, betaId, alphaDir: alpha, a1, a2, a3, b1, link, guest };
}

test('guest editors receive the owner’s picker visibility on connect and live, without permission to change it', async (t) => {
  const r = await rig(t);
  const id = 'gpt-6.1-sol';
  assert.ok((await r.owner.act({ t: 'models.hide', id, hidden: true })).ok);
  assert.ok((await r.owner.act({ t: 'models.hideNative', hidden: true })).ok);
  const editor = r.guest((await r.link('Editor', 'edit-floor', { floorId: r.alphaId })).token);
  const viewer = r.guest((await r.link('Viewer', 'view-floor', { floorId: r.alphaId })).token);
  const welcome = await editor.wait('welcome');
  assert.deepEqual(welcome.hiddenModels, [id]);
  assert.equal(welcome.hideNativeModels, true);
  const viewWelcome = await viewer.wait('welcome');
  assert.equal('hiddenModels' in viewWelcome, false);
  assert.equal('hideNativeModels' in viewWelcome, false);
  assert.equal((await editor.act({ t: 'models.hide', id, hidden: false })).ok, false);
  assert.ok((await r.owner.act({ t: 'models.hideNative', hidden: false })).ok);
  assert.deepEqual((await editor.wait('models.hidden', (m) => m.hideNative === false)).ids, [id]);
  assert.ok((await r.owner.act({ t: 'models.hide', id, hidden: false })).ok);
  await editor.wait('models.hidden', (m) => m.ids.length === 0);
  viewer.send({ t: 'ping', at: 1 });
  await viewer.wait('pong');
  assert.equal(
    viewer.messages.some((m) => m.t === 'models.hidden'),
    false,
  );
});

test('the owner can save and clear an office-wide chat profile, but a guest cannot edit it', async (t) => {
  const r = await rig(t);
  const link = await r.link('Guest', 'edit-office');
  const guest = r.guest(link.token);
  assert.deepEqual((await guest.wait('chat.owner')).profile, { name: 'Owner' });
  const picture = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jY5QAAAAASUVORK5CYII=';
  assert.equal((await r.api('PUT', CHAT_PROFILE_PATH, { name: 'Jones', picture: 'https://example.com/avatar.png' })).status, 400);
  const saved = { name: 'Jones', picture };
  assert.deepEqual(await r.api<ChatOwnerProfile>('PUT', CHAT_PROFILE_PATH, { ...saved, name: ' Jones ' }), { status: 200, body: saved });
  assert.deepEqual((await guest.wait('chat.owner', (m) => m.profile.name === 'Jones')).profile, saved);
  assert.deepEqual((await r.api('GET', CHAT_PROFILE_PATH)).body, saved);
  assert.deepEqual(new ChatProfile(r.dataDir).get(), saved, 'a new store reads the saved profile');
  assert.ok((await r.owner.act({ t: 'chat.send', floor: r.alphaId, text: 'Hello' })).ok);
  assert.deepEqual((await guest.wait('chat.message')).message.from, { id: 'owner', name: 'Jones' });
  guest.send({ t: 'floor.go', floor: r.betaId });
  assert.deepEqual((await guest.wait('chat.owner', (m) => m.floor === r.betaId)).profile, saved);
  const req = request(`http://127.0.0.1:${r.backend}${CHAT_PROFILE_PATH}`, {
    method: 'PUT',
    headers: { host: `${DNS}:10000`, origin: GUEST_ORIGIN, authorization: `Bearer ${link.token}`, 'content-type': 'application/json' },
  });
  const response = once(req, 'response');
  req.end(JSON.stringify({ name: 'Not the owner' }));
  const [res] = (await response) as [IncomingMessage];
  assert.equal(res.statusCode, 404);
  res.resume();
  assert.deepEqual((await r.api('GET', CHAT_PROFILE_PATH)).body, saved);
  assert.deepEqual((await r.api('PUT', CHAT_PROFILE_PATH, { name: '' })).body, { name: 'Owner' });
  assert.deepEqual(new ChatProfile(r.dataDir).get(), { name: 'Owner' });
});

test('an edit-office guest cannot read or change the office-wide shell integration switch', async (t) => {
  const r = await rig(t);
  const guest = r.guest((await r.link('Guest', 'edit-office')).token);
  assert.equal('shellIntegration' in (await guest.wait('welcome')), false);
  assert.equal((await guest.act({ t: 'shellIntegration.set', on: false })).ok, false);
  const observer = watch(t, new WebSocket(`${r.base.replace('http:', 'ws:')}/ws`, { origin: r.base }));
  assert.deepEqual((await observer.wait('welcome')).shellIntegration, { on: true });
  assert.equal((await r.owner.act({ t: 'shellIntegration.set', on: false })).ok, true);
  await r.owner.wait('shellIntegration', (m) => !m.state.on);
  guest.send({ t: 'ping', at: 1 });
  await guest.wait('pong');
  assert.equal(
    guest.messages.some((m) => m.t === 'shellIntegration'),
    false,
  );
});

test('chat accepts a bounded batch and evicts only whole posted batches when a new one is sent', async (t) => {
  const r = await rig(t);
  const { token } = await r.link('Guest', 'view-floor', { floorId: r.alphaId });
  const guest = r.guest(token);
  await guest.wait('chat.snapshot');
  const path = `${CHAT_ATTACHMENT_PATH}?floor=${r.alphaId}`;
  const upload = async (...sizes: number[]) => {
    const form = new FormData();
    for (const [i, size] of sizes.entries()) form.append('file', new Blob([new Uint8Array(size)]), `file${i}.txt`);
    const body = new Request(`${r.base}${path}`, { method: 'POST', body: form });
    const req = request(`http://127.0.0.1:${r.backend}${path}`, {
      method: 'POST',
      headers: { host: `${DNS}:10000`, origin: GUEST_ORIGIN, authorization: `Bearer ${token}`, 'content-type': body.headers.get('content-type')! },
    });
    const response = once(req, 'response');
    req.end(Buffer.from(await body.arrayBuffer()));
    const [res] = (await response) as [IncomingMessage];
    const chunks: Buffer[] = [];
    for await (const chunk of res) chunks.push(chunk);
    return { status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString()) as { id: string; attachments: ChatAttachment[] } };
  };
  const get = async (id: string) => {
    const res = await fetch(`${r.base}${path}&id=${id}`);
    await res.body?.cancel();
    return res.status;
  };
  const post = (id: string) => guest.act({ t: 'chat.send', floor: r.alphaId, text: '', attachment: id });
  assert.equal((await upload(CHAT_FILE_BYTES + 1)).status, 413);
  assert.equal((await upload(CHAT_FILE_BYTES, CHAT_FILE_BYTES / 2 + 1)).status, 413);
  assert.equal((await upload(...Array<number>(CHAT_BATCH_MAX + 1).fill(1))).status, 413);

  const a = await upload(CHAT_FILE_BYTES, CHAT_FILE_BYTES / 2);
  assert.equal(a.status, 200);
  const ids = a.body.attachments.map((f) => f.id);
  assert.deepEqual(
    a.body.attachments.map((f) => f.name),
    ['file0.txt', 'file1.txt'],
  );
  assert.deepEqual(await Promise.all(ids.map(get)), [404, 404]);
  assert.ok((await post(a.body.id)).ok);
  assert.deepEqual((await r.owner.wait('chat.message')).message.attachments, a.body.attachments);
  assert.equal((await post(a.body.id)).ok, false, 'uploads are single use');

  const b = await upload(CHAT_FILE_BYTES, CHAT_FILE_BYTES / 2);
  const c = await upload(...Array<number>(CHAT_BATCH_MAX).fill(1));
  assert.equal(b.status, 200);
  assert.equal(c.status, 200);
  assert.ok((await post(b.body.id)).ok);
  assert.deepEqual(await Promise.all(ids.map(get)), [200, 200], 'drafts do not evict posted files, and exactly 24 MiB fits');
  assert.ok((await post(c.body.id)).ok);
  assert.deepEqual(await Promise.all(ids.map(get)), [404, 404], 'crossing the byte budget evicts the whole oldest batch');
});

test('a worker across repositories comes and goes without a frame to a floor link that never saw it', { timeout: 60_000 }, async (t) => {
  const r = await rig(t, { commits: true });
  const { owner, alphaId, betaId } = r;
  const vf = r.guest((await r.link('Viewer - alpha', 'view-floor', { floorId: alphaId })).token);
  const vo = r.guest((await r.link('Viewer - office', 'view-office')).token);
  await vf.wait('welcome');
  await vo.wait('welcome');
  const hired = await owner.act({ t: 'worker.spawn', deskId: 'auto', kind: 'agent', worktree: true, repos: [betaId] });
  assert.equal(hired.ok, true, hired.error);
  const id = hired.workerId!;
  const seen = await owner.wait('worker.update', (m) => m.worker.id === id && !!m.worker.repos?.length);
  assert.deepEqual(
    seen.worker.repos?.map((x) => x.floor),
    [betaId],
  );
  await vo.wait('worker.update', (m) => m.worker.id === id);
  const sent = await owner.act({ t: 'worker.kill', workerId: id, cleanup: 'all' });
  assert.equal(sent.ok, true, sent.error);
  // An office link saw it, so it hears it leave: by then the floor link has had its chance to as well.
  await vo.wait('worker.remove', (m) => m.workerId === id);
  await vo.wait('building.remove', (m) => m.workerId === id && m.floor === alphaId);
  vf.send({ t: 'ping', at: 2 });
  await vf.wait('pong');
  assert.deepEqual(
    vf.messages.filter((m) => JSON.stringify(m).includes(id)),
    [],
    'no frame names it',
  );
});

test('a floor guest rebuilding every lost worktree rebuilds only the workers its link sees', { timeout: 60_000 }, async (t) => {
  const r = await rig(t, { commits: true });
  const { owner, alphaId, betaId } = r;
  const ef = r.guest((await r.link('Alex - alpha', 'edit-floor', { floorId: alphaId })).token);
  await ef.wait('welcome');
  const hire = async (repos?: string[]) => {
    const res = await owner.act({ t: 'worker.spawn', deskId: 'auto', kind: 'agent', worktree: true, ...(repos ? { repos } : {}) });
    assert.equal(res.ok, true, res.error);
    return (await owner.wait('worker.update', (m) => m.worker.id === res.workerId && !!m.worker.worktree)).worker;
  };
  const mine = await hire();
  const hidden = await hire([betaId]);
  assert.ok(hidden.repos?.length, 'it works in beta too');
  // Both worktrees deleted outside the office: each is marked lost at the next folder check (every 10 s).
  // Across repositories, the worker's folder is the workspace holding a worktree of each.
  const folder = (w: WorkerInfo) => path.join(r.alphaDir, w.repos?.length ? path.dirname(w.worktree!.path) : w.worktree!.path);
  for (const w of [mine, hidden]) rmSync(folder(w), { recursive: true, force: true });
  const update = (sock: Sock, from: number, id: string, lost: boolean) => sock.until(() => sock.messages.slice(from).find((m) => m.t === 'worker.update' && m.worker.id === id && !!m.worker.lost === lost), `${id} lost: ${lost}`, 25_000);
  for (const w of [mine, hidden]) await update(owner, 0, w.id, true);
  await update(ef, 0, mine.id, true);

  const before = owner.messages.length;
  ef.send({ t: 'worker.rebuild', workerId: mine.id, all: true });
  await update(owner, before, mine.id, false);
  const toast = await owner.wait('toast', (m) => m.text.includes('rebuilt'));
  assert.match(toast.text, new RegExp(`rebuilt ${mine.name}'s worktree$`), 'only the worker the guest sees');
  assert.equal(existsSync(folder(hidden)), false, 'the hidden worker’s workspace, its beta worktree included, stays gone');
  assert.equal(existsSync(folder(mine)), true);
  owner.send({ t: 'ping', at: 3 });
  await owner.wait('pong');
  assert.ok(
    owner.messages.slice(before).every((m) => m.t !== 'worker.update' || m.worker.id !== hidden.id || !!m.worker.lost),
    'it is still lost',
  );
  ef.send({ t: 'ping', at: 4 });
  await ef.wait('pong');
  assert.deepEqual(
    ef.messages.filter((m) => JSON.stringify(m).includes(hidden.id) || JSON.stringify(m).includes(hidden.name)),
    [],
    'no frame names it',
  );
});

test('guests read workers through their Thread: no terminal stream, no resizing, and no shells', { timeout: 60_000 }, async (t) => {
  const r = await rig(t, { commits: true });
  const { owner, alphaId, a1 } = r;
  const hired = await owner.act({ t: 'worker.spawn', deskId: 'auto', kind: 'agent' });
  assert.equal(hired.ok, true, hired.error);
  const agent = hired.workerId!;
  await owner.wait('worker.update', (m) => m.worker.id === agent);

  // The Share window offers no shell, and a single-worker link to one is refused.
  const listed = await r.api<GuestLinksState>('GET', '/api/guest-links');
  const alpha = listed.body.targets.find((f) => f.id === alphaId)!;
  assert.deepEqual(
    alpha.workers.map((w) => w.id),
    [agent],
  );
  const toShell = await r.api<{ error: string }>('POST', '/api/guest-links', { label: 'Shell', preset: 'view-worker', floorId: alphaId, workerId: a1, expiry: 'never' });
  assert.equal(toShell.status, 400);

  const ef = r.guest((await r.link('Alex - alpha', 'edit-floor', { floorId: alphaId })).token);
  const welcome = await ef.wait('welcome');
  assert.deepEqual(
    welcome.workers.map((w) => w.id),
    [agent],
    'the floor’s shells never reach a guest',
  );

  // The owner's terminal streams; the guest's attach opens the worker for its Thread only.
  owner.send({ t: 'worker.attach', workerId: agent });
  await owner.wait('term.snapshot', (m) => m.workerId === agent);
  ef.send({ t: 'worker.attach', workerId: agent });
  const typed = await ef.act({ t: 'term.input', workerId: agent, data: 'guest-keys\r' });
  assert.equal(typed.ok, true, 'an edit guest still types keys, as its Thread does');
  owner.send({ t: 'term.input', workerId: agent, data: 'owner-echo\r' });
  await owner.wait('term.data', (m) => m.workerId === agent && m.data.includes('owner-echo'));
  const resized = await ef.act({ t: 'term.resize', workerId: agent, cols: 40, rows: 10 });
  assert.equal(resized.ok, false, 'a guest never resizes the owner’s terminal');
  assert.equal((await ef.act({ t: 'worker.spawn', deskId: 'auto', kind: 'shell' })).ok, false, 'a guest never hires a shell');
  ef.send({ t: 'ping', at: 3 });
  await ef.wait('pong');
  assert.deepEqual(
    ef.messages.filter((m) => m.t === 'term.snapshot' || m.t === 'term.data').map((m) => m.t),
    [],
    'no terminal frame reaches the guest',
  );
  assert.deepEqual(
    ef.messages.filter((m) => JSON.stringify(m).includes(a1)),
    [],
    'no frame names a shell',
  );
});

test('a worker viewer can chat, type and share a file with their floor, but not another floor or after their worker leaves', async (t) => {
  const r = await rig(t, { commits: true });
  const { owner, alphaId, betaId } = r;
  const hired = await owner.act({ t: 'worker.spawn', deskId: 'auto', kind: 'agent' });
  assert.ok(hired.ok, hired.error);
  const link = await r.link('Alice', 'view-worker', { floorId: alphaId, workerId: hired.workerId });
  const worker = r.guest(link.token);
  const betaLink = await r.link('Bob', 'view-floor', { floorId: betaId });
  const beta = r.guest(betaLink.token);
  assert.deepEqual((await worker.wait('chat.snapshot')).you, { id: link.id, name: 'Alice' });
  assert.deepEqual((await beta.wait('chat.snapshot')).messages, []);
  const secondTab = r.guest(link.token);
  await secondTab.wait('chat.snapshot');
  worker.send({ t: 'chat.typing', floor: alphaId, typing: true });
  const presence = await owner.wait('chat.presence', (m) => m.members.some((p) => p.typing));
  assert.deepEqual(
    presence.members.map((p) => [p.name, p.typing]),
    [
      ['Owner', false],
      ['Alice', true],
    ],
  );

  const attachment = async (token: string, floor: string, query: string, bytes?: string) => {
    const req = request(`http://127.0.0.1:${r.backend}${CHAT_ATTACHMENT_PATH}?floor=${floor}&${query}`, {
      method: bytes === undefined ? 'GET' : 'POST',
      headers: { host: `${DNS}:10000`, origin: GUEST_ORIGIN, authorization: `Bearer ${token}` },
    });
    const response = once(req, 'response');
    req.end(bytes);
    const [res] = (await response) as [IncomingMessage];
    const chunks: Buffer[] = [];
    for await (const chunk of res) chunks.push(chunk);
    return { status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() };
  };
  const uploaded = await attachment(link.token, alphaId, 'name=agenda.txt', 'Schedule a design review');
  assert.equal(uploaded.status, 200);
  const file: ChatAttachment = JSON.parse(uploaded.body);
  const query = `id=${file.id}`;
  assert.equal((await attachment(link.token, alphaId, query)).status, 404, 'not published until sent');
  assert.ok((await worker.act({ t: 'chat.send', floor: alphaId, text: 'Agenda for people', attachment: file.id })).ok);
  const sent = (await owner.wait('chat.message', (m) => m.message.text === 'Agenda for people')).message;
  assert.deepEqual(sent.from, { id: link.id, name: 'Alice' });
  assert.deepEqual(sent.attachments, [{ id: file.id, name: 'agenda.txt', size: 24, image: false }]);
  const downloaded = await attachment(link.token, alphaId, query);
  assert.equal(downloaded.body, 'Schedule a design review');
  assert.match(downloaded.headers['content-disposition']!, /^attachment;/);
  assert.equal((await attachment(betaLink.token, alphaId, query)).status, 404);
  assert.equal((await attachment(link.token, betaId, 'name=wrong.txt', 'elsewhere')).status, 404);
  assert.equal((await worker.act({ t: 'chat.send', floor: betaId, text: 'wrong floor' })).ok, false);
  assert.ok((await owner.act({ t: 'chat.send', floor: alphaId, text: 'See you there' })).ok);
  assert.equal((await secondTab.wait('chat.message', (m) => m.message.text === 'See you there')).message.from.name, 'Owner');
  const other = r.guest((await r.link('Casey', 'view-office')).token);
  assert.deepEqual(
    (await other.wait('chat.snapshot')).messages.map((m) => m.text),
    ['Agenda for people', 'See you there'],
  );
  other.send({ t: 'floor.go', floor: betaId });
  assert.deepEqual((await other.wait('chat.snapshot', (m) => m.floor === betaId)).messages, []);
  const since = other.messages.length;
  assert.ok((await owner.act({ t: 'worker.kill', workerId: hired.workerId!, cleanup: 'all' })).ok);
  assert.equal((await attachment(link.token, alphaId, query)).status, 404);
  assert.equal((await worker.act({ t: 'chat.send', floor: alphaId, text: 'no longer on this floor' })).ok, false);
  assert.ok((await owner.act({ t: 'chat.send', floor: alphaId, text: 'After departure' })).ok);
  for (const s of [worker, beta, other]) {
    s.send({ t: 'ping', at: 456 });
    await s.wait('pong', (m) => m.at === 456);
    assert.ok(!s.messages.some((m) => m.t === 'chat.message' && m.message.text === 'After departure'));
  }
  for (const messages of [beta.messages, other.messages.slice(since)]) assert.ok(!messages.some((m) => (m.t === 'chat.message' || m.t === 'chat.presence') && m.floor === alphaId));
});

test('worker inputs have human receipts, the PTY gets only the prompts, and only a named editor can approve', async (t) => {
  // The captured Droid permission screen in guest-policy.test.ts, with a harmless command. The session
  // records its actual PTY input and reports this ask through the normal hooks after two submitted prompts.
  const screen = ['  Execute: pwd', '', '> 1. Yes, allow', '  2. Yes, and always allow low risk commands', '  3. No, cancel', '', '  ↑↓ navigate   Enter select   Esc cancel'];
  const session = String.raw`
const fs = require('node:fs');
const { DROID_OFFICE_HOOK_URL: url, DROID_OFFICE_WORKER_ID: id, DROID_OFFICE_HOOK_TOKEN: token } = process.env;
async function hook(event, fields = {}) {
  const res = await fetch(url + '/hooks/droid?worker=' + id + '&v=2&event=' + event, { method: 'POST', headers: { authorization: 'Bearer ' + token }, body: JSON.stringify({ session_id: 'floor-chat-test', hook_event_name: event, ...fields }) });
  if (!res.ok) throw Error(event + ': ' + res.status);
}
let typed = '', asked = false;
process.stdin.setRawMode(true);
process.stdin.on('data', async (data) => {
  fs.appendFileSync(__dirname + '/typed', data);
  typed += data;
  if (!asked && typed.split('\r').length >= 3 && typed.includes('\x1b[201~')) {
    asked = true;
    process.stdout.write('\x1b[2J\x1b[H' + ${JSON.stringify(screen.join('\r\n'))});
    await hook('PreToolUse', { tool_name: 'Execute', tool_input: { command: 'pwd' } });
    await hook('Notification', { notification_type: 'permission_prompt' });
  } else if (asked && data.toString() === '\r') {
    await hook('PostToolUse', { tool_name: 'Execute' });
  }
});
hook('SessionStart');`;
  const r = await rig(t, { commits: true, session });
  const { alphaId: floor, owner } = r;
  const hired = await owner.act({ t: 'worker.spawn', deskId: 'auto', kind: 'agent' });
  assert.ok(hired.ok, hired.error);
  const workerId = hired.workerId!;
  await owner.wait('worker.update', (m) => m.worker.id === workerId && m.worker.sessionId === 'floor-chat-test');
  const view = r.guest((await r.link('Reader', 'view-floor', { floorId: floor })).token);
  const edit = r.guest((await r.link('Taylor', 'edit-floor', { floorId: floor })).token);
  for (const s of [view, edit]) await s.wait('chat.snapshot');
  await view.act({ t: 'thread.watch', workerId, on: true });
  assert.ok((await edit.act({ t: 'chat.send', floor, text: 'Humans only: meeting at noon' })).ok);
  const prompt = { t: 'worker.prompt', workerId, prompt: 'Check the folder.' } as const;
  assert.equal((await view.act(prompt)).ok, false);
  // Even identical text is attributed to the correct person.
  for (const s of [owner, edit]) assert.ok((await s.act(prompt)).ok);
  await owner.wait('worker.update', (m) => m.worker.id === workerId && m.worker.ask?.kind === 'permission');
  const approve = { t: 'worker.answer', workerId, menu: readMenu(screen)!, choice: 1 } as const;
  assert.equal((await view.act(approve)).ok, false);
  const accepted = await edit.act(approve);
  assert.ok(accepted.ok, accepted.error);
  const seen = await view.wait('thread.receipts', (m) => m.workerId === workerId && m.receipts.at(-1)?.action === 'approved');
  assert.deepEqual(
    seen.receipts.map((r) => [r.name, r.action, r.detail]),
    [
      ['Owner', 'prompted', prompt.prompt],
      ['Taylor', 'prompted', prompt.prompt],
      ['Taylor', 'approved', 'pwd: Yes, allow'],
    ],
  );
  const { body } = await r.api<GuestAuditPage>('GET', '/api/guest-links/audit');
  assert.deepEqual(
    body.entries.map((e) => [e.linkLabel, e.action, e.target.workerId]),
    [
      ['Taylor', 'permission.approve', workerId],
      ['Taylor', 'prompt', workerId],
    ],
  );
  const raw = readFileSync(path.join(r.root, 'typed'), 'utf8');
  assert.deepEqual(
    [...raw.matchAll(/\x1b\[200~([\s\S]*?)\x1b\[201~/g)].map((m) => m[1]),
    [prompt.prompt, prompt.prompt],
  );
  assert.doesNotMatch(raw, /Taylor|Owner|Reader|Humans only|meeting at noon/);
});

test('multi-floor links switch only across selected floors, update live on PATCH, and fall back when a shared floor closes', async (t) => {
  const r = await rig(t);
  const { owner, alphaId, betaId } = r;
  const gamma = path.join(r.root, 'projects', 'gamma');
  mkdirSync(gamma, { recursive: true });
  execFileSync('git', ['init', '-b', 'main', '-q'], { cwd: gamma });
  owner.send({ t: 'floor.add', dir: gamma });
  const gammaId = (await owner.wait('floor.added', (m) => m.dir === gamma)).floor!;

  const { id: linkId, token } = await r.link('Multi', 'view-floor', { floorIds: [alphaId, betaId] });
  const guest = r.guest(token);
  const w1 = await guest.wait('welcome');
  assert.equal(w1.floor, alphaId);
  assert.deepEqual(w1.guest?.floorIds, [alphaId, betaId]);
  assert.deepEqual(
    w1.floors.map((f) => f.id),
    [alphaId, betaId],
  );
  assert.deepEqual(
    w1.building?.map((b) => b.floor),
    [alphaId, betaId],
  );

  // Switching to beta succeeds; gamma is refused.
  assert.equal((await guest.act({ t: 'floor.go', floor: gammaId })).ok, false);
  guest.send({ t: 'floor.go', floor: betaId });
  const enteredBeta = await guest.wait('floor.enter', (m) => m.floor === betaId);
  assert.equal(enteredBeta.floor, betaId);

  // Live edit removes beta (where guest currently sits) and adds gamma: guest stays connected, moves to alpha, and sees [alpha, gamma].
  const patched = await r.api<GuestLinksState>('PATCH', `/api/guest-links/${linkId}`, { floorIds: [alphaId, gammaId] });
  assert.equal(patched.status, 200);
  const w2 = await guest.wait('welcome', (m) => m.guest?.floorIds?.includes(gammaId) === true);
  assert.equal(w2.floor, alphaId);
  assert.deepEqual(w2.guest?.floorIds, [alphaId, gammaId]);
  assert.deepEqual(
    w2.floors.map((f) => f.id),
    [alphaId, gammaId],
  );
  assert.equal((await guest.act({ t: 'floor.go', floor: betaId })).ok, false);
  guest.send({ t: 'floor.go', floor: gammaId });
  await guest.wait('floor.enter', (m) => m.floor === gammaId);

  // Closing gamma while alpha is still open moves the guest to alpha instead of the lobby.
  owner.send({ t: 'floor.remove', floor: gammaId });
  const fallback = await guest.wait('floor.enter', (m) => m.floor === alphaId);
  assert.equal(fallback.floor, alphaId);
});
