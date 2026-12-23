import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { watch } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { synthVoice, type VoiceProvider } from '../src/server/voice-providers.js';
import { voiceRewriter } from '../src/server/voice-rewrite.js';
import { VOICE_PROFILES } from '../src/shared/voice-settings.js';

test('native rewrites refuse redirects, abort the live request and leave the following generation usable', { timeout: 15000 }, async (t) => {
  let leaked = false;
  const server = createServer((req, res) => {
    req.resume();
    if (req.url === '/wait') return;
    if (req.url === '/redirect') return void res.writeHead(302, { location: '/other' }).end();
    if (req.url === '/other') leaked = true;
    res.end(JSON.stringify({ choices: [{ message: { content: '["Read this."]' } }] }));
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const read = (route: string, signal = new AbortController().signal) => voiceRewriter(() => ({ url: `http://127.0.0.1:${addr.port}/${route}`, key: 'rewrite-key' }))({ id: 'turn', text: 'Original.' }, VOICE_PROFILES[0], 'model', signal);
  assert.deepEqual(await read('redirect'), ['Original.']);
  assert.equal(leaked, false);
  const controller = new AbortController();
  const accepted = once(server, 'request');
  const pending = read('wait', controller.signal);
  const [req] = await accepted;
  assert.equal(req.headers.authorization, 'Bearer rewrite-key');
  const closed = once(req.socket, 'close');
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  await closed;
  assert.deepEqual(await read('next'), ['Read this.']);
});

test('a cancelled synth releases its output directory without leaking the spoken text into argv', { timeout: 20000 }, async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'voice-synth-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const provider: VoiceProvider = { id: 'custom', name: 'custom', runtime: 'node', format: 'mp3', ready: true, dir, notes: '', sampleRate: 44100, wordTimestamps: false };
  writeFileSync(
    path.join(dir, 'synth'),
    `
 const fs = require('node:fs');
 const text=fs.readFileSync(0,'utf8');
 fs.writeFileSync('started',JSON.stringify({out:process.argv[3], text, leaked:process.argv.includes(text)}));
 setInterval(()=>{},1000);
 `,
  );
  const controller = new AbortController();
  t.after(() => controller.abort());
  const watcher = watch(dir, { signal: AbortSignal.timeout(15000) });
  const pending = synthVoice(provider, 'test', 'Private speech', controller.signal);
  for await (const e of watcher) if (e.filename === 'started') break;
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  const event = JSON.parse(readFileSync(path.join(dir, 'started'), 'utf8'));
  assert.equal(event.text, 'Private speech');
  assert.equal(event.leaked, false);
  assert.equal(existsSync(path.dirname(event.out)), false);
});
