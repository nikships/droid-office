import { Engine } from './rust-engine.js';
import { execFile } from 'node:child_process';
import type { GhCloseReason, GhComment, GhIssue, GhIssueDetail, GhLabel, GhMergeMethod, GhPull, GhPullDetail, GhRepoInfo, GhState } from '../shared/protocol.js';
import { BoardList } from './board-list.js';
import type { Board, PullHost, PullRef } from './forge.js';
function friendly(raw: string): string {
  if (/no git remotes found|none of the git remotes/i.test(raw)) return 'This project has no GitHub remote yet. Push it to GitHub (git remote add origin <url>) to fill the boards.';
  if (/not a git repository/i.test(raw)) return "This folder isn't a git repository";
  if (/auth login|not logged in|authentication/i.test(raw)) return "gh isn't logged in on the server — run `gh auth login`";
  return /could not resolve to a repository|not found/i.test(raw) ? "gh can't find this repository on GitHub (check the remote and access)" : raw;
}
export const gh = (args: string[], cwd: string, timeout = 30_000): Promise<string> =>
  new Promise((resolve, reject) => {
    execFile('gh', args, { cwd, maxBuffer: 32 * 1024 * 1024, timeout }, (err, stdout, stderr) => {
      if (err) {
        const msg = (stderr || err.message || '').trim().split('\n').slice(-2).join(' ');
        reject(new Error((err as NodeJS.ErrnoException).code === 'ENOENT' ? 'GitHub CLI (gh) is not installed on the server' : friendly(msg)));
      } else resolve(stdout);
    });
  });
