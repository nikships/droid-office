import type { GhIssue, GhMergeMethod, GhPull, ServerMsg } from '../../../shared/protocol';
import { mergeCommand, pullPromptVars } from '../../../shared/prompts';
import { store } from '../../state';
import { withToken } from '../../token';
import { issueVars } from '../boards';
import { repoUrlOf } from '../markdown';
import { officePrompt } from '../prompts';

export const MERGE_KEY = 'droid-office.merge';
export const FILES_KEY = 'droid-office.pr-files';
export const TAB_KEY = 'droid-office.pr-tab';
/** Followed by the issue or PR's URL: the comment you were writing there. */
export const DRAFT_KEY = 'droid-office.comment:';

/** The board windows ask about the floor you're on. */
export function onFloor(url: string): string {
  const u = store.floor ? `${url}${url.includes('?') ? '&' : '?'}floor=${encodeURIComponent(store.floor)}` : url;
  return withToken(u);
}

export async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(onFloor(url), { credentials: 'same-origin' });
  if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? `HTTP ${r.status}`);
  return r.json() as Promise<T>;
}

export async function getText(url: string): Promise<string> {
  const r = await fetch(onFloor(url), { credentials: 'same-origin' });
  if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? `HTTP ${r.status}`);
  return r.text();
}

export const mergeWaiters = new Map<number, (msg: Extract<ServerMsg, { t: 'gh.merged' }>) => void>();
export const commentWaiters = new Map<string, (msg: Extract<ServerMsg, { t: 'gh.commented' }>) => void>();
/** Open close dialogs, by "issue:N" or "pull:N". */
export const closeWaiters = new Map<string, (msg: Extract<ServerMsg, { t: 'gh.closed' }>) => void>();
/** Open label pickers, by "issue:N" or "pull:N". */
export const labelWaiters = new Map<string, (msg: Extract<ServerMsg, { t: 'gh.labeled' }>) => void>();

/** Main feeds server messages through here so an open merge, close or label dialog or comment box hears back. */
export function routePullMessage(msg: ServerMsg) {
  if (msg.t === 'gh.merged') mergeWaiters.get(msg.number)?.(msg);
  if (msg.t === 'gh.commented') commentWaiters.get(`${msg.kind}#${msg.number}`)?.(msg);
  if (msg.t === 'gh.closed') closeWaiters.get(`${msg.kind}:${msg.number}`)?.(msg);
  if (msg.t === 'gh.labeled') labelWaiters.get(`${msg.kind}:${msg.number}`)?.(msg);
}

export function pref<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? 'null') as T) ?? fallback;
  } catch {
    return fallback;
  }
}

export function savePref(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    // storage blocked
  }
}

/** owner/repo (GitLab: group/…/project) from a PR or issue URL. */
export function nameWithOwner(url: string): string {
  return repoUrlOf(url).replace(/^https?:\/\/[^/]+\//, '');
}

/** The project's page, for glab's --repo (which then reaches the right GitLab instance). */
export function repoArg(url: string): string {
  return store.project?.forge === 'gitlab' ? repoUrlOf(url) : nameWithOwner(url);
}

// ---- Prompts for workers ------------------------------------------------------------------------

/** What a pull request's prompts fill in on this floor. */
export function pullVars(it: GhPull) {
  return pullPromptVars(store.project?.forge, it, nameWithOwner(it.url), repoArg(it.url));
}

export function reviewPrompt(it: GhPull) {
  return officePrompt('pull.review', pullVars(it));
}

function mergeVars(it: GhPull, method: GhMergeMethod, deleteBranch: boolean) {
  return { ...pullVars(it), merge: mergeCommand(store.project?.forge, it.number, method, deleteBranch, nameWithOwner(it.url), repoArg(it.url)) };
}

export function fixAndMergePrompt(it: GhPull, method: GhMergeMethod, deleteBranch: boolean) {
  return officePrompt('pull.fixMerge', mergeVars(it, method, deleteBranch));
}

export function fixConflictsPrompt(it: GhPull, method: GhMergeMethod, deleteBranch: boolean) {
  return officePrompt('pull.fixConflicts', mergeVars(it, method, deleteBranch));
}

export function pullContext(it: GhPull) {
  return officePrompt('pull.ask', pullVars(it));
}

export function issueContext(it: GhIssue) {
  return officePrompt('issue.ask', issueVars(it));
}
