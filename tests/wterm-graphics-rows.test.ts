import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { graphicsAnchors, placeholderCells } from '../src/client/term-engine/wterm-graphics-cells.js';
import { KITTY_DIACRITICS, KITTY_PLACEHOLDER_CHAR } from '../src/shared/kitty.js';
import { OfficeGhosttyCore } from '../src/shared/office-ghostty/index.js';
import { VtScanner } from '../src/shared/vt-scanner.js';

const module = new WebAssembly.Module(await readFile(new URL('../src/client/public/terminal/ghostty-vt.wasm', import.meta.url)));
const cs = '\x1b[';
const ph = KITTY_PLACEHOLDER_CHAR;
const load = async (cols: number, rows: number) => {
  const c = new OfficeGhosttyCore(module, { scrollbackLines: 16 });
  c.init(cols, rows);
  return c;
};

interface GoldenRowFixture {
  seed: number;
  cases: number;
  scrollback: number;
  grids: Record<string, [number, number, string][]>;
}

const goldenRows = JSON.parse(await readFile(new URL('./fixtures/wterm-graphics-rows-golden.json', import.meta.url), 'utf8')) as GoldenRowFixture;

test('tracks follow history and reflow, reserve four slots and refuse to resurrect unobserved pins', async () => {
  const core = await load(24, 6);
  const anchors = graphicsAnchors(core, new VtScanner());
  try {
    core.writeString('long line that wraps twice with a narrower grid\r\nHERE');
    const pinned = anchors.anchor()!;
    const rest = Array.from({ length: 59 }, () => anchors.anchor());
    assert.ok(rest.every(Boolean));
    assert.equal(anchors.anchor(), undefined);
    const other = Array.from({ length: 4 }, () => core.trackPosition({ row: 0, col: 0 }));
    assert.ok(other.every(Boolean));
    assert.equal(core.trackPosition({ row: 0, col: 0 }), null);
    for (const h of other) h!.dispose();
    rest[0]!.dispose();
    assert.ok(anchors.anchor());
    core.writeString('\r\n'.repeat(8));
    core.resize(12, 6);
    assert.equal(core.getScrollbackCell(core.getScrollbackCount() - pinned.line - 1, 0).char, 72);
    core.writeString('\x1b[?1049h');
    core.writeString('\x1b[?1049l');
    assert.equal(pinned.line, -1);
  } finally {
    anchors.dispose();
    core.dispose();
  }
});

test('saved normal pins respect deletion, app-driven resize and margins left by the alternate program', async () => {
  const core = await load(20, 6);
  const parser = new VtScanner();
  const anchors = graphicsAnchors(core, parser);
  const write = (s: string) =>
    parser.write(s, (data) => {
      core.writeString(data);
      anchors.parsed();
    });
  try {
    write('history');
    const old = anchors.anchor()!;
    write(`${'\r\n'.repeat(9)}live`);
    const live = anchors.anchor()!,
      deleted = anchors.anchor()!;
    write(`${cs}?1049h${cs}2;4r`);
    deleted.dispose();
    write(`${cs}?1049l`);
    assert.deepEqual([old.line, live.line, deleted.line], [0, -1, -1]);
    write(`${cs}r${cs}?47h${cs}?40h${cs}?3h${cs}?3l${cs}?47l`);
    assert.equal(old.line, -1);
    write(`${cs}?47s`);
    const implicit = anchors.anchor()!;
    write(`${cs}?47h${cs}?47r${cs}?47h${cs}?47l`);
    assert.equal(implicit.line, -1);
  } finally {
    anchors.dispose();
    core.dispose();
  }
});

test('a restored pin cannot survive an ambiguous right-edge ED0 followed by erasing its row', async () => {
  const core = await load(8, 4);
  const parser = new VtScanner(),
    anchors = graphicsAnchors(core, parser);
  const write = (s: string) =>
    parser.write(s, (data) => {
      core.writeString(data);
      anchors.parsed();
    });
  try {
    write(`FIRST\r\nUNIQUE${cs}2;1H`);
    const pin = anchors.anchor()!;
    assert.equal(pin.line, 1);
    write(`${cs}2;5H${cs}?1049h${cs}?1049l`);
    assert.equal(pin.line, 1);
    // Tab from col 4 lands at the right edge (col 7), where ED0 has ambiguous pending-wrap
    // behavior across emulators; graphicsAnchors conservatively drops the cursor-row pin.
    write(`\te\u0301${cs}?1000l${cs}0Je\u0301${cs}1K\r${cs}1J${cs}1K`);
    assert.equal(pin.line, -1);
  } finally {
    anchors.dispose();
    core.dispose();
  }
});

