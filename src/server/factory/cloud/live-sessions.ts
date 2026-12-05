import { isDeepStrictEqual } from 'node:util';
import type { Menu } from '../../../shared/asks.js';
import { cloudScreen } from '../../../shared/cloud-screen.js';
import { CLOCK_SKEW_MS, latestTool, type CloudTurn } from '../../../shared/factory-cloud.js';
import { isAgentEffort, type WorkerInfo } from '../../../shared/protocol.js';
import { FactoryError, type FactoryApi } from '../api.js';
import { askAnswer, askedQuestions, askMenu, type AskReply, type CloudAsk } from '../cloud-ask.js';
import { CloudStream } from '../cloud-stream.js';
import { record } from '../cloud-stream-messages.js';
import { CloudThreadReader } from '../cloud-thread.js';
import { TAIL, clip, reportModel } from './session-data.js';
import type { CloudFloor, CloudOptions } from './types.js';

/** How long a sent prompt waits for the stream to show it arrived before REST takes its turn over. */
const ACCEPT_MS = 30_000;
const THREAD_STREAM_EVENTS = new Set(['assistant_text_delta', 'thinking_text_delta', 'tool_call', 'tool_result', 'create_message', 'assistant_message_retracted', 'droid_working_state_changed', 'agent_turn_completed']);

/** Live stream and per-session Thread, AskUser, prompt acceptance and laptop state. */
export class CloudLiveSessions {
  /** Each cloud worker's Thread, read from its session's messages (cloud-thread.ts). */
  readonly threads: CloudThreadReader;
  readonly stream?: CloudStream;
  private streamRevisions = new Map<string, number>();
  private acceptedAt = new Map<string, number>();
  private screens = new Set<string>();
  private screenTimer?: ReturnType<typeof setTimeout>;
  /** Each session's waiting AskUser, by session id, with the answers the owner has given so far. */
  private asks = new Map<string, { ask: CloudAsk; answers: string[]; sending?: boolean }>();
  private otherWait = new Set<string>();

  constructor(
    api: () => FactoryApi | undefined,
    private opts: CloudOptions,
    private now: () => number,
    private find: (id: string) => { floor: CloudFloor; info: WorkerInfo } | undefined,
  ) {
    this.threads = new CloudThreadReader(api, { now: this.now, streaming: (id) => this.stream?.healthy(id) ?? false });
    if (opts.key) {
      this.stream = new CloudStream({
        api,
        key: opts.key,
        now: this.now,
        client: opts.streamClient,
        sources: () => [...this.opts.floors()].flatMap((floor) => floor.cloud.list().flatMap((w) => (w.sessionId && w.cloud && !w.cloud.error ? [{ sessionId: w.sessionId, computerId: w.cloud.computerId }] : []))),
        reset: () => {
          this.threads.clear();
          this.screens.clear();
          this.streamRevisions.clear();
          this.acceptedAt.clear();
          this.otherWait.clear();
          for (const id of [...this.asks.keys()]) this.clearAsk(id);
        },
        snapshot: (id, snapshot, superseded) => {
          const session = record(snapshot.session);
          this.threads.streamSnapshot(id, Array.isArray(session.messages) ? session.messages : [], snapshot.hasOlderMessages === true);
          this.acceptFrom(id, Array.isArray(session.messages) ? session.messages : []);
          this.streamMetadata(id, superseded.settings ? {} : record(snapshot.settings), superseded.title ? undefined : session.title);
          if (!superseded.state) this.streamState(id, snapshot.workingState);
          this.streamPaint(id);
          const found = this.session(id);
          if (found) this.opts.onThreadChange?.(found.info.id);
        },
        notification: (id, n) => this.streamEvent(id, n),
        ask: (id, ask) => this.streamAsk(id, ask),
        waiting: (id) => this.asks.has(id) || this.otherWait.has(id),
        otherWait: (id, waiting) => {
          if (waiting) {
            this.otherWait.add(id);
            this.streamState(id, 'waiting_for_tool_confirmation');
          } else if (this.otherWait.delete(id) && !this.asks.has(id)) this.finishAsk(id);
        },
      });
      this.stream.start();
    }
  }

  stop(): void {
    if (this.screenTimer) clearTimeout(this.screenTimer);
    this.screenTimer = undefined;
  }

  forget(id: string): void {
    this.threads.forget(id);
    this.asks.delete(id);
    this.otherWait.delete(id);
    this.streamRevisions.delete(id);
    this.acceptedAt.delete(id);
    this.screens.delete(id);
  }

  revision(id: string): number | undefined {
    return this.streamRevisions.get(id);
  }

  waiting(id: string): boolean {
    return this.asks.has(id) || this.otherWait.has(id);
  }

  private session(id: string): { floor: CloudFloor; info: WorkerInfo } | undefined {
    for (const floor of this.opts.floors()) {
      const info = floor.cloud.list().find((w) => w.sessionId === id);
      if (info) return { floor, info };
    }
    return undefined;
  }

