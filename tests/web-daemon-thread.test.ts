import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';

import {
  contextBreakdownSegments,
  contextUsagePercent,
  contextUsageTone,
  defaultRewindForkTitle,
  filterDaemonMcpServers,
  formatByteSize,
  formatContextPillLabel,
  formatElapsedCompact,
  formatPrettyJson,
  formatTokenCount,
  handoffLabel,
  isDaemonRuntime,
  isHandingOff,
  isLocalAgentWorker,
  mcpSummaryTone,
  safeExternalUrl,
} from '../src/client/daemon-rpc.js';
import { liveFrom, type LiveView } from '../src/client/ui/thread-live-view.js';
import { mountPromptCard } from '../src/client/ui/worker-thread/prompt-card.js';
import type { ThreadContext } from '../src/client/ui/worker-thread/types.js';
import type { Net } from '../src/client/net.js';
import type { WorkerInfo } from '../src/shared/protocol.js';
import type { ThreadInteractivePrompt } from '../src/shared/daemon.js';

test('runtime & local agent predicates distinguish daemon, pty, handoff, cloud, ssh, shell, remote', () => {
  assert.equal(isDaemonRuntime({ runtime: 'daemon' }), true);
  assert.equal(isDaemonRuntime({ runtime: 'pty' }), false);
  assert.equal(isDaemonRuntime({ runtime: 'handing_off_to_pty' }), false);
  assert.equal(isDaemonRuntime(undefined), false);

  assert.equal(isHandingOff({ runtime: 'handing_off_to_pty' }), true);
  assert.equal(isHandingOff({ runtime: 'handing_off_to_daemon' }), true);
  assert.equal(isHandingOff({ runtime: 'daemon' }), false);
  assert.equal(isHandingOff({ runtime: 'pty' }), false);

  assert.equal(handoffLabel('handing_off_to_pty'), 'Handing off to Raw TTY…');
  assert.equal(handoffLabel('handing_off_to_daemon'), 'Returning to Native Thread…');
  assert.equal(handoffLabel('daemon'), '');

  assert.equal(isLocalAgentWorker({ kind: 'agent' }), true);
  assert.equal(isLocalAgentWorker({ kind: 'shell' }), false);
  assert.equal(isLocalAgentWorker({ kind: 'agent', cloud: { sessionId: 's1', computerId: 'c1', computerName: 'Box', url: 'https://app.factory.ai' } }), false);
  assert.equal(isLocalAgentWorker({ kind: 'agent', ssh: { computerId: 'c1', computerName: 'Box' } }), false);
  assert.equal(isLocalAgentWorker({ kind: 'agent', remote: true }), false);
  assert.equal(isLocalAgentWorker(undefined), false);
});

test('context usage formatting, percentages, tones, and breakdown segments', () => {
  assert.equal(formatTokenCount(0), '0');
  assert.equal(formatTokenCount(-5), '0');
  assert.equal(formatTokenCount(850), '850');
  assert.equal(formatTokenCount(1_200), '1.2k');
  assert.equal(formatTokenCount(9_000), '9k');
  assert.equal(formatTokenCount(42_100), '42k');
  assert.equal(formatTokenCount(1_250_000), '1.3M');

  assert.equal(contextUsagePercent(42_000, 200_000), 21);
  assert.equal(contextUsagePercent(250_000, 200_000), 100);
  assert.equal(contextUsagePercent(10, 0), 0);

  assert.equal(contextUsageTone(70), 'healthy');
  assert.equal(contextUsageTone(71), 'warn');
  assert.equal(contextUsageTone(85), 'warn');
  assert.equal(contextUsageTone(86), 'critical');

  assert.equal(formatContextPillLabel({ modelId: 'claude-opus-4-6', usedTokens: 42_000, contextBudget: 200_000, freeTokens: 158_000 }), '42k / 200k · 21%');

  const segments = contextBreakdownSegments({
    modelId: 'claude-opus-4-6',
    usedTokens: 50_000,
    contextBudget: 200_000,
    freeTokens: 150_000,
    categories: [
      { name: 'System', tokens: 10_000, colorKey: 'system' },
      { name: 'Empty', tokens: 0 },
      { name: 'Messages', tokens: 40_000, colorKey: 'messages' },
    ],
  });
  assert.equal(segments.length, 2);
  assert.deepEqual(segments[0], { name: 'System', tokens: 10_000, percent: 5, colorKey: 'system' });
  assert.deepEqual(segments[1], { name: 'Messages', tokens: 40_000, percent: 20, colorKey: 'messages' });
});

