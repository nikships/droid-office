import type { LostBranch, WorktreeState } from '../shared/protocol.js';
import { FloorCheckout } from './worktrees/checkout.js';
import type { ListedWorktree, SentHome, WorktreeOwnership, WorktreeRef, WorktreeStart } from './worktrees/types.js';
export type { WorktreeCleanup, WorktreeState } from '../shared/protocol.js';
export { WORKSPACE_FILES, WORKTREES_DIR, describeWork, gitError, workspaceOf } from './worktrees/paths.js';
export type { Freshened, ListedWorktree, SentHome, WorktreeOwnership, WorktreeRef, WorktreeStart } from './worktrees/types.js';
type Created = Required<Omit<WorktreeRef, 'made'>> & { from?: string; note?: string };
type Listed = { worktrees: ListedWorktree[]; branches: string[]; strays: string[] };
export class Worktrees extends FloorCheckout {
  create(slug: string, sub?: string, root = this.dir, start: WorktreeStart = 'checkout', requestedBranch?: string): Created | string {
    const made = this.createOwned(slug, sub, root, start, requestedBranch);
    if (typeof made === 'string') return made;
    const { ownership: _ownership, ...ref } = made;
    return ref;
  }
  createOwned(slug: string, sub?: string, root = this.dir, start: WorktreeStart = 'checkout', requestedBranch?: string): (Created & { ownership: WorktreeOwnership }) | string {
    return this.engine.call('create', { slug, sub, root, start, requestedBranch });
  }
  fork(slug: string, source: string, sub?: string, root = this.dir): Created | string {
    const start = this.engine.call<{ commit: string; branch?: string } | string>('beginFork', { source });
    if (typeof start === 'string') return start;
    return this.engine.call('finishFork', { slug, sub, root, made: this.create(slug, sub, root, start) });
  }
  async branchOf(wt: WorktreeRef): Promise<string | undefined> {
    return (await this.run<string | null>('branchOf', { wt })) ?? undefined;
  }
  madeSince(branch: string, than: string): Promise<boolean> {
    return this.run('madeSince', { branch, than });
  }
  branchState(branch: string): LostBranch {
    return this.engine.call('branchState', { branch });
  }
  hasBranch(branch: string): Promise<boolean> {
    return this.run('hasBranch', { branch });
  }
  ownership(branch: string): WorktreeOwnership {
    return this.engine.call('ownership', { branch });
  }
  async followed(wt: WorktreeRef): Promise<WorktreeRef> {
    return (await this.run<WorktreeRef | null>('followed', { wt })) ?? wt;
  }
  wouldLose(branch: string, besides: string[] = []): Promise<string> {
    return this.run('wouldLose', { branch, besides });
  }
  inspect(wt: WorktreeRef, landed?: string): Promise<WorktreeState> {
    return this.run('inspect', { wt, landed });
  }
  sendHome(wt: WorktreeRef, cleanup: 'worktree' | 'all'): Promise<SentHome> {
    return this.run('sendHome', { wt, cleanup });
  }
  removeClean(wt: WorktreeRef, keepBranch: boolean, home = this.dir, ownership?: WorktreeOwnership): Promise<SentHome> {
    return this.run('removeClean', { wt, keepBranch, home, ownership });
  }
  async list(): Promise<Listed & { elsewhere: Map<string, string> }> {
    const { elsewhere, ...rest } = await this.run<Listed & { elsewhere: [string, string][] }>('list');
    return { ...rest, elsewhere: new Map(elsewhere) };
  }
  owns(abs: string): boolean {
    return this.engine.call('owns', { abs });
  }
}
