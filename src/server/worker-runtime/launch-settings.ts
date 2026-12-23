import { Engine } from '../rust-engine.js';
import type { WorkerInfo } from '../../shared/protocol.js';
import { officePrompt, type PromptSource } from '../prompts.js';
import { WORKER_TEAM_SUBAGENT, WORKER_VISITS } from '../../shared/prompts.js';
import { hookScript, HOOK_EVENTS, HOOK_VERSION, SSH_REMOTE_DIR } from './hook-transport.js';
import { workerHelper } from './process.js';
const profile = new Engine('workers', { kind: 'profile' });
const launch = new Engine('launch');
export function buildSshDroidSettings(userSettings: Record<string, unknown> | undefined, officeHooks: Record<string, unknown[]>, pinned: { model?: string; effort?: string } = {}): Record<string, unknown> {
  return profile.call('ssh', { userSettings, hooks: officeHooks, pinned });
}
export function enforcedAgentArgs(agentArgs: readonly string[]): string[] {
  return profile.call('args', agentArgs);
}
export function trustedRoots(platform: NodeJS.Platform = process.platform, extraPaths: readonly string[] = []): string[] {
  return launch.call('settings.roots', { platform, extraPaths });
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
  private readonly native: Engine;
  constructor(
    dataDir: string,
    private context: LaunchSettingsContext,
  ) {
    this.native = new Engine('launch', { dataDir, helper: workerHelper(), node: process.execPath, hook: hookScript(), events: HOOK_EVENTS, version: HOOK_VERSION, marker: SSH_REMOTE_DIR });
    this.local();
  }
  private local(info?: WorkerInfo): string {
    return this.native.call('settings.local', { id: info?.id, pinned: { model: info?.model, effort: info?.effort }, allow: this.context.allowTools(), deny: this.context.denyTask(), office: this.context.officeTools?.() });
  }
  droidSettings(info: WorkerInfo): string {
    return this.local(info);
  }
  sshDroidSettings(info: WorkerInfo): string {
    return this.native.call('settings.ssh', { file: this.context.userSettingsFile?.(), pinned: { model: info.model, effort: info.effort }, allow: this.context.allowTools() });
  }
  systemPromptText(info: WorkerInfo): string | undefined {
    const systemPrompt = this.context.systemPrompt();
    if (systemPrompt) return systemPrompt(info) || undefined;
    const team = info.lead ? WORKER_TEAM_SUBAGENT : '';
    const visits = info.kind === 'agent' && !info.lead && this.context.visitsOn() ? WORKER_VISITS : '';
    const text = officePrompt(this.context.prompts, 'worker.system', { name: info.name, team, visits });
    return this.native.call<string | null>('settings.prompt', { text, visits: visits ? undefined : WORKER_VISITS, name: info.name, fork: info.forkedFrom?.name, private: !!info.worktree }) ?? undefined;
  }
  systemPromptFile(info: WorkerInfo): string | undefined {
    return this.native.call<string | null>('settings.system', { id: info.id, text: this.systemPromptText(info) }) ?? undefined;
  }
}