  private streamState(id: string, state: unknown): void {
    const found = this.session(id);
    if (!found) return;
    const { floor, info } = found;
    // Anything but waiting on the owner means its AskUser was answered, here or elsewhere.
    if (typeof state === 'string' && state !== 'waiting_for_tool_confirmation') this.clearAsk(id);
    if (state === 'idle') {
      const turn = floor.cloud.turn(info.id);
      if ((info.status === 'needs_input' || (turn?.seenBusy && info.status === 'working')) && !this.waitingForAcceptance(id, turn)) {
        floor.cloud.update(info.id, (_, w) => {
          w.turn = {};
        });
        floor.cloud.setStatus(info.id, 'done');
      }
    } else if (typeof state === 'string') {
      floor.cloud.update(info.id, (i, w) => {
        w.turn = { ...w.turn, seenBusy: true };
        if (i.cloud?.error) i.cloud = { ...i.cloud, error: undefined };
      });
      floor.cloud.setStatus(info.id, state === 'waiting_for_tool_confirmation' ? 'needs_input' : 'working');
    }
  }

  private streamEvent(id: string, n: Record<string, unknown>): void {
    this.streamRevisions.set(id, (this.streamRevisions.get(id) ?? 0) + 1);
    this.threads.streamEvent(id, n);
    this.streamPaint(id);
    const found = this.session(id);
    if (!found) return;
    const { floor, info } = found;
    if (n.type === 'create_message') {
      const message = record(n.message);
      if (message.role === 'user' && message.visibility !== 'llm_only') this.acceptedAt.set(id, this.now());
    }
    if (n.type === 'settings_updated') this.streamMetadata(id, record(n.settings));
    if (n.type === 'session_title_updated') this.streamMetadata(id, {}, n.title);
    if (n.type === 'droid_working_state_changed') this.streamState(id, n.newState);
    const held = this.asks.get(id);
    if (n.type === 'ask_user_resolved' && held && Array.isArray(n.requestIds) && n.requestIds.includes(held.ask.requestId)) this.finishAsk(id);
    if (n.type === 'tool_result' && n.toolUseId && n.toolUseId === held?.ask.toolCallId) this.finishAsk(id);
    if (n.type === 'session_closed') this.clearAsk(id);
    if (n.type === 'tool_call') {
      const tool = latestTool([{ role: 'assistant', content: [n.toolUse] }]);
      if (tool)
        floor.cloud.update(info.id, (i) => {
          i.activity = tool.activity;
          i.action = tool.action;
        });
    }
    if (n.type === 'agent_turn_completed' && held) this.clearAsk(id);
    if (n.type === 'agent_turn_completed' && !this.waitingForAcceptance(id, floor.cloud.turn(info.id))) {
      const messages = this.threads.messages(id);
      const reply = [...messages].reverse().find((m) => m.role === 'assistant' && m.blocks.some((b) => b.type === 'text'));
      const text = reply?.blocks.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join(' ');
      floor.cloud.update(info.id, (i, w) => {
        w.turn = {};
        if (text) {
          i.activity = clip(text, 80);
          if (i.task) i.task = { ...i.task, summary: clip(text, 140) };
        }
        if (n.reason !== 'completed' && n.reason !== 'cancelled') i.activity = `Factory session ended: ${String(n.reason).slice(0, 80)}`;
      });
      // A turn that ended badly is still over: done, with why in its activity, so the next message can go.
      floor.cloud.setStatus(info.id, 'done');
    }
    if (typeof n.type === 'string' && THREAD_STREAM_EVENTS.has(n.type)) this.opts.onThreadChange?.(info.id);
  }

  /** The AskUser a session waits on: its next unanswered question becomes the worker's menu. */
  private streamAsk(id: string, ask: CloudAsk | undefined): void {
    if (!ask) {
      this.clearAsk(id);
      return;
    }
    const held = this.asks.get(id);
    // A reconnect can reissue the same tool call under a new request id. Snapshots omit descriptions.
    const same =
      held &&
      held.ask.toolCallId === ask.toolCallId &&
      (ask.toolCallId || held.ask.requestId === ask.requestId) &&
      held.ask.questions.length === ask.questions.length &&
      ask.questions.every(({ descriptions, ...q }, i) => {
        const { descriptions: old, ...previous } = held.ask.questions[i]!;
        return isDeepStrictEqual(q, previous) && (!old || !descriptions || isDeepStrictEqual(old, descriptions));
      });
    if (same) {
      ask = { ...ask, questions: ask.questions.map((q, i) => (q.descriptions ? q : { ...q, descriptions: held.ask.questions[i]?.descriptions })) };
      if (held.ask.requestId === ask.requestId) held.ask = ask;
      else this.asks.set(id, { ask, answers: held.answers });
    } else this.asks.set(id, { ask, answers: [] });
    this.paintAsk(id);
  }

  private paintAsk(id: string): void {
    const found = this.session(id);
    const entry = this.asks.get(id);
    if (!found || !entry) return;
    const next = entry.ask.questions[entry.answers.length];
    found.floor.cloud.update(found.info.id, (i, w) => {
      w.turn = { ...w.turn, seenBusy: true };
      i.ask = { kind: 'question', questions: askedQuestions(entry.ask) };
      if (i.cloud) i.cloud = { ...i.cloud, menu: next ? askMenu(next) : undefined };
    });
    found.floor.cloud.setStatus(found.info.id, 'needs_input');
  }

