import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Marked } from 'marked';
import { placeholderTags } from '../src/client/ui/markdown-tags.js';

const md = new Marked({ gfm: true, breaks: true }, placeholderTags);
const html = (src: string) => md.parse(src, { async: false }).trim();

test('a tag that is not HTML stays in the message as it was written', () => {
  assert.equal(html('Running tool: "Running <tool>"'), '<p>Running tool: &quot;Running &lt;tool&gt;&quot;</p>');
  assert.equal(html('`Map<K, V>` holds an Array<string> of <T>, says **<your-name>**.'), '<p><code>Map&lt;K, V&gt;</code> holds an Array&lt;string&gt; of &lt;T&gt;, says <strong>&lt;your-name&gt;</strong>.</p>');
  assert.equal(html('cp <source> <path>, then a <script> tag & <b>bold</b>'), '<p>cp &lt;source&gt; &lt;path&gt;, then a &lt;script&gt; tag &amp; <b>bold</b></p>');
  assert.equal(html('<tool>\nuses **this**\n</tool>'), '<p>&lt;tool&gt;<br>uses <strong>this</strong><br>&lt;/tool&gt;</p>', 'on a line of its own too');
});

test('HTML still reaches the sanitizer as HTML, also around a placeholder', () => {
  assert.equal(html('Press <kbd>Esc</kbd><br>twice'), '<p>Press <kbd>Esc</kbd><br>twice</p>');
  assert.equal(html('<details><summary>More</summary>\nRun <tool> now\n</details>'), '<details><summary>More</summary>\nRun &lt;tool&gt; now\n</details>');
  for (const kept of ['<!-- note -->', '<img src="a.png" alt="<T>">', '<svg viewBox="0 0 1 1"><path d="M0 0"/></svg>']) assert.ok(html(`${kept}\n`).includes(kept), kept);
  assert.ok(html('See <svg width="8"><path d="M0 0"/></svg> here').includes('<path d="M0 0"/></svg> here'));
});

test('an attack gains no element that was not there before', () => {
  const before = new Marked({ gfm: true, breaks: true });
  const elements = (out: string) => [...out.matchAll(/<[a-z][^>]*>/gi)].map(([tag]) => tag);
  for (const attack of [
    '<tool onclick="alert(1)"><img src=x onerror=alert(1)></tool>',
    '<x title="</x><script>alert(1)</script>">hi',
    '<scr<script>ipt>alert(1)</scr</script>ipt>',
    '<div>\n<tool a="&quot;><script>alert(1)</script>">\n</div>',
    'a <script>alert("<b>")</script> b',
    '<iframe src="javascript:alert(1)"></iframe>',
  ]) {
    const known = new Set(elements(before.parse(attack, { async: false })));
    for (const tag of elements(html(attack))) assert.ok(known.has(tag) || tag === '<p>' || tag === '<br>', `${attack} gave ${tag}`);
    assert.doesNotMatch(html(attack), /<(?:script|iframe|tool|x)\b/);
  }
});