test('live and history placeholders retain graphemes, column inheritance and exact color IDs', async () => {
  const core = await load(20, 4);
  try {
    core.writeString(`${cs}38;2;0;2;3;58;2;1;2;3m${ph}${String.fromCodePoint(KITTY_DIACRITICS[2], KITTY_DIACRITICS[3])}${ph}`);
    for (const data of ['', '\r\n'.repeat(5)]) {
      core.writeString(data);
      const cells = placeholderCells(core, 0).map!;
      assert.deepEqual(
        [...cells.values()].map(({ imageId, placementId, row, col }) => [imageId, placementId, row, col]),
        [
          [515, 66051, 2, 3],
          [515, 66051, 2, 4],
        ],
      );
    }
    core.writeString(`\x1bc\x1b]4;196;#123456\x07${cs}38;5;196;58;5;196m${ph}${cs}38;2;18;52;86;58;2;18;52;86m${ph}`);
    const cells = placeholderCells(core, 0).map!;
    assert.deepEqual(
      Array.from(cells.values(), ({ imageId, placementId }) => [imageId, placementId]),
      [
        [196, 196],
        [0x123456, 0x123456],
      ],
    );
  } finally {
    core.dispose();
  }
});

test('explicit VT erase, scroll, margin and insert/delete operations drop affected live pins while preserving history', async () => {
  const ops: { name: string; seq: string; expectHistory: number; expectLive: number }[] = [
    { name: 'IL at cursor row', seq: `${cs}2;1H${cs}1L`, expectHistory: 0, expectLive: -1 },
    { name: 'DL at cursor row', seq: `${cs}2;1H${cs}1M`, expectHistory: 0, expectLive: -1 },
    { name: 'SU scroll up', seq: `${cs}1S`, expectHistory: 0, expectLive: -1 },
    { name: 'SD scroll down', seq: `${cs}1T`, expectHistory: 0, expectLive: -1 },
    { name: 'RI at top margin', seq: `${cs}1;1H\x1bM`, expectHistory: 0, expectLive: -1 },
    { name: 'ED2 erase screen', seq: `${cs}2J`, expectHistory: 0, expectLive: -1 },
    { name: 'ED0 from above live pin', seq: `${cs}1;1H${cs}0J`, expectHistory: 0, expectLive: -1 },
    { name: 'ED1 from below live pin', seq: `${cs}4;1H${cs}1J`, expectHistory: 0, expectLive: -1 },
    { name: 'DECSTBM partial scroll region', seq: `${cs}2;5r`, expectHistory: 0, expectLive: -1 },
    { name: 'DECSLRM horizontal margins', seq: `${cs}?69h`, expectHistory: 0, expectLive: -1 },
    { name: 'harmless text edit elsewhere', seq: `${cs}1;1Hok`, expectHistory: 0, expectLive: 5 },
  ];
  for (const { name, seq, expectHistory, expectLive } of ops) {
    const core = await load(20, 6);
    const parser = new VtScanner();
    const anchors = graphicsAnchors(core, parser);
    const write = (s: string) =>
      parser.write(s, (data) => {
        core.writeString(data);
        anchors.parsed();
      });
    try {
      write('HIST\r\nline1\r\nline2\r\nline3\r\nline4\r\nline5');
      write(`${cs}1;1H`);
      const hist = anchors.anchor()!;
      write(`${cs}6;1H\r\n\r\n\r\n\r\n`); // push HIST to scrollback row 0 (history count = 4)
      write(`${cs}2;1HLIVE`); // row 1 on live screen -> buffer line 4 + 1 = 5
      const live = anchors.anchor()!;
      assert.deepEqual([hist.line, live.line], [0, 5], `${name} setup`);
      write(seq);
      assert.deepEqual([hist.line, live.line], [expectHistory, expectLive], name);
    } finally {
      anchors.dispose();
      core.dispose();
    }
  }
});