  private clearAsk(id: string): void {
    const had = this.asks.delete(id);
    const found = this.session(id);
    if (!found || (!had && !found.info.ask && !found.info.cloud?.menu)) return;
    found.floor.cloud.update(found.info.id, (i) => {
      i.ask = undefined;
      if (i.cloud?.menu) i.cloud = { ...i.cloud, menu: undefined };
    });
  }

  private finishAsk(id: string): void {
    this.clearAsk(id);
    const found = this.session(id);
    if (!found) return;
    if (found.info.status === 'needs_input' && !this.otherWait.has(id)) found.floor.cloud.setStatus(found.info.id, 'working');
    this.opts.onThreadChange?.(found.info.id);
  }

  /**
   * The owner's answer to the question a cloud worker's menu shows: held until the last question is
   * answered, then all of them go to its session together. Undefined when it was taken, else why not.
   */
  async answer(id: string, shown: Menu, reply: AskReply): Promise<string | undefined> {
    const found = this.find(id);
    const sessionId = found?.info.sessionId;
    const entry = sessionId ? this.asks.get(sessionId) : undefined;
    if (!found || !sessionId || !entry || !this.stream) return 'The question changed or was already answered. Your answer was not sent.';
    if (entry.sending) return 'The office is already sending this answer.';
    const result = askAnswer(found.info.cloud?.menu, shown, reply);
    if ('error' in result) return result.error;
    const answers = [...entry.answers, result.answer];
    if (answers.length < entry.ask.questions.length) {
      entry.answers = answers;
      this.paintAsk(sessionId);
      return undefined;
    }
    entry.sending = true;
    try {
      const outcome = await this.stream.answer(
        sessionId,
        entry.ask.requestId,
        entry.ask.questions.map((q, i) => ({ index: q.index, question: q.question, answer: answers[i]! })),
      );
      if (this.asks.get(sessionId) === entry) this.finishAsk(sessionId);
      return outcome === 'stale' ? 'This question is no longer pending in Factory.' : undefined;
    } catch (error) {
      if (error instanceof FactoryError && (error.status === 403 || error.status === 503)) return 'Factory cannot take this answer over its API. Answer in Factory or try again when the relay reconnects.';
      return 'Factory did not confirm the answer. Check the Factory session before trying again.';
    } finally {
      entry.sending = false;
    }
  }

  /** A prompt the office sent stays open until the stream shows it arrived: an earlier turn's completion doesn't end it. */
  private waitingForAcceptance(id: string, turn: CloudTurn | undefined): boolean {
    const accepted = this.acceptedAt.get(id);
    return turn?.sentAt !== undefined && (accepted === undefined || turn.sentAt > accepted);
  }

  /** A snapshot that holds the prompt the office sent stands for the user-message event sent before the stream subscribed. */
  private acceptFrom(id: string, messages: readonly unknown[]): void {
    const found = this.session(id);
    const sentAt = found?.floor.cloud.turn(found.info.id)?.sentAt;
    if (sentAt === undefined) return;
    const arrived = messages.some((raw) => {
      const m = record(raw);
      return m.role === 'user' && m.visibility !== 'llm_only' && typeof m.createdAt === 'number' && m.createdAt >= sentAt - CLOCK_SKEW_MS;
    });
    if (arrived) this.acceptedAt.set(id, this.now());
  }

  private streamMetadata(id: string, settings: Record<string, unknown>, title?: unknown): void {
    const found = this.session(id);
    if (!found) return;
    reportModel(this.opts, found.floor, found.info, settings.modelId);
    found.floor.cloud.update(found.info.id, (i) => {
      if (isAgentEffort(settings.reasoningEffort)) i.activeEffort = settings.reasoningEffort;
      if (typeof title === 'string' && title.trim()) i.title = clip(title, 120);
    });
  }

  /** Token notifications update held state only; laptop frames are coalesced at four per second. */
  private streamPaint(id: string): void {
    this.screens.add(id);
    if (this.screenTimer) return;
    this.screenTimer = setTimeout(() => {
      this.screenTimer = undefined;
      for (const sessionId of this.screens) {
        const found = this.session(sessionId);
        const frame = cloudScreen(this.threads.messages(sessionId).slice(-TAIL));
        if (found && frame) found.floor.cloud.setScreen(found.info.id, frame);
      }
      this.screens.clear();
    }, 250);
    this.screenTimer.unref?.();
  }

  /**
   * The stream keeps its status: it's healthy, and it has seen the turn the office sent run. A turn
   * that ran and ended before the stream subscribed leaves only an idle snapshot, so REST finishes it,
   * as it does one whose prompt the stream hasn't shown arriving for a while.
   */
  live(sessionId: string, turn: CloudTurn | undefined): boolean {
    if (!this.stream?.healthy(sessionId)) return false;
    if (turn?.sentAt === undefined) return true;
    return !!turn.seenBusy && !(this.waitingForAcceptance(sessionId, turn) && this.now() - turn.sentAt >= ACCEPT_MS);
  }
}
