import test from 'node:test';
import assert from 'node:assert/strict';
import { caption, speechFallback, voiceRewriter } from '../src/server/voice-rewrite.js';
import { VOICE_PROFILES } from '../src/shared/voice-settings.js';

test('a voice rewrite separates credentials from the prompt and falls back to spoken Markdown on failure', async () => {
  let target = '';
  let options: RequestInit | undefined;
  const rewrite = voiceRewriter(
    () => ({ key: 'example' }),
    async (url, init) => {
      void ((target = String(url)), (options = init));
      throw new Error('offline');
    },
  );
  const text = '**PR #709** is ready.\n\n```sh\necho hidden\n```';
  const spoken = await rewrite({ id: 'turn', text, request: 'Summary?' }, VOICE_PROFILES[0], 'glm-5', new AbortController().signal);
  assert.deepEqual(spoken, ['PR 709 is ready.']);
  assert.equal(target, 'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(new Headers(options?.headers).get('authorization'), 'Bearer example');
  assert.equal(options?.redirect, 'error');
  const body = JSON.parse(String(options?.body));
  assert.equal(body.model, 'z-ai/glm-5');
  assert.deepEqual(JSON.parse(body.messages[1].content), { request: 'Summary?', assistantMessage: text });
  assert.ok(!String(options?.body).includes('Bearer example'));
});

test('speech omits unspoken markup, filenames and links, retaining PR references', () => {
  assert.equal(caption('[calm] Ready. <pause>'), 'Ready.');
  assert.deepEqual(speechFallback('See `PR #709`.\n\nfile.rs\n\n[https://example.org](https://example.org)'), ['See PR 709.']);
});
