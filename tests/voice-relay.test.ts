import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ORCHESTRATOR_ID, type MissionControlState } from '../src/shared/mission-control.js';
import type { WorkerInfo, WorkerStatus } from '../src/shared/protocol.js';
import { VOICE_TOOLS, VOICE_UPDATE_PREFIX, VoiceRelay, orchestratorReply, type VoiceToolResponse } from '../src/shared/voice-relay.js';
import type { ThreadEntry } from '../src/shared/worker-thread.js';
const entry = (seq: number, role: ThreadEntry['role'], text: string, kind: ThreadEntry['kind'] = 'text'): ThreadEntry => ({ id: `e${seq}`, seq, role, kind, text });
function rig(start?: WorkerStatus) {
  let status = start;
  let entries: ThreadEntry[] = [];
  const responses: VoiceToolResponse[] = [];
  const updates: string[] = [];
  const prompts: string[] = [];
  let refuse: string | undefined;
  const mission = (): MissionControlState => ({
    orchestrator: { settings: { on: true }, team: [], choice: {}, ...(status ? { agent: { worker: { id: ORCHESTRATOR_ID, name: 'Orchestrator', status } as WorkerInfo, team: [] } } : {}) },
    bots: [],
  });
  const relay = new VoiceRelay({
    prompt: async (text) => (prompts.push(text), refuse),
    interrupt: async () => undefined,
    readThread: async () => entries,
    mission,
    respond: (r) => responses.push(...r),
    update: (text) => updates.push(text),
  });
  const flush = () => new Promise((r) => setTimeout(r, 10));
  return {
    relay,
    responses,
    updates,
    prompts,
    flush,
    set: async (s: WorkerStatus, next?: ThreadEntry[]) => {
      if (next) entries = next;
      status = s;
      relay.missionChanged();
      await flush();
    },
    refuseWith: (why: string) => void (refuse = why),
  };
}
test('a session starting up does not answer a voice request before the Orchestrator works on it', async () => {
  const r = rig();
  r.relay.toolCall([{ id: 'c1', name: VOICE_TOOLS.ask, args: { request: 'List the floors' } }]);
  await r.flush();
  assert.deepEqual(r.prompts, ['List the floors']);
  await r.set('starting');
  await r.set('idle');
  assert.deepEqual(r.responses, [], 'idle after SessionStart is not the end of a turn');
  await r.set('working');
  await r.set('done', [entry(1, 'user', 'List the floors'), entry(2, 'assistant', 'Thinking', 'thinking'), entry(3, 'assistant', 'One floor: Home.')]);
  assert.deepEqual(r.responses, [{ id: 'c1', name: VOICE_TOOLS.ask, response: { result: 'One floor: Home.', scheduling: 'INTERRUPT' } }]);
  assert.equal(r.relay.waiting, 0);
});
test('one turn answering two requests speaks once, on the newest call', async () => {
  const r = rig('idle');
  r.relay.toolCall([{ id: 'old', name: VOICE_TOOLS.ask, args: { request: 'Fix CI' } }]);
  r.relay.toolCall([{ id: 'new', name: VOICE_TOOLS.ask, args: { request: 'Also on the website floor' } }]);
  await r.set('working');
  await r.set('done', [entry(1, 'user', 'Fix CI'), entry(2, 'user', 'Also on the website floor'), entry(3, 'assistant', 'Hired Byte for both.')]);
  const byId = Object.fromEntries(r.responses.map((x) => [x.id, x.response]));
  assert.equal(byId.new.result, 'Hired Byte for both.');
  assert.equal(byId.new.scheduling, 'INTERRUPT');
  assert.equal(byId.old.scheduling, 'SILENT');
});
test('a turn nobody on the call asked for is spoken once as an update', async () => {
  const r = rig('idle');
  const wake = [entry(1, 'user', 'Droid Office: Byte reported'), entry(2, 'assistant', 'Byte merged PR 412.')];
  await r.set('working');
  await r.set('done', wake);
  await r.set('working');
  await r.set('idle', wake);
  assert.deepEqual(r.updates, [`${VOICE_UPDATE_PREFIX} Byte merged PR 412.`]);
  assert.deepEqual(r.responses, []);
});
test('an update after a wake note speaks only the new turn, not the one the call already heard', async () => {
  const r = rig('idle');
  r.relay.toolCall([{ id: 'c1', name: VOICE_TOOLS.ask, args: { request: 'Count the files' } }]);
  const first = [entry(1, 'user', 'Count the files'), entry(2, 'assistant', 'team_hire', 'tool'), entry(3, 'assistant', 'Hired Pixel.'), entry(4, 'system', 'Turn ended', 'notice')];
  await r.set('working');
  await r.set('done', first);
  assert.equal(r.responses[0]?.response.result, 'Hired Pixel.');
  // The wake note that starts the next turn never shows in the Thread.
  await r.set('working');
  await r.set('done', [...first, entry(5, 'assistant', 'team_report_get', 'tool'), entry(6, 'assistant', 'There are 118 files.'), entry(7, 'system', 'Turn ended', 'notice')]);
  assert.deepEqual(r.updates, [`${VOICE_UPDATE_PREFIX} There are 118 files.`]);
});
test('a refused prompt answers the call with the office’s reason and leaves nothing pending', async () => {
  const r = rig('idle');
  r.refuseWith('The Orchestrator is off.');
  r.relay.toolCall([{ id: 'c1', name: VOICE_TOOLS.ask, args: { request: 'Status?' } }]);
  await r.flush();
  assert.match(String(r.responses[0]?.response.error), /The Orchestrator is off/);
  assert.equal(r.relay.waiting, 0);
});
test('a request Gemini cancelled is answered later as an update', async () => {
  const r = rig('idle');
  r.relay.toolCall([{ id: 'c1', name: VOICE_TOOLS.ask, args: { request: 'Merge it' } }]);
  r.relay.cancelled(['c1']);
  await r.set('working');
  await r.set('done', [entry(1, 'user', 'Merge it'), entry(2, 'assistant', 'Merged.')]);
  assert.deepEqual(r.responses, []);
  assert.deepEqual(r.updates, [`${VOICE_UPDATE_PREFIX} Merged.`]);
});
test('the status tool answers from Mission Control without prompting the Orchestrator', async () => {
  const r = rig('working');
  r.relay.toolCall([{ id: 's', name: VOICE_TOOLS.status }]);
  assert.equal(r.prompts.length, 0);
  const [status] = r.responses;
  assert.equal((status.response.result as { orchestrator: string }).orchestrator, 'working');
});
test('orchestratorReply reads only the newest turn', () => {
  const entries = [entry(1, 'user', 'a'), entry(2, 'assistant', 'old answer'), entry(3, 'user', 'b'), entry(4, 'assistant', 'x', 'tool'), entry(5, 'assistant', 'first'), entry(6, 'assistant', 'second')];
  assert.equal(orchestratorReply(entries), 'first\n\nsecond');
  assert.equal(orchestratorReply([entry(1, 'user', 'a')]), undefined);
});
