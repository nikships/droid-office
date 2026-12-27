// Records a worker's Thread frame by frame for thread.mjs --record: every painted frame (screencast),
// what each visible row looked like on every animation frame (trace.jsonl), and the Thread messages the
// office sent (ws.jsonl), all on one clock (epoch milliseconds). thread-motion.mjs reads the result.
// Chrome draws every frame when a question's answer window closes, but its screencast leaves out about 260 ms
// there: judge that moment by trace.jsonl, not by the video.

import { execFileSync } from 'node:child_process';
import { appendFileSync, createWriteStream, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** Runs in the page: one record per animation frame in which something visible in the Thread changed. */
function trace(pane) {
  const ids = new WeakMap();
  let nextId = 0;
  const idOf = (el) => {
    if (!ids.has(el)) ids.set(el, ++nextId);
    return ids.get(el);
  };
  // A crossfading label holds its old words for a moment; only the new ones are what it says.
  const words = (el) => (el?.querySelector('.is-leaving') ? [...el.querySelectorAll('.wt-live-text:not(.is-leaving)')].map((text) => text.textContent).join(' ') : (el?.innerText ?? ''));
  const flat = (el) => words(el).replace(/\s+/g, ' ').trim().slice(0, 120);
  const SELECTOR = [
    '.wt-list > .wt-entry',
    '.wt-turn-head',
    '.wt-sg > .wt-sg-trigger',
    '.wt-tr > .wt-tr-head',
    '.wt-thinking > summary',
    '.wt-live-line',
    '.wt-live-label',
    '.wt-live-detail',
    '.wt-live-context',
    '.wt-live-tool',
    '.wt-live-teammate',
    '.wt-cmd-out',
    '.wt-thinking-text',
    '.wt-md > *',
    '.wt-msg-actions',
    '.wt-empty',
    '.dash-question-card',
  ].join(',');
  // Where something ends across a line of text: the edge new rows appear at, and boxes that show only part of what they hold.
  const range = document.createRange();
  const cutsOf = (scroll) => {
    const cuts = [];
    const check = (within, edges) => {
      const walker = document.createTreeWalker(within, NodeFilter.SHOW_TEXT);
      for (let text = walker.nextNode(); text; text = walker.nextNode()) {
        if (!text.data.trim() || text.parentElement.closest('.wt-msg-actions, .wt-sr-only, .wt-who')) continue;
        range.selectNodeContents(text);
        for (const { top, bottom, width } of range.getClientRects()) for (const edge of edges) if (width && top + 2 < edge && bottom - 2 > edge) cuts.push([text.data.trim().slice(0, 60), Math.round(edge - top)]);
      }
    };
    const port = scroll.getBoundingClientRect();
    const seen = (rect) => rect.height && rect.bottom > port.top && rect.top < port.bottom;
    const list = scroll.querySelector('.wt-list');
    const inset = /inset\([^)]*?([\d.]+)px\)/.exec(list?.style.clipPath ?? '');
    if (inset) check(list, [list.getBoundingClientRect().bottom - Number(inset[1])]);
    for (const row of scroll.querySelectorAll('.wt-list > .wt-entry')) {
      const rect = row.getBoundingClientRect();
      if (!row.style.maskImage || !seen(rect)) continue;
      // Neighbouring strips of nearly the same strength read as one.
      const strips = [...row.style.maskImage.matchAll(/(transparent|#000|rgba?\([^)]*\))((?: -?[\d.]+px)+)/g)].map(([, color, at]) => ({
        alpha: color === 'transparent' ? 0 : Number(/[,/] *([\d.]+)\)$/.exec(color.startsWith('rgba') || color.includes('/') ? color : '')?.[1] ?? 1),
        from: Number.parseFloat(at),
      }));
      check(
        row,
        strips.filter((strip, i) => i && Math.abs(strips[i - 1].alpha - strip.alpha) > 0.3).map(({ from }) => rect.top + from),
      );
    }
    for (const box of scroll.querySelectorAll('.wt-md-code-body.collapsed')) {
      const rect = box.getBoundingClientRect();
      if (seen(rect)) check(box, [rect.bottom]);
    }
    return cuts;
  };
  const boxOf = (root) => {
    const box = root.querySelector('.wt-composer');
    return box?.checkVisibility() ? Math.round(Number(getComputedStyle(box).opacity) * 100) / 100 : 0;
  };
  const columnsOf = (scroll) => [...scroll.querySelectorAll('.wt-md-table thead th')].filter((cell) => cell.checkVisibility()).map((cell) => [cell.textContent.trim().slice(0, 30), Math.round(cell.getBoundingClientRect().left)]);
  const out = (window.__threadTrace = []);
  let last = '';
  let previous = performance.now();
  // Read once the frame is drawn: in the middle of it some of the page has already moved and some has not.
  const drawn = new MessageChannel();
  const step = (now) => {
    requestAnimationFrame(step);
    drawn.port2.postMessage(now);
  };
  drawn.port1.onmessage = ({ data: now }) => {
    const dt = now - previous;
    previous = now;
    const root = document.querySelector(`${pane} .worker-thread`);
    const scroll = root?.querySelector('.wt-scroll');
    if (scroll) {
      const box = scroll.getBoundingClientRect();
      const units = [];
      const count = new Map();
      for (const el of scroll.querySelectorAll(SELECTOR)) {
        const cls = el.classList[0] ?? el.tagName.toLowerCase();
        const owner = el.closest('[data-disclosure]')?.dataset.disclosure ?? el.closest('[data-entry]')?.dataset.entry ?? '';
        const base = `${cls}|${owner}`;
        const n = count.get(base) ?? 0;
        count.set(base, n + 1);
        if (!el.checkVisibility()) continue;
        const rect = el.getBoundingClientRect();
        if (rect.bottom < box.top || rect.top > box.bottom || !rect.height) continue;
        let opacity = 1;
        for (let up = el; up && up !== scroll; up = up.parentElement) opacity *= Number(getComputedStyle(up).opacity);
        // A card in a box that has yet to open is not to be seen, whatever its opacity.
        const holder = el.matches('.dash-question-card') && el.parentElement.getBoundingClientRect();
        if (holder) opacity *= Math.min(1, holder.height / Math.max(1, rect.height));
        if (!opacity) continue;
        const label = cls === 'wt-entry' || cls === 'wt-live-line' ? '' : flat(el);
        units.push([`${base}|${n}`, idOf(el), label, Math.round((rect.top - box.top) * 10) / 10, Math.round(rect.height * 10) / 10, Math.round(opacity * 100) / 100]);
      }
      const record = {
        on: !!scroll.querySelector('.wt-turn-clock:not([hidden])'),
        st: Math.round(scroll.scrollTop * 10) / 10,
        sh: Math.max(scroll.clientHeight, ...[...scroll.children].map((el) => (el.offsetHeight ? el.offsetTop + el.offsetHeight : 0))),
        ch: scroll.clientHeight,
        c: [...root.querySelectorAll('.wt-send-buttons > button')]
          .filter((el) => el.checkVisibility())
          .map((el) => el.innerText.trim() || el.getAttribute('aria-label'))
          .join(', '),
        b: boxOf(root),
        cut: cutsOf(scroll),
        x: columnsOf(scroll),
        u: units,
      };
      const key = JSON.stringify(record);
      if (key !== last || dt > 34) out.push({ t: Math.round(performance.timeOrigin + now), dt: Math.round(dt * 10) / 10, ...record });
      last = key;
    }
  };
  requestAnimationFrame(step);
}

