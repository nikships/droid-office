import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { ServerTerminal } from '../../src/server/screen.js';
import { ThreadLiveTracker } from '../../src/server/thread-live.js';
import { WorkerThreadReader, type ThreadPage } from '../../src/server/worker-thread.js';
import type { WorkerStatus } from '../../src/shared/protocol.js';
import { readLiveScreen, type ThreadLive, type ThreadLiveWorking } from '../../src/shared/thread-live.js';

type Step = { at: number; data?: string; status?: WorkerStatus; cols?: number; rows?: number };
type Capture = { epoch: number; cols: number; rows: number; steps: Step[]; records: { at: number; record: { type: string; message?: { role: string; content: { type: string; text?: string; thinking?: string }[] } } }[] };
export type CapturedFrame = { at: number; page: ThreadPage; live: ThreadLive; spinner?: ThreadLiveWorking };

/** A real Droid turn: what it wrote to its terminal and to its session file, with the time of each. */
export const loadCapture = (name: string): Capture => JSON.parse(gunzipSync(readFileSync(new URL(`../fixtures/thread-terminal/${name}.json.gz`, import.meta.url))).toString());
export function savedWriting(capture: Capture): { kind: 'thinking' | 'text'; text: string }[] {
  const said = capture.records.flatMap(({ record }) => (record.message?.role === 'assistant' ? record.message.content : []));
  return said.flatMap((part) => (part.type === 'text' ? [{ kind: 'text' as const, text: part.text! }] : part.type === 'thinking' ? [{ kind: 'thinking' as const, text: part.thinking! }] : []));
}
export function screenOf(term: ServerTerminal): string[] {
  const { core } = term;
  return Array.from({ length: core.getRows() }, (_, y) => {
    let row = '';
    for (let x = 0; x < core.getCols(); x++) {
      const cell = core.getCell(y, x);
      if (cell.width !== 0 && !cell.spacerHead) row += cell.chars || (cell.char ? String.fromCodePoint(cell.char) : ' ');
    }
    return row.trimEnd();
  });
}
export function playTerminal(capture: Capture, step: (term: ServerTerminal, at: number) => void): ServerTerminal {
  const term = new ServerTerminal({ cols: capture.cols, rows: capture.rows });
  for (const { at, data, cols, rows } of capture.steps) {
    if (cols && rows) term.resize(cols, rows);
    if (data) void (term.write(data), step(term, at));
  }
  return term;
}
/** Plays the turn through the real session reader and live tracker, as a watching client would receive it. */
export async function playTurn(capture: Capture): Promise<CapturedFrame[]> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'office-capture-'));
  const file = path.join(dir, 'session.jsonl');
  const session = { sessionId: 'session', cwd: dir, transcript: file };
  const term = new ServerTerminal({ cols: capture.cols, rows: capture.rows });
  const frames: CapturedFrame[] = [];
  let now = 0;
  let status: WorkerStatus = 'starting';
  let workingSince: number | undefined;
  let written = -1;
  const reader = new WorkerThreadReader(dir);
  const tracker = new ThreadLiveTracker(() => now);
  try {
    for (const step of capture.steps) {
      now = capture.epoch + step.at;
      if (step.cols && step.rows) term.resize(step.cols, step.rows);
      if (step.data) term.write(step.data);
      if (step.status) void ((status = step.status), (workingSince = status === 'working' ? (workingSince ?? now) : undefined));
      const records = capture.records.filter((record) => record.at <= step.at).map((record) => JSON.stringify(record.record));
      if (records.length !== written) void (await writeFile(file, records.map((line) => `${line}\n`).join('')), (written = records.length));
      const page = await reader.read(session, undefined, status === 'working');
      if (page.error) continue;
      const { live, took } = await tracker.compute('worker', { sessionId: 'session', status, workingSince, activeTool: new Map(), screen: screenOf(term), term }, page);
      frames.push({ at: step.at, page: reader.timed(session, page, took ?? {}), live, spinner: readLiveScreen(screenOf(term)).working });
    }
  } finally {
    void (term.dispose(), await rm(dir, { recursive: true, force: true }));
  }
  return frames;
}
