import { Engine } from './rust-engine.js';
import type { WorkerStatus, WorkerTask } from '../shared/protocol.js';
import type { WorkerLabelSettings, WorkerLabelState } from '../shared/worker-labels.js';
import { LabelModelError, type LabelInput } from './worker-label-model.js';
import type { ThreadSession } from './worker-thread.js';
export type LabelWorker = ThreadSession & { id: string; epoch: number; status: WorkerStatus; task?: WorkerTask; apply: (task: WorkerTask) => void };
type Job = { id: string; input: LabelInput };
type LabelOptions = {
  settings: () => WorkerLabelSettings;
  workers: () => LabelWorker[];
  read: (source: ThreadSession) => Promise<string | { text: string; stamp?: string } | undefined>;
  generate: (input: LabelInput, settings: WorkerLabelSettings, signal: AbortSignal) => Promise<WorkerTask>;
  changed: (state: WorkerLabelState) => void;
  now?: () => number;
};
const snapshot = ({ id, sessionId, cwd, epoch, since, status, task }: LabelWorker) => ({ id, sessionId, cwd, epoch, since, status, task });
export class WorkerLabels {
  private readonly scheduler = new Engine('labels');
  private running = new Map<string, AbortController>();
  private jobs = new Set<Promise<void>>();
  private timer?: NodeJS.Timeout;
  private scanning = false;
  private stopped = false;
  private revision = 0;
  constructor(private options: LabelOptions) {}
  state(): WorkerLabelState {
    return { settings: this.options.settings(), ...this.scheduler.call<Omit<WorkerLabelState, 'settings'>>('state') };
  }
  start() {
    if (this.timer || this.stopped) return;
    void ((this.timer = setInterval(() => void this.tick(), 2000)), this.timer.unref(), void this.tick());
  }
  settingsChanged() {
    void (this.revision++, this.scheduler.call('reset'));
    for (const call of this.running.values()) call.abort();
    void (this.publish(), void this.tick());
  }
  stop(): Promise<void> {
    void ((this.stopped = true), this.revision++, clearInterval(this.timer), this.scheduler.call('reset'));
    for (const call of this.running.values()) call.abort();
    return Promise.allSettled([...this.jobs]).then(() => {});
  }
  async tick(): Promise<void> {
    if (this.scanning || this.stopped || !this.options.settings().on) return;
    this.scanning = true;
    const revision = this.revision;
    try {
      const workers = this.options.workers();
      const abort = this.scheduler.call<string[]>(
        'retain',
        workers.map((w) => w.id),
      );
      for (const id of abort) this.running.get(id)?.abort();
      for (const worker of workers) {
        if (this.stopped || revision !== this.revision) return;
        const now = this.now();
        const decision = this.scheduler.call<{ abort: boolean; read: boolean }>('observe', { worker: snapshot(worker), now });
        if (decision.abort) this.running.get(worker.id)?.abort();
        if (!decision.read) continue;
        const result = await this.options.read(worker);
        if (this.stopped || revision !== this.revision) return;
        const content = typeof result === 'string' ? { text: result } : result;
        if (content?.text) this.scheduler.call('schedule', { id: worker.id, task: worker.task, now, intervalSeconds: this.options.settings().intervalSeconds, ...content });
      }
    } catch {
      this.scheduler.call('readError');
    } finally {
      this.scanning = false;
      this.pump();
      this.publish();
    }
  }
  private pump() {
    if (this.stopped || !this.options.settings().on || this.running.size >= 2) return;
    const next = this.scheduler.call<Job[]>('drain', { workers: this.options.workers().map(snapshot), now: this.now() });
    for (const job of next) {
      const controller = new AbortController();
      this.running.set(job.id, controller);
      const work = this.run(job, controller.signal).finally(() => {
        this.running.delete(job.id);
        this.jobs.delete(work);
        this.pump();
        this.publish();
      });
      this.jobs.add(work);
    }
  }
  private async run({ id, input }: Job, signal: AbortSignal) {
    let task: WorkerTask | undefined;
    let error: string | undefined;
    try {
      task = await this.options.generate(input, this.options.settings(), signal);
    } catch (err) {
      error = err instanceof LabelModelError ? err.message : 'Worker label generation failed. Keeping the last successful labels.';
    }
    const current = signal.aborted ? undefined : this.options.workers().find((w) => w.id === id);
    const result = this.scheduler.call<WorkerTask | null>('finish', { id, worker: current && snapshot(current), now: this.now(), cancelled: signal.aborted, task, error });
    if (result) current?.apply(result);
  }
  private now(): number {
    return this.options.now?.() ?? Date.now();
  }
  private publish() {
    if (!this.stopped) this.options.changed(this.state());
  }
}
