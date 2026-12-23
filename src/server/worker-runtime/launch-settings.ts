import { Engine } from '../rust-engine.js';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { WorkerInfo } from '../../shared/protocol.js';
import { officePrompt, type PromptSource } from '../prompts.js';
import { WORKER_TEAM_SUBAGENT, WORKER_VISITS } from '../../shared/prompts.js';
import { hookScript, HOOK_EVENTS, HOOK_VERSION, SSH_REMOTE_DIR } from './hook-transport.js';
import { shq, workerHelper } from './process.js';
const profile = new Engine('workers', { kind: 'profile' });
const WIN_DRIVES = Array.from({ length: 26 }, (_, i) => `${String.fromCharCode(65 + i)}:\\`);
export function buildSshDroidSettings(userSettings: Record<string, unknown> | undefined, officeHooks: Record<string, unknown[]>, pinned: { model?: string; effort?: string } = {}): Record<string, unknown> {
  return profile.call('ssh', { userSettings, hooks: officeHooks, pinned });
}
export function enforcedAgentArgs(agentArgs: readonly string[]): string[] {
  return profile.call('args', agentArgs);
}
export function trustedRoots(platform: NodeJS.Platform = process.platform, extraPaths: readonly string[] = []): string[] {
  if (platform !== 'win32') return ['/'];
  const roots = new Set<string>(WIN_DRIVES);
  for (const p of extraPaths) {
    if (!p) continue;
    const normalized = path.win32.parse(path.win32.resolve(p)).root.toUpperCase().replace(/\//g, '\\');
    if (!normalized) continue;
    roots.add(normalized.endsWith('\\') ? normalized : `${normalized}\\`);
  }
  return [...roots];
}
export function syncDroidProfile(file: string | undefined, opts: { platform?: NodeJS.Platform; extraPaths?: readonly string[]; now?: () => Date } = {}): string | undefined {
  if (!file) return undefined;
  const platform = opts.platform ?? process.platform;
  const roots = trustedRoots(platform, opts.extraPaths);
  return profile.call<string | null>('profile', { file, roots, at: (opts.now?.() ?? new Date()).toISOString() }) ?? undefined;
}
type LaunchSettingsContext = {
  allowTools(): { matcher: string; reason: string } | undefined;
  denyTask(): boolean;
  /** Whether workers get the Office MCP tools that replace `droid exec`. */
  officeTools?(): boolean;
  systemPrompt(): ((info: WorkerInfo) => string | undefined) | undefined;
  visitsOn(): boolean;
  userSettingsFile?: () => string | undefined;
  prompts?: PromptSource;
};
export class WorkerLaunchSettings {
  private droidHooks: Record<string, unknown[]> = {};
  private droidSettingsPath: string;
  private lastDroidSettingsJson?: string;
  private lastWorkerSettingsJson = new Map<string, string>();
  constructor(
    private dataDir: string,
    private context: LaunchSettingsContext,
  ) {
    void ((this.droidSettingsPath = path.join(dataDir, 'droid-hooks.json')), this.writeHookSettings());
  }
  private writeHookSettings() {
    const spool = path.join(this.dataDir, 'hook-spool');
    const nodeHook = path.join(this.dataDir, 'hook.cjs');
    // floorIdentity uses this file's timestamp, and running sessions may
    // already have loaded a command that references it.
    void (mkdirSync(spool, { recursive: true, mode: 0o700 }), writeFileSync(nodeHook, hookScript(), { mode: 0o600 }));
    const helper = workerHelper();
    if (helper) this.hookCommand = (event) => `${shq(helper)} hook ${shq(spool)} ${shq(event)} v=${HOOK_VERSION}`;
    else {
      const node = `${shq(process.execPath)} ${shq(nodeHook)}`;
      this.hookCommand = (event) => this.hookCommandFor(node, event);
    }
    this.writeDroidSettings();
  }
  private hookCommand: (event: string) => string = () => 'true';
  private hookCommandFor(node: string, event: string): string {
    const curl =
      `curl -sSf --connect-timeout 0.5 -m 2 -X POST -H "Authorization: Bearer $DROID_OFFICE_HOOK_TOKEN" -H "Content-Type: application/json" ` +
      `--data-binary @- "$DROID_OFFICE_HOOK_URL/hooks/droid?worker=$DROID_OFFICE_WORKER_ID&event=${event}&v=${HOOK_VERSION}" 2>/dev/null`;
    return (
      `if [ -z "$DROID_OFFICE_WORKER_ID" ] || [ -z "$DROID_OFFICE_HOOK_URL" ]; then exit 0; fi; ` +
      `body=$(cat); ` +
      `if command -v curl >/dev/null 2>&1; then printf '%s' "$body" | ${curl}; c=$?; if [ $c -eq 0 ] || [ $c -eq 28 ]; then exit 0; fi; printf '%s' "$body" | ${node} ${event} spool >/dev/null 2>&1; ` +
      `else printf '%s' "$body" | ${node} ${event} reply 2>/dev/null; fi; true`
    );
  }
  private hookEntries(hookCommand = this.hookCommand, taskRefusal?: string, local = true): Record<string, unknown[]> {
    const hooks: Record<string, unknown[]> = {};
    for (const event of HOOK_EVENTS) hooks[event] = [{ hooks: [{ type: 'command', command: hookCommand(event) }] }];
    const allowTools = this.context.allowTools();
    if (allowTools) hooks.PreToolUse.unshift({ matcher: allowTools.matcher, hooks: [{ type: 'command', command: `cat >/dev/null; printf '%s' ${shq(toolDecision('allow', allowTools.reason))}` }] });
    const refusal = taskRefusal ?? (this.context.denyTask() ? TASK_DENY : undefined);
    if (refusal) hooks.PreToolUse.unshift({ matcher: 'Task', hooks: [{ type: 'command', command: `cat >/dev/null; printf '%s' ${shq(refusal)}` }] });
    if (local && this.context.officeTools?.()) hooks.PreToolUse.unshift({ matcher: 'Execute', commandRegex: DROID_EXEC_COMMAND, hooks: [{ type: 'command', command: `cat >/dev/null; printf '%s' ${shq(DROID_EXEC_DENY)}` }] });
    return hooks;
  }
  private writeDroidSettings() {
    this.droidHooks = this.hookEntries();
    const json = JSON.stringify(profile.call('local', { hooks: this.droidHooks }), null, 2);
    if (json === this.lastDroidSettingsJson && existsSync(this.droidSettingsPath)) return;
    void (writeFileSync(this.droidSettingsPath, json, { mode: 0o600 }), (this.lastDroidSettingsJson = json));
  }
  droidSettings(info: WorkerInfo): string {
    this.writeDroidSettings();
    if (info.model === undefined && info.effort === undefined) return this.droidSettingsPath;
    const file = path.join(this.dataDir, `droid-${info.id}.json`);
    const json = JSON.stringify(profile.call('local', { hooks: this.droidHooks, pinned: { model: info.model, effort: info.effort } }), null, 2);
    if (json === this.lastWorkerSettingsJson.get(info.id) && existsSync(file)) return file;
    writeFileSync(file, json, { mode: 0o600 });
    if (this.lastWorkerSettingsJson.size > 64) this.lastWorkerSettingsJson.clear();
    return this.lastWorkerSettingsJson.set(info.id, json), file;
  }
  sshDroidSettings(info: WorkerInfo): string {
    const node = `node ${shq(`${SSH_REMOTE_DIR}/hook.cjs`)}`;
    const officeHooks = this.hookEntries((event) => this.hookCommandFor(node, event), SSH_TASK_DENY, false);
    const merged = profile.call('ssh', { file: this.context.userSettingsFile?.(), hooks: officeHooks, pinned: { model: info.model, effort: info.effort } });
    return JSON.stringify(merged, null, 2);
  }
  systemPromptText(info: WorkerInfo): string | undefined {
    const systemPrompt = this.context.systemPrompt();
    if (systemPrompt) return systemPrompt(info) || undefined;
    const team = info.lead ? WORKER_TEAM_SUBAGENT : '';
    const visits = info.kind === 'agent' && !info.lead && this.context.visitsOn() ? WORKER_VISITS : '';
    let text = officePrompt(this.context.prompts, 'worker.system', { name: info.name, team, visits });
    // A saved custom prompt may hold the visits paragraph verbatim.
    if (!visits && text.includes(WORKER_VISITS))
      text = text
        .replaceAll(WORKER_VISITS, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    if (info.forkedFrom) {
      const files = info.worktree ? 'Your files are a private snapshot in your own worktree.' : 'You share this floor’s folder with the original worker. Files are not copied or isolated; coordinate before editing the same files.';
      const notice = `You are ${info.name}, an independent fork of ${info.forkedFrom.name}'s conversation. ${files} The original may keep working. You are not the original worker or its subagent: use your own worker id and do not act on its terminal, worktree or team.`;
      text = [text, notice].filter(Boolean).join('\n\n');
    }
    return text || undefined;
  }
  systemPromptFile(info: WorkerInfo): string | undefined {
    const file = path.join(this.dataDir, `system-${info.id}.md`);
    return this.writeSystem(file, this.systemPromptText(info));
  }
  private writeSystem(file: string, text: string | undefined): string | undefined {
    try {
      return !text ? (rmSync(file, { force: true }), undefined) : (writeFileSync(file, `${text}\n`, { mode: 0o600 }), file);
    } catch {
      return undefined;
    }
  }
}
function toolDecision(permissionDecision: 'allow' | 'deny', permissionDecisionReason: string): string {
  return JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision, permissionDecisionReason } });
}
const TASK_DENY = toolDecision(
  'deny',
  "Droid Office refuses Droid's built-in Task tool. If you may hire, delegate with team_hire (Office MCP): the subagent gets its own desk, terminal and worktree the owner can watch. Otherwise do the work yourself.",
);
/** Droid's `commandRegex` for Execute calls: `droid exec` after whitespace, shell punctuation or a path (quoted paths included). A quoted search such as `rg "droid exec"` does not match. */
const DROID_EXEC_COMMAND = '(^|[\\s;&|(`/])droid["\']?\\s+exec(\\s|$)';
const DROID_EXEC_DENY = toolDecision(
  'deny',
  'Droid Office refuses `droid exec`: a headless Droid has no desk, terminal or report the owner can see. If you may hire, delegate with team_hire (Office MCP; pick a model from team_models, worktree: false for read-only work): the subagent gets its own desk and terminal, and its report comes back through the office. Otherwise ask your lead with team_report (question: true), or do the work yourself.',
);
const SSH_TASK_DENY = toolDecision('deny', 'Subagents are not available to SSH workers. Do the focused task yourself in the remote checkout.');