test('seeded direct-placement row identity against baseline marker expectations', async (t) => {
  const cases = goldenRows.cases;
  const seed = goldenRows.seed;
  let state = seed;
  const pick = (n: number) => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * n);
  };
  let kept = 0,
    baselineKept = 0,
    overwritten = 0,
    trimmed = 0;
  for (const [cols, height] of [
    [8, 4],
    [20, 6],
    [40, 8],
    [80, 24],
  ]) {
    const gridKey = `${cols}x${height}`;
    const expected = goldenRows.grids[gridKey];
    assert.equal(expected.length, cases / 4, `golden count for ${gridKey}`);
    const core = await load(cols, height);
    const parser = new VtScanner();
    const anchors = graphicsAnchors(core, parser);
    const write = (s: string) =>
      parser.write(s, (data) => {
        core.writeString(data);
        anchors.parsed();
      });
    try {
      const batch = Array.from({ length: cases / 4 }, () => {
        const labels = Array.from({ length: height + 1 + pick(15) }, (_, i) => `R${i.toString(36).padStart(3, '0')}`).join('\r\n');
        const row = 1 + pick(height);
        const before = `\x1bc${cs}?2027l${labels}${cs}${row};1H`;
        const pos = `${cs}${pick(2) ? height : 1 + pick(height)};${pick(2) ? cols : 1 + pick(cols)}H`;
        const tokens = [
          'e\u0301',
          'ö\b!',
          '界',
          '\t',
          '\r',
          '\n',
          '\v',
          '\f',
          '\b',
          'x'.repeat(pick(cols * 2) + 1),
          '\x1b]2;title\x07',
          `\r${cs}1J`,
          ...['K', '1K', '2K', '0J', '31m', '0m', '1G', '3C', '2D', '?7l', '?7h', '?1000h', '?1000l'].map((s) => cs + s),
        ];
        const spans = Array.from({ length: 1 + pick(10) }, () => tokens[pick(tokens.length)]);
        const special = ['', '', '\r\n'.repeat(1 + pick(33)), `${cs}2;${height}r${cs}${height};1H\n`, `${cs}2S`, `${cs}T`, `${cs}2L`, `${cs}M`, `${cs}2J`, '\x1bM', `${cs}?1049h${cs}?1049l`];
        spans.splice(pick(spans.length), 0, special[pick(special.length)]);
        return { before, after: pos + spans.join('') };
      });
      for (const [i, { before, after }] of batch.entries()) {
        anchors.reset();
        write(before);
        const pin = anchors.anchor()!;
        const discarded = core.getScrollbackDiscardedCount();
        write(after);
        const [refKept, physical, refLabel] = expected[i];
        if (refKept) baselineKept++;
        if (core.getScrollbackDiscardedCount()) trimmed++;
        if (pin.line >= 0) {
          const detail = JSON.stringify({ seed, cols, n: i, before, after, refKept, physical, refLabel, actual: pin.line });
          const offset = core.getScrollbackCount() - pin.line - 1;
          let text = '';
          for (let col = 0; col < cols; col++) {
            const c = offset < 0 ? core.getCell(-offset - 1, col) : core.getScrollbackCell(offset, col);
            if (c.width !== 0) text += c.chars ?? String.fromCodePoint(c.char);
          }
          // Pin must never outlive a row that was erased or trimmed in the baseline.
          assert.equal(refKept, 1, detail);
          // Normalize retained coordinates by actual scrollback trims to verify exact physical row identity.
          assert.equal(pin.line + core.getScrollbackDiscardedCount() - discarded, physical, detail);
          const label = text.match(/^R[0-9a-z]{3}/)?.[0];
          if (label && refLabel) assert.equal(label, refLabel, detail);
          if (!refLabel) overwritten++;
          kept++;
        }
        pin.dispose();
      }
    } finally {
      anchors.dispose();
      core.dispose();
    }
  }
  assert.ok(kept && baselineKept && overwritten && trimmed);
  t.diagnostic(JSON.stringify({ seed, cases, kept, baselineKept, overwritten, trimmed }));
});
