import type { GhIssue, GhLabel, GhPull, GhState } from '../shared/protocol.js';
import type { BoardListener } from './forge.js';
import { Engine } from './rust-engine.js';
const policy = new Engine('board');
const intervals = policy.call<{ refresh: number; labels: number }>('intervals');
export type BoardSource = { listIssues(): Promise<GhIssue[]>; listPulls(): Promise<GhPull[]>; listLabels(): Promise<GhLabel[]>; applyLabels(kind: 'issue' | 'pull', n: number, add: string[], remove: string[]): Promise<GhLabel[]> };
export function priorityRank(labels: { name: string }[]): number {
  return policy.call('priority', labels);
}
export class BoardList {
  issues: GhState<GhIssue> = { items: [], fetchedAt: 0, loading: false };
  pulls: GhState<GhPull> = { items: [], fetchedAt: 0, loading: false };
  private timer?: NodeJS.Timeout;
  private labelList?: { at: number; list: Promise<GhLabel[]> };
  private readonly state = new Engine('board');
  constructor(
    private source: BoardSource,
    private onIssues: BoardListener<GhIssue>,
    private onPulls: BoardListener<GhPull>,
  ) {}
  start() {
    void (void this.refresh(), (this.timer = setInterval(() => void this.refresh(), intervals.refresh)));
  }
  stop() {
    clearInterval(this.timer);
  }
  async refresh() {
    await Promise.all([this.load('issue'), this.load('pull')]);
  }
  refreshOne(kind: 'issue' | 'pull'): Promise<void> {
    return this.load(kind);
  }
  repoLabels(): Promise<GhLabel[]> {
    if (!this.labelList || Date.now() - this.labelList.at > intervals.labels) {
      const list = this.source.listLabels();
      void ((this.labelList = { at: Date.now(), list }), list.catch(() => this.labelList?.list === list && (this.labelList = undefined)));
    }
    return this.labelList.list;
  }
  async setLabels(kind: 'issue' | 'pull', n: number, add: string[], remove: string[]): Promise<{ labels?: GhLabel[]; error?: string }> {
    let now: GhLabel[];
    try {
      now = await this.source.applyLabels(kind, n, add, remove);
    } catch (err) {
      return void this.refreshOne(kind), { error: (err as Error).message };
    }
    this.publish(kind, this.state.call('labels', { kind, n, labels: now, now: Date.now() }));
    void this.refreshOne(kind);
    return { labels: now };
  }
  closed(kind: 'issue' | 'pull', n: number) {
    void this.refreshOne(kind).then(() => {
      const retry = this.state.call<number | null>('retryClose', { kind, n });
      if (retry) setTimeout(() => void this.refreshOne(kind), retry);
    });
  }
  private publish(kind: 'issue' | 'pull', state: GhState<GhIssue> | GhState<GhPull>) {
    if (kind === 'issue') {
      this.issues = state as GhState<GhIssue>;
      this.onIssues(this.issues);
    } else {
      this.pulls = state as GhState<GhPull>;
      this.onPulls(this.pulls);
    }
  }
  private async load(kind: 'issue' | 'pull') {
    const next = this.state.call<GhState<GhIssue> | GhState<GhPull> | null>('begin', { kind, now: Date.now() });
    if (!next) return;
    this.publish(kind, next);
    let items: GhIssue[] | GhPull[] | undefined;
    let error: string | undefined;
    try {
      items = await (kind === 'issue' ? this.source.listIssues() : this.source.listPulls());
    } catch (err) {
      error = (err as Error).message;
    }
    this.publish(kind, this.state.call('list', { kind, items, error, now: Date.now() }));
  }
}