test('byte sizes, elapsed timers, rewind titles, JSON pretty-printing, and external URL sanitization', () => {
  assert.equal(formatByteSize(0), '0 B');
  assert.equal(formatByteSize(512), '512 B');
  assert.equal(formatByteSize(4096), '4.0 KB');
  assert.equal(formatByteSize(2 * 1024 * 1024), '2.0 MB');

  assert.equal(formatElapsedCompact(10_000, 15_000), '5s');
  assert.equal(formatElapsedCompact(0, 125_000), '2m 5s');
  assert.equal(formatElapsedCompact(0, 3_600_000), '1h');
  assert.equal(formatElapsedCompact(0, 3_900_000), '1h 5m');

  assert.equal(defaultRewindForkTitle(undefined), 'Rewind fork');
  assert.equal(defaultRewindForkTitle('Fix login bug\nsecond line'), 'Rewind: Fix login bug');
  const longPrompt = 'a'.repeat(80);
  assert.equal(defaultRewindForkTitle(longPrompt).endsWith('…'), true);

  assert.deepEqual(formatPrettyJson('{"a":1,"b":[2,3]}'), {
    formatted: '{\n  "a": 1,\n  "b": [\n    2,\n    3\n  ]\n}',
    isJson: true,
  });
  assert.deepEqual(formatPrettyJson('plain text output'), { formatted: 'plain text output', isJson: false });
  assert.deepEqual(formatPrettyJson('{broken json}'), { formatted: '{broken json}', isJson: false });

  assert.equal(safeExternalUrl('https://github.com/nikships/droid-office/pull/1'), 'https://github.com/nikships/droid-office/pull/1');
  assert.equal(safeExternalUrl('http://localhost:4600'), 'http://localhost:4600/');
  assert.equal(safeExternalUrl('javascript:alert(1)'), undefined);
  assert.equal(safeExternalUrl('not-a-url'), undefined);
});

test('filterDaemonMcpServers hides colliding user droid-office when built-in session server exists and pins built-in first', () => {
  const servers = filterDaemonMcpServers([
    { name: 'linear', serverType: 'http', status: 'connected' },
    { name: 'droid-office', serverType: 'http', status: 'disconnected' },
    { name: 'droid-office-session', serverType: 'http', status: 'connected', builtIn: true },
    { name: 'firecrawl', serverType: 'sse', status: 'needs_auth' },
  ]);
  assert.deepEqual(
    servers.map((s) => ({ name: s.name, displayName: s.displayName, builtIn: s.builtIn })),
    [
      { name: 'droid-office-session', displayName: 'Droid Office', builtIn: true },
      { name: 'firecrawl', displayName: undefined, builtIn: undefined },
      { name: 'linear', displayName: undefined, builtIn: undefined },
    ],
  );

  assert.equal(mcpSummaryTone({ total: 3, connected: 3, failing: 0, needsAuth: 0 }), 'ok');
  assert.equal(mcpSummaryTone({ total: 3, connected: 2, failing: 0, needsAuth: 1 }), 'warn');
  assert.equal(mcpSummaryTone({ total: 3, connected: 1, failing: 1, needsAuth: 1 }), 'bad');
  assert.equal(mcpSummaryTone(undefined), 'ok');
});

