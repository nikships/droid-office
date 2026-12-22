import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeMessages, messageOf, resultsByCall, sessionWebUrl, toolLine } from '../src/shared/factory-sessions.js';
test('a session’s page on Factory, and its transcript’s pieces', () => {
  assert.equal(sessionWebUrl('a b'), 'https://app.factory.ai/sessions/a%20b');
  const big = 'A'.repeat(1_500_001);
  const m = messageOf({
    id: 'm',
    role: 'assistant',
    createdAt: 5,
    seq: 2,
    modelId: 'opus',
    content: [
      { type: 'thinking', thinking: 'hmm', signature: 'sig' },
      { type: 'redacted_thinking', data: 'x' },
      { type: 'text', text: '**hi**' },
      { type: 'text', text: '   ' },
      { type: 'tool_use', id: 't1', name: 'Execute', input: { command: 'npm   test', riskLevel: 'low', nested: { a: 1 } } },
      { type: 'image', source: { type: 'base64', data: 'aGk=', mediaType: 'image/png' } },
      { type: 'image', source: { type: 'base64', data: big, mediaType: 'image/png' } },
      { type: 'document', source: { name: 'spec.pdf' } },
    ],
  })!;
  void (assert.deepEqual(
    m.blocks.map((b) => b.type),
    ['thinking', 'text', 'tool_use', 'image', 'image', 'document'],
  ),
  assert.equal(m.model, 'opus'));
  assert.equal((m.blocks[4] as { data?: string }).data, undefined, 'a huge picture is left out');
  const r = messageOf({ id: 'r', role: 'tool', createdAt: 6, seq: 3, content: [{ type: 'tool_result', toolUseId: 't1', content: [{ type: 'text', text: 'ok' }, { type: 'image' }], isError: true }] })!;
  assert.deepEqual(r.blocks[0], { type: 'tool_result', toolUseId: 't1', text: 'ok', isError: true, images: 1 });
  void (assert.equal(messageOf({ id: 'h', role: 'user', hiddenFromUserViews: true, content: [{ type: 'text', text: 'x' }] }), undefined), assert.equal(messageOf({ id: 'e', role: 'user', content: [] }), undefined));
  void (assert.equal(messageOf({ role: 'user' }), undefined), assert.equal(resultsByCall([m, r]).get('t1')?.isError, true));
  const u = messageOf({ id: 'u', role: 'user', createdAt: 1, seq: 1, content: [{ type: 'text', text: 'go' }] })!;
  assert.deepEqual(
    mergeMessages([m, r], [u, { ...m, blocks: [] }]).map((x) => [x.id, x.blocks.length]),
    [
      ['u', 1],
      ['m', 0],
      ['r', 1],
    ],
    'oldest first, the later copy wins',
  );
  void (assert.equal(toolLine('Execute', { command: 'npm   test\n --x' }), 'Execute: npm test --x'), assert.equal(toolLine('Read', { file_path: '/a/b.ts' }), 'Read: /a/b.ts'));
  void (assert.equal(toolLine('Glob', { patterns: ['*.ts', '*.js'] }), 'Glob: *.ts *.js'), assert.equal(toolLine('TodoWrite', { todos: '1. x' }), 'TodoWrite'));
  void (assert.equal(toolLine('mcp_thing', { a: 1, q: 'find it' }), 'mcp_thing: find it'), assert.equal(toolLine('Execute', { command: 'x'.repeat(300) }).length, 140), assert.equal(toolLine('Other', {}), 'Other'));
});
