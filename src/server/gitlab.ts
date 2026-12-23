import type { GhComment, GhIssue, GhPull, GhReviewComment } from '../shared/protocol.js';
import type { BoardListener } from './forge.js';
import { ProviderBoard } from './forge-provider.js';
import { Engine, execute } from './rust-engine.js';
const hosts = new Engine('forge', { forge: 'gitlab' });
export function isGitlabHost(host: string): boolean {
  return hosts.call('host', host);
}
export const glab = (args: string[], cwd: string, timeout?: number): Promise<string> => execute('forge', { dir: cwd, forge: 'gitlab' }, 'raw', { args, timeout });
export const gitlabApi = (host: string, cwd: string, path: string, args: string[] = [], timeout?: number): Promise<string> => execute('forge', { dir: cwd, forge: 'gitlab', repo: `${host}/` }, 'api', { path, args, timeout });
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
export class GitLab extends ProviderBoard {
  declare readonly forge: 'gitlab';
  constructor(dir: string, repo: string, onIssues: BoardListener<GhIssue>, onPulls: BoardListener<GhPull>) {
    super('gitlab', dir, repo, onIssues, onPulls);
  }
}
