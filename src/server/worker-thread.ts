import { Engine, execute, executeBytes } from './rust-engine.js';
import { ThreadCursor } from './thread-reader.js';
import path from 'node:path';
import { editedFilePaths } from '../shared/thread-diff.js';
import { pageRows, presentThread, THREAD_MODEL_VERSION, type ThreadFileText, type ThreadPresentation, type ThreadRow } from '../shared/thread-presentation.js';
import type { ThreadEntry, ThreadImage } from '../shared/worker-thread.js';
import { LABEL_TEXT_CHARS } from '../shared/worker-labels.js';
import { DROID_SESSIONS_DIR } from './droid-session.js';
import { promptPictures } from './thread-images.js';
import { WorkspaceTexts } from './thread-workspace.js';
const SESSION_ID = /^[a-zA-Z0-9-]{1,160}$/;
const headers = new Engine('thread');
export type ThreadSession = { sessionId: string; cwd: string; since?: number; drops?: string; transcript?: string };
export type ThreadPage = { sessionId?: string; entries: ThreadEntry[]; hasMore: boolean; presentation?: ThreadPresentation; error?: string };
export type ThreadNarrationRecord = { id: string; role: 'user' | 'assistant'; text: string; at?: number };
export type ThreadNarrationRead = { file?: string; rebuilt: boolean; records: ThreadNarrationRecord[] };
type WindowState = { text: string; entries: ThreadEntry[]; bytes: number; dropped: boolean; tools: { size: number } };
type Range = { start: number; end: number; hasMore: boolean };
type Paths = { file?: string; dir: string; root: string };
type Snapshot = { file: string; stamp: string; parsed: number; pendingBytes: number; projection?: WindowState; range?: Range };
type CachedSession = {
  cursor: ThreadCursor;
  file?: string;
  stamp?: string;
  parsed: number;
  pendingBytes: number;
  projection: WindowState;
  range: Range;
  refresh?: Promise<void>;
  pages: Map<number, Promise<ThreadPage>>;
  rows?: { key: string; rows: ThreadRow[] };
  editedPaths?: { stamp: string; paths: string[] };
  latestPage?: { key: string; page: ThreadPage };
};
export class WorkerThreadReader {
  private sessions = new Map<string, CachedSession>();
  private files = new WorkspaceTexts();
  constructor(
    private root = DROID_SESSIONS_DIR,
    private limits = { sessions: 16, entries: 1000, bytes: 2 * 1024 * 1024 },
    private textOnly = false,
  ) {}
  private source(source: ThreadSession) {
    return { ...source, root: path.resolve(this.root), known: this.sessions.get(this.key(source))?.file };
  }
  private key(source: ThreadSession) {
    return JSON.stringify([source.cwd, source.sessionId, source.since ?? 0, source.drops, source.transcript]);
  }
  sessionPathsSync(source: ThreadSession): Paths | undefined {
    return headers.call<Paths | null>('pathsSync', this.source(source)) ?? undefined;
  }
  async sessionPaths(source: ThreadSession): Promise<Paths | undefined> {
    return (await execute<Paths | null>('thread', {}, 'paths', this.source(source))) ?? undefined;
  }
  async readText(source: ThreadSession): Promise<string | undefined> {
    const page = await this.read(source);
    if (page.error) return;
    return this.sessions.get(this.key(source))?.projection.text;
  }
  async readTextWithStamp(source: ThreadSession): Promise<{ text: string; stamp?: string } | undefined> {
    const page = await this.read(source);
    if (page.error) return;
    const cached = this.sessions.get(this.key(source));
    return !cached?.projection.text ? undefined : { text: cached.projection.text, stamp: cached.stamp };
  }
  narrationCursor(source: ThreadSession) {
    const cursor = new ThreadCursor({ since: source.since });
    return async (): Promise<ThreadNarrationRead> => (await cursor.read<ThreadNarrationRead | null>('narrate', this.source(source))) ?? { rebuilt: false, records: [] };
  }
  async read(source: ThreadSession, before?: number, busy = false): Promise<ThreadPage> {
    const { sessionId, cwd } = source;
    if (!SESSION_ID.test(sessionId) || !path.isAbsolute(cwd)) return this.unavailable();
    if (before !== undefined && (!Number.isSafeInteger(before) || before < 0)) return this.unavailable('Invalid conversation page.');
    const key = this.key(source);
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
        let files: Awaited<ReturnType<WorkspaceTexts['read']>> | undefined;
        if (!this.textOnly) {
          const stampKey = state.stamp ?? '';
          if (state.editedPaths?.stamp !== stampKey) state.editedPaths = { stamp: stampKey, paths: editedFilePaths(state.projection.entries) };
          files = await this.files.read(cwd, state.editedPaths.paths);
        }
        const key = `${state.stamp}:${busy}:${files?.key ?? ''}`;
        if (state.rows?.key !== key) state.rows = { key, rows: presentThread(state.projection.entries, busy, { fileText: files?.text }) };
        if (before === undefined) {
          if (state.latestPage?.key !== key) state.latestPage = { key, page: { sessionId, ...this.page(state, state.range, undefined, state.rows.rows) } };
          return state.latestPage.page;
        }
        return { sessionId, ...this.page(state, await state.cursor.read<Range>('range', before), before, state.rows.rows) };
      }
      let page = state.pages.get(before);
      if (!page) {
        if (state.pages.size >= 4) return this.unavailable('Conversation reader is busy. Try again shortly.');
        void ((page = this.older(source, before).finally(() => state.pages.delete(before))), state.pages.set(before, page));
      }
      return await page;
    } catch {
      return Object.assign(state, this.empty(source.since, source.drops)), this.unavailable('The local conversation could not be read. Try again shortly.');
    }
  }
  async childSession(source: ThreadSession, child: string): Promise<ThreadSession | undefined> {
    return (await execute<ThreadSession | null>('thread', {}, 'child', { ...this.source(source), child })) ?? undefined;
  }
  async rewindPoint(source: ThreadSession, entryId: string): Promise<{ number: number; preview: string; text: string } | undefined> {
    if (!SESSION_ID.test(source.sessionId) || !path.isAbsolute(source.cwd) || entryId.length > 170) return;
    const found = await execute<{ number: number; preview: string; text: string } | null>('thread', {}, 'rewind', { ...this.source(source), id: entryId });
    if (!found) return;
    const sent = await promptPictures(found.text, source.drops);
    return sent ? { ...found, text: sent.text } : found;
  }
  private unavailable(error = 'Conversation is unavailable for this worker.'): ThreadPage {
    return { entries: [], hasMore: false, error };
  }
  private empty(since = 0, drops?: string, before?: number): CachedSession {
    const cursor = new ThreadCursor({ before, since, drops: !!drops, textOnly: this.textOnly, labelLimit: LABEL_TEXT_CHARS, entries: this.limits.entries, bytes: this.limits.bytes });
    return {
      cursor,
      projection: { text: '', entries: [], bytes: 0, dropped: false, tools: { size: 0 } },
      range: { start: 0, end: 0, hasMore: false },
      parsed: 0,
      pendingBytes: 0,
      pages: new Map(),
      rows: undefined,
      editedPaths: undefined,
      latestPage: undefined,
      file: undefined,
      stamp: undefined,
    };
  }
  private async refresh(state: CachedSession, source: ThreadSession): Promise<void> {
    const snapshot = await state.cursor.read<Snapshot | null>('read', this.source(source));
    if (!snapshot) {
      state.file = undefined;
      return;
    }
    if (snapshot.projection) {
      state.rows = undefined;
      state.latestPage = undefined;
      state.editedPaths = undefined;
    }
    Object.assign(state, snapshot);
  }
  async image(source: ThreadSession, id: string): Promise<{ type: ThreadImage['type']; body: Buffer } | undefined> {
    const { meta, bytes } = await executeBytes<ThreadImage['type'] | null>('thread', 'image', { ...this.source(source), id });
    return meta ? { type: meta, body: bytes } : undefined;
  }
  private page(state: CachedSession, range: Range, before = Infinity, rows?: readonly ThreadRow[], fileText?: ThreadFileText): Omit<ThreadPage, 'sessionId'> {
    const entries = state.projection.entries.slice(range.start, range.end).map((entry) => ({ ...entry }));
    const presentation: ThreadPresentation = { version: THREAD_MODEL_VERSION, rows: pageRows(rows ?? presentThread(state.projection.entries, false, { fileText }), entries, before) };
    return { entries, hasMore: range.hasMore, presentation };
  }
  private async older(source: ThreadSession, before: number): Promise<ThreadPage> {
    const state = this.empty(0, source.drops, before);
    await this.refresh(state, source);
    if (!state.file) return this.unavailable('The local conversation file is not available yet.');
    const files = this.textOnly ? undefined : await this.files.read(source.cwd, editedFilePaths(state.projection.entries));
    const range = await state.cursor.read<Range>('range', before);
    return { sessionId: source.sessionId, ...this.page(state, range, before, undefined, files?.text) };
  }
}
