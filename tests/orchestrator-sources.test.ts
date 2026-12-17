import test from 'node:test';
import assert from 'node:assert/strict';
import { ACCEPTED_TTL_MS, SubmissionLog, promptLines } from '../src/server/orchestrator-sources.js';
import { floorHint, voiceSourceContext } from '../src/shared/prompts.js';
const clock = () => {
  let now = 1_000;
  return { now: () => now, tick: (ms: number) => void (now += ms) };
};
test('a submission is matched whole, however Droid evened out its spaces and line endings', () => {
  const log = new SubmissionLog();
  log.accept('  Merge PR  twelve\r\n\r\n\r\nthen   tell Kai ', 'speech');
  assert.equal(promptLines('  Merge PR  twelve\r\n\r\n\r\nthen   tell Kai '), 'Merge PR twelve\n\nthen tell Kai');
  assert.deepEqual(log.match('Merge PR twelve\n\nthen tell Kai'), { parts: 1, spoken: [0] });
  assert.equal(log.size, 0, 'a matched message is taken');
  assert.equal(log.match('Merge PR twelve\n\nthen tell Kai'), undefined, 'and matches nothing again');
});
test('messages Droid joined at line breaks are told apart, typed and spoken, in order', () => {
  const log = new SubmissionLog();
  void (log.accept('Merge PR 12', 'speech'), log.accept('Also run the tests', 'typed'), log.accept('No, PR 13 instead', 'speech'));
  assert.deepEqual(log.match('Merge PR 12\n\nAlso run the tests\nNo, PR 13 instead'), { parts: 3, spoken: [0, 2] });
  void (log.accept('Merge PR 12', 'speech'), log.accept('No, PR 13 instead', 'speech'));
  assert.deepEqual(log.match('Merge PR 12\n\nNo, PR 13 instead'), { parts: 2, spoken: [0, 1] }, 'a spoken correction rides with the request it corrects');
  void (log.accept('Check CI', 'typed'), log.accept('Deploy it', 'typed'));
  assert.equal(log.match('Check CI\n\nDeploy it'), undefined, 'typed text gets no source guidance');
});
test('a message only matches up to a line break, never mid-line', () => {
  const log = new SubmissionLog();
  log.accept('Merge', 'speech');
  assert.equal(log.match('Merge the PR'), undefined);
  assert.equal(log.size, 1, 'the spoken message is still waiting for its own submission');
});
test('repeated messages are counted once per occurrence', () => {
  const log = new SubmissionLog();
  void (log.accept('Yes', 'speech'), log.accept('Yes', 'speech'));
  assert.deepEqual(log.match('Yes'), { parts: 1, spoken: [0] });
  assert.deepEqual(log.match('Yes'), { parts: 1, spoken: [0] });
  assert.equal(log.match('Yes'), undefined, 'a third "Yes" was never sent by voice');
  void (log.accept('Yes', 'speech'), log.accept('Yes', 'speech'));
  assert.deepEqual(log.match('Yes\n\nYes'), { parts: 2, spoken: [0, 1] });
  assert.equal(log.size, 0);
});
test('when the same words were both spoken and typed, the source is left out', () => {
  const log = new SubmissionLog();
  void (log.accept('Yes', 'typed'), log.accept('Yes', 'speech'));
  assert.equal(log.match('Yes'), undefined);
  void (log.accept('Stop the deploy', 'speech'), log.accept('Stop the deploy', 'typed'));
  assert.equal(log.match('Stop the deploy\n\nStop the deploy'), undefined);
});
test('office notices, a floor line and picture lists ride after the owner’s words without counting as messages', () => {
  const log = new SubmissionLog();
  log.accept('Check beta', 'speech', { queued: true });
  assert.deepEqual(log.match(`Check beta\n\n${floorHint({ name: 'beta', dir: '/p/beta' })}`), { parts: 1, spoken: [0] });
  log.accept('Read the report', 'speech');
  assert.deepEqual(log.match('Read the report\n\nDroid Office notice: team update\nByte reported back.'), { parts: 1, spoken: [0] });
  void (log.accept('What is on this mock-up?', 'typed', { images: true }), log.accept('And make it blue', 'speech'));
  assert.deepEqual(log.match('What is on this mock-up?\n\nImage 1: /tmp/a.png\nImage 2: /tmp/b.png\n\nAnd make it blue'), { parts: 2, spoken: [1] });
  assert.equal(log.match('Droid Office notice: team update\nByte reported back.'), undefined, 'a wake note alone has no owner words');
});
test('text the office never accepted counts as a typed part', () => {
  const log = new SubmissionLog();
  log.accept('Merge it', 'speech');
  assert.deepEqual(log.match('Merge it\n\nsomething typed in the terminal'), { parts: 2, spoken: [0] });
  assert.equal(log.match('something typed in the terminal'), undefined);
});
test('cancelled steers, stale messages and a reset are let go; Ctrl+Enter queued turns survive a cancel', () => {
  const c = clock();
  const log = new SubmissionLog(c.now);
  void (log.accept('Steer this', 'speech'), log.accept('Queue this', 'speech', { queued: true }), log.forget(true));
  assert.equal(log.match('Steer this'), undefined, 'a steer the cancelled turn dropped');
  assert.deepEqual(log.match('Queue this'), { parts: 1, spoken: [0] });
  log.accept('Old request', 'speech');
  c.tick(ACCEPTED_TTL_MS);
  assert.equal(log.match('Old request'), undefined, 'a message that never arrived in time was lost');
  void (log.accept('Before the reset', 'speech', { queued: true }), log.forget());
  assert.equal(log.size, 0);
  for (let i = 0; i < 40; i++) log.accept(`Request ${i}`, 'speech');
  assert.equal(log.size, 32, 'the log is bounded');
  assert.equal(log.match('Request 0'), undefined, 'the oldest fell off');
});
test('source guidance names the spoken parts but never repeats a message', () => {
  const whole = voiceSourceContext(1, [0]);
  assert.match(whole, /^Droid Office notice: This message came through the voice relay\./);
  assert.match(voiceSourceContext(3, [0, 2]), /of the 3 messages joined in it, messages 1 and 3 came from speech and the rest are exact text/);
  assert.match(voiceSourceContext(2, [1]), /message 2 came from speech/);
});
