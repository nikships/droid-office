import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Duplex } from 'node:stream';
import test from 'node:test';
import { DesktopStream } from '../src/server/server-runtime/desktop-stream.js';

function channel() {
  const written: Buffer[] = [];
  const socket = new Duplex({
    read() {},
    write(chunk, _encoding, cb) {
      written.push(chunk);
      cb();
    },
  });
  const stream = new DesktopStream(socket, 16);
  return { stream, socket, written };
}
test('desktop channel preserves split and combined event boundaries and sends unmasked office events', async () => {
  const { stream, socket, written } = channel();
  const received: [string, boolean][] = [];
  stream.on('message', (data, binary) => received.push([String(data), binary]));
  const pong = once(stream, 'pong');
  for (const n of [0, 0, 0, 3, 1, 97]) socket.push(Buffer.from([n]));
  socket.push(Buffer.from([98, 0, 0, 0, 2, 2, 99, 0, 0, 0, 1, 10]));
  await pong;
  assert.deepEqual(received, [
    ['ab', false],
    ['c', true],
  ]);
  stream.send('π');
  stream.ping();
  assert.match(String(written.shift()), /^HTTP\/1.1 101[\s\S]+Upgrade: office-messages-v1/);
  assert.deepEqual(Buffer.concat(written), Buffer.from([0, 0, 0, 3, 1, 207, 128, 0, 0, 0, 1, 9]));
  socket.destroy();
});
test('desktop channel rejects oversized event lengths before allocation and propagates close codes', async () => {
  for (const [data, code] of [
    [[0, 0, 0, 0], 1006],
    [[255, 255, 255, 255], 1006],
    [[0, 0, 0, 3, 8, 3, 232], 1000],
  ] as const) {
    const { stream, socket } = channel();
    const closed = once(stream, 'close');
    socket.push(Buffer.from(data));
    socket.push(null);
    assert.equal((await closed)[0], code);
    assert.equal(stream.readyState, 3);
  }
});

test('private channel never dispatches a queued event after close, even within one chunk', async () => {
  const { stream, socket } = channel();
  const seen: string[] = [];
  stream.on('message', (data) => seen.push(String(data)));
  const closed = once(stream, 'close');
  socket.push(Buffer.from([0, 0, 0, 2, 1, 97, 0, 0, 0, 4, 8, 3, 232, 120, 0, 0, 0, 2, 1, 98]));
  socket.push(null);
  const [code, reason] = await closed;
  assert.deepEqual(seen, ['a']);
  assert.equal(code, 1000);
  assert.equal(String(reason), 'x');
});
