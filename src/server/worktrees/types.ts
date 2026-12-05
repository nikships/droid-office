export interface WorktreeRef {
  /** Folder relative to the project dir; missing for a branch whose worktree is already gone. */
  path?: string;
  branch: string;
  /** The commit it was branched from, when known. */
  base?: string;
  /** The branch the office made for it, when the worker has since switched to `branch`, one of its own. */
  made?: string;
}

/** What sending one worktree home deleted and kept. `note` is set when `error` is not. */
export interface SentHome {
  /** Git's complaint, when the delete failed. */
  error?: string;
  /**
   * What was deleted and what was kept, without the worker's name: "worktree and branch fix-x",
   * "worktree and kept branch release", or "worktree and branch fix-z, and kept branch office/x — it has 1 unpushed commit".
   */
  note?: string;
}

/** Where a new worktree starts (see Worktrees.create). */
export type WorktreeStart =
  /** The latest of origin's default branch, whatever the project's checkout is on. */
  | 'main'
  /** The latest of the branch the project's checkout is on. */
  | 'checkout'
  /** A commit someone picked (a lead's HEAD, say), and the branch it's on, which its pull request targets. */
  | { commit: string; branch?: string };

/** What Worktrees.freshen did to the project's checkout. */
export interface Freshened {
  /** It was on this other branch, and is on the default branch now. */
  switchedFrom?: string;
  /** It isn't on the latest of the default branch, and why. */
  kept?: string;
  /** The branch it's on afterwards. */
  branch?: string;
  /** The default branch it was brought to (or meant to be). */
  main?: string;
}

export interface WorktreeOwnership {
  branch: string;
  existing: string[];
  createdAt: number;
}

export interface ListedWorktree {
  /** Relative to the project dir. */
  path: string;
  branch?: string;
  head: string;
}
