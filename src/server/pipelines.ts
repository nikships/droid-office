import { Engine } from './rust-engine.js';
import path from 'node:path';
import { gitlabParts, type Forge } from '../shared/floors.js';
import { NO_PIPELINES, type PipelineDetail, type PipelineJob, type PipelineRun, type PipelinesState, type PipelineWorkflow, type WorkflowInput } from '../shared/pipelines.js';
import { gh } from './github.js';
import { gitlabApi, glab } from './gitlab.js';
const RUNS = 30;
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
class GitHubActions implements PipelineForge {
  readonly forge = 'github' as const;
  constructor(private dir: string) {}
  private api(route: string, args: string[] = []) {
    return gh(['api', ...args, route], this.dir, 45_000);
  }
  async runs(): Promise<PipelineRun[]> {
    const out = JSON.parse(await this.api(`repos/{owner}/{repo}/actions/runs?per_page=${RUNS}`));
    return (out.workflow_runs ?? []).map(githubRun);
  }
  async jobs(id: number): Promise<PipelineJob[]> {
    const out = JSON.parse(await this.api(`repos/{owner}/{repo}/actions/runs/${id}/jobs?per_page=100&filter=latest`));
    return (out.jobs ?? []).map(githubJob);
  }
  async workflows(): Promise<PipelineWorkflow[]> {
    const out = JSON.parse(await this.api('repos/{owner}/{repo}/actions/workflows?per_page=100'));
    const list = (out.workflows ?? []).filter((w: Json) => typeof w.path === 'string' && w.path.startsWith('.github/workflows/'));
    return Promise.all(
      list.map(async (w: Json): Promise<PipelineWorkflow> => {
        const file = String(w.path);
        const yaml = await this.workflowFile(file);
        const { manual, inputs } = yaml === undefined ? { manual: false, inputs: [] } : workflowDispatch(yaml);
        return { id: path.posix.basename(file), name: String(w.name ?? file), path: file, manual, inputs, active: w.state === 'active' };
      }),
    );
  }
  private async workflowFile(file: string): Promise<string | undefined> {
    const local = policy.call<string | null>('workflowFile', { dir: this.dir, file });
    if (local !== null) return local;
    try {
      const b64 = await this.api(`repos/{owner}/{repo}/contents/${file.split('/').map(encodeURIComponent).join('/')}`, ['--jq', '.content']);
      return Buffer.from(b64.replace(/\s+/g, ''), 'base64').toString('utf8');
    } catch {
      return undefined;
    }
  }
  async defaultBranch(): Promise<string | undefined> {
    return (await gh(['repo', 'view', '--json', 'defaultBranchRef', '--jq', '.defaultBranchRef.name'], this.dir)).trim() || undefined;
  }
  async rerun(run: PipelineRun, failedOnly: boolean): Promise<void> {
    await gh(['run', 'rerun', String(run.id), ...(failedOnly ? ['--failed'] : [])], this.dir);
  }
  async cancel(run: PipelineRun): Promise<void> {
    await gh(['run', 'cancel', String(run.id)], this.dir);
  }
  async run(wf: PipelineWorkflow, ref: string, inputs: Record<string, string>): Promise<void> {
    const fields = wf.inputs.filter((i) => inputs[i.name] !== undefined && inputs[i.name] !== '').flatMap((i) => ['-f', `${i.name}=${inputs[i.name]}`]);
    await gh(['workflow', 'run', wf.id, '--ref', ref, ...fields], this.dir, 60_000);
  }
}
const PIPELINE_FIELDS = 'id iid status source ref sha name createdAt startedAt finishedAt updatedAt path user { username } commit { title }';
export const gitlabPipeline = (pipeline: Json, host: string): PipelineRun => policy.call('ci.gitlabPipeline', { pipeline, host });
export const gitlabJob = (job: Json): PipelineJob => policy.call('ci.gitlabJob', job);
function stageOrder(jobs: PipelineJob[]): PipelineJob[] {
  return policy.call('ci.stageOrder', jobs);
}
class GitLabPipelines implements PipelineForge {
  readonly forge = 'gitlab' as const;
  private host: string;
  private path: string;
  private id: string;
  private projectUrl: string;
  constructor(
    private dir: string,
    repo: string,
  ) {
    const { host, path } = gitlabParts(repo);
    void ((this.host = host), (this.path = path), (this.id = encodeURIComponent(path)), (this.projectUrl = `https://${host}/${path}`));
  }
  private api(route: string, args: string[] = []) {
    return gitlabApi(this.host, this.dir, route, args, 45_000);
  }
  async runs(): Promise<PipelineRun[]> {
    const query = `query($path: ID!, $first: Int!) { project(fullPath: $path) { pipelines(first: $first) { nodes { ${PIPELINE_FIELDS} } } } }`;
    const res = JSON.parse(await this.api('graphql', ['-f', `query=${query}`, '-f', `path=${this.path}`, '-F', `first=${RUNS}`]));
    if (res.errors?.length) throw new Error(res.errors.map((e: Json) => e.message).join('; '));
    if (!res.data?.project) throw new Error("glab can't find this project on GitLab (check the remote and access)");
    return (res.data.project.pipelines?.nodes ?? []).map((p: Json) => gitlabPipeline(p, this.host));
  }
  async jobs(id: number): Promise<PipelineJob[]> {
    const out = JSON.parse(await this.api(`projects/${this.id}/pipelines/${id}/jobs?per_page=100&include_retried=false`));
    return stageOrder((Array.isArray(out) ? out : []).map(gitlabJob));
  }
  async workflows(): Promise<PipelineWorkflow[]> {
    return [{ id: 'pipeline', name: 'Pipeline', path: '.gitlab-ci.yml', manual: true, inputs: [], active: true }];
  }
  async defaultBranch(): Promise<string | undefined> {
    return String(JSON.parse(await this.api(`projects/${this.id}`)).default_branch ?? '') || undefined;
  }
  async rerun(run: PipelineRun, failedOnly: boolean): Promise<void> {
    if (failedOnly) await this.api(`projects/${this.id}/pipelines/${run.id}/retry`, ['--method', 'POST']);
    else await this.api(`projects/${this.id}/pipeline`, ['--method', 'POST', '-f', `ref=${run.branch}`]);
  }
  async cancel(run: PipelineRun): Promise<void> {
    await this.api(`projects/${this.id}/pipelines/${run.id}/cancel`, ['--method', 'POST']);
  }
  async run(_wf: PipelineWorkflow, ref: string, inputs: Record<string, string>): Promise<void> {
    const vars = Object.entries(inputs).filter(([k, v]) => /^\w{1,255}$/.test(k) && v !== '');
    await glab(['ci', 'run', '--repo', this.projectUrl, '--branch', ref, ...vars.flatMap(([k, v]) => ['--variables', `${k}:${v}`])], this.dir, 60_000);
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
  new Pipelines(plain ? new NoPipelines(forge) : forge === 'gitlab' && repo ? new GitLabPipelines(dir, repo) : new GitHubActions(dir), events);
type Yaml = string | Yaml[] | { [key: string]: Yaml } | null;
export function parseYaml(src: string): Yaml {
  return policy.call('yaml', src);
}
export function workflowDispatch(yaml: string): { manual: boolean; inputs: WorkflowInput[] } {
  const plan = policy.call<{ manual: boolean; inputs: WorkflowInput[] }>('dispatch', yaml);
  // Preserve the JS API's explicit undefined keys for missing optional fields.
  return { manual: plan.manual, inputs: plan.inputs.map((input) => ({ ...input, description: input.description, default: input.default })) };
}
