import { DaemonClient } from '@factory/droid-sdk';
import { threadContextUsage, type ThreadContextUsage, type ThreadLiveWorking } from '../../shared/thread-live.js';
import { retryLabel } from '../thread-live.js';
import { record } from './cloud-stream-messages.js';

const RETRY_CLEAR = new Set([
  'assistant_text_delta',
  'thinking_text_delta',
  'create_message',
  'tool_call',
  'tool_result',
  'tool_progress_update',
  'tool_execution_phase_changed',
  'droid_working_state_changed',
  'agent_turn_completed',
  'error',
]);
const SAMPLE_INTERVAL = 15_000;
/** A working turn's reading this old is sampled again even with nothing new, and kept until the new sample lands or fails. */
const CONTEXT_REFRESH = 60_000;
const RETRY_TTL = 120_000;

export class CloudThreadLive {
  private retry?: string;
  private retryTimer?: NodeJS.Timeout;
  private working?: ThreadLiveWorking;
  private completed?: string;
  private context?: ThreadContextUsage;
  private expiry?: NodeJS.Timeout;
  /** The reading is past `CONTEXT_REFRESH` and a fresh sample is owed. */
  private stale = false;
  private wake?: NodeJS.Timeout;
  private nextSample = 0;
  private dirty = true;
  private pending = false;
  private generation = 0;
  private closed = false;

  /** `sampler` reads the session's context stats, when the daemon supports them; the relay samples on its own while a turn works. */
  constructor(
    private now: () => number,
    private changed: () => void,
    private sampler?: () => Promise<unknown>,
  ) {}

  state(value: unknown) {
    const compacting = this.working === 'compacting_conversation';
    this.working = value === 'thinking' || value === 'streaming_assistant_message' || value === 'executing_tool' || value === 'compacting_conversation' ? value : undefined;
    if (compacting !== (this.working === 'compacting_conversation')) {
      const had = !!this.context;
      this.invalidate();
      if (had) this.changed();
    }
    // Out of work (at rest or waiting on the owner) sampling stops, so the last sample stays until a prompt, model, compaction or connection change invalidates it.
    else if (!this.working) clearTimeout(this.expiry);
    this.schedule();
  }

  notify(n: Record<string, unknown>) {
    if (typeof n.type !== 'string') return;
    const turn = typeof n.turnId === 'string' ? n.turnId : undefined;
    if (n.type === 'llm_retry') {
      if (turn && turn === this.completed) return;
      this.clearRetry();
      this.retry = retryLabel(n.attempt, n.reason);
      this.retryTimer = setTimeout(() => {
        this.clearRetry();
        this.changed();
      }, RETRY_TTL).unref();
      this.changed();
      return;
    }
    if (n.type === 'create_message' && record(n.message).sessionRename !== undefined) return;
    if (this.retry && RETRY_CLEAR.has(n.type)) {
      this.clearRetry();
      this.changed();
    }
    if (n.type === 'agent_turn_completed') {
      this.completed = turn;
      this.state('idle');
    } else if (n.type === 'droid_working_state_changed') this.state(n.newState);
    else if (n.type === 'settings_updated' || (n.type === 'create_message' && record(n.message).role === 'user')) {
      this.invalidate();
      this.changed();
    } else if (n.type === 'tool_result' || n.type === 'create_message') this.dirty = true;
    this.schedule();
  }

  read() {
    return { retry: this.retry, context: this.context, ...(this.working ? { working: this.working } : {}) };
  }

  close() {
    this.closed = true;
    this.clearRetry();
    this.invalidate();
  }

  private clearRetry() {
    clearTimeout(this.retryTimer);
    this.retry = undefined;
  }

  private invalidate() {
    clearTimeout(this.expiry);
    clearTimeout(this.wake);
    this.wake = undefined;
    this.generation++;
    this.context = undefined;
    this.stale = false;
    this.dirty = true;
  }

  /** A reading past its refresh whose new sample failed goes, rather than linger. */
  private dropStale() {
    if (!this.stale) return;
    void ((this.stale = false), (this.context = undefined));
    this.changed();
  }

  /** Samples when the turn works and something changed since the last sample, at most once per 15 seconds and one at a time. */
  private schedule() {
    if (!this.sampler || this.closed || !this.working || !this.dirty || this.pending || this.wake) return;
    const delay = this.nextSample - this.now();
    if (delay <= 0) void this.sample(this.sampler);
    else
      this.wake = setTimeout(() => {
        this.wake = undefined;
        this.schedule();
      }, delay).unref();
  }

  private async sample(read: () => Promise<unknown>) {
    const generation = this.generation;
    this.pending = true;
    this.dirty = false;
    this.nextSample = this.now() + SAMPLE_INTERVAL;
    try {
      const stats = record(await read());
      if (generation !== this.generation) return;
      const context = threadContextUsage(stats.used, stats.limit);
      if (!context) return this.dropStale();
      void ((this.context = context), (this.stale = false));
      clearTimeout(this.expiry);
      if (this.working)
        this.expiry = setTimeout(() => {
          void ((this.stale = true), (this.dirty = true));
          this.schedule();
        }, CONTEXT_REFRESH).unref();
      this.changed();
    } catch (error) {
      // Older daemons can stream a session without supporting context stats: stop asking this one. Anything else may be passing, so the next change tries again.
      if (DaemonClient.isUnsupportedMethodFailure(error)) this.sampler = undefined;
      if (generation === this.generation) this.dropStale();
    } finally {
      this.pending = false;
      this.schedule();
    }
  }
}
