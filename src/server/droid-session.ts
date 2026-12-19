import { access, readFile, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { isAgentEffort, type AgentEffort } from '../shared/protocol.js';
import { threadContextUsage, type ContextUsage } from '../shared/thread-live.js';
import { isValidDroidModel } from './agents.js';
import { customContextLimit } from './droid-models.js';
export const DROID_SESSIONS_DIR = path.join(homedir(), '.factory', 'sessions');
export const SESSION_ID = /^[a-zA-Z0-9-]{1,160}$/;
const MAX_BYTES = 1024 * 1024;
export type DroidSessionModel = { model: string; effort?: AgentEffort };
type SessionFile = { model?: DroidSessionModel; contextTokens?: number };
const tokenCount = (value: unknown) => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0);
/** Tokens in the session's context as of its last model call: that call's input (fresh, cached and newly cached) plus its output, which the next call reads back. */
export function lastCallContext(raw: unknown): number | undefined {
  const usage = raw && typeof raw === 'object' ? (raw as Record<string, unknown>).lastCallTokenUsage : undefined;
  if (!usage || typeof usage !== 'object' || Array.isArray(usage)) return undefined;
  const u = usage as Record<string, unknown>;
  const used = tokenCount(u.inputTokens) + tokenCount(u.cacheReadTokens) + tokenCount(u.cacheCreationTokens) + tokenCount(u.outputTokens);
  return used > 0 ? used : undefined;
}
function sessionFile(text: string): SessionFile {
  if (text.length > MAX_BYTES) return {};
  const raw = JSON.parse(text) as Record<string, unknown> | null;
  if (!raw || typeof raw !== 'object') return {};
  const contextTokens = lastCallContext(raw);
  return {
    ...(isValidDroidModel(raw.model) ? { model: { model: raw.model, ...(isAgentEffort(raw.reasoningEffort) ? { effort: raw.reasoningEffort } : {}) } } : {}),
    ...(contextTokens !== undefined ? { contextTokens } : {}),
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
  private files = new Map<string, string>();
  private cache = new Map<string, { stamp: string; value: SessionFile }>();
  constructor(
    private root: string = DROID_SESSIONS_DIR,
    private contextLimit: (model: string) => number | undefined = customContextLimit,
  ) {}
  async read(sessionId: string, cwd: string, transcript?: string): Promise<DroidSessionModel | undefined> {
    return (await this.file(sessionId, cwd, transcript))?.model;
  }
  /** The session's context size from its last model call, with the model's window when Droid's settings declare one. Reads only the settings beside the conversation file its hooks named, so a busy worker's sampling never searches the sessions folder. */
  async context(sessionId: string, transcript: string | undefined): Promise<ContextUsage | undefined> {
    // parse()'s stat reports a missing file, so this path skips the existence check.
    const file = SESSION_ID.test(sessionId) ? this.confined(sessionId, transcript) : undefined;
    const seen = file ? await this.parse(file) : undefined;
    const used = seen?.contextTokens;
    if (used === undefined) return undefined;
    const model = seen?.model?.model;
    return threadContextUsage(used, model ? this.contextLimit(model) : undefined) ?? { used };
  }
  private async file(sessionId: string, cwd: string, transcript?: string): Promise<SessionFile | undefined> {
    if (!SESSION_ID.test(sessionId)) return undefined;
    const file = (await this.beside(sessionId, transcript)) ?? (await this.find(sessionId, cwd));
    return file ? this.parse(file) : undefined;
  }
  private async parse(file: string): Promise<SessionFile | undefined> {
    try {
      const st = await stat(file);
      const stamp = `${st.ino}:${st.size}:${st.mtimeMs}`;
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
    if (known && (await exists(known))) return known;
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
    if (found) this.files.set(sessionId, found);
    return found;
  }
}
