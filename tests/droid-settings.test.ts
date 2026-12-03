import assert from 'node:assert/strict';
import test from 'node:test';
import type { Net } from '../src/client/net.js';
import type { ClientMsg } from '../src/shared/protocol.js';
import { emptySetupState } from '../src/shared/setup.js';

class Element {
  children: (Element | string)[] = [];
  attrs: Record<string, string> = {};
  events = new Map<string, (e?: unknown) => void>();
  classes = new Set<string>();
  className = '';
  textContent = '';
  checked = false;
  title = '';
  classList = { toggle: (name: string, on: boolean) => (on ? this.classes.add(name) : this.classes.delete(name)) };
  constructor(readonly tag: string) {}
  append(...children: (Element | string)[]) {
    this.children.push(...children);
  }
  replaceChildren(...children: (Element | string)[]) {
    this.children = children;
  }
  setAttribute(key: string, value: string) {
    this.attrs[key] = value;
  }
  addEventListener(key: string, fn: (e?: unknown) => void) {
    this.events.set(key, fn);
  }
  all(): Element[] {
    return [this, ...this.children.flatMap((c) => (typeof c === 'string' ? [] : c.all()))];
  }
  text(): string {
    return this.textContent + this.children.map((c) => (typeof c === 'string' ? c : c.text())).join(' ');
  }
}

const globals = globalThis as unknown as Record<string, unknown>;
globals.Node = Element;
globals.document = { createElement: (tag: string) => new Element(tag) };

test('Droid settings offers sign-in until the account is connected', async () => {
  const { store } = await import('../src/client/state.js');
  const { droidSettings } = await import('../src/client/ui/droid-settings.js');
  const sent: ClientMsg[] = [];
  const net = { send: (msg: ClientMsg) => sent.push(msg) } as unknown as Net;
  const state = emptySetupState();
  state.droid = { ...state.droid, path: '/opt/droid', version: '1.7.1', busy: null, signedIn: false };
  store.apply({ t: 'setup', state });
  const settings = droidSettings(net);
  const nodes = [settings.parts.desc, settings.parts.control, ...settings.parts.below] as unknown as Element[];
  const all = () => nodes.flatMap((n) => n.all());
  const signIn = all().find((n) => n.tag === 'button' && n.text() === 'Sign in');
  assert.ok(signIn);
  signIn.events.get('click')!();
  assert.deepEqual(sent.pop(), { t: 'setup.droid.signIn' });
  store.apply({ t: 'setup', state: { ...state, droid: { ...state.droid, signedIn: true, account: 'o***@example.com' } } });
  assert.match(nodes[0].text(), /signed in as o\*\*\*@example\.com/);
  assert.ok(!all().some((n) => n.tag === 'button' && n.text() === 'Sign in'));
  settings.dispose();
});
