import { Engine, execute } from './rust-engine.js';
import { existsSync } from 'node:fs';
import { open, readdir, realpath, stat, type FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { editedFilePaths } from '../shared/thread-diff.js';
import { pageRows, presentThread, THREAD_MODEL_VERSION, type ThreadFileText, type ThreadPresentation, type ThreadRow } from '../shared/thread-presentation.js';
import type { ThreadEntry, ThreadImage } from '../shared/worker-thread.js';
import { LABEL_TEXT_CHARS } from '../shared/worker-labels.js';
import { DROID_SESSIONS_DIR } from './droid-session.js';
import { imageAddress, imageAt, imageRef, IMAGES_PER_ENTRY, promptPictures } from './thread-images.js';
import { WorkspaceTexts } from './thread-workspace.js';
const LINE_BYTES = 4 * 1024 * 1024;
const CHUNK_BYTES = 64 * 1024;
const SESSION_ID = /^[a-zA-Z0-9-]{1,160}$/;
const headers = new Engine('thread');
export type ThreadSession = { sessionId: string; cwd: string; since?: number; drops?: string; transcript?: string };
export type ThreadPage = { sessionId?: string; entries: ThreadEntry[]; hasMore: boolean; presentation?: ThreadPresentation; error?: string };
export type ThreadNarrationRecord = { id: string; role: 'user' | 'assistant'; text: string; at?: number };
export type ThreadNarrationRead = { file?: string; rebuilt: boolean; records: ThreadNarrationRecord[] };
type WindowState = { text: string; entries: ThreadEntry[]; bytes: number; dropped: boolean; tools: { size: number } };
type Projection = WindowState & { engine: Engine; since: number; drops?: string };
type CachedSession = {
  file?: string;
  stamp?: string;
  inode?: string;
  size: number;
  position: number;
  pending: Buffer;
  oversized: boolean;
  head: Buffer;
  tail: Buffer;
  projection: Projection;
  refresh?: Promise<void>;
  pages: Map<number, Promise<ThreadPage>>;
  rows?: { key: string; rows: ThreadRow[] };
  editedPaths?: { stamp: string; paths: string[] };
  latestPage?: { key: string; page: ThreadPage };
  linked?: { at: number; count: number };
};
const object = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const leaf = (name = '') => name.split(/[.:/]/).at(-1)?.toLowerCase() ?? '';
export class WorkerThreadReader {
  private sessions = new Map<string, CachedSession>();
  private files = new WorkspaceTexts();
  private heads = new Map<string, { calling?: string; tool?: string }>();
  constructor(
    private root = DROID_SESSIONS_DIR,
    private limits = { sessions: 16, entries: 1000, bytes: 2 * 1024 * 1024 },
    private textOnly = false,
  ) {}
  sessionPathsSync(source: ThreadSession): { file?: string; dir: string; root: string } | undefined {
    const { sessionId, cwd, transcript } = source;
    if (!SESSION_ID.test(sessionId) || !path.isAbsolute(cwd)) return undefined;
    const name = `${sessionId}.jsonl`;
    const key = JSON.stringify([cwd, sessionId, source.since ?? 0]);
    const cached = this.sessions.get(key)?.file;
    if (cached && existsSync(cached)) return { file: cached, dir: path.dirname(cached), root: this.root };
    if (transcript && path.basename(transcript) === name) {
      const rel = path.relative(this.root, transcript);
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return { ...(existsSync(transcript) ? { file: transcript } : {}), dir: path.dirname(transcript), root: this.root };
    }
    const dir = path.join(this.root, cwd.replace(/[^a-zA-Z0-9-]/g, '-'));
    const guess = path.join(dir, name);
    return { ...(existsSync(guess) ? { file: guess } : {}), dir, root: this.root };
  }
  async sessionPaths(source: ThreadSession): Promise<{ file?: string; dir: string; root: string } | undefined> {
    const { sessionId, cwd, transcript } = source;
    if (!SESSION_ID.test(sessionId) || !path.isAbsolute(source.cwd)) return undefined;
    const known = this.sessions.get(JSON.stringify([cwd, sessionId, source.since ?? 0]))?.file;
    const file = known && existsSync(known) ? known : await this.find(source);
    if (file) return { file, dir: path.dirname(file), root: this.root };
    const name = `${sessionId}.jsonl`;
    if (transcript && path.basename(transcript) === name) {
      const rel = path.relative(this.root, transcript);
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return { dir: path.dirname(transcript), root: this.root };
    }
    const canonical = await realpath(cwd).catch(() => cwd);
    const dirs = [cwd, canonical].map((p) => path.join(this.root, p.replace(/[^a-zA-Z0-9-]/g, '-')));
    return { dir: dirs.find((d) => existsSync(d)) ?? dirs[1], root: this.root };
  }
  async readText(source: ThreadSession): Promise<string | undefined> {
    const page = await this.read(source);
    if (page.error) return;
    return this.sessions.get(JSON.stringify([source.cwd, source.sessionId, source.since ?? 0]))?.projection.text;
  }
  async readTextWithStamp(source: ThreadSession): Promise<{ text: string; stamp?: string } | undefined> {
    const page = await this.read(source);
    if (page.error) return;
    const cached = this.sessions.get(JSON.stringify([source.cwd, source.sessionId, source.since ?? 0]));
    return !cached?.projection.text ? undefined : { text: cached.projection.text, stamp: cached.stamp };
  }
  narrationCursor(source: ThreadSession) {
    const state = this.empty(source.since);
    return async (): Promise<ThreadNarrationRead> => {
      const records: ThreadNarrationRecord[] = [];
      const rebuilt = await this.refresh(state, source, (line) => {
        const item = state.projection.engine.call<ThreadNarrationRecord | null>('narration', line);
        if (item) records.push(item);
      });
      return { file: state.file, rebuilt, records };
    };
  }
  async read(source: ThreadSession, before?: number, busy = false): Promise<ThreadPage> {
    const { sessionId, cwd } = source;
    if (!SESSION_ID.test(sessionId) || !path.isAbsolute(cwd)) return this.unavailable();
    if (before !== undefined && (!Number.isSafeInteger(before) || before < 0)) return this.unavailable('Invalid conversation page.');
    const key = JSON.stringify([cwd, sessionId, source.since ?? 0]);
    let cached = this.sessions.get(key);
    if (!cached) {
      while (this.sessions.size >= this.limits.sessions) {
        const idle = [...this.sessions].find(([, item]) => !item.refresh && !item.pages.size);
        if (!idle) return this.unavailable('Conversation reader is busy. Try again shortly.');
        this.sessions.delete(idle[0]);
      }
      void ((cached = this.empty(source.since, source.drops)), this.sessions.set(key, cached));
    }
    void (this.sessions.delete(key), this.sessions.set(key, cached));
    const state = cached;
    try {
      if (!state.refresh)
        state.refresh = this.refresh(state, source)
          .then(() => undefined)
          .finally(() => (state.refresh = undefined));
      await state.refresh;
      if (!state.file) return this.unavailable('The local conversation file is not available yet.');
      const oldest = state.projection.entries[0]?.seq ?? Infinity;
      if (before === undefined || !state.projection.dropped || before > oldest) {
        if (!this.textOnly) await this.linkChildren(state, sessionId);
        let files: Awaited<ReturnType<WorkspaceTexts['read']>> | undefined;
        if (!this.textOnly) {
          const stampKey = state.stamp ?? '';
          if (state.editedPaths?.stamp !== stampKey) state.editedPaths = { stamp: stampKey, paths: editedFilePaths(state.projection.entries) };
          files = await this.files.read(cwd, state.editedPaths.paths);
        }
        const key = `${state.stamp}:${busy}:${files?.key ?? ''}:${state.linked?.count ?? 0}`;
        if (state.rows?.key !== key) state.rows = { key, rows: presentThread(state.projection.entries, busy, { fileText: files?.text }) };
        if (before === undefined) {
          if (state.latestPage?.key !== key) state.latestPage = { key, page: { sessionId, ...this.page(state.projection, undefined, state.rows.rows) } };
          return state.latestPage.page;
        }
        return { sessionId, ...this.page(state.projection, before, state.rows.rows) };
      }
      let page = state.pages.get(before);
      if (!page) {
        if (state.pages.size >= 4) return this.unavailable('Conversation reader is busy. Try again shortly.');
        void ((page = this.older(state.file, sessionId, before, source.drops, cwd).finally(() => state.pages.delete(before))), state.pages.set(before, page));
      }
      return await page;
    } catch {
      return Object.assign(state, this.empty(source.since, source.drops)), this.unavailable('The local conversation could not be read. Try again shortly.');
    }
  }
  private async linkChildren(state: CachedSession, sessionId: string, now = Date.now()): Promise<void> {
    if (!state.file) return;
    const open = state.projection.entries.filter((e) => e.kind === 'tool' && leaf(e.name) === 'task' && !e.child);
    const count = state.projection.entries.length - open.length;
    if (!open.length || (state.linked && now - state.linked.at < 1000 && state.linked.count === count)) return;
    const found = await this.children(path.dirname(state.file), sessionId);
    let linked = 0;
    for (const entry of open) {
      const child = found.get(entry.id.slice('tool:'.length));
      if (!child) continue;
      void ((state.projection.bytes = state.projection.engine.call<number>('child', { seq: entry.seq, child })), (entry.child = child), linked++);
    }
    state.linked = { at: now, count: count + linked };
  }
  private async children(dir: string, sessionId: string): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const names = await readdir(dir).catch(() => [] as string[]);
    if (this.heads.size > 4096) this.heads.clear();
    for (const name of names) {
      if (!name.endsWith('.jsonl')) continue;
      const child = name.slice(0, -'.jsonl'.length);
      if (child === sessionId || !SESSION_ID.test(child)) continue;
      const head = await this.head(path.join(dir, name));
      if (head?.calling === sessionId && head.tool) out.set(head.tool, child);
    }
    return out;
  }
  private async head(file: string): Promise<{ calling?: string; tool?: string } | undefined> {
    const known = this.heads.get(file);
    if (known) return known;
    const handle = await open(file, 'r').catch(() => undefined);
    if (!handle) return undefined;
    try {
      const chunk = await this.bytes(handle, 0, CHUNK_BYTES);
      const newline = chunk.indexOf(10);
      if (newline < 0) return undefined;
      let start: Record<string, unknown>;
      try {
        start = object(JSON.parse(chunk.subarray(0, newline).toString('utf8')));
      } catch {
        start = {};
      }
      const head = headers.call<{ calling?: string; tool?: string }>('head', start);
      return this.heads.set(file, head), head;
    } finally {
      await handle.close();
    }
  }
  async childSession(source: ThreadSession, child: string): Promise<ThreadSession | undefined> {
    if (!SESSION_ID.test(child) || child === source.sessionId || !SESSION_ID.test(source.sessionId) || !path.isAbsolute(source.cwd)) return undefined;
    const parent = this.sessions.get(JSON.stringify([source.cwd, source.sessionId, source.since ?? 0]))?.file ?? (await this.find(source));
    if (!parent) return undefined;
    const file = path.join(path.dirname(parent), `${child}.jsonl`);
    const head = await this.head(file);
    return head?.calling !== source.sessionId ? undefined : { sessionId: child, cwd: source.cwd, transcript: file, ...(source.drops ? { drops: source.drops } : {}) };
  }
  async rewindPoint(source: ThreadSession, entryId: string): Promise<{ number: number; preview: string; text: string } | undefined> {
    if (!SESSION_ID.test(source.sessionId) || !path.isAbsolute(source.cwd) || entryId.length > 170) return;
    const file = await this.find(source);
    if (!file) return;
    const found = await execute<{ number: number; preview: string; text: string } | null>('thread', {}, 'rewind', { file, id: entryId });
    if (!found) return;
    const sent = await promptPictures(found.text, source.drops);
    return sent ? { ...found, text: sent.text } : found;
  }
  private unavailable(error = 'Conversation is unavailable for this worker.'): ThreadPage {
    return { entries: [], hasMore: false, error };
  }
  private projection(before = Infinity, since = 0, drops?: string): Projection {
    const engine = new Engine('thread', { before, since, drops: !!drops, textOnly: this.textOnly, labelLimit: LABEL_TEXT_CHARS, entries: this.limits.entries, bytes: this.limits.bytes });
    return { engine, since, drops, ...engine.call<WindowState>('snapshot') };
  }
  private empty(since = 0, drops?: string): CachedSession {
    return {
      size: 0,
      position: 0,
      pending: Buffer.alloc(0),
      oversized: false,
      head: Buffer.alloc(0),
      tail: Buffer.alloc(0),
      projection: this.projection(Infinity, since, drops),
      pages: new Map(),
      rows: undefined,
      editedPaths: undefined,
      latestPage: undefined,
      linked: undefined,
    };
  }
  private async find({ sessionId, cwd, transcript }: ThreadSession): Promise<string | undefined> {
    const name = `${sessionId}.jsonl`;
    if (transcript && path.basename(transcript) === name) {
      const rel = path.relative(this.root, transcript);
      const inside = !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
      if (
        inside &&
        (await stat(transcript).then(
          (s) => s.isFile(),
          () => false,
        ))
      )
        return transcript;
    }
    const canonical = await realpath(cwd).catch(() => cwd);
    for (const directory of new Set([cwd, canonical])) {
      const guess = path.join(this.root, directory.replace(/[^a-zA-Z0-9-]/g, '-'), name);
      if (
        await stat(guess).then(
          (s) => s.isFile(),
          () => false,
        )
      )
        return guess;
    }
    for (const directory of await readdir(this.root, { withFileTypes: true }).catch(() => [])) {
      if (!directory.isDirectory()) continue;
      const file = path.join(this.root, directory.name, name);
      const handle = await open(file, 'r').catch(() => undefined);
      if (!handle) continue;
      try {
        const head = await this.bytes(handle, 0, CHUNK_BYTES);
        const newline = head.indexOf(10);
        if (newline < 0) continue;
        const start = object(JSON.parse(head.subarray(0, newline).toString('utf8')));
        if (start.type === 'session_start' && typeof start.cwd === 'string' && (start.cwd === cwd || (await realpath(start.cwd).catch(() => start.cwd)) === canonical)) return file;
      } catch {
        // An incomplete header can be retried on the next read.
      } finally {
        await handle.close();
      }
    }
    return undefined;
  }
  private async refresh(state: CachedSession, source: ThreadSession, record?: (line: string, offset: number) => void): Promise<boolean> {
    state.file ??= await this.find(source);
    if (!state.file) return false;
    const handle = await open(state.file, 'r');
    try {
      const info = await handle.stat();
      const inode = `${info.dev}:${info.ino}`;
      const stamp = `${inode}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`;
      if (stamp === state.stamp) return false;
      let reset = state.inode !== inode || info.size <= state.size;
      if (!reset && state.position) {
        const head = await this.bytes(handle, 0, state.head.length);
        const tail = await this.bytes(handle, state.position - state.tail.length, state.tail.length);
        reset = !head.equals(state.head) || !tail.equals(state.tail);
      }
      if (reset) void ((state.position = 0), (state.pending = Buffer.alloc(0)), (state.oversized = false), (state.projection = this.projection(Infinity, state.projection.since, state.projection.drops)));
      void (await this.consume(handle, state, info.size, record), (state.head = await this.bytes(handle, 0, Math.min(256, state.position))));
      void ((state.tail = await this.bytes(handle, Math.max(0, state.position - 256), Math.min(256, state.position))), (state.inode = inode), (state.size = info.size), (state.stamp = stamp));
      return reset;
    } finally {
      await handle.close();
    }
  }
  private async bytes(handle: FileHandle, position: number, size: number): Promise<Buffer> {
    const buffer = Buffer.alloc(size);
    const { bytesRead } = await handle.read(buffer, 0, size, position);
    return buffer.subarray(0, bytesRead);
  }
  private async consume(handle: FileHandle, state: CachedSession, end: number, record?: (line: string, offset: number) => void): Promise<void> {
    while (state.position < end) {
      const chunk = await this.bytes(handle, state.position, Math.min(CHUNK_BYTES, end - state.position));
      if (!chunk.length) break;
      const chunkStart = state.position;
      state.position += chunk.length;
      let start = 0;
      for (let at = chunk.indexOf(10); at >= 0; at = chunk.indexOf(10, start)) {
        const part = chunk.subarray(start, at);
        if (!state.oversized && state.pending.length + part.length <= LINE_BYTES) {
          const line = Buffer.concat([state.pending, part]).toString('utf8');
          const offset = chunkStart + start - state.pending.length;
          if (record) record(line, offset);
          else await this.record(state.projection, line, offset);
        } else if (!record) state.projection.engine.call('oversized');
        void ((state.pending = Buffer.alloc(0)), (state.oversized = false), (start = at + 1));
      }
      if (start < chunk.length && !state.oversized)
        if (state.pending.length + chunk.length - start > LINE_BYTES) void ((state.pending = Buffer.alloc(0)), (state.oversized = true));
        else state.pending = Buffer.concat([state.pending, chunk.subarray(start)]);
    }
    // A trailing partial line is never projected before its newline. Copy the
    // bounded presentation window once per refresh, not once per record.
    if (!record) Object.assign(state.projection, state.projection.engine.call<WindowState>('snapshot'));
  }
  private async record(state: Projection, line: string, offset: number): Promise<void> {
    // Keep the existing image decoder authoritative for magic bytes, EXIF,
    // dimensions and the content-addressed URLs used by the dashboard.
    let images: Record<number, ThreadImage[]> | undefined;
    if (!this.textOnly && line.includes('"image"')) {
      let raw: unknown;
      try {
        raw = JSON.parse(line);
      } catch {
        return;
      }
      const parts = object(object(raw).message).content;
      if (Array.isArray(parts)) {
        for (const [index, value] of parts.slice(0, 1024).entries()) {
          const part = object(value);
          if (part.type === 'image') {
            const image = imageRef(part, `${offset}.${index}.x`);
            if (image) (images ??= {})[index] = [image];
          } else if (part.type === 'tool_result' && Array.isArray(part.content)) {
            const refs = part.content
              .slice(0, 1024)
              .map((item, sub) => imageRef(item, `${offset}.${index}.${sub}`))
              .filter((image): image is ThreadImage => !!image)
              .slice(0, IMAGES_PER_ENTRY);
            if (refs.length) (images ??= {})[index] = refs;
          }
        }
      }
    }
    const prompts = state.engine.call<{ seq: number; text: string }[] | null>('line', { line, images });
    for (const { seq, text } of prompts ?? []) {
      const sent = await promptPictures(text, state.drops);
      if (sent) state.engine.call('pictures', { seq, ...sent });
    }
  }
  async image(source: ThreadSession, id: string): Promise<{ type: ThreadImage['type']; body: Buffer } | undefined> {
    const address = imageAddress(id);
    if (!address || !SESSION_ID.test(source.sessionId) || !path.isAbsolute(source.cwd)) return undefined;
    const key = JSON.stringify([source.cwd, source.sessionId, source.since ?? 0]);
    const file = this.sessions.get(key)?.file ?? (await this.find(source));
    if (!file) return undefined;
    const handle = await open(file, 'r').catch(() => undefined);
    if (!handle) return undefined;
    try {
      const parts: Buffer[] = [];
      let length = 0;
      for (let at = address.offset; length <= LINE_BYTES; ) {
        const chunk = await this.bytes(handle, at, 256 * 1024);
        if (!chunk.length) return undefined;
        const newline = chunk.indexOf(10);
        void (parts.push(newline < 0 ? chunk : chunk.subarray(0, newline)), (length += chunk.length));
        if (newline >= 0)
          try {
            return imageAt(JSON.parse(Buffer.concat(parts).toString('utf8')), address);
          } catch {
            return undefined;
          }
        at += chunk.length;
      }
      return undefined;
    } finally {
      await handle.close();
    }
  }
  private page(state: Projection, before = Infinity, rows?: readonly ThreadRow[], fileText?: ThreadFileText): Omit<ThreadPage, 'sessionId'> {
    const { start, end, hasMore } = state.engine.call<{ start: number; end: number; hasMore: boolean }>('page', before);
    const entries = state.entries.slice(start, end).map((entry) => ({ ...entry }));
    const presentation: ThreadPresentation = { version: THREAD_MODEL_VERSION, rows: pageRows(rows ?? presentThread(state.entries, false, { fileText }), entries, before) };
    return { entries, hasMore, presentation };
  }
  private async older(file: string, sessionId: string, before: number, drops: string | undefined, cwd: string): Promise<ThreadPage> {
    const state = this.empty();
    state.projection = this.projection(before, 0, drops);
    const handle = await open(file, 'r');
    try {
      await this.consume(handle, state, (await handle.stat()).size);
      const files = this.textOnly ? undefined : await this.files.read(cwd, editedFilePaths(state.projection.entries));
      return { sessionId, ...this.page(state.projection, before, undefined, files?.text) };
    } finally {
      await handle.close();
    }
  }
}
