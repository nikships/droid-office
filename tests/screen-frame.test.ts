import test from 'node:test';
import assert from 'node:assert/strict';
import { KITTY_DIACRITICS, KITTY_PLACEHOLDER_CHAR } from '../src/shared/kitty.js';
import { FLAG_INVERSE, FLAG_INVISIBLE, FLAG_ITALIC, FLAG_OVERLINE, FLAG_STRIKE, FLAG_UNDERLINE, type Run } from '../src/shared/protocol.js';
import { plainTail } from '../src/server/history.js';
import { ServerTerminal } from '../src/server/screen.js';
import { snapshotScreen } from '../src/server/screen-frame.js';
function terminal(cols: number, rows: number, scrollback = 200) {
  const term = new ServerTerminal({ cols, rows, scrollback });
  const write = (data: string) => term.write(data);
  return { term, write };
}
test('conceal drops ink-only flags and retains inverse background', (t) => {
  const { term, write } = terminal(20, 3);
  void (t.after(() => term.dispose()), write('\x1b[1;2;3;4;8;9;53mhidden\r\n\x1b[7mX'));
  const lines = snapshotScreen(term, [])!.lines;
  void (assert.deepEqual(lines[0], []), assert.deepEqual(lines[1], [[' ', -1, -1, FLAG_INVISIBLE | FLAG_INVERSE]]));
});
test('trim preserves trailing whitespace inside a width-bearing grapheme', (t) => {
  const { term, write } = terminal(4, 2);
  void (t.after(() => term.dispose()), write('A\u0600\u00a0'), assert.deepEqual(snapshotScreen(term, [])!.lines[0].at(-1), ['\u0600\u00a0', -1, -1, 0, 2]));
});
test('Kitty keeps backgrounds on concealed and decorated spaces after a placeholder', (t) => {
  const { term, write } = terminal(20, 3);
  t.after(() => term.dispose());
  const ph = `\x1b[38;2;0;0;9m${KITTY_PLACEHOLDER_CHAR}${String.fromCodePoint(KITTY_DIACRITICS[0]).repeat(2)}`;
  void (write(`${ph}\x1b[0;100m   \x1b[0;8;41m \x1b[0;4;42m `),
  assert.deepEqual(snapshotScreen(term, [])!.lines[0], [
    ['    ', -1, -1, 0],
    [' ', -1, 1, FLAG_INVISIBLE],
    [' ', -1, 2, FLAG_UNDERLINE],
  ]));
});
test('a 120×40 Han screen sends one exact fixed-stride run per row', (t) => {
  const { term, write } = terminal(120, 40);
  t.after(() => term.dispose());
  const row = Array.from({ length: 60 }, (_, i) => String.fromCodePoint(0x4e00 + i)).join('');
  write(Array(40).fill(row).join('\r\n'));
  const frame = snapshotScreen(term, [])!;
  assert.equal(Object.keys(frame.lines).length, 40);
  for (const runs of Object.values(frame.lines)) assert.deepEqual(runs, [[row, -1, -1, 0, 120, 2]]);
  assert.deepEqual(frame.cursor, [119, 39]);
});
for (const [label, cluster, cols] of [
  ['regional indicator flag', '🇯🇵', 4],
  ['combining accent', 'é', 1],
  ['variation selector', '🖥️', 1],
  ['joined emoji', '👩‍💻', 4],
] as const)
  test(`never marks a ${label} cluster as fixed-stride`, (t) => {
    const { term, write } = terminal(40, 2);
    void (t.after(() => term.dispose()), write(`界語${cluster}${cluster}語界éà\x1b[3m界語`));
    assert.deepEqual(snapshotScreen(term, [])!.lines[0], [
      ['界語', -1, -1, 0, 4, 2],
      [cluster, -1, -1, 0, cols],
      [cluster, -1, -1, 0, cols],
      ['語界', -1, -1, 0, 4, 2],
      ['éà', -1, -1, 0, 2, 1],
      ['界語', -1, -1, FLAG_ITALIC, 4, 2],
    ]);
  });
