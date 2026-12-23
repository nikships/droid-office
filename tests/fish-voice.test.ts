import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { bundledFish, synthVoice, VoiceProviders } from '../src/server/voice-providers.js';

const synth = fileURLToPath(new URL('../src/server/voice-providers/fish/synth', import.meta.url));
const fresh = 'b8db8869b560486dae07625b67a2faf2';
const expired = '00000000000000000000000000000000';
const capture = `
  globalThis.fetch = async (url, { body, headers }) => {
    if (url.endsWith('/model')) {
      const visibility = body.get('visibility');
      console.log('create:' + visibility + ':' + body.get('type') + ':' + body.get('train_mode') + ':' + body.get('voices').name);
      if (process.env.FISH_TEST === 'upgrade' && visibility === 'private') {
        return new Response('Upgrade your subscription for private visibility', { status: 403 });
      }
      if (process.env.FISH_TEST === 'offline') return new Response(null, { status: 503 });
      return Response.json({ _id: '${fresh}', state: 'trained', visibility }, { status: 201 });
    }
    if (headers['Content-Type'] === 'application/msgpack') console.log('tts:inline');
    else {
      const { reference_id } = JSON.parse(body);
      console.log('tts:' + reference_id);
      if (reference_id === '${expired}') return new Response(null, { status: 404 });
    }
    return new Response('ID3');
  };
`;

test('Fish saves and reuses a model ID, recreates a missing one, and falls back inline if creation fails', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'office-fish-synth-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(path.join(dir, 'references'));
  writeFileSync(path.join(dir, 'api.key'), 'stub');
  writeFileSync(path.join(dir, 'references/test.mp3'), 'ID3');
  writeFileSync(path.join(dir, 'references/test.txt'), 'A reference sentence.');
  const cache = path.join(dir, 'references/test.model.json');
  const output = path.join(dir, 'sentence.mp3');
  const speak = (scenario = '') => {
    const r = spawnSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(capture), synth, 'reference:test', output], {
      cwd: dir,
      env: { FISH_TEST: scenario },
      input: 'Here is the result.',
      encoding: 'utf8',
      timeout: 10_000,
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(output, 'utf8'), 'ID3');
    return r.stdout.trim().split('\n');
  };
  assert.deepEqual(speak(), ['create:private:tts:fast:test.mp3', 'tts:' + fresh]);
  assert.deepEqual(JSON.parse(readFileSync(cache, 'utf8')), { id: fresh, visibility: 'private' });
  assert.equal(statSync(cache).mode & 0o777, 0o600);
  assert.deepEqual(speak(), ['tts:' + fresh]);
  writeFileSync(cache, JSON.stringify({ id: expired, visibility: 'private' }));
  assert.deepEqual(speak('upgrade'), ['tts:' + expired, 'create:private:tts:fast:test.mp3', 'create:public:tts:fast:test.mp3', 'tts:' + fresh]);
  assert.deepEqual(JSON.parse(readFileSync(cache, 'utf8')), { id: fresh, visibility: 'public' });
  rmSync(cache);
  assert.deepEqual(speak('offline'), ['create:private:tts:fast:test.mp3', 'tts:inline']);
});

test('Fish respects edits to the installed provider and keeps custom synthesis isolated', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'office-fish-edit-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const providers = new VoiceProviders(root);
  const fish = await providers.get('fish');
  assert.ok(fish);
  assert.equal(await bundledFish(fish), true);
  assert.equal(await bundledFish({ ...fish, id: 'custom' }), false);
  const manifest = path.join(fish.dir, 'provider.json');
  const original = readFileSync(manifest);
  writeFileSync(manifest, JSON.stringify({ ...JSON.parse(original.toString()), name: 'My Fish' }));
  assert.equal(await bundledFish(fish), false);
  writeFileSync(manifest, original);
  writeFileSync(path.join(fish.dir, 'synth'), `const fs = require('node:fs'); fs.writeFileSync(process.argv[3], 'ID3' + process.argv[2] + ' ' + fs.readFileSync(0, 'utf8'));`);
  assert.equal(await bundledFish(fish), false);
  await providers.initialize();
  const { audio } = await synthVoice({ ...fish, ready: true }, 'custom', 'My own sentence.', new AbortController().signal);
  assert.equal(audio.toString(), 'ID3custom My own sentence.');
});