test('liveFrom parses full daemon thread.live frames including text stream, context, queue, prompts, mcpSummary, setup, and backgroundProcesses', () => {
  const parsed = liveFrom(
    {
      t: 'thread.live',
      workerId: 'w1',
      sessionId: 's1',
      live: {
        rev: 4,
        at: 1_000,
        runtime: 'daemon',
        status: 'working',
        working: 'streaming',
        after: 'entry-3',
        stream: { kind: 'text', text: 'Streaming reply **bold**', since: 900, messageId: 'msg-4' },
        tools: [],
        settings: { model: 'claude-opus-4-6', reasoningEffort: 'high', interactionMode: 'spec' },
        context: { modelId: 'claude-opus-4-6', usedTokens: 64_000, contextBudget: 200_000, freeTokens: 136_000 },
        queue: {
          steering: [{ requestId: 'q-steer', text: 'Check tests first' }],
          queued: [{ requestId: 'q-next', text: 'Open PR after' }],
        },
        prompt: {
          kind: 'ask_user',
          requestId: 'p-1',
          questions: [{ index: 0, topic: 'Auth', question: 'Use OAuth?', options: ['Yes', 'No'], multiSelect: false }],
        },
        mcpSummary: { total: 4, connected: 3, failing: 0, needsAuth: 1 },
        setup: { running: true, lines: ['npm ci', 'done'] },
        backgroundProcesses: [{ id: 'bg-1', command: 'npm run dev', startedAt: 500, pid: 1234 }],
      },
    },
    'w1',
    's1',
    undefined,
    1_050,
  );

  assert.ok(parsed);
  assert.equal(parsed.runtime, 'daemon');
  assert.equal(parsed.skew, 50);
  assert.deepEqual(parsed.stream, { kind: 'text', text: 'Streaming reply **bold**', since: 900, messageId: 'msg-4' });
  assert.equal(parsed.settings?.interactionMode, 'spec');
  assert.equal(parsed.context?.usedTokens, 64_000);
  assert.equal(parsed.queue?.steering[0]?.requestId, 'q-steer');
  assert.equal(parsed.queue?.queued[0]?.requestId, 'q-next');
  assert.equal(parsed.prompt?.kind, 'ask_user');
  assert.equal(parsed.mcpSummary?.needsAuth, 1);
  assert.deepEqual(parsed.setup, { running: true, lines: ['npm ci', 'done'] });
  assert.equal(parsed.backgroundProcesses?.[0]?.pid, 1234);

  // Stale rev is ignored
  const stale = liveFrom({ t: 'thread.live', workerId: 'w1', sessionId: 's1', live: { rev: 4, at: 1_100, status: 'idle' } }, 'w1', 's1', parsed);
  assert.equal(stale, undefined);

  // PTY text stream without messageId is ignored, while thinking stream is accepted
  const ptyText = liveFrom({ t: 'thread.live', workerId: 'w1', sessionId: 's1', live: { rev: 5, at: 1_200, runtime: 'pty', status: 'working', stream: { kind: 'text', text: 'scraped', since: 1_100 } } }, 'w1', 's1', parsed);
  assert.equal(ptyText?.stream, undefined);
});

test('liveFrom accepts rev restarts after runtime handoffs or forceRev while dropping stale same-runtime frames', () => {
  const daemonRev20 = liveFrom(
    {
      t: 'thread.live',
      workerId: 'w1',
      sessionId: 's1',
      live: { rev: 20, at: 1000, runtime: 'daemon', status: 'idle', working: 'idle' },
    },
    'w1',
    's1',
    undefined,
  );
  assert.equal(daemonRev20?.rev, 20);

  // Stale same-runtime frame is still dropped
  assert.equal(liveFrom({ t: 'thread.live', workerId: 'w1', sessionId: 's1', live: { rev: 19, at: 1001, runtime: 'daemon', status: 'idle' } }, 'w1', 's1', daemonRev20), undefined);

  // Transition daemon -> pty with lower rev is accepted immediately
  const ptyRev1 = liveFrom({ t: 'thread.live', workerId: 'w1', sessionId: 's1', live: { rev: 1, at: 1002, runtime: 'pty', status: 'idle' } }, 'w1', 's1', daemonRev20);
  assert.equal(ptyRev1?.runtime, 'pty');
  assert.equal(ptyRev1?.rev, 1);

  // Returning to daemon with forceRev accepts lower rev after reconnect/handoff
  const daemonAsk = liveFrom(
    {
      t: 'thread.live',
      workerId: 'w1',
      sessionId: 's1',
      live: {
        rev: 1,
        at: 1003,
        runtime: 'daemon',
        status: 'waiting',
        working: 'waiting_for_tool_confirmation',
        prompt: {
          kind: 'ask_user',
          requestId: 'req-handoff-1',
          questions: [{ index: 0, question: 'Still works after handoff?', options: ['Yes', 'No'] }],
        },
      },
    },
    'w1',
    's1',
    daemonRev20,
    1003,
    { forceRev: true },
  );
  assert.equal(daemonAsk?.prompt?.kind, 'ask_user');
  assert.equal(daemonAsk?.prompt?.requestId, 'req-handoff-1');
});