/** Collects the Thread messages the office sends this page. Call before the page opens its socket. */
export function recordSocket(page, out) {
  const file = path.join(out, 'ws.jsonl');
  page.on('websocket', (socket) =>
    socket.on('framereceived', ({ payload }) => {
      if (typeof payload !== 'string' || !payload.includes('"thread.')) return;
      try {
        const msg = JSON.parse(payload);
        if (/^thread\.(live|delta|snapshot)$/.test(msg.t)) appendFileSync(file, `${JSON.stringify({ t: Date.now(), msg })}\n`);
      } catch {
        // Not a JSON message.
      }
    }),
  );
}

/** Starts recording the pane; the returned function stops and writes video.mp4, trace.jsonl and frames.json. */
export async function startRecording(page, pane, out) {
  const frames = path.join(out, 'frames');
  mkdirSync(frames, { recursive: true });
  await page.evaluate(trace, pane);
  const cdp = await page.context().newCDPSession(page);
  const shots = [];
  const writes = [];
  cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    void cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => undefined);
    const name = `${String(shots.length + 1).padStart(6, '0')}.jpg`;
    shots.push({ name, t: Math.round((metadata.timestamp ?? Date.now() / 1000) * 1000) });
    writes.push(
      new Promise((resolve) => {
        const stream = createWriteStream(path.join(frames, name));
        stream.on('close', resolve);
        stream.end(Buffer.from(data, 'base64'));
      }),
    );
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, everyNthFrame: 1 });
  const drain = async () => {
    const rows = await page.evaluate(() => window.__threadTrace?.splice(0) ?? []).catch(() => []);
    if (rows.length) appendFileSync(path.join(out, 'trace.jsonl'), `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`);
  };
  const timer = setInterval(() => void drain(), 1000);
  return async () => {
    clearInterval(timer);
    await drain();
    await cdp.send('Page.stopScreencast').catch(() => undefined);
    await Promise.all(writes);
    writeFileSync(path.join(out, 'frames.json'), JSON.stringify(shots));
    if (shots.length < 2) return;
    const list = shots.map((shot, i) => `file 'frames/${shot.name}'\nduration ${(Math.max(1, (shots[i + 1]?.t ?? shot.t + 500) - shot.t) / 1000).toFixed(3)}`);
    writeFileSync(path.join(out, 'frames.txt'), `${list.join('\n')}\nfile 'frames/${shots.at(-1).name}'\n`);
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', 'frames.txt', '-vf', 'fps=60,format=yuv420p,pad=ceil(iw/2)*2:ceil(ih/2)*2', '-c:v', 'libx264', '-crf', '18', '-preset', 'veryfast', 'video.mp4'], {
      cwd: out,
    });
  };
}