const provider = new Engine('board');
const labels = (rows: unknown[]): GhLabel[] => provider.call('provider.labels', { rows });
const commentsOf = (raw: unknown[]): GhComment[] => provider.call('provider.comments', raw);
export class MergeWatch {
  private readonly state = new Engine('board');
  announced(n: number) {
    this.state.call('announced', n);
  }
  look(pulls: GhPull[]): GhPull[] {
    return this.state.call('merged', pulls);
  }
}
export const githubPulls: PullHost = {
  async createPull(cwd, head, base, title, body) {
    const out = await gh(['pr', 'create', '--head', head, ...(base ? ['--base', base] : []), '--title', title, '--body', body], cwd, 120_000);
    const url = out.trim().split('\n').pop() ?? '';
    const number = Number(/\/pull\/(\d+)/.exec(url)?.[1]);
    if (!number) throw new Error(`gh did not return a pull request URL (${out.trim().slice(0, 120)})`);
    return { number, url };
  },
  async findOpenPull(branch, cwd): Promise<PullRef | undefined> {
    const out = await gh(['pr', 'list', '--head', branch, '--state', 'open', '--limit', '1', '--json', 'number,url'], cwd);
    const found = (JSON.parse(out || '[]') as PullRef[])[0];
    return found ? { number: found.number, url: found.url } : undefined;
  },
  async pullBody(ref, cwd) {
    return (await gh(['pr', 'view', ref.url, '--json', 'body', '--jq', '.body'], cwd)).trim();
  },
  async setPullBody(ref, cwd, body) {
    await gh(['pr', 'edit', ref.url, '--body', body], cwd);
  },
};
export class GitHub implements Board {
  readonly forge = 'github' as const;
  readonly createPull = githubPulls.createPull;
  readonly findOpenPull = githubPulls.findOpenPull;
  readonly pullBody = githubPulls.pullBody;
  readonly setPullBody = githubPulls.setPullBody;
  private lists: BoardList;
  private repo?: Promise<GhRepoInfo>;
  private login?: Promise<string>;
  constructor(
    private dir: string,
    onIssues: (s: GhState<GhIssue>) => void,
    onPulls: (s: GhState<GhPull>) => void,
  ) {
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
  repoInfo(): Promise<GhRepoInfo> {
    this.repo ??= gh(['repo', 'view', '--json', 'nameWithOwner,squashMergeAllowed,mergeCommitAllowed,rebaseMergeAllowed'], this.dir).then((out) => {
      return provider.call<GhRepoInfo>('provider.repo', { row: JSON.parse(out) });
    });
    return this.repo.catch(() => (this.repo = undefined)), this.repo;
  }
  viewer(): Promise<string> {
    return (this.login ??= gh(['api', 'user', '--jq', '.login'], this.dir).then((out) => out.trim())), this.login.catch(() => (this.login = undefined)), this.login.catch(() => '');
  }
  async pullDetail(n: number): Promise<GhPullDetail> {
    const fields = 'number,body,state,isDraft,reviewDecision,headRefName,baseRefName,mergeable,mergeStateStatus,commits,comments,reviews,statusCheckRollup';
    const jq = '.[] | {id, in_reply_to_id, path, line, side, body, user: .user.login, created_at, html_url}';
    const [view, lines, repo, viewer] = await Promise.all([
      gh(['pr', 'view', String(n), '--json', fields], this.dir),
      gh(['api', `repos/{owner}/{repo}/pulls/${n}/comments?per_page=100`, '--paginate', '--jq', jq], this.dir),
      this.repoInfo(),
      this.viewer(),
    ]);
    return provider.call('provider.pullDetail', {
      row: JSON.parse(view),
      lines: lines
        .split('\n')
        .filter((l) => l.trim())
        .map((l) => JSON.parse(l)),
      repo,
      viewer,
    });
  }
  pullDiff(n: number): Promise<string> {
    return gh(['pr', 'diff', String(n), '--color', 'never'], this.dir, 60_000);
  }
  async issueDetail(n: number): Promise<GhIssueDetail> {
    const [view, viewer] = await Promise.all([gh(['issue', 'view', String(n), '--json', 'number,state,body,comments'], this.dir), this.viewer()]);
    return provider.call('provider.issueDetail', { row: JSON.parse(view), viewer });
  }
  async comment(kind: 'issue' | 'pull', n: number, body: string): Promise<{ comment?: GhComment; error?: string }> {
    let comment: GhComment;
    try {
      const jq = '{id: .node_id, author: {login: .user.login}, body, createdAt: .created_at, url: .html_url}';
      const out = await gh(['api', '--method', 'POST', `repos/{owner}/{repo}/issues/${n}/comments`, '-f', `body=${body}`, '--jq', jq], this.dir);
      [comment] = commentsOf([JSON.parse(out)]);
    } catch (err) {
      return { error: (err as Error).message };
    }
    return void this.lists.refreshOne(kind), { comment };
  }
  async merge(n: number, method: GhMergeMethod, deleteBranch: boolean, auto: boolean): Promise<string | undefined> {
    try {
      const repo = await this.repoInfo();
      const args = ['pr', 'merge', String(n), `--${method}`, '--repo', repo.nameWithOwner];
      if (deleteBranch) args.push('--delete-branch');
      if (auto) args.push('--auto');
      await gh(args, this.dir, 90_000);
    } catch (err) {
      return (err as Error).message;
    }
    return void this.lists.refreshOne('pull'), undefined;
  }
  async close(kind: 'issue' | 'pull', n: number, opts: { comment?: string; reason?: GhCloseReason; deleteBranch?: boolean }): Promise<string | undefined> {
    try {
      const repo = await this.repoInfo();
      const args = [kind === 'issue' ? 'issue' : 'pr', 'close', String(n), '--repo', repo.nameWithOwner];
      if (opts.comment) args.push(`--comment=${opts.comment}`);
      if (kind === 'issue' && opts.reason) args.push(`--reason=${opts.reason}`);
      if (kind === 'pull' && opts.deleteBranch) args.push('--delete-branch');
      await gh(args, this.dir);
    } catch (err) {
      return (err as Error).message;
    }
    return this.lists.closed(kind, n), undefined;
  }
  async claim(issue: number): Promise<string | undefined> {
    try {
      await gh(['issue', 'edit', String(issue), '--add-assignee', '@me'], this.dir);
    } catch (err) {
      return (err as Error).message;
    }
    return void this.lists.refreshOne('issue'), undefined;
  }
  repoLabels(): Promise<GhLabel[]> {
    return this.lists.repoLabels();
  }
  setLabels(kind: 'issue' | 'pull', n: number, add: string[], remove: string[]): Promise<{ labels?: GhLabel[]; error?: string }> {
    return this.lists.setLabels(kind, n, add, remove);
  }
  private async fetchIssues(): Promise<GhIssue[]> {
    const fields = 'number,title,state,url,author,labels,assignees,createdAt,updatedAt,body,comments';
    const [open, closed] = await Promise.all([gh(['issue', 'list', '--state', 'open', '--limit', '300', '--json', fields], this.dir), gh(['issue', 'list', '--state', 'closed', '--limit', '40', '--json', fields], this.dir)]);
    return provider.call('provider.issues', { rows: [...JSON.parse(open), ...JSON.parse(closed)] });
  }
  private async fetchPulls(): Promise<GhPull[]> {
    const fields = 'number,title,state,isDraft,url,author,labels,reviewDecision,headRefName,headRefOid,baseRefName,createdAt,updatedAt,additions,deletions,statusCheckRollup,body,closingIssuesReferences';
    const [open, merged, closed] = await Promise.all([
      gh(['pr', 'list', '--state', 'open', '--limit', '150', '--json', fields], this.dir),
      gh(['pr', 'list', '--state', 'merged', '--limit', '30', '--json', fields], this.dir),
      gh(['pr', 'list', '--state', 'closed', '--limit', '40', '--json', fields], this.dir),
    ]);
    return provider.call('provider.pulls', { rows: [...JSON.parse(open), ...JSON.parse(merged), ...JSON.parse(closed)] });
  }
  private fetchLabels(): Promise<GhLabel[]> {
    return gh(['api', 'repos/{owner}/{repo}/labels?per_page=100', '--paginate', '--jq', '.[] | {name, color, description}'], this.dir).then((out) =>
      provider.call<GhLabel[]>('provider.labels', {
        rows: out
          .split('\n')
          .filter((l) => l.trim())
          .map((l) => JSON.parse(l)),
        description: true,
      }),
    );
  }
  private async changeLabels(_kind: 'issue' | 'pull', n: number, add: string[], remove: string[]): Promise<GhLabel[]> {
    const path = `repos/{owner}/{repo}/issues/${n}/labels`;
    const jq = '[.[] | {name, color}]';
    let now: GhLabel[] | undefined;
    if (add.length) now = labels(JSON.parse(await gh(['api', '--method', 'POST', path, ...add.flatMap((l) => ['-f', `labels[]=${l}`]), '--jq', jq], this.dir)));
    for (const l of remove)
      try {
        now = labels(JSON.parse(await gh(['api', '--method', 'DELETE', `${path}/${encodeURIComponent(l)}`, '--jq', jq], this.dir)));
      } catch (err) {
        if (!/label does not exist/i.test((err as Error).message)) throw err;
      }
    return (now ??= labels(JSON.parse(await gh(['api', `${path}?per_page=100`, '--jq', jq], this.dir)))), now;
  }
}
