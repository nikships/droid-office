import type { MissionControlState } from './mission-control.js';
import type { WorkerInfo, WorkerStatus } from './protocol.js';
import type { ThreadEntry } from './worker-thread.js';
/** Gemini's tools on the voice front desk. Each companion runs them against the office protocol. */
export const VOICE_TOOLS = { ask: 'ask_orchestrator', status: 'orchestrator_status', stop: 'stop_orchestrator' } as const;
/** Longest Orchestrator reply handed to Gemini to speak. */
export const VOICE_REPLY_MAX = 6000;
/** Starts a message the Orchestrator sent without a pending voice request, such as after its team reported. */
export const VOICE_UPDATE_PREFIX = '[Update from the Orchestrator. Tell the owner.]';
const BUSY: readonly WorkerStatus[] = ['starting', 'working'];
/** What the Orchestrator wrote in its latest turn: its text after the newest user (or wake) message. */
export function orchestratorReply(entries: readonly ThreadEntry[]): string | undefined {
  let start = -1;
  for (let i = entries.length - 1; i >= 0; i--)
    if (entries[i].role === 'user' && entries[i].kind === 'text') {
      start = i;
      break;
    }
  const said = entries
    .slice(start + 1)
    .filter((e) => e.role === 'assistant' && e.kind === 'text' && e.text?.trim())
    .map((e) => e.text!.trim())
    .join('\n\n');
  if (!said) return undefined;
  return said.length > VOICE_REPLY_MAX ? `${said.slice(0, VOICE_REPLY_MAX)}…` : said;
}
const STATUS_WORDS: Record<WorkerStatus, string> = { starting: 'starting', idle: 'idle', working: 'working', needs_input: 'waiting for the owner', done: 'finished', exited: 'stopped', offline: 'offline' };
/** What the Orchestrator is blocked on, in words Gemini can say. */
export function orchestratorWaiting(w: Pick<WorkerInfo, 'status' | 'ask'> | undefined): string | undefined {
  if (w?.status !== 'needs_input' || !w.ask) return undefined;
  if (w.ask.kind === 'permission') return `The Orchestrator is waiting for permission to use ${w.ask.tool}${w.ask.command ? ` (${w.ask.command})` : ''}. Only the owner can approve that, in the office or the companion.`;
  const q = w.ask.questions.map((x) => (x.options.length ? `${x.question} Options: ${x.options.join('; ')}.` : x.question));
  return `The Orchestrator asks: ${q.join(' ')} The owner answers it in the office or the companion.`;
}
/** The answer to Gemini's status tool: what the Orchestrator and its team are doing, read from Mission Control state. */
export function orchestratorStatus(state: MissionControlState | undefined, now = Date.now()) {
  const o = state?.orchestrator;
  if (!o) return { orchestrator: 'unknown: not connected to the office' };
  if (!o.settings.on) return { orchestrator: 'off. The owner turns it on in Settings, Orchestrator.' };
  const w = o.agent?.worker;
  const waiting = orchestratorWaiting(w);
  return {
    orchestrator: o.blocked ? `can't start: ${o.blocked}` : w ? STATUS_WORDS[w.status] : 'ready for its first request',
    ...(w?.activity ? { doing: w.activity } : {}),
    ...(w?.status === 'working' && w.workingSince ? { workingForSeconds: Math.max(0, Math.round((now - w.workingSince) / 1000)) } : {}),
    ...(waiting ? { waitingOn: waiting } : {}),
    team: o.team.map((m) => ({ name: m.name, floor: m.floorName, status: STATUS_WORDS[m.status], ...(m.title ? { task: m.title } : {}), ...(m.activity ? { doing: m.activity } : {}) })),
  };
}
export type VoiceToolCall = { id: string; name: string; args?: Record<string, unknown> };
export type VoiceToolResponse = { id: string; name: string; response: Record<string, unknown> };
/** What the companion does for the relay. Every companion implements these with its own transport. */
export type VoiceRelayHost = {
  /** Sends `orchestrator.prompt` with `voice: true`; resolves to the office's refusal, if any. */
  prompt(text: string): Promise<string | undefined>;
  /** Stops the Orchestrator's turn; resolves to the office's refusal, if any. */
  interrupt(): Promise<string | undefined>;
  /** Reads the Orchestrator's latest Thread page. */
  readThread(): Promise<readonly ThreadEntry[]>;
  mission(): MissionControlState | undefined;
  respond(responses: VoiceToolResponse[]): void;
  /** Speaks an update to the owner with no tool call to answer, as text input to Gemini. */
  update(text: string): void;
  /** For the companion's transcript. */
  event?(e: VoiceRelayEvent): void;
};
export type VoiceRelayEvent = { kind: 'sent'; text: string } | { kind: 'refused'; text: string } | { kind: 'working' } | { kind: 'replied'; text: string } | { kind: 'stopped' };
type Pending = { id: string; text: string };
/**
 * The bridge between Gemini's tool calls and the Orchestrator. Requests go out as voice prompts; when the
 * Orchestrator's turn ends, its reply answers the newest pending request, and a turn nobody on the call asked
 * for (a wake note from its team) is spoken as an update.
 */
