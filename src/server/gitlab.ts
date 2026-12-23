import { Engine } from './rust-engine.js';
import { execFile, execFileSync } from 'node:child_process';
import { gitlabParts } from '../shared/floors.js';
import type { GhCloseReason, GhComment, GhIssue, GhIssueDetail, GhLabel, GhMergeMethod, GhPull, GhPullDetail, GhRepoInfo, GhReviewComment } from '../shared/protocol.js';
import { BoardList } from './board-list.js';
import type { Board, BoardListener, PullRef } from './forge.js';
const PROJECT_NOT_FOUND = "glab can't find this project on GitLab (check the remote and access)";
function friendly(raw: string): string {
  if (/not a git repository/i.test(raw)) return "This folder isn't a git repository";
  if (/401|unauthorized|auth login|not logged in|no token/i.test(raw)) return "glab isn't logged in on the server — run `glab auth login`";
  return /404|not found/i.test(raw) ? PROJECT_NOT_FOUND : raw;
}
export const glab = (args: string[], cwd: string, timeout = 30_000): Promise<string> =>
  new Promise((resolve, reject) => {
    const env = { ...process.env, GLAB_NO_PROMPT: '1', NO_PROMPT: '1', GLAB_PAGER: 'cat', PAGER: 'cat', NO_COLOR: '1' };
    execFile('glab', args, { cwd, env, maxBuffer: 32 * 1024 * 1024, timeout }, (err, stdout, stderr) => {
      if (err) {
        const msg = (stderr || stdout || err.message || '').trim().split('\n').filter(Boolean).slice(-2).join(' ');
        reject(new Error((err as NodeJS.ErrnoException).code === 'ENOENT' ? 'GitLab CLI (glab) is not installed on the server' : friendly(msg)));
      } else resolve(stdout);
    });
  });
let hosts: string[] | undefined;
function gitlabHosts(): string[] {
  if (hosts) return hosts;
  try {
    const out = execFileSync('glab', ['auth', 'status'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 10_000, env: { ...process.env, NO_COLOR: '1' } });
    hosts = parseHosts(out);
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string };
    hosts = parseHosts(`${e.stdout ?? ''}\n${e.stderr ?? ''}`);
  }
  if (!hosts.length) hosts = ['gitlab.com'];
  return hosts;
}
function parseHosts(out: string): string[] {
  return out
    .split('\n')
    .map((l) => l.trim())
    .filter((l, i, all) => /^[a-z0-9.-]+\.[a-z]{2,}(?::\d+)?$/i.test(l) && all.indexOf(l) === i)
    .map((l) => l.toLowerCase());
}
export function isGitlabHost(host: string): boolean {
  const h = host.toLowerCase();
  return h === 'gitlab.com' || /(^|\.)gitlab\./.test(h) || gitlabHosts().includes(h);
}
export const gitlabApi = (host: string, cwd: string, path: string, args: string[] = [], timeout?: number): Promise<string> => glab(['api', '--hostname', host, ...args, path], cwd, timeout);
const PROJECT_Q = `project(fullPath: $path)`;
const ISSUE_FIELDS = 'iid title state webUrl createdAt updatedAt description userNotesCount author { username } labels { nodes { title color } } assignees { nodes { username } }';
const MR_FIELDS =
  'iid title state draft webUrl createdAt updatedAt description sourceBranch targetBranch diffHeadSha author { username } labels { nodes { title color } } approvedBy { nodes { username } } approvalsLeft reviewers { nodes { mergeRequestInteraction { reviewState } } } diffStatsSummary { additions deletions } headPipeline { status }';
