import { threadContextUsage, type ThreadContextUsage, type ThreadLivePhase, type ThreadPending } from '../../shared/thread-live';
import type { ThreadEntry } from '../../shared/worker-thread';
export type LiveTool = { id?: string; session?: string; name: string; startedAt: number; phase: 'running' | 'waiting_permission'; output?: string; more?: number };
export type LiveSettings = { model?: string; modelName?: string; reasoningEffort?: string; interactionMode?: string };
export type LiveView = {
  rev: number;
  at: number;
  skew: number;
  status: string;
  context?: ThreadContextUsage;
  contextPercent?: number;
  after?: string;
  /** A prompt the transcript doesn't hold yet. */
  prompt?: { id: string; text: string };
  pending: ThreadPending[];
  landed: Record<string, string>;
  phase?: ThreadLivePhase;
  tools: LiveTool[];
  settings?: LiveSettings;
  side?: { text: string };
};
const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
function settingsOf(raw: unknown): LiveSettings | undefined {
  const s = obj(raw);
  return !s ? undefined : { model: str(s.model), modelName: str(s.modelName), reasoningEffort: str(s.reasoningEffort), interactionMode: str(s.interactionMode) };
}
export function liveFrom(msg: unknown, workerId: string, sessionId: string | undefined, previous: LiveView | undefined, now = Date.now()): LiveView | undefined {
  const m = obj(msg);
  if (!m || (m.t !== 'thread.live' && m.t !== 'thread.snapshot' && m.t !== 'thread.delta') || m.workerId !== workerId) return undefined;
  if (m.sessionId !== sessionId) return undefined;
  const live = obj(m.live);
  const rev = num(live?.rev);
  const at = num(live?.at);
  const status = str(live?.status);
  if (!live || rev === undefined || at === undefined || !status) return undefined;
  if (previous && rev <= previous.rev) return undefined;
  const context = obj(live.context);
  const prompt = obj(live.prompt);
  const [promptId, promptText] = [str(prompt?.id), str(prompt?.text)];
  const sideText = str(obj(live.side)?.text);
  const tools = Array.isArray(live.tools)
    ? live.tools.flatMap((raw): LiveTool[] => {
        const t = obj(raw);
        const name = str(t?.name);
        const startedAt = num(t?.startedAt);
        if (!t || !name || startedAt === undefined) return [];
        const session = str(t.session);
        return [{ id: str(t.id), ...(session ? { session } : {}), name, startedAt, phase: t.phase === 'waiting_permission' ? 'waiting_permission' : 'running', output: str(t.output), more: num(t.more) }];
      })
    : [];
  return {
    rev,
    at,
    skew: now - at,
    status,
    context: threadContextUsage(context?.used, context?.limit),
    contextPercent: num(live.contextPercent),
    after: str(live.after),
    ...(promptId && promptText ? { prompt: { id: promptId, text: promptText } } : {}),
    pending: Array.isArray(live.pending) ? (live.pending as ThreadPending[]) : [],
    landed: (obj(live.landed) ?? {}) as Record<string, string>,
    ...(obj(live.phase) ? { phase: live.phase as ThreadLivePhase } : {}),
    tools,
    settings: settingsOf(live.settings),
    ...(sideText !== undefined ? { side: { text: sideText } } : {}),
  };
}
/** The live state normally follows the transcript within a moment. After this long, an update went missing. */
export const OUT_OF_STEP_MS = 1500;
/** Tells a live state that is about to catch up with the transcript from one that never will. */
export class LiveStep {
  private since: number | undefined;
  /** True once what the live state says is no longer about the end of the transcript. */
  lost(inStep: boolean, now: number): boolean {
    if (inStep) return void (this.since = undefined), false;
    this.since ??= now;
    return now - this.since >= OUT_OF_STEP_MS;
  }
}
export const entryAt = (entry: ThreadEntry | undefined): number | undefined => num((entry as { at?: unknown } | undefined)?.at);
export const entryTook = (entry: ThreadEntry | undefined): number | undefined => num((entry as { tookMs?: unknown } | undefined)?.tookMs);