export class VoiceRelay {
  private pending: Pending[] = [];
  private busy = false;
  private reading?: Promise<void>;
  private rereadAfter = false;
  private lastDelivered?: string;
  /** The Orchestrator is in a working turn whose end carries a reply. */
  private turn = false;
  constructor(private readonly host: VoiceRelayHost) {
    const status = host.mission()?.orchestrator.agent?.worker.status;
    void ((this.busy = BUSY.includes(status as WorkerStatus)), (this.turn = status === 'working'));
  }
  /** Requests still waiting on the Orchestrator. */
  get waiting(): number {
    return this.pending.length;
  }
  get working(): boolean {
    return this.busy;
  }
  toolCall(calls: readonly VoiceToolCall[]) {
    for (const call of calls) {
      if (call.name === VOICE_TOOLS.status) this.host.respond([{ id: call.id, name: call.name, response: { result: orchestratorStatus(this.host.mission()), scheduling: 'INTERRUPT' } }]);
      else if (call.name === VOICE_TOOLS.stop) void this.stop(call);
      else if (call.name === VOICE_TOOLS.ask) void this.ask(call);
      else this.host.respond([{ id: call.id, name: call.name, response: { error: `No tool named ${call.name}.` } }]);
    }
  }
  /** Gemini cancelled these calls (the owner barged in): their replies become spoken updates. */
  cancelled(ids: readonly string[]) {
    this.pending = this.pending.filter((p) => !ids.includes(p.id));
  }
  /** A new Gemini connection can't answer the old one's calls: replies to them become spoken updates. */
  reconnected() {
    this.pending = [];
  }
  /** Feed every Mission Control change. */
  missionChanged() {
    const status = this.host.mission()?.orchestrator.agent?.worker.status;
    const now = BUSY.includes(status as WorkerStatus);
    if (status === 'working' && !this.turn) void ((this.turn = true), this.host.event?.({ kind: 'working' }));
    // A session starting up rests at idle before its first prompt: only the end of a working turn has a reply.
    if (!now && this.turn) void ((this.turn = false), this.settle());
    this.busy = now;
  }
  private async ask(call: VoiceToolCall) {
    const text = typeof call.args?.request === 'string' ? call.args.request.trim() : '';
    if (!text) return this.host.respond([{ id: call.id, name: call.name, response: { error: 'The request was empty. Ask the owner what to send.' } }]);
    this.pending.push({ id: call.id, text });
    this.host.event?.({ kind: 'sent', text });
    const refused = await this.host.prompt(text).catch((err: unknown) => (err instanceof Error ? err.message : String(err)));
    if (!refused) return;
    this.host.event?.({ kind: 'refused', text: refused });
    if (!this.pending.some((p) => p.id === call.id)) return this.host.update(`${VOICE_UPDATE_PREFIX} The office couldn't deliver "${text}": ${refused}`);
    this.pending = this.pending.filter((p) => p.id !== call.id);
    this.host.respond([{ id: call.id, name: call.name, response: { error: `The office couldn't deliver it to the Orchestrator: ${refused}`, scheduling: 'INTERRUPT' } }]);
  }
  private async stop(call: VoiceToolCall) {
    const refused = await this.host.interrupt().catch((err: unknown) => (err instanceof Error ? err.message : String(err)));
    if (!refused) this.host.event?.({ kind: 'stopped' });
    this.host.respond([{ id: call.id, name: call.name, response: refused ? { error: refused, scheduling: 'INTERRUPT' } : { result: 'Stopped the Orchestrator’s current turn.', scheduling: 'INTERRUPT' } }]);
  }
  /** The Orchestrator's turn ended: hand its reply to whoever is waiting. */
  private settle(): Promise<void> {
    if (this.reading) return void (this.rereadAfter = true), this.reading;
    this.reading = (async () => {
      do {
        this.rereadAfter = false;
        let reply: string | undefined;
        // Droid can finish writing its transcript a moment after the turn ends.
        for (let attempt = 0; attempt < 4 && !reply; attempt++) {
          if (attempt) await new Promise((r) => setTimeout(r, 500 * attempt));
          reply = orchestratorReply(await this.host.readThread().catch(() => [] as readonly ThreadEntry[]));
        }
        const w = this.host.mission()?.orchestrator.agent?.worker;
        const parts = [reply, orchestratorWaiting(w)].filter(Boolean);
        this.deliver(parts.length ? parts.join('\n\n') : 'The Orchestrator finished without writing a reply.');
      } while (this.rereadAfter);
    })().finally(() => (this.reading = undefined));
    return this.reading;
  }
  private deliver(text: string) {
    const [newest, ...older] = [...this.pending].reverse();
    // A status bounce re-reads the same turn: say it once.
    if (!newest && text === this.lastDelivered) return;
    this.lastDelivered = text;
    this.host.event?.({ kind: 'replied', text });
    this.pending = [];
    if (!newest) return this.host.update(`${VOICE_UPDATE_PREFIX} ${text}`);
    this.host.respond([
      { id: newest.id, name: VOICE_TOOLS.ask, response: { result: text, scheduling: 'INTERRUPT' } },
      ...older.map((p) => ({ id: p.id, name: VOICE_TOOLS.ask, response: { result: 'The Orchestrator answered this together with the newer request.', scheduling: 'SILENT' } })),
    ]);
  }
}