class PromptFakeEl {
  tagName: string;
  className = '';
  hidden = false;
  disabled = false;
  value = '';
  innerHTML = '';
  scrollTop = 0;
  title = '';
  attrs = new Map<string, string>();
  props = new Map<string, string>();
  listeners = new Map<string, Array<(ev: unknown) => void>>();
  children: (PromptFakeEl | string)[] = [];
  style: Record<string, unknown>;

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
    this.style = {
      width: '',
      setProperty: (k: string, v: string) => this.props.set(k, v),
      getPropertyValue: (k: string) => this.props.get(k) ?? '',
    };
  }

  get classList() {
    const read = () => this.className.split(/\s+/).filter(Boolean);
    return {
      contains: (tok: string) => read().includes(tok),
      add: (...toks: string[]) => {
        const set = new Set(read());
        for (const tok of toks) if (tok) set.add(tok);
        this.className = [...set].join(' ');
      },
      remove: (...toks: string[]) => {
        const drop = new Set(toks);
        this.className = read()
          .filter((tok) => !drop.has(tok))
          .join(' ');
      },
      toggle: (tok: string, force?: boolean) => {
        const set = new Set(read());
        const on = force === undefined ? !set.has(tok) : force;
        if (on) set.add(tok);
        else set.delete(tok);
        this.className = [...set].join(' ');
        return on;
      },
    };
  }

  setAttribute(k: string, v: string) {
    if (k === 'class') this.className = v;
    else if (k === 'hidden') this.hidden = v === '' || v === 'true';
    else if (k === 'disabled') this.disabled = v === '' || v === 'true';
    else if (k === 'value') this.value = v;
    else if (k === 'title') this.title = v;
    this.attrs.set(k, v);
  }

  getAttribute(k: string): string | null {
    if (k === 'class') return this.className || null;
    if (k === 'value') return this.value;
    return this.attrs.get(k) ?? null;
  }

  addEventListener(type: string, fn: (ev: unknown) => void) {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  click() {
    if (this.disabled || this.hidden) return;
    for (const fn of this.listeners.get('click') ?? []) fn({ type: 'click', target: this });
  }

  inputText(val: string) {
    this.value = val;
    for (const fn of this.listeners.get('input') ?? []) fn({ type: 'input', target: this });
  }

  append(...nodes: (PromptFakeEl | string)[]) {
    this.children.push(...nodes);
  }

  replaceChildren(...nodes: (PromptFakeEl | string)[]) {
    this.children = [...nodes];
  }

  get textContent(): string {
    return this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join('');
  }

  set textContent(v: string) {
    this.children = v ? [v] : [];
  }

  findAll(pred: (el: PromptFakeEl) => boolean): PromptFakeEl[] {
    const out: PromptFakeEl[] = [];
    if (pred(this)) out.push(this);
    for (const c of this.children) if (c instanceof PromptFakeEl) out.push(...c.findAll(pred));
    return out;
  }

  querySelector(selector: string): PromptFakeEl | null {
    const cls = selector.startsWith('.') ? selector.slice(1) : '';
    return this.findAll((el) => (cls ? el.classList.contains(cls) : el.tagName.toLowerCase() === selector.toLowerCase()))[0] ?? null;
  }

  byClass(cls: string): PromptFakeEl[] {
    return this.findAll((el) => el.classList.contains(cls));
  }
}

function installPromptFakeDom(t: TestContext): void {
  const prevNode = Object.getOwnPropertyDescriptor(globalThis, 'Node');
  const prevDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'Node', { configurable: true, value: PromptFakeEl });
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      createElement: (tag: string) => new PromptFakeEl(tag),
      createElementNS: (_ns: string, tag: string) => new PromptFakeEl(tag),
    },
  });
  t.after(() => {
    if (prevNode) Object.defineProperty(globalThis, 'Node', prevNode);
    else Reflect.deleteProperty(globalThis, 'Node');
    if (prevDoc) Object.defineProperty(globalThis, 'document', prevDoc);
    else Reflect.deleteProperty(globalThis, 'document');
  });
}

