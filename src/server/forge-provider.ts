// Retain JS promise coalescing and board listeners. Rust runs each complete
// provider operation, including cursor traversal and dependent writes.
import type { Forge } from '../shared/floors.js';
import type { GhCloseReason, GhComment, GhIssue, GhIssueDetail, GhLabel, GhMergeMethod, GhPull, GhPullDetail, GhRepoInfo } from '../shared/protocol.js';
import { BoardList } from './board-list.js';
import type { Board, BoardListener, PullRef } from './forge.js';
import { Engine, execute } from './rust-engine.js';

export class PullRequests {
  constructor(
    readonly forge: Forge,
    protected readonly repo?: string,
  ) {}
  protected request<T>(dir: string, action: string, data?: unknown): Promise<T> {
    return execute('forge', { forge: this.forge, repo: this.repo, dir }, action, data);
  }
  readonly createPull = (cwd: string, head: string, base: string | undefined, title: string, body: string) => this.request<PullRef>(cwd, 'create', { head, base, title, body });
  readonly findOpenPull = async (branch: string, cwd: string) => (await this.request<PullRef | null>(cwd, 'find', { branch })) ?? undefined;
  readonly pullBody = (ref: PullRef, cwd: string) => this.request<string>(cwd, 'body', { n: ref.number, url: ref.url });
  readonly setPullBody = async (ref: PullRef, cwd: string, body: string) => {
    await this.request(cwd, 'setBody', { n: ref.number, url: ref.url, body });
  };
}
const lab = new Engine('forge', { forge: 'gitlab' });
type Kind = 'issue' | 'pull';
export class ProviderBoard extends PullRequests implements Board {
  private readonly lists: BoardList;
  private project?: Promise<GhRepoInfo>;
  private login?: Promise<string>;
  constructor(
    forge: Forge,
    private dir: string,
    repo: string | undefined,
    onIssues: BoardListener<GhIssue>,
    onPulls: BoardListener<GhPull>,
  ) {
    super(forge, repo);
    this.lists = new BoardList(
      {
        listIssues: () => this.request(dir, 'issues'),
        listPulls: () => this.request(dir, 'pulls'),
        listLabels: () => this.request(dir, 'labels'),
        applyLabels: async (kind, n, add, remove) => {
          const saved = await this.request<GhLabel[] | string[]>(dir, 'changeLabels', { kind, n, add, remove });
          if (forge === 'github') return saved as GhLabel[];
          const known = await this.repoLabels().catch(() => []);
          return lab.call<GhLabel[]>('labelColors', { names: saved, known });
        },
      },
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
    return (this.project ??= this.request<GhRepoInfo>(this.dir, 'repo').catch((err) => {
      this.project = undefined;
      throw err;
    }));
  }
  viewer(): Promise<string> {
    return (this.login ??= this.request<string>(this.dir, 'viewer').catch(() => {
      this.login = undefined;
      return '';
    }));
  }
  async pullDetail(n: number): Promise<GhPullDetail> {
    const [repo, viewer] = await Promise.all([this.repoInfo(), this.viewer()]);
    return this.request(this.dir, 'pullDetail', { n, repo, viewer });
  }
  pullDiff(n: number): Promise<string> {
    return this.request(this.dir, 'diff', { n });
  }
  async issueDetail(n: number): Promise<GhIssueDetail> {
    return this.request(this.dir, 'issueDetail', { n, viewer: await this.viewer() });
  }
  async comment(kind: Kind, n: number, body: string): Promise<{ comment?: GhComment; error?: string }> {
    try {
      const comment = await this.request<GhComment>(this.dir, 'comment', { kind, n, body });
      void this.lists.refreshOne(kind);
      return { comment };
    } catch (error) {
      return { error: (error as Error).message };
    }
  }
  async merge(n: number, method: GhMergeMethod, deleteBranch: boolean, auto: boolean): Promise<string | undefined> {
    try {
      await this.request(this.dir, 'merge', { n, method, deleteBranch, auto, repo: await this.repoInfo() });
      void this.lists.refreshOne('pull');
    } catch (error) {
      return (error as Error).message;
    }
  }
  async close(kind: Kind, n: number, opts: { comment?: string; reason?: GhCloseReason; deleteBranch?: boolean }): Promise<string | undefined> {
    try {
      await this.request(this.dir, 'close', { kind, n, opts, repo: this.forge === 'github' ? await this.repoInfo() : undefined });
      this.lists.closed(kind, n);
    } catch (error) {
      return (error as Error).message;
    }
  }
  async claim(n: number): Promise<string | undefined> {
    try {
      await this.request(this.dir, 'claim', { n, viewer: this.forge === 'gitlab' ? await this.viewer() : undefined });
      void this.lists.refreshOne('issue');
    } catch (error) {
      return (error as Error).message;
    }
  }
  repoLabels() {
    return this.lists.repoLabels();
  }
  setLabels(kind: Kind, n: number, add: string[], remove: string[]) {
    return this.lists.setLabels(kind, n, add, remove);
  }
}
