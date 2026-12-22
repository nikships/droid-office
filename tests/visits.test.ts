import test from 'node:test';
import assert from 'node:assert/strict';
import { ASK_REPLY_MS, SEND_WAIT_MS, URGENT_WAIT_MS, Visits, independent, type VisitWorkers } from '../src/server/visits.js';
import type { DroidScreen } from '../src/server/droid-screen.js';
import { Team, type TeamWorkers } from '../src/server/team.js';
import { SUBAGENT_DEFAULTS, type AgentChoice, type WorkerInfo, type WorkerStatus } from '../src/shared/protocol.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const worker = (over: Partial<WorkerInfo> & { id: string; deskId: string }): WorkerInfo => ({
  kind: 'agent',
  name: over.id,
  color: '#fff',
  status: 'done',
  acked: true,
  createdBy: 'test',
  createdAt: 0,
  cols: 100,
  rows: 30,
  open: false,
  ...over,
});
class Fake implements VisitWorkers {
  ws = new Map<string, WorkerInfo>();
  typed: { id: string; text: string }[] = [];
  resumed: { id: string; text: string }[] = [];
  escapes: string[] = [];
  keys: { id: string; key: 'escape' | 'prompt'; at: number }[] = [];
  screens = new Map<string, DroidScreen | undefined>();
  tails = new Map<string, string>();
  refuse?: string;
  clock = () => 0;
  add(w: WorkerInfo) {
    return this.ws.set(w.id, w), w;
  }
  list() {
    return [...this.ws.values()];
  }
  get(id: string) {
    return this.ws.get(id);
  }
  tail(id: string, lines: number) {
    const t = this.tails.get(id);
    return t === undefined ? undefined : t.split('\n').slice(-lines).join('\n');
  }
  prompt(id: string, text: string) {
    if (this.refuse) return this.refuse;
    void (this.typed.push({ id, text }), this.keys.push({ id, key: 'prompt', at: this.clock() }));
    const w = this.ws.get(id);
    if (w) w.lastInputAt = this.clock();
    return undefined;
  }
  refuseResume?: string;
  resume(id: string, text: string) {
    return this.refuseResume ? this.refuseResume : (this.resumed.push({ id, text }), undefined);
  }
  turnScreen(id: string) {
    return this.screens.has(id) ? this.screens.get(id) : this.ws.get(id)?.status === 'working' ? 'busy' : 'idle';
  }
  cancelTurn(id: string) {
    return this.ws.get(id)?.status !== 'working' || this.turnScreen(id) !== 'busy' ? false : (this.escapes.push(id), this.keys.push({ id, key: 'escape', at: this.clock() }), true);
  }
}
type Reply = { status: number; body: Record<string, any> };
function rig(t: { after(fn: () => void): void }) {
  const fake = new Fake();
  let clock = 1_000_000;
  void ((fake.clock = () => clock), fake.add(worker({ id: 'pixel', deskId: 'desk-3', name: 'Pixel', createdAt: 1, task: { name: 'Fix Login', summary: 'Fixing it' }, activity: 'Editing auth.ts', status: 'working' })));
  void (fake.add(worker({ id: 'nibble', deskId: 'desk-9', name: 'Nibble', createdAt: 2 })), fake.add(worker({ id: 'byte', deskId: 'desk-4', name: 'Byte', createdAt: 3, lead: 'pixel' })));
  void (fake.add(worker({ id: 'dot', deskId: 'desk-10', name: 'Dot', createdAt: 4 })), fake.add(worker({ id: 'sh', deskId: 'desk-5', name: 'Shell 🐚', kind: 'shell', createdAt: 5 })));
  fake.tails.set('nibble', 'line 1\nline 2\n$ npm test\nok');
  const settings = { on: true };
  const toasts: string[] = [];
  const visits = new Visits(fake, { on: () => settings.on, toast: (text) => toasts.push(text), now: () => clock });
  t.after(() => visits.stop());
  const r = {
    fake,
    visits,
    settings,
    toasts,
    get now() {
      return clock;
    },
    call(caller: string, body: Record<string, unknown>): Reply {
      const w = fake.get(caller);
      if (!w) throw new Error(`no ${caller}`);
      return visits.handle(w, body) as Reply;
    },
    advance(ms: number) {
      const end = clock + ms;
      while (clock < end) void ((clock = Math.min(end, clock + 250)), visits.tick(clock));
    },
    set(id: string, status: WorkerStatus) {
      const w = fake.get(id)!;
      void ((w.status = status), visits.onWorker({ ...w }));
    },
  };
  return r;
}
test('worker arrivals, status changes and departures never prompt independent workers automatically', (t) => {
  const r = rig(t);
  const newcomer = r.fake.add(worker({ id: 'newcomer', deskId: 'desk-11' }));
  void (r.visits.onWorker(newcomer), r.set('nibble', 'working'), r.set('nibble', 'done'), r.visits.onWorkerGone(newcomer.id), r.advance(60_000), assert.deepEqual(r.fake.typed, []), assert.deepEqual(r.fake.resumed, []));
  assert.deepEqual(r.toasts, []);
});
test('the roster lists only the independent workers on this floor: no subagents, no shells, none from other floors', (t) => {
  const r = rig(t);
  const res = r.call('pixel', { action: 'roster' });
  void (assert.equal(res.status, 200), assert.deepEqual(res.body.you, { id: 'pixel', name: 'Pixel', desk: 'Desk 3' }));
  assert.deepEqual(
    res.body.roster.map((w: { name: string }) => w.name),
    ['Pixel', 'Nibble', 'Dot'],
  );
  assert.deepEqual(res.body.roster[0], { id: 'pixel', name: 'Pixel', desk: 'Desk 3', status: 'working', busy: true, task: 'Fix Login', activity: 'Editing auth.ts', you: true });
  void (assert.deepEqual(res.body.roster[1], { id: 'nibble', name: 'Nibble', desk: 'Desk 9', status: 'done', busy: false }), assert.equal(independent(r.fake.get('pixel')!), true));
  void (assert.equal(independent(r.fake.get('byte')!), false), assert.equal(independent({ ...r.fake.get('byte')!, lead: undefined }), true));
  const other = new Fake();
  other.add(worker({ id: 'zed', deskId: 'desk-1', name: 'Zed' }));
  const upstairs = new Visits(other, { on: () => true });
  const theirs = upstairs.handle(other.get('zed')!, { action: 'roster' }) as Reply;
  assert.deepEqual(
    theirs.body.roster.map((w: { name: string }) => w.name),
    ['Zed'],
  );
  assert.equal((upstairs.handle(other.get('zed')!, { action: 'visit', kind: 'tell', worker: 'Nibble', text: 'hi' }) as Reply).status, 404);
  assert.equal(r.call('pixel', { action: 'visit', kind: 'tell', worker: 'zed', text: 'hi' }).status, 404);
});
test('subagents, other workers’ subagents and a turned-off office get a clear refusal', (t) => {
  const r = rig(t);
  for (const action of ['whoami', 'roster', 'visit', 'look', 'reply']) {
    const res = r.call('byte', { action, kind: 'tell', worker: 'Nibble', text: 'hi', visit: 'v-1' });
    void (assert.equal(res.status, 403, action), assert.match(res.body.error, /You're a subagent of Pixel: subagents don't visit other workers or see the roster/));
  }
  const target = r.call('nibble', { action: 'visit', kind: 'tell', worker: 'Byte', text: 'x' });
  void (assert.equal(target.status, 403), assert.match(target.body.error, /Byte is a subagent: subagents can't be visited/));
  assert.equal(r.call('nibble', { action: 'visit', kind: 'tell', worker: 'byte', text: 'x' }).status, 403, 'by id too');
  assert.match(r.call('nibble', { action: 'visit', kind: 'tell', worker: 'Shell 🐚', text: 'x' }).body.error, /isn't an agent at a desk here/);
  void (assert.match(r.call('sh', { action: 'roster' }).body.error, /Only agents at a desk/), assert.match(r.call('pixel', { action: 'visit', kind: 'tell', worker: 'pixel', text: 'x' }).body.error, /That's you/));
  assert.match(r.call('pixel', { action: 'visit', kind: 'tell', worker: 'Nobody', text: 'x' }).body.error, /No one called Nobody/);
  assert.match(r.call('pixel', { action: 'visit', kind: 'tell', text: 'x' }).body.error, /Name the worker/);
  assert.match(r.call('pixel', { action: 'visit', kind: 'dance', worker: 'Nibble' }).body.error, /A visit is one of tell, ask, handoff/);
  assert.match(r.call('pixel', { action: 'visit', kind: 'ask', worker: 'Nibble', text: '  ' }).body.error, /Give the question in visit_message/);
  assert.match(r.call('pixel', { action: 'look', worker: 'Dot' }).body.error, /Dot has no terminal yet/);
  assert.match(r.call('pixel', { action: 'visit', kind: 'look', worker: 'Nibble' }).body.error, /A visit is one of/, 'a look is its own action, not a kind of visit');
  void (assert.match(r.call('pixel', { action: 'nope' }).body.error, /Unknown action/), (r.settings.on = false));
  for (const action of ['whoami', 'roster', 'visit', 'look', 'reply']) {
    const res = r.call('pixel', { action, kind: 'tell', worker: 'Nibble', text: 'hi', visit: 'v-1' });
    void (assert.equal(res.status, 403, action), assert.match(res.body.error, /Visits between workers are turned off in this office \(⚙️ Settings → Subagents & visits → Visits\)/));
  }
  void (assert.deepEqual(r.toasts, [], 'nothing was announced'), assert.deepEqual(r.fake.typed, []));
});
test('a look reads the host screen at once, without a visit or anything typed in', (t) => {
  const r = rig(t);
  const res = r.call('pixel', { action: 'look', worker: 'nibble', lines: 2 });
  void (assert.equal(res.status, 200), assert.deepEqual(res.body, { host: 'Nibble', text: '$ npm test\nok' }));
  void (assert.equal(r.fake.typed.length, 0, 'nothing is typed into the host'), assert.deepEqual(r.toasts, []));
});
test('a normal tell to a busy host goes in at once as a steer, with no Escape and no queueing for the turn to end', (t) => {
  const r = rig(t);
  r.set('nibble', 'working');
  const { visit, ...res } = r.call('pixel', { action: 'visit', kind: 'tell', worker: 'Nibble', text: 'I renamed auth.ts to session.ts' }).body;
  void (assert.match(visit, /^v-[a-f0-9]{8}$/), assert.deepEqual(res, { kind: 'tell', host: { id: 'nibble', name: 'Nibble', desk: 'Desk 9' }, delivered: true }));
  void (assert.equal(r.fake.typed.length, 1, 'in at once, while it still works'), assert.deepEqual(r.fake.escapes, [], 'a normal message never cancels a turn'));
  const { text } = r.fake.typed[0];
  assert.match(text, /^Droid Office delivery: message from Pixel \(Desk 3\), a worker, not the owner\n+## Worker message\n```text\nI renamed auth\.ts to session\.ts\n```\n\n## Office guidance\n/);
  void (assert.match(text, /`visit_message` \(name Pixel, kind "tell"\)/), assert.doesNotMatch(text, /urgent/i));
  assert.deepEqual(r.toasts, ['💬 Pixel told Nibble: “I renamed auth.ts to session.ts”']);
});
test('a tell that cannot go in yet is left queued, holds its sender back a moment, and goes in as soon as the host can take it', (t) => {
  const r = rig(t);
  r.set('nibble', 'needs_input');
  const res = r.call('pixel', { action: 'visit', kind: 'tell', worker: 'Nibble', text: 'I renamed auth.ts to session.ts' });
  void (assert.equal(res.body.queued, true), assert.equal(res.body.delivered, undefined), assert.deepEqual(r.call('pixel', { action: 'whoami' }).body.visiting, { visit: res.body.visit, host: 'Nibble', kind: 'tell' }));
  void (assert.equal(r.call('nibble', { action: 'whoami' }).body.queued, 1), assert.equal(r.call('dot', { action: 'roster' }).body.roster[0].visiting, 'Nibble'));
  const second = r.call('pixel', { action: 'visit', kind: 'tell', worker: 'Dot', text: 'not yet' });
  void (assert.equal(second.status, 409), assert.match(second.body.error, /already on a visit to Nibble/), r.advance(SEND_WAIT_MS));
  void (assert.equal(r.fake.typed.length, 0, 'not while it waits on the owner'), assert.equal(r.call('pixel', { action: 'visit', kind: 'tell', worker: 'Dot', text: 'now' }).body.delivered, true, 'its sender carries on'));
  void (r.set('nibble', 'done'), r.advance(250), assert.equal(r.fake.typed.length, 2), assert.match(r.fake.typed[1].text, /I renamed auth\.ts to session\.ts/));
});
test('a tell to a host at rest goes straight in, and a sleeping host is woken with it', (t) => {
  const r = rig(t);
  const res = r.call('pixel', { action: 'visit', kind: 'handoff', worker: 'Nibble', text: 'Write tests for session.ts', title: 'Session tests' });
  void (assert.equal(res.body.delivered, true), assert.equal(r.fake.typed.length, 1));
  assert.match(r.fake.typed[0].text, /^Droid Office delivery: handoff from Pixel \(Desk 3\), a worker, not the owner\n+## Worker message\n```text\nTask: Session tests\nWrite tests for session\.ts\n```\n\n## Office guidance/);
  void (r.set('dot', 'offline'), assert.equal(r.call('pixel', { action: 'visit', kind: 'tell', worker: 'Dot', text: 'wake up' }).body.delivered, true), assert.equal(r.fake.resumed.length, 1));
  assert.match(r.fake.resumed[0].text, /wake up/);
});
test('an urgent message to a busy host: one Escape, then the message as a new prompt once the turn stops', (t) => {
  const r = rig(t);
  r.set('nibble', 'working');
  const res = r.call('pixel', { action: 'visit', kind: 'tell', worker: 'Nibble', text: 'Stop: main is broken', urgent: true });
  void (assert.equal(res.body.queued, true), assert.deepEqual(r.fake.escapes, ['nibble'], 'one Escape goes in at once'), assert.equal(r.fake.typed.length, 0, 'not while the turn is still on screen'), r.advance(1000));
  void (assert.equal(r.fake.typed.length, 0), r.fake.screens.set('nibble', 'idle'), r.advance(250), assert.equal(r.fake.typed.length, 1));
  void (assert.deepEqual(
    r.fake.keys.map((k) => [k.id, k.key]),
    [
      ['nibble', 'escape'],
      ['nibble', 'prompt'],
    ],
  ),
  assert.ok(r.fake.keys[1].at > r.fake.keys[0].at, 'the prompt goes in after the Escape'));
  assert.match(r.fake.typed[0].text, /Delivery: urgent\. The sender requested cancellation of your running turn\./);
  assert.match(r.toasts.join('\n'), /Pixel told Nibble \(urgent\)/);
});
test('an urgent message goes in once the status says the turn ended, or after 5 seconds anyway', (t) => {
  const r = rig(t);
  void (r.set('nibble', 'working'), r.call('pixel', { action: 'visit', kind: 'tell', worker: 'Nibble', text: 'one', urgent: true }), assert.deepEqual(r.fake.escapes, ['nibble']));
  void (r.set('nibble', 'done'),
  r.advance(250),
  assert.deepEqual(
    r.fake.typed.map((x) => x.id),
    ['nibble'],
    'the status left working',
  ),
  r.set('dot', 'working'));
  r.call('pixel', { action: 'visit', kind: 'tell', worker: 'Dot', text: 'two', urgent: true });
  assert.deepEqual(r.fake.escapes, ['nibble', 'dot'], 'one Escape each, never a second');
  const escaped = r.fake.keys.at(-1)!.at;
  void (r.advance(URGENT_WAIT_MS - 250), assert.equal(r.fake.typed.length, 1, 'not before 5 seconds'), r.advance(250), assert.equal(r.fake.typed.length, 2), assert.equal(r.fake.keys.at(-1)!.key, 'prompt'));
  void (assert.equal(r.fake.keys.at(-1)!.at - escaped, URGENT_WAIT_MS), assert.deepEqual(r.fake.escapes, ['nibble', 'dot']));
});
test('an urgent message to a host at rest goes straight in, with no Escape before it', (t) => {
  const r = rig(t);
  void (r.call('pixel', { action: 'visit', kind: 'tell', worker: 'Nibble', text: 'now', urgent: true }), assert.equal(r.fake.typed.length, 1));
  void (assert.deepEqual(r.fake.escapes, []), r.set('dot', 'working'), r.fake.screens.set('dot', 'idle'));
  void (r.call('pixel', { action: 'visit', kind: 'tell', worker: 'Dot', text: 'now', urgent: true }), assert.equal(r.fake.typed.length, 2), assert.deepEqual(r.fake.escapes, []));
});
test('an urgent message goes in ahead of the normal ones already waiting', (t) => {
  const r = rig(t);
  void (r.set('nibble', 'needs_input'), r.call('pixel', { action: 'visit', kind: 'tell', worker: 'Nibble', text: 'whenever' }), r.call('dot', { action: 'visit', kind: 'tell', worker: 'Nibble', text: 'right now', urgent: true }));
  void (r.set('nibble', 'done'), r.advance(250), assert.match(r.fake.typed[0].text, /right now/), r.advance(20_000), assert.match(r.fake.typed[1].text, /whenever/));
});
test('an urgent message waits for a permission prompt, even one the status has not caught', (t) => {
  const r = rig(t);
  void (r.set('nibble', 'needs_input'), r.call('pixel', { action: 'visit', kind: 'tell', worker: 'Nibble', text: 'again', urgent: true }), r.advance(URGENT_WAIT_MS + 1000));
  void (assert.equal(r.fake.typed.length, 0), assert.deepEqual(r.fake.escapes, []), r.set('nibble', 'working'), r.fake.screens.set('nibble', 'asking'), r.advance(URGENT_WAIT_MS + 1000));
  void (assert.equal(r.fake.typed.length, 0, 'Enter would answer the dialog'), assert.deepEqual(r.fake.escapes, []), r.fake.screens.set('nibble', 'busy'), r.advance(250));
  assert.deepEqual(r.fake.escapes, ['nibble'], 'answered, the turn goes on, and the Escape goes in');
});
test('a queued answer that later fails to go in reopens the question for the host', (t) => {
  const r = rig(t);
  const id = r.call('pixel', { action: 'visit', kind: 'ask', worker: 'Nibble', text: 'Which port?' }).body.visit;
  r.fake.screens.set('pixel', 'asking');
  void (assert.equal(r.call('nibble', { action: 'reply', visit: id, text: '5173' }).body.queued, true, 'a dialog holds the answer back'), r.set('pixel', 'exited'), (r.fake.refuseResume = 'its worktree is missing'));
  void (r.fake.screens.set('pixel', 'idle'), r.advance(250), assert.match(r.toasts.at(-1) ?? '', /Couldn't get Nibble's answer to Pixel: its worktree is missing\. The question is open again/));
  r.fake.refuseResume = undefined;
  const again = r.call('nibble', { action: 'reply', visit: id, text: '5173' });
  void (assert.equal(again.status, 200, 'the host can answer again'), assert.equal(r.fake.resumed.at(-1)?.id, 'pixel'), assert.match(r.fake.resumed.at(-1)?.text ?? '', /answer from Nibble/));
});
test('asks expire 30 minutes after delivery, or before delivery if a blocked session never recovers', (t) => {
  const r = rig(t);
  r.set('nibble', 'working');
  const id = r.call('pixel', { action: 'visit', kind: 'ask', worker: 'Nibble', text: 'Quick one?' }).body.visit;
  void (r.advance(ASK_REPLY_MS), assert.match(r.call('nibble', { action: 'reply', visit: id, text: 'late' }).body.error, /This ask expired/));
  const q = rig(t);
  q.set('nibble', 'needs_input');
  const queued = q.call('pixel', { action: 'visit', kind: 'ask', worker: 'Nibble', text: 'Still there?' }).body.visit;
  void (q.advance(ASK_REPLY_MS + 250), q.set('nibble', 'done'), q.advance(250), assert.deepEqual(q.fake.typed, [], 'an expired queued question never enters the recovered session'));
  void (assert.match(q.call('nibble', { action: 'reply', visit: queued, text: 'late' }).body.error, /This ask expired/), assert.equal(ASK_REPLY_MS, 30 * 60_000));
});
test('two questions for one host go in in turn and are answered separately, never mixed', (t) => {
  const r = rig(t);
  const a = r.call('pixel', { action: 'visit', kind: 'ask', worker: 'Nibble', text: 'First?' }).body.visit;
  const second = r.call('dot', { action: 'visit', kind: 'ask', worker: 'Nibble', text: 'Second?' }).body;
  void (assert.equal(second.queued, true), assert.equal(r.fake.typed.length, 1, 'one message at a time'), assert.match(r.fake.typed[0].text, /Pixel \(Desk 3\)[\s\S]*First\?/), assert.ok(r.fake.typed[0].text.includes(a)));
  void (r.advance(5000), assert.equal(r.fake.typed.length, 1, 'the other waits for the turn the first started'), r.set('nibble', 'working'), r.advance(1000), r.set('nibble', 'done'), r.advance(250));
  const questions = r.fake.typed.filter((note) => note.id === 'nibble');
  void (assert.equal(questions.length, 2), assert.match(questions[1].text, /Dot \(Desk 10\)[\s\S]*Second\?/), assert.ok(questions[1].text.includes(second.visit)));
  void (r.call('nibble', { action: 'reply', visit: second.visit, text: 'Yes' }), assert.equal(r.fake.typed.at(-1)?.id, 'dot'), r.call('nibble', { action: 'reply', visit: a, text: 'No' }), assert.equal(r.fake.typed.at(-1)?.id, 'pixel'));
  const c = rig(t);
  void (c.call('pixel', { action: 'visit', kind: 'tell', worker: 'Nibble', text: 'one' }), c.call('dot', { action: 'visit', kind: 'tell', worker: 'Nibble', text: 'two' }));
  void (assert.equal(c.fake.typed.length, 1), c.advance(15_000), assert.equal(c.fake.typed.length, 2, 'a host that never starts a turn does not hold the next one for good'));
});
test('a host or visitor leaving before delivery ends the visit cleanly', (t) => {
  const r = rig(t);
  r.set('nibble', 'needs_input');
  void (r.call('pixel', { action: 'visit', kind: 'ask', worker: 'Nibble', text: 'Hm?' }), r.call('dot', { action: 'visit', kind: 'tell', worker: 'Nibble', text: 'fyi' }));
  const left = r.fake.get('nibble')!;
  void (r.fake.ws.delete('nibble'), r.visits.onWorkerGone('nibble'));
  for (const id of ['pixel', 'dot']) assert.equal(r.call(id, { action: 'whoami' }).body.visiting, undefined, 'both are free to visit someone else');
  void (r.fake.add({ ...left, status: 'done' }), r.advance(1000), assert.deepEqual(r.fake.typed, []));
  const q = rig(t);
  void (q.set('nibble', 'needs_input'), q.call('pixel', { action: 'visit', kind: 'tell', worker: 'Nibble', text: 'later' }), q.fake.ws.delete('pixel'), q.visits.onWorkerGone('pixel'), q.set('nibble', 'done'), q.advance(1000));
  assert.equal(q.fake.typed.length, 0);
  const f = rig(t);
  f.fake.refuse = 'Worker is not running';
  const bad = f.call('pixel', { action: 'visit', kind: 'tell', worker: 'Nibble', text: 'x' });
  void (assert.equal(bad.status, 409), assert.match(bad.body.error, /Couldn't get it to Nibble: Worker is not running/), assert.deepEqual(f.toasts, []), (f.fake.refuse = undefined));
  assert.equal(f.call('pixel', { action: 'visit', kind: 'tell', worker: 'Nibble', text: 'x' }).body.delivered, true, 'and the sender can try again');
});
test('turning visits off cancels what is still queued and closes open questions', (t) => {
  for (const kind of ['tell', 'ask', 'handoff']) {
    const r = rig(t);
    void (r.set('nibble', 'needs_input'), r.call('pixel', { action: 'visit', kind, worker: 'Nibble', text: 'never deliver' }), (r.settings.on = false), r.advance(250), (r.settings.on = true));
    void (r.set('nibble', 'done'), r.advance(30_000), assert.equal(r.fake.typed.length, 0, kind));
  }
  const r = rig(t);
  const id = r.call('pixel', { action: 'visit', kind: 'ask', worker: 'Nibble', text: 'x' }).body.visit;
  void ((r.settings.on = false), r.advance(250), (r.settings.on = true), assert.match(r.call('nibble', { action: 'reply', visit: id, text: 'y' }).body.error, /Visits were turned off/));
});
test('a dialog on screen blocks normal and urgent delivery even while the status still says done', (t) => {
  for (const urgent of [false, true]) {
    const r = rig(t);
    void (r.fake.screens.set('nibble', 'asking'), r.call('pixel', { action: 'visit', kind: 'tell', worker: 'Nibble', text: 'wait for the owner', urgent }), r.advance(1000));
    void (assert.equal(r.fake.typed.length, 0), assert.deepEqual(r.fake.escapes, []), r.fake.screens.set('nibble', 'idle'), r.advance(250), assert.equal(r.fake.typed.length, 1));
  }
});
test('a delivered ask leaves its asker free to visit someone else while the answer is out', (t) => {
  const r = rig(t);
  const first = r.call('pixel', { action: 'visit', kind: 'ask', worker: 'Nibble', text: 'Which port?' }).body.visit;
  const next = r.call('pixel', { action: 'visit', kind: 'ask', worker: 'Dot', text: 'Still time?' });
  void (assert.equal(next.body.delivered, true), assert.equal(r.call('dot', { action: 'reply', visit: next.body.visit, text: 'Yes' }).status, 200), r.advance(20 * 60_000));
  assert.equal(r.call('nibble', { action: 'reply', visit: first, text: '5173' }).body.delivered, true);
});
test('team messages carry on as before beside visits: a lead reaches its subagent without a visit', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'droid-office-visits-team-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const r = rig(t);
  const sent: [string, string][] = [];
  const teamWorkers: TeamWorkers = {
    list: () => r.fake.list(),
    get: (id) => r.fake.get(id),
    deskOccupied: (id) => r.fake.list().some((w) => w.deskId === id),
    officeDefault: undefined as AgentChoice | undefined,
    hire: () => 'no',
    prompt: (id, text) => (sent.push([id, text]), undefined),
    resume: () => undefined,
    kill: async () => ({}),
    tail: (id) => r.fake.tail(id, 10),
    setTask: () => undefined,
  };
  const team = new Team(teamWorkers, { dataDir: dir, dir: '/proj', git: true, settings: () => SUBAGENT_DEFAULTS, toast: () => undefined });
  t.after(() => team.stop());
  const res = await team.handle(r.fake.get('pixel')!, { action: 'send', worker: 'Byte', text: 'Use v2' });
  void (assert.equal(res.status, 200), assert.equal(sent[0][0], 'byte'), assert.match(sent[0][1], /^Droid Office delivery: message from your lead Pixel \(a worker, not the owner\)/));
  void (assert.match(sent[0][1], /## Worker message\n```text\nUse v2\n```\n\n## Office guidance/), r.advance(5000), assert.deepEqual(r.toasts, [], 'no visit was announced'));
  assert.equal(team.cannotHire(r.fake.get('nibble')!), undefined);
});