test('mountPromptCard renders multi-question AskUser sequentially, navigates steps, submits answers, and hides outside daemon runtime', async (t) => {
  installPromptFakeDom(t);

  const requests: unknown[] = [];
  const fakeNet = {
    async request(msg: unknown) {
      requests.push(msg);
      return { ok: true };
    },
  } as unknown as Net;

  let worker: WorkerInfo = {
    id: 'w-1',
    name: 'Pixel',
    kind: 'agent',
    runtime: 'daemon',
    deskId: 'desk-1',
    color: '#ff803b',
    status: 'needs_input',
    cols: 120,
    rows: 40,
  };

  const askPrompt: ThreadInteractivePrompt = {
    kind: 'ask_user',
    requestId: 'req-seq-1',
    questions: [
      { index: 0, topic: 'Core', question: 'What does an owner do?', options: ['Hire workers', 'Play ping pong'], multiSelect: false },
      { index: 1, topic: 'Features', question: 'Pick features', options: ['Threads', 'Whiteboard'], multiSelect: true },
    ],
  };

  let live: LiveView | undefined = {
    rev: 1,
    at: 1000,
    skew: 0,
    runtime: 'daemon',
    status: 'waiting',
    working: 'waiting_for_tool_confirmation',
    tools: [],
    prompt: askPrompt,
  };

  const ctx = {
    readOnly: false,
    worker: () => worker,
    connected: () => true,
    active: () => true,
    liveView: () => live,
  } as unknown as ThreadContext;

  const ctrl = mountPromptCard({ net: fakeNet, ctx });
  ctrl.paint();
  assert.equal(ctrl.isShowing(), true);

  const root = ctrl.element as unknown as PromptFakeEl;
  // Only Question 1 is visible initially (sequential, not stacked list)
  assert.equal(root.byClass('wt-q-stage').length, 1);
  assert.equal(root.byClass('wt-prompt-q-text')[0]?.textContent, 'What does an owner do?');
  assert.equal(root.byClass('wt-q-step').length, 2);
  assert.equal(root.byClass('wt-prompt-count')[0]?.textContent, '1 of 2');
  assert.equal(root.byClass('wt-prompt-answered-pill')[0]?.textContent, '0/2 answered');

  // Answer Q1
  root.byClass('wt-prompt-option')[0].click();
  assert.equal(root.byClass('wt-prompt-answered-pill')[0]?.textContent, '1/2 answered');
  assert.equal(root.byClass('wt-q-step')[0].classList.contains('is-answered'), true);

  // Navigate to Q2 with Next
  root.byClass('wt-prompt-next')[0].click();
  assert.equal(root.byClass('wt-prompt-q-text')[0]?.textContent, 'Pick features');
  assert.equal(root.byClass('wt-prompt-count')[0]?.textContent, '2 of 2');

  // Multi-select + custom note on Q2
  root.byClass('wt-prompt-option')[0].click();
  root.byClass('wt-prompt-option')[1].click();
  (root.byClass('wt-prompt-other')[0] as PromptFakeEl).inputText('Shortcuts');
  assert.equal(root.byClass('wt-prompt-answered-pill')[0]?.textContent, 'Ready to submit');

  // Submit all answers
  root.byClass('wt-prompt-submit')[0].click();
  await Promise.resolve();
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0], {
    t: 'worker.daemon.prompt_reply',
    workerId: 'w-1',
    promptRequestId: 'req-seq-1',
    kind: 'ask_user',
    payload: {
      kind: 'ask_user',
      answers: [
        { index: 0, question: 'What does an owner do?', answer: 'Hire workers' },
        { index: 1, question: 'Pick features', answer: 'Threads, Whiteboard, Shortcuts' },
      ],
    },
  });

  // Switching to PTY hides any stale prompt card immediately
  worker = { ...worker, runtime: 'pty' };
  ctrl.paint();
  assert.equal(ctrl.isShowing(), false);

  // Returning to daemon with a live prompt brings it right back
  worker = { ...worker, runtime: 'daemon' };
  live = { ...live, rev: 2 };
  ctrl.paint();
  assert.equal(ctrl.isShowing(), true);
});
