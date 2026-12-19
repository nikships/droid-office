import { access, readFile, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { isAgentEffort, isPlainObject, type AgentEffort } from '../shared/protocol.js';
import type { ContextUsage } from '../shared/thread-live.js';
import { isValidDroidModel } from './agents.js';
import { droidContextLimit, type DroidContextLimit } from './droid-models.js';
import { statStamp } from './file-stamp.js';
export const DROID_SESSIONS_DIR = path.join(homedir(), '.factory', 'sessions');
export const SESSION_ID = /^[a-zA-Z0-9-]{1,160}$/;
const MAX_BYTES = 1024 * 1024;
/** How long a session whose settings file wasn't found waits before the folder is searched again. */
const SEARCH_AGAIN_MS = 30_000;
export type DroidSessionModel = { model: string; effort?: AgentEffort };
type SessionFile = { model?: DroidSessionModel; contextTokens?: number; noCompaction?: true };
const tokenCount = (value: unknown) => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0);
/** Tokens in the session's context as of its last model call: that call's input (fresh and cached) plus its output, which the next call reads back. This is the count Droid's own compaction check logs. `cacheCreationTokens` is summed in case a provider reports it; Droid doesn't record it today. */
export function lastCallContext(raw: unknown): number | undefined {
  const u = isPlainObject(raw) ? raw.lastCallTokenUsage : undefined;
  if (!isPlainObject(u)) return undefined;
  const used = tokenCount(u.inputTokens) + tokenCount(u.cacheReadTokens) + tokenCount(u.cacheCreationTokens) + tokenCount(u.outputTokens);
  return used > 0 ? used : undefined;
}
function sessionFile(text: string): SessionFile {
  if (text.length > MAX_BYTES) return {};
  const raw: unknown = JSON.parse(text);
  if (!isPlainObject(raw)) return {};
  const contextTokens = lastCallContext(raw);
  return {
    ...(isValidDroidModel(raw.model) ? { model: { model: raw.model, ...(isAgentEffort(raw.reasoningEffort) ? { effort: raw.reasoningEffort } : {}) } } : {}),
    ...(contextTokens !== undefined ? { contextTokens } : {}),
    // Droid checks a session against its compaction limit unless the session turns that off.
    ...(raw.compactionThresholdCheckEnabled === false ? { noCompaction: true as const } : {}),
  };
}
export function sessionModel(text: string): DroidSessionModel | undefined {
  return sessionFile(text).model;
}
const exists = (file: string) =>
  access(file).then(
    () => true,
    () => false,
  );
export class DroidSessionReader {
  /** Where each session's settings file was found, or when a search last missed it. */
  private files = new Map<string, string | { missedAt: number }>();
  private cache = new Map<string, { stamp: string; value: SessionFile }>();
  constructor(
    private root: string = DROID_SESSIONS_DIR,
    private contextLimit: (model: string | undefined, compacting: boolean) => DroidContextLimit = droidContextLimit,
    private now: () => number = Date.now,
  ) {}
  async read(sessionId: string, cwd: string, transcript?: string): Promise<DroidSessionModel | undefined> {
    return (await this.file(sessionId, cwd, transcript))?.model;
  }
  /** The session's context size from its last model call, against the limit where Droid compacts it. Reads the settings beside the conversation file its hooks named; without one (after a restart or resume) it searches the sessions folder for it, at most every 30 seconds while it is missing, and keeps what it finds. Undefined when the file is missing, mid-write or has no last call. */
  async context(sessionId: string, transcript: string | undefined, cwd: string): Promise<ContextUsage | undefined> {
    if (!SESSION_ID.test(sessionId)) return undefined;
    // parse()'s stat reports a missing file, so this path skips the existence check.
    const known = this.files.get(sessionId);
    const file = this.confined(sessionId, transcript) ?? (typeof known === 'string' ? known : known && this.now() - known.missedAt < SEARCH_AGAIN_MS ? undefined : await this.find(sessionId, cwd));
    const seen = file ? await this.parse(file) : undefined;
    const used = seen?.contextTokens;
    return used === undefined || !seen ? undefined : { used, ...this.contextLimit(seen.model?.model, !seen.noCompaction) };
  }
  private async file(sessionId: string, cwd: string, transcript?: string): Promise<SessionFile | undefined> {
    if (!SESSION_ID.test(sessionId)) return undefined;
    const file = (await this.beside(sessionId, transcript)) ?? (await this.find(sessionId, cwd));
    return file ? this.parse(file) : undefined;
  }
  private async parse(file: string): Promise<SessionFile | undefined> {
    try {
      const stamp = statStamp(await stat(file));
      const hit = this.cache.get(file);
      if (hit?.stamp === stamp) return hit.value;
      const value = sessionFile(await readFile(file, 'utf8'));
      if (this.cache.size >= 256) {
        const oldest = this.cache.keys().next().value;
        if (oldest !== undefined) this.cache.delete(oldest);
      }
      return this.cache.set(file, { stamp, value }), value;
    } catch {
      return this.cache.delete(file), undefined;
    }
  }
  private async beside(sessionId: string, transcript: string | undefined): Promise<string | undefined> {
    const file = this.confined(sessionId, transcript);
    return file && (await exists(file)) ? file : undefined;
  }
  /** The settings file beside the conversation file its hooks named, only when it lies inside the sessions folder. */
  private confined(sessionId: string, transcript: string | undefined): string | undefined {
    if (!transcript || path.basename(transcript) !== `${sessionId}.jsonl`) return undefined;
    const file = path.join(path.dirname(transcript), `${sessionId}.settings.json`);
    const rel = path.relative(this.root, file);
    return rel.startsWith('..') || path.isAbsolute(rel) ? undefined : file;
  }
  private async find(sessionId: string, cwd: string): Promise<string | undefined> {
    const known = this.files.get(sessionId);
    if (typeof known === 'string' && (await exists(known))) return known;
    this.files.delete(sessionId);
    const name = `${sessionId}.settings.json`;
    const guess = path.join(this.root, cwd.replace(/[^a-zA-Z0-9-]/g, '-'), name);
    let found = (await exists(guess)) ? guess : undefined;
    if (!found)
      for (const dir of await readdir(this.root).catch(() => [] as string[])) {
        const candidate = path.join(this.root, dir, name);
        if (await exists(candidate)) {
          found = candidate;
          break;
        }
      }
    if (this.files.size >= 256) {
      const oldest = this.files.keys().next().value;
      if (oldest !== undefined) this.files.delete(oldest);
    }
    this.files.set(sessionId, found ?? { missedAt: this.now() });
    return found;
  }
}