type Node = Record<string, any>;
const provider = new Engine('board');
export function closesOf(body: string, projectUrl: string): number[] {
  return provider.call('provider.closes', { body, project: projectUrl });
}
export function mergeState(detailed: string, conflicts: boolean): { mergeable: string; mergeStateStatus: string; blocked?: string } {
  return provider.call('provider.merge', { detailed, conflicts });
}
type RestNote = { id: number; body?: string; system?: boolean; created_at?: string; author?: { username?: string }; position?: { new_path?: string; old_path?: string; new_line?: number | null; old_line?: number | null } | null };
export function splitDiscussions(discussions: { notes?: RestNote[] }[], itemUrl: string): { comments: GhComment[]; reviews: GhComment[]; reviewComments: GhReviewComment[] } {
  return provider.call('provider.discussions', { discussions, url: itemUrl });
}
function pages<T>(out: string): T[] {
  const trimmed = out.trim();
  if (!trimmed) return [];
  try {
    const one = JSON.parse(trimmed);
    return Array.isArray(one) ? one : [one];
  } catch {
    return JSON.parse(`[${trimmed.replace(/\]\s*\[/g, '],[')}]`).flat();
  }
}
export class GitLab implements Board {
  readonly forge = 'gitlab' as const;
  private lists: BoardList;
  private info?: Promise<GhRepoInfo & { squashAlways: boolean }>;
  private login?: Promise<string>;
  private host: string;
  private path: string;
  private id: string;
  private projectUrl: string;
  constructor(
    private dir: string,
    repo: string,
    onIssues: BoardListener<GhIssue>,
    onPulls: BoardListener<GhPull>,
  ) {
    const { host, path } = gitlabParts(repo);
    void ((this.host = host), (this.path = path), (this.id = encodeURIComponent(path)), (this.projectUrl = `https://${host}/${path}`));
    this.lists = new BoardList(
      { listIssues: () => this.fetchIssues(), listPulls: () => this.fetchPulls(), listLabels: () => this.fetchLabels(), applyLabels: (kind, n, add, remove) => this.changeLabels(kind, n, add, remove) },
      onIssues,
      onPulls,
    );
  }
  get issues() {
    return this.lists.issues;
  }
  get pulls() {
    return this.lists.pulls;
  }
  start() {
    this.lists.start();
  }
  stop() {
    this.lists.stop();
  }
  refresh() {
    return this.lists.refresh();
  }
  private api(path: string, args: string[] = [], timeout?: number): Promise<string> {
    return gitlabApi(this.host, this.dir, path, args, timeout);
  }
  private async gql(query: string, vars: Record<string, string | number | undefined>): Promise<any> {
    const args = ['-f', `query=${query}`];
    for (const [k, v] of Object.entries(vars)) {
      if (v === undefined) continue;
      args.push(typeof v === 'number' ? '-F' : '-f', `${k}=${v}`);
    }
    const res = JSON.parse(await this.api('graphql', args, 60_000));
    if (res.errors?.length) throw new Error(res.errors.map((e: any) => e.message).join('; '));
    if (!res.data?.project) throw new Error(PROJECT_NOT_FOUND);
    return res.data.project;
  }
  private async list(kind: 'issues' | 'mergeRequests', state: string, sort: string, limit: number): Promise<Node[]> {
    const fields = kind === 'issues' ? ISSUE_FIELDS : MR_FIELDS;
    const stateType = kind === 'issues' ? 'IssuableState' : 'MergeRequestState';
    const sortType = kind === 'issues' ? 'IssueSort' : 'MergeRequestSort';
    const query = `query($path: ID!, $state: ${stateType}, $sort: ${sortType}, $first: Int!, $after: String) { ${PROJECT_Q} { ${kind}(state: $state, sort: $sort, first: $first, after: $after) { pageInfo { hasNextPage endCursor } nodes { ${fields} } } } }`;
    const out: Node[] = [];
    let after: string | undefined;
    while (out.length < limit) {
      const project = await this.gql(query, { path: this.path, state, sort, first: Math.min(100, limit - out.length), after }).catch(async (err) => {
        if (after || err.message !== PROJECT_NOT_FOUND) throw err;
        const resource = kind === 'issues' ? 'issues' : 'merge_requests';
        const rows = JSON.parse(await this.api(`projects/${this.id}/${resource}?state=${state}&per_page=1`));
        if (Array.isArray(rows) && !rows.length) return null;
        throw err;
      });
      const page = project?.[kind];
      out.push(...(page?.nodes ?? []));
      if (!page?.pageInfo?.hasNextPage) break;
      after = page.pageInfo.endCursor;
    }
    return out;
  }
  repoInfo(): Promise<GhRepoInfo> {
    return this.projectInfo();
  }
  private projectInfo(): Promise<GhRepoInfo & { squashAlways: boolean }> {
    this.info ??= this.api(`projects/${this.id}`).then((out) => {
      return provider.call<GhRepoInfo & { squashAlways: boolean }>('provider.repo', { forge: 'gitlab', row: JSON.parse(out), path: this.path });
    });
    return this.info.catch(() => (this.info = undefined)), this.info;
  }
  viewer(): Promise<string> {
    return (this.login ??= this.api('user').then((out) => String(JSON.parse(out).username ?? ''))), this.login.catch(() => (this.login = undefined)), this.login.catch(() => '');
  }
  private itemUrl(kind: 'issue' | 'pull', n: number) {
    return `${this.projectUrl}/-/${kind === 'issue' ? 'issues' : 'merge_requests'}/${n}`;
  }
  async pullDetail(n: number): Promise<GhPullDetail> {
    const query = `query($path: ID!, $iid: String!) { ${PROJECT_Q} { mergeRequest(iid: $iid) { iid description state draft sourceBranch targetBranch detailedMergeStatus conflicts commitCount approvalsLeft approvedBy { nodes { username } } reviewers { nodes { mergeRequestInteraction { reviewState } } } headPipeline { jobs(first: 100, retried: false) { nodes { name status allowFailure webPath stage { name } } } } } } }`;
    const [project, discussions, repo, viewer] = await Promise.all([
      this.gql(query, { path: this.path, iid: String(n) }),
      this.api(`projects/${this.id}/merge_requests/${n}/discussions?per_page=100`, ['--paginate'], 60_000).then((out) => pages<{ notes?: RestNote[] }>(out)),
      this.repoInfo(),
      this.viewer(),
    ]);
    const mr = project.mergeRequest;
    if (!mr) throw new Error(`There's no merge request !${n} in ${this.path}`);
    return provider.call('provider.pullDetail', { forge: 'gitlab', row: mr, url: this.itemUrl('pull', n), host: this.host, discussions, repo, viewer });
  }
  pullDiff(n: number): Promise<string> {
    return glab(['mr', 'diff', String(n), '--repo', this.projectUrl, '--raw'], this.dir, 60_000);
  }
  async issueDetail(n: number): Promise<GhIssueDetail> {
    const [issue, notes, viewer] = await Promise.all([
      this.api(`projects/${this.id}/issues/${n}`).then((out) => JSON.parse(out)),
      this.api(`projects/${this.id}/issues/${n}/notes?sort=asc&order_by=created_at&per_page=100`, ['--paginate'], 60_000).then((out) => pages<RestNote>(out)),
      this.viewer(),
    ]);
    return provider.call('provider.issueDetail', { forge: 'gitlab', row: issue, url: this.itemUrl('issue', n), notes, viewer });
  }
  private notesPath(kind: 'issue' | 'pull', n: number) {
    return `projects/${this.id}/${kind === 'issue' ? 'issues' : 'merge_requests'}/${n}/notes`;
  }
  async comment(kind: 'issue' | 'pull', n: number, body: string): Promise<{ comment?: GhComment; error?: string }> {
    let comment: GhComment;
    try {
      const note = JSON.parse(await this.api(this.notesPath(kind, n), ['--method', 'POST', '-f', `body=${body}`])) as RestNote;
      comment = { id: String(note.id), author: note.author?.username ?? '', body: String(note.body ?? ''), createdAt: note.created_at ?? '', url: `${this.itemUrl(kind, n)}#note_${note.id}` };
    } catch (err) {
      return { error: (err as Error).message };
    }
    return void this.lists.refreshOne(kind), { comment };
  }
  async merge(n: number, method: GhMergeMethod, deleteBranch: boolean, auto: boolean): Promise<string | undefined> {
    try {
      const info = await this.projectInfo();
      const args = ['--method', 'PUT', '-F', `squash=${method === 'squash' || info.squashAlways}`, '-F', `should_remove_source_branch=${deleteBranch}`];
      if (auto) args.push('-F', 'auto_merge=true', '-F', 'merge_when_pipeline_succeeds=true');
      await this.api(`projects/${this.id}/merge_requests/${n}/merge`, args, 90_000);
    } catch (err) {
      return (err as Error).message;
    }
    return void this.lists.refreshOne('pull'), undefined;
  }
  async close(kind: 'issue' | 'pull', n: number, opts: { comment?: string; reason?: GhCloseReason; deleteBranch?: boolean }): Promise<string | undefined> {
    try {
      const path = `projects/${this.id}/${kind === 'issue' ? 'issues' : 'merge_requests'}/${n}`;
      if (opts.comment) await this.api(this.notesPath(kind, n), ['--method', 'POST', '-f', `body=${opts.comment}`]);
      const closed = JSON.parse(await this.api(path, ['--method', 'PUT', '-f', 'state_event=close'])) as { source_branch?: string };
      if (kind === 'pull' && opts.deleteBranch && closed.source_branch) await this.api(`projects/${this.id}/repository/branches/${encodeURIComponent(closed.source_branch)}`, ['--method', 'DELETE']);
    } catch (err) {
      return (err as Error).message;
    }
    return this.lists.closed(kind, n), undefined;
  }
  async claim(issue: number): Promise<string | undefined> {
    try {
      const me = await this.viewer();
      if (!me) throw new Error("glab can't say who it's signed in as");
      await glab(['issue', 'update', String(issue), '--repo', this.projectUrl, '--assignee', `+${me}`], this.dir);
    } catch (err) {
      return (err as Error).message;
    }
    return void this.lists.refreshOne('issue'), undefined;
  }
  repoLabels(): Promise<GhLabel[]> {
    return this.lists.repoLabels();
  }
  setLabels(kind: 'issue' | 'pull', n: number, add: string[], remove: string[]): Promise<{ labels?: GhLabel[]; error?: string }> {
    return [...add, ...remove].some((l) => l.includes(',')) ? Promise.resolve({ error: "GitLab label names can't contain a comma" }) : this.lists.setLabels(kind, n, add, remove);
  }
  private async changeLabels(kind: 'issue' | 'pull', n: number, add: string[], remove: string[]): Promise<GhLabel[]> {
    const args = ['--method', 'PUT'];
    if (add.length) args.push('-f', `add_labels=${add.join(',')}`);
    if (remove.length) args.push('-f', `remove_labels=${remove.join(',')}`);
    const saved = JSON.parse(await this.api(`projects/${this.id}/${kind === 'issue' ? 'issues' : 'merge_requests'}/${n}`, args)) as { labels?: string[] };
    const known = new Map((await this.repoLabels().catch(() => [] as GhLabel[])).map((l) => [l.name, l.color]));
    return (saved.labels ?? []).map((name) => ({ name: String(name), color: known.get(name) ?? '#888888' }));
  }
  private fetchLabels(): Promise<GhLabel[]> {
    return this.api(`projects/${this.id}/labels?per_page=100`, ['--paginate'], 60_000).then((out) => provider.call<GhLabel[]>('provider.labels', { forge: 'gitlab', rows: pages(out), description: true }));
  }
  async createPull(cwd: string, head: string, base: string | undefined, title: string, body: string): Promise<PullRef> {
    const args = ['mr', 'create', '--repo', this.projectUrl, '--head', this.projectUrl, '--source-branch', head, '--title', title, `--description=${body}`, '--yes'];
    if (base) args.push('--target-branch', base);
    const out = await glab(args, cwd, 120_000);
    const url = /https?:\/\/\S+\/-\/merge_requests\/\d+/.exec(out)?.[0] ?? '';
    const number = Number(/\/merge_requests\/(\d+)/.exec(url)?.[1]);
    if (!number) throw new Error(`glab did not return a merge request URL (${out.trim().slice(0, 120)})`);
    return { number, url };
  }
  async findOpenPull(branch: string, cwd: string): Promise<PullRef | undefined> {
    const out = await glab(['mr', 'list', '--repo', this.projectUrl, '--source-branch', branch, '--output', 'json', '--per-page', '1'], cwd);
    const found = (JSON.parse(out || '[]') as { iid: number; web_url: string }[])[0];
    return found ? { number: Number(found.iid), url: found.web_url } : undefined;
  }
  async pullBody(ref: PullRef, cwd: string): Promise<string> {
    const out = await glab(['mr', 'view', String(ref.number), '--repo', this.projectUrl, '--output', 'json'], cwd);
    return String((JSON.parse(out || '{}') as { description?: string }).description ?? '').trim();
  }
  async setPullBody(ref: PullRef, cwd: string, body: string): Promise<void> {
    await glab(['mr', 'update', String(ref.number), '--repo', this.projectUrl, '--description', body], cwd);
  }
  private async fetchIssues(): Promise<GhIssue[]> {
    const [open, closed] = await Promise.all([this.list('issues', 'opened', 'CREATED_DESC', 300), this.list('issues', 'closed', 'UPDATED_DESC', 40)]);
    return provider.call('provider.issues', { forge: 'gitlab', rows: [...open, ...closed] });
  }
  private async fetchPulls(): Promise<GhPull[]> {
    const [open, merged, closed] = await Promise.all([this.list('mergeRequests', 'opened', 'CREATED_DESC', 150), this.list('mergeRequests', 'merged', 'MERGED_AT_DESC', 30), this.list('mergeRequests', 'closed', 'UPDATED_DESC', 40)]);
    return provider.call('provider.pulls', { forge: 'gitlab', project: this.projectUrl, rows: [...open, ...merged, ...closed] });
  }
}
