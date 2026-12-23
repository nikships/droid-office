import type { GhIssue, GhPull } from '../shared/protocol.js';
import type { BoardListener, PullHost } from './forge.js';
import { ProviderBoard, PullRequests } from './forge-provider.js';
import { Engine, execute } from './rust-engine.js';
export const gh = (args: string[], cwd: string, timeout?: number): Promise<string> => execute('forge', { dir: cwd, forge: 'github' }, 'raw', { args, timeout });
export class MergeWatch {
  private readonly state = new Engine('board');
  announced(n: number) {
    this.state.call('announced', n);
  }
  look(pulls: GhPull[]): GhPull[] {
    return this.state.call('merged', pulls);
  }
}
export const githubPulls: PullHost = new PullRequests('github');
export class GitHub extends ProviderBoard {
  declare readonly forge: 'github';
  constructor(dir: string, onIssues: BoardListener<GhIssue>, onPulls: BoardListener<GhPull>) {
    super('github', dir, undefined, onIssues, onPulls);
  }
}
