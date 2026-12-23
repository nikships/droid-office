import { Engine } from '../rust-engine.js';
import { policy } from './policy.js';
import type { WorkerInfo } from '../../shared/protocol.js';
import { prepareSshLaunch } from './remote-ssh.js';
import type { Worktrees } from '../worktrees.js';
import { type PtyHost, SCROLLBACK, type Pty } from '../ptys.js';
import { type ScrollbackStore, terminalTail } from '../history.js';
import type { ServerTerminal } from '../screen.js';
import { interactiveShell } from '../shell-integration.js';
import type { Worker } from './state.js';
import { ensureCardFolder } from '../whiteboard/card-files.js';
import { type WorkerLaunchSettings, enforcedAgentArgs } from './launch-settings.js';
import { defaultShell, WIN, workerHelper } from './process.js';
import type { SessionProvisioner } from '../local-daemon.js';
import type { HookEnv } from './contracts.js';
import { clockWork, RESTORED_NOTE } from './clock-and-banners.js';
type SessionLaunchDependencies = {
  readonly agentArgs: string[];
  readonly agentCmd: string;
  readonly agentPath: () => string | null;
  readonly beforeLaunch: () => void;
  readonly checkLost: (w: Worker, recheck?: boolean) => boolean;
  readonly closing: () => boolean;
  readonly cwd: (info: WorkerInfo) => string;
  readonly denyTask: () => boolean | undefined;
  readonly emitUpdate: (w: Worker) => void;
  readonly follow: (w: Worker, proc: Pty, term: ServerTerminal) => void;
  readonly hook: HookEnv;
  readonly host: PtyHost;
  readonly newTerm: (w: Worker) => ServerTerminal;
  readonly officeMcpOn: () => boolean | undefined;
  readonly persist: (onShutdown?: boolean) => void;
  readonly scrollback: ScrollbackStore;
  readonly sessionProvisioner: () => SessionProvisioner | undefined;
  readonly settings: WorkerLaunchSettings;
  readonly setupScript: string | undefined;
  readonly shellIntegration: () => boolean;
  readonly sshApiKey: () => string | undefined;
  readonly startFailed: (w: Worker, message: string) => void;
  readonly trees: Worktrees;
  readonly workers: Map<string, Worker>;
};
const native = new Engine('launch');
const terminal = new Engine('terminal');
export function createSessionLaunch(ctx: SessionLaunchDependencies) {
  function launch(w: Worker, prompt: string | undefined, resumeSessionId: string | undefined) {
    const { info } = w;
    if (ctx.checkLost(w)) {
      void (clockWork(info, 'exited'), (info.status = 'exited'), ctx.emitUpdate(w));
      return;
    }
    const restarted = !w.term;
    const before = w.term ? terminalTail(w.term, SCROLLBACK) : ctx.scrollback.load(info.id);
    const prelude = native.call<string | null>('command.prelude', { before, restored: restarted ? RESTORED_NOTE : undefined }) ?? undefined;
    const term = ctx.newTerm(w);
    if (prelude) term.write(prelude);
    const shell = defaultShell();
    const cwd = ctx.cwd(info);
    const {
      shell: isShell,
      provision: provisionFresh,
      args: sessionArgs,
    } = policy.call<{ shell: boolean; provision: boolean; args: string[] }>('launch', {
      kind: info.kind,
      session: resumeSessionId,
      ssh: !!info.ssh,
      fork: w.pendingFork?.sessionId,
      hired: w.hiredSession,
      cwd,
      provisioner: !!ctx.sessionProvisioner(),
    });
    const command = workerCommand(info);
    const commandPath = isShell ? undefined : ctx.agentPath();
    const baseArgs = isShell ? [] : enforcedAgentArgs(ctx.agentArgs);
    let system: string | undefined;
    let systemText: string | undefined;
    let settingsPath: string | undefined;
    if (!isShell) {
      try {
        ctx.beforeLaunch();
        if (provisionFresh) void ((settingsPath = ctx.settings.droidSettings(info)), (systemText = ctx.settings.systemPromptText(info)));
        else {
          system = ctx.settings.systemPromptFile(info);
          if (!info.ssh) settingsPath = ctx.settings.droidSettings(info);
        }
      } catch (err) {
        ctx.startFailed(w, (err as Error).message);
        return;
      }
    }
    const { args, prompt: launchPrompt } = terminal.call<{ args: string[]; prompt?: Worker['launchPrompt'] }>('effect.launch', {
      shell: isShell,
      login: !WIN || !!process.env.SHELL,
      ssh: !!info.ssh,
      provision: provisionFresh,
      args: baseArgs,
      settings: settingsPath,
      system,
      session: sessionArgs,
      first: w.pendingFork?.prompt ?? prompt,
      now: Date.now(),
    });
    const { token, env } = native.call<{ token: string; env: Record<string, string> }>('command.environment', { id: info.id, url: ctx.hook.url, cwd, many: !!info.repos?.length, ceiling: ctx.trees.ceiling });
    void ((w.launchPrompt = launchPrompt), (w.hookToken = token), w.subSessions.clear(), w.lastTool.clear(), (w.currentTool = undefined));
    void ((w.completedTool = undefined), w.activeTool.clear());
    for (const entry of w.inFlight) clearTimeout(entry.timer);
    void (w.inFlight.clear(), (w.asking = undefined), (w.hookVersion = 0), (w.outbox = []), (w.queued = 0), (w.sentQueue = []), delete info.ask);
    if (!isShell && !info.ssh) ensureCardFolder(cwd, info.id);
    if (info.ssh) {
      startSsh(w, args, { cwd, env, prelude }, system);
      return;
    }
    const plan = w.setupPlan;
    w.settingUp = false;
    w.setupDoneAt = undefined;
    if (provisionFresh) {
      startProvisioned(w, { cwd, env, prelude, shell, command, commandPath, settingsPath: settingsPath!, systemPrompt: systemText, plan });
      return;
    }
    spawnLocalPty(w, term, { cwd, env, prelude, shell, isShell, command, commandPath, args, plan });
  }
  function spawnLocalPty(
    w: Worker,
    term: ServerTerminal,
    opts: { cwd: string; env: Record<string, string>; prelude?: string; shell: string; isShell: boolean; command: string; commandPath: string | null | undefined; args: string[]; plan?: string },
  ) {
    const { info } = w;
    const { cwd, env, prelude, shell, isShell, command, commandPath, args, plan } = opts;
    const where = { cwd, env, cols: info.cols, rows: info.rows, prelude };
    const launch = isShell ? interactiveShell(shell, args, ctx.shellIntegration()) : { file: commandPath ?? command, args };
    let proc: Pty;
    try {
      const {
        file,
        args: argv,
        settingUp,
      } = native.call<{ file: string; args: string[]; settingUp: boolean }>('command.spawn', {
        ...launch,
        isShell,
        shell,
        commandPath,
        script: ctx.setupScript,
        plan,
        node: plan && ctx.setupScript && !workerHelper() ? process.execPath : undefined,
      });
      w.settingUp = settingUp;
      if (settingUp && !isShell) info.activity = 'Setting up its worktree';
      proc = ctx.host.spawn({ file, args: argv, ...where });
    } catch (err) {
      w.settingUp = false;
      ctx.startFailed(w, (err as Error).message);
      return;
    }
    if (plan) w.setupPlan = undefined;
    if (isShell) info.status = 'idle';
    void (ctx.follow(w, proc, term), ctx.emitUpdate(w), ctx.persist());
  }
  function startProvisioned(
    w: Worker,
    opts: { cwd: string; env: Record<string, string>; prelude?: string; shell: string; command: string; commandPath: string | null | undefined; settingsPath: string; systemPrompt?: string; plan?: string },
  ) {
    const { info } = w;
    const provisioner = ctx.sessionProvisioner();
    if (!provisioner || w.provisioning) return;
    const attempt = (w.provisionAttempt ?? 0) + 1;
    void ((w.provisionAttempt = attempt), (w.provisioning = true), ctx.emitUpdate(w), ctx.persist());
    const options = native.call<{ cwd: string; title: string; denyTask: boolean }>('command.provision', { cwd: opts.cwd, name: info.name, task: info.task?.name, denyTask: ctx.denyTask() });
    void provisioner.provisionSession({ ...options, modelId: info.model, reasoningEffort: info.effort, workerSystemPrompt: opts.systemPrompt }).then(
      (provisioned) => {
        if (w.provisionAttempt !== attempt) return;
        w.provisioning = false;
        if (ctx.workers.get(info.id) !== w || ctx.closing() || !w.term) return;
        info.sessionId = provisioned.sessionId;
        const { args } = terminal.call<{ args: string[] }>('effect.launch', { provisioned: provisioned.sessionId, settings: opts.settingsPath, args: enforcedAgentArgs(ctx.agentArgs) });
        spawnLocalPty(w, w.term, {
          cwd: opts.cwd,
          env: provisioned.env ? { ...opts.env, ...provisioned.env } : opts.env,
          prelude: opts.prelude,
          shell: opts.shell,
          isShell: false,
          command: opts.command,
          commandPath: opts.commandPath,
          args,
          plan: opts.plan,
        });
      },
      (err: unknown) => {
        if (w.provisionAttempt !== attempt) return;
        w.provisioning = false;
        if (ctx.workers.get(info.id) === w && !ctx.closing()) ctx.startFailed(w, err instanceof Error ? err.message : String(err));
      },
    );
  }
  function startSsh(w: Worker, args: string[], where: { cwd: string; env: Record<string, string>; prelude?: string }, systemFile?: string) {
    const { info } = w;
    const target = info.ssh!;
    if (w.sshPreparing) return;
    void ((w.sshPreparing = true), (info.activity = `Preparing SSH on ${target.computerName}`), ctx.emitUpdate(w));
    const systemPrompt = native.call<string>('ssh.prompt', { systemFile, target });
    void prepareSshLaunch({
      target,
      workerId: info.id,
      hookUrl: ctx.hook.url,
      hookToken: w.hookToken,
      agentCmd: ctx.agentCmd,
      agentPath: ctx.agentPath(),
      args,
      settings: ctx.settings.sshDroidSettings(info),
      officeMcp: ctx.officeMcpOn() ?? true,
      apiKey: ctx.sshApiKey(),
      systemPrompt,
    }).then(
      (launch) => {
        w.sshPreparing = false;
        if (ctx.workers.get(info.id) !== w || ctx.closing()) return;
        try {
          const proc = ctx.host.spawn({ ...launch, ...where, cols: info.cols, rows: info.rows });
          void (ctx.follow(w, proc, w.term!), ctx.emitUpdate(w), ctx.persist());
        } catch (err) {
          ctx.startFailed(w, (err as Error).message);
        }
      },
      (err: unknown) => {
        w.sshPreparing = false;
        if (ctx.workers.get(info.id) === w && !ctx.closing()) ctx.startFailed(w, err instanceof Error ? err.message : String(err));
      },
    );
  }
  function workerCommand(info: WorkerInfo): string {
    return info.kind === 'shell' ? defaultShell() : ctx.agentCmd;
  }
  return { launch, command: workerCommand };
}
