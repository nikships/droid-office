import { Engine, execute } from './rust-engine.js';
import type { Forge } from '../shared/floors.js';
import { NO_PIPELINES, type PipelineDetail, type PipelineJob, type PipelineRun, type PipelinesState, type PipelineWorkflow, type WorkflowInput } from '../shared/pipelines.js';
const policy = new Engine('board');
const intervals = policy.call<{ tick: number; afterAction: number }>('intervals');
type Result = { state: PipelinesState; finished: { run: PipelineRun; ours: boolean }[] };
export type PipelineEvents = { state(state: PipelinesState): void; finished(run: PipelineRun, ours: boolean): void };
export type PipelineForge = {
  readonly forge: Forge;
  runs(): Promise<PipelineRun[]>;
  jobs(id: number): Promise<PipelineJob[]>;
  workflows(): Promise<PipelineWorkflow[]>;
  defaultBranch(): Promise<string | undefined>;
  rerun(run: PipelineRun, failedOnly: boolean): Promise<void>;
  cancel(run: PipelineRun): Promise<void>;
  run(workflow: PipelineWorkflow, ref: string, inputs: Record<string, string>): Promise<void>;
};
export class Pipelines {
  private snapshot: PipelinesState = { ...NO_PIPELINES };
  get state(): PipelinesState {
    return this.snapshot;
  }
  set state(value: PipelinesState) {
    this.board.call('ci.replace', value);
    this.snapshot = value;
  }
  private readonly board: Engine;
  private timer?: NodeJS.Timeout;
  private looking?: Promise<void>;
  constructor(
    private source: PipelineForge,
    private events: PipelineEvents,
  ) {
    this.board = new Engine('board', { forge: source.forge });
  }
  get forge(): Forge {
    return this.source.forge;
  }
  start(active: () => boolean) {
    this.timer = setInterval(() => {
      if (this.board.call<boolean>('ci.due', { now: Date.now(), active: active() })) void this.refresh();
    }, intervals.tick);
  }
  stop() {
    clearInterval(this.timer);
  }
  refresh(): Promise<void> {
    return (this.looking ??= this.look().finally(() => {
      this.looking = undefined;
    }));
  }
  private async look() {
    const { state, wantWorkflows } = this.board.call<{ state: PipelinesState; wantWorkflows: boolean }>('ci.begin', { now: Date.now() });
    this.snapshot = state;
    this.events.state(state);
    let result: Result;
    try {
      const [runs, workflows, defaultBranch] = await Promise.all([
        this.source.runs(),
        wantWorkflows ? this.source.workflows().catch(() => state.workflows) : state.workflows,
        state.defaultBranch || this.source.defaultBranch().catch(() => undefined),
      ]);
      const live = this.board.call<number[]>('ci.jobs', { now: Date.now(), runs, workflows: wantWorkflows });
      await Promise.all(
        live.map(async (i) => {
          try {
            runs[i].jobs = jobCount(await this.source.jobs(runs[i].id));
          } catch {
            // Progress is optional when the job API is unavailable.
          }
        }),
      );
      result = this.board.call('ci.result', { runs, workflows, defaultBranch, now: Date.now() });
    } catch (err) {
      result = this.board.call('ci.result', { error: (err as Error).message, now: Date.now() });
    }
    for (const event of result.finished) this.events.finished(event.run, event.ours);
    this.snapshot = result.state;
    this.events.state(this.state);
  }
  detail(id: number): Promise<PipelineDetail> {
    return this.source.jobs(id).then((jobs) => ({ id, jobs }));
  }
  async rerun(id: number, failedOnly: boolean): Promise<string | undefined> {
    const plan = this.board.call<{ run: PipelineRun } | { error: string }>('ci.validate', { action: 'rerun', id });
    if ('error' in plan) return plan.error;
    return this.act(async () => {
      await this.source.rerun(plan.run, failedOnly);
      this.board.call('ci.started', { action: 'rerun', id, failedOnly, workflow: 'pipeline', branch: plan.run.branch, now: Date.now() });
    });
  }
  async cancel(id: number): Promise<string | undefined> {
    const plan = this.board.call<{ run: PipelineRun } | { error: string }>('ci.validate', { action: 'cancel', id });
    return 'error' in plan ? plan.error : this.act(() => this.source.cancel(plan.run));
  }
  async run(id: string, ref: string, inputs: Record<string, string>): Promise<string | undefined> {
    const plan = this.board.call<{ workflow: PipelineWorkflow; branch: string } | { error: string }>('ci.validate', { action: 'run', id, ref, inputs });
    if ('error' in plan) return plan.error;
    const now = Date.now();
    return this.act(async () => {
      await this.source.run(plan.workflow, plan.branch, inputs);
      this.board.call('ci.started', { action: 'run', workflow: id, branch: plan.branch, now });
    });
  }
  private async act(what: () => Promise<void>): Promise<string | undefined> {
    try {
      await what();
    } catch (err) {
      return (err as Error).message;
    }
    void this.refresh();
    setTimeout(() => void this.refresh(), intervals.afterAction).unref();
  }
}
type Json = Record<string, any>;
export const jobCount = (jobs: PipelineJob[]): PipelineRun['jobs'] => policy.call('ci.jobCount', jobs);
export const githubRun = (run: Json): PipelineRun => policy.call('ci.githubRun', run);
export const githubJob = (job: Json): PipelineJob => policy.call('ci.githubJob', job);
export const gitlabPipeline = (pipeline: Json, host: string): PipelineRun => policy.call('ci.gitlabPipeline', { pipeline, host });
export const gitlabJob = (job: Json): PipelineJob => policy.call('ci.gitlabJob', job);