test('joined and RTL words carry their total advance without a fixed stride', (t) => {
  const { term, write } = terminal(40, 2);
  void (t.after(() => term.dispose()), write('سلامZ\r\nשלוםZ'));
  const frame = snapshotScreen(term, [])!;
  for (const [i, word] of ['سلام', 'שלום'].entries())
    void (assert.deepEqual(frame.lines[i], [
      [word, -1, -1, 0, 4],
      ['Z', -1, -1, 0],
    ]),
    assert.equal(String.fromCodePoint(term.core.getCell(i, 4).char), 'Z'));
});
test('compact frames retain terminal widths and SGR without leaking concealed text', () => {
  const { term, write } = terminal(40, 4);
  try {
    const last: string[] = [];
    write('x界👩‍💻éZ\r\n\x1b[3;4;9;53m   \x1b[0m\r\n\x1b[8;41msecret界\x1b[0m');
    const f = snapshotScreen(term, last)!;
    assert.deepEqual(f.lines[0], [
      ['x', -1, -1, 0],
      ['界', -1, -1, 0, 2],
      ['👩‍💻', -1, -1, 0, 4],
      ['é', -1, -1, 0, 1],
      ['Z', -1, -1, 0],
    ]);
    void (assert.deepEqual(f.lines[1], [['   ', -1, -1, FLAG_ITALIC | FLAG_UNDERLINE | FLAG_STRIKE | FLAG_OVERLINE]]), assert.deepEqual(f.lines[2], [['        ', -1, 1, FLAG_INVISIBLE]]));
    void (assert.deepEqual(f.cursor, [8, 2]), write('\x1b[H'), assert.equal(snapshotScreen(term, last), null, 'a cursor-only move does not send a visual update'), term.resize(44, 4));
    assert.equal(snapshotScreen(term, last)?.full, true, 'a column-only resize resets the frame');
  } finally {
    term.dispose();
  }
});
test('a full preview between writes cannot consume a pending screen delta', (t) => {
  const { term, write } = terminal(20, 3);
  t.after(() => term.dispose());
  const last: string[] = [];
  write('top\r\ncenter\r\nbottom');
  snapshotScreen(term, last);
  write('\x1b[2;1H\x1b[2Knew');
  assert.deepEqual(snapshotScreen(term, [])?.lines[1], [['new', -1, -1, 0]]);
  write('\x1b[3;1H\x1b[2Kend');
  assert.deepEqual(snapshotScreen(term, last)?.lines, { 1: [['new', -1, -1, 0]], 2: [['end', -1, -1, 0]] });
  write('\x1b[?1049h\x1b[Htemporary');
  assert.deepEqual(snapshotScreen(term, [])?.lines[0], [['temporary', -1, -1, 0]]);
  write('\x1b[?1049l');
  assert.equal(snapshotScreen(term, last), null);
});
test('Kitty U=1 placeholders become plain spaces, and an image alone sends no frame', (t) => {
  const { term, write } = terminal(40, 6, 50);
  t.after(() => term.dispose());
  const d0 = String.fromCodePoint(KITTY_DIACRITICS[0]);
  const d1 = String.fromCodePoint(KITTY_DIACRITICS[1]);
  write(
    `header\r\n` +
      `\x1b_Ga=T,U=1,q=2,f=32,s=18,v=36,i=7,c=2,r=2;AAAAAAAAAAAAAAAA\x1b\\` +
      `\x1b[38;2;0;0;7m${KITTY_PLACEHOLDER_CHAR}${d0}${d0}${KITTY_PLACEHOLDER_CHAR}${d0}${d1}\x1b[39m\r\n` +
      `\x1b[38;2;0;0;7m${KITTY_PLACEHOLDER_CHAR}${d1}${d0}${KITTY_PLACEHOLDER_CHAR}${d1}${d1}\x1b[39m caption\r\n`,
  );
  const last: string[] = [];
  const first = snapshotScreen(term, last);
  void (assert.ok(first), assert.deepEqual(first.lines[0], [['header', -1, -1, 0]]), assert.deepEqual(first.lines[1], [], 'placeholder-only row trims to empty text runs'));
  assert.deepEqual(first.lines[2], [['   caption', -1, -1, 0]], 'placeholders become spaces preserving column alignment');
  void (write('\x1b_Ga=T,U=1,q=2,f=32,s=18,v=36,i=7,c=2,r=2;////////////////\x1b\\'), assert.equal(snapshotScreen(term, last), null), assert.equal(plainTail(term, 10).includes(KITTY_PLACEHOLDER_CHAR), false));
  assert.ok(
    plainTail(term, 10)
      .split('\n')
      .some((line) => line.trim() === 'caption'),
  );
});
test('snapshotScreen clears grey container background beside and behind inline Kitty images while keeping prompt accent bars', (t) => {
  const { term, write } = terminal(30, 4, 20);
  t.after(() => term.dispose());
  const d0 = String.fromCodePoint(KITTY_DIACRITICS[0]);
  const d1 = String.fromCodePoint(KITTY_DIACRITICS[1]);
  write(
    `\x1b_Ga=T,U=1,q=2,f=32,s=18,v=36,i=9,c=2,r=2;AAAAAAAAAAAAAAAA\x1b\\` +
      `\x1b[48;2;215;95;0m \x1b[48;2;38;38;38m  \x1b[38;2;0;0;9m${KITTY_PLACEHOLDER_CHAR}${d0}${d0}${KITTY_PLACEHOLDER_CHAR}${d0}${d1}\x1b[39m${' '.repeat(25)}\x1b[0m\r\n` +
      `\x1b[48;2;215;95;0m \x1b[48;2;38;38;38m  \x1b[38;2;0;0;9m${KITTY_PLACEHOLDER_CHAR}${d1}${d0}${KITTY_PLACEHOLDER_CHAR}${d1}${d1}\x1b[38;2;220;220;220m tag${' '.repeat(21)}\x1b[0m`,
  );
  const frame = snapshotScreen(term, []);
  assert.ok(frame);
  assert.deepEqual(frame.lines[0], [[' ', -1, 0x1d75f00, 0]], 'orange prompt border stays while grey padding next to image clears to black');
  assert.deepEqual(
    frame.lines[1],
    [
      [' ', -1, 0x1d75f00, 0],
      ['    ', -1, -1, 0],
      [' tag', 0x1dcdcdc, 0x1262626, 0],
    ],
    'visible caption text keeps its background while trailing grey spaces to the right clear to black',
  );
});
test('client store skips redundant screen repaints when incoming frames match existing state', async () => {
  const { store } = await import('../src/client/state.js');
  const wid = '__perf_test_screen__';
  let emits = 0;
  const unsub = store.on('screens', () => void emits++);
  try {
    void (store.apply({ t: 'screen', workerId: wid, cols: 80, rows: 4, full: true, lines: { 0: [['prompt > ', -1, -1, 0]] }, cursor: [9, 0] }), assert.equal(emits, 1), assert.equal(store.screens.get(wid)?.version, 1));
    store.apply({ t: 'screen', workerId: wid, cols: 80, rows: 4, full: true, lines: { 0: [['prompt > ', -1, -1, 0]] }, cursor: [9, 0] });
    void (store.apply({ t: 'screen', workerId: wid, cols: 80, rows: 4, full: false, lines: { 0: [['prompt > ', -1, -1, 0]] }, cursor: [9, 0] }), assert.equal(emits, 1), assert.equal(store.screens.get(wid)?.version, 1));
    store.apply({ t: 'screen', workerId: wid, cols: 80, rows: 4, full: true, lines: { 0: [['prompt > ', -1, -1, 0]] }, cursor: [0, 0] });
    void (assert.equal(store.screens.get(wid)?.version, 1), assert.equal(emits, 1));
    void (store.apply({ t: 'screen', workerId: wid, cols: 80, rows: 4, full: false, lines: { 0: [['prompt > ls', -1, -1, 0]] }, cursor: [11, 0] }), assert.equal(emits, 2));
    assert.equal(store.screens.get(wid)?.version, 2);
  } finally {
    void (unsub(), store.apply({ t: 'worker.remove', workerId: wid }));
  }
});
test('screen cache keeps per-glyph advances in live rows across diffs and full frames', async () => {
  const { Store } = await import('../src/client/state.js');
  const store = new Store();
  const row = (width: number): Run[] => [['👩‍💻', -1, -1, 0, width]];
  const frame = { t: 'screen' as const, workerId: 'width', cols: 40, rows: 3, cursor: [0, 0] as [number, number] };
  const apply = (full: boolean, width: number) => store.apply({ ...frame, full, lines: { 0: row(width) } });
  void (apply(true, 2), apply(false, 4), assert.equal(store.screens.get('width')!.version, 2), apply(true, 2));
  void (assert.deepEqual(store.screens.get('width')!.lines[0], row(2)), assert.equal(store.screens.get('width')!.version, 3), apply(false, 2), assert.equal(store.screens.get('width')!.version, 3));
  const oldHan: Run[] = [['界語', -1, -1, 0, 4]];
  const batchedHan: Run[] = [['界語', -1, -1, 0, 4, 2]];
  for (const runs of [oldHan, batchedHan]) store.apply({ ...frame, full: true, lines: { 0: runs } });
  assert.deepEqual(store.screens.get('width')!.lines[0], batchedHan);
});