class NativePipelines implements PipelineForge {
  constructor(
    private dir: string,
    readonly forge: Forge,
    private repo?: string,
  ) {}
  private request<T>(action: string, data?: unknown): Promise<T> {
    return execute('forge', { dir: this.dir, forge: this.forge, repo: this.repo }, `ci.${action}`, data);
  }
  runs(): Promise<PipelineRun[]> {
    return this.request('runs');
  }
  jobs(n: number): Promise<PipelineJob[]> {
    return this.request('jobs', { n });
  }
  workflows(): Promise<PipelineWorkflow[]> {
    return this.request('workflows');
  }
  async defaultBranch(): Promise<string | undefined> {
    return (await this.request<string | null>('default')) ?? undefined;
  }
  async rerun(run: PipelineRun, failedOnly: boolean) {
    await this.request('rerun', { n: run.id, branch: run.branch, failedOnly });
  }
  async cancel(run: PipelineRun) {
    await this.request('cancel', { n: run.id });
  }
  async run(workflow: PipelineWorkflow, ref: string, inputs: Record<string, string>) {
    await this.request('run', { workflow, ref, inputs });
  }
}
const NO_RUNS = 'This floor is a plain folder, not a git checkout, so it has no pipelines';
class NoPipelines implements PipelineForge {
  constructor(readonly forge: Forge) {}
  runs(): Promise<PipelineRun[]> {
    return Promise.resolve([]);
  }
  jobs(): Promise<PipelineJob[]> {
    return Promise.resolve([]);
  }
  workflows(): Promise<PipelineWorkflow[]> {
    return Promise.resolve([]);
  }
  defaultBranch(): Promise<string | undefined> {
    return Promise.resolve(undefined);
  }
  rerun(): Promise<void> {
    return Promise.reject(new Error(NO_RUNS));
  }
  cancel(): Promise<void> {
    return Promise.reject(new Error(NO_RUNS));
  }
  run(): Promise<void> {
    return Promise.reject(new Error(NO_RUNS));
  }
}
export const floorPipelines = (dir: string, forge: Forge, repo: string | undefined, events: PipelineEvents, plain = false): Pipelines =>
  new Pipelines(plain ? new NoPipelines(forge) : new NativePipelines(dir, forge === 'gitlab' && repo ? 'gitlab' : 'github', repo), events);
type Yaml = string | Yaml[] | { [key: string]: Yaml } | null;
export function parseYaml(src: string): Yaml {
  return policy.call('yaml', src);
}
export function workflowDispatch(yaml: string): { manual: boolean; inputs: WorkflowInput[] } {
  const plan = policy.call<{ manual: boolean; inputs: WorkflowInput[] }>('dispatch', yaml);
  // Preserve the JS API's explicit undefined keys for missing optional fields.
  return { manual: plan.manual, inputs: plan.inputs.map((input) => ({ ...input, description: input.description, default: input.default })) };
}
