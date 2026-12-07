import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { WorkerInfo, WorkerStatus } from '../../shared/protocol.js';
import { SYNTHETIC_SCREEN_COLS, SYNTHETIC_SCREEN_ROWS, syntheticScreen } from '../../shared/synthetic-screen.js';
import { prepareSshLaunch } from './remote-ssh.js';
import type { Worktrees } from '../worktrees.js';
import { type PtyHost, PtySpawnAmbiguousError, SCROLLBACK, type Pty } from '../ptys.js';
import { type ScrollbackStore, terminalTail } from '../history.js';
import type { ServerTerminal } from '../screen.js';
import type { ScreenFrame } from '../screen-frame.js';
import { interactiveShell } from '../shell-integration.js';
import type { Worker } from './state.js';
import { type WorkerLaunchSettings, enforcedAgentArgs } from './launch-settings.js';
import { childEnv, defaultShell, setupLine, WIN, shellRun, shq } from './process.js';
import type { LocalDaemon, OfficeMcpConnectionConfig, ProvisionedSession, SessionProvisioner } from '../local-daemon.js';
import type { DaemonImageBlock, DaemonSessionRuntime } from './daemon-session.js';
import { WorktreeSetupRunner } from './worktree-setup-runner.js';
import { truncate } from './activity.js';

import type { HookEnv } from './contracts.js';
import { clockWork, RESTORED_NOTE } from './clock-and-banners.js';

interface SessionLaunchDependencies {
  readonly agentArgs: string[];
  readonly agentCmd: string;
  readonly agentPath: () => string | null;
  readonly attachDaemonSession: (w: Worker, sessionId: string, initial?: ProvisionedSession) => DaemonSessionRuntime;
  readonly beforeLaunch: () => void;
  readonly checkLost: (w: Worker, recheck?: boolean) => boolean;
  readonly closing: () => boolean;
  readonly cwd: (info: WorkerInfo) => string;
  readonly denyTask: () => boolean | undefined;
  readonly emitScreen: (workerId: string, frame: ScreenFrame) => void;
  readonly emitThreadLive: (workerId: string) => void;
  readonly emitUpdate: (w: Worker) => void;
  readonly follow: (w: Worker, proc: Pty, term: ServerTerminal) => void;
  readonly hook: HookEnv;
  readonly host: PtyHost;
  readonly localDaemon: () => LocalDaemon | undefined;
  readonly mcpConfig: (w: Worker) => OfficeMcpConnectionConfig | undefined;
  readonly newTerm: (w: Worker) => ServerTerminal;
  readonly officeMcpOn: () => boolean | undefined;
  readonly persist: (onShutdown?: boolean) => void;
  readonly scrollback: ScrollbackStore;
  readonly sessionProvisioner: () => SessionProvisioner | undefined;
  readonly setStatus: (w: Worker, status: WorkerStatus) => void;
  readonly settings: WorkerLaunchSettings;
  readonly setupScript: string | undefined;
  readonly shellIntegration: () => boolean;
  readonly sshApiKey: () => string | undefined;
  readonly startFailed: (w: Worker, message: string) => void;
  readonly toast: (text: string, level: 'info' | 'warn' | 'error', workerId?: string) => void;
  readonly trees: Worktrees;
  readonly workers: Map<string, Worker>;
  readonly ptyKillWaitMs?: number;
}

export function createSessionLaunch(ctx: SessionLaunchDependencies) {
  function buildWorkerEnv(w: Worker, cwd: string, extraEnv?: Record<string, string>): Record<string, string> {
    const { info } = w;
    const env = childEnv();
    // Shells keep these for worktree setup reporting; the Office MCP refuses any caller that isn't an agent.
    Object.assign(env, {
      TERM: 'xterm-256color',
      COLORTERM: 'truecolor',
      DROID_OFFICE_WORKER_ID: info.id,
      DROID_OFFICE_HOOK_URL: ctx.hook.url,
      DROID_OFFICE_HOOK_TOKEN: w.hookToken,
    });
    // A workspace isn't a repository, but it's inside this floor's checkout: git run in it must not
    // find that checkout (and switch its branch, say) instead of saying it's no repository.
    if (info.repos?.length) env.GIT_CEILING_DIRECTORIES = [path.dirname(cwd), env.GIT_CEILING_DIRECTORIES].filter(Boolean).join(path.delimiter);
    // A plain folder can sit inside someone else's checkout: git run in it must not find that one.
    else if (ctx.trees.ceiling) env.GIT_CEILING_DIRECTORIES = [ctx.trees.ceiling, env.GIT_CEILING_DIRECTORIES].filter(Boolean).join(path.delimiter);
    if (extraEnv) Object.assign(env, extraEnv);
    return env;
  }

  function resetLaunchState(w: Worker): void {
    const { info } = w;
    w.hookToken = randomBytes(16).toString('hex');
    w.subSessions.clear();
    w.lastTool.clear();
    w.currentTool = undefined;
    w.completedTool = undefined;
    w.activeTool.clear();
    for (const entry of w.inFlight) clearTimeout(entry.timer);
    w.inFlight.clear();
    w.asking = undefined;
    w.hookVersion = 0;
    w.outbox = [];
    w.queued = 0;
    w.sentQueue = [];
    delete info.ask;
  }

  function launch(w: Worker, prompt: string | undefined, resumeSessionId: string | undefined, launchOpts?: { daemonPrompt?: string; imageBlocks?: DaemonImageBlock[] }) {
    const { info } = w;
    if (w.ptyExitUnconfirmed) return;
    // Its folder was deleted meanwhile: it waits, marked lost, for someone to rebuild it or send it home.
    if (ctx.checkLost(w)) {
      clockWork(info, 'exited');
      info.status = 'exited';
      ctx.emitUpdate(w);
      return;
    }

    const isShell = info.kind === 'shell';
    const cwd = ctx.cwd(info);
    const first = w.pendingFork?.prompt ?? prompt;

    // Daemon-first default for local agent workers when LocalDaemon is wired and worker isn't pinned to PTY.
    const daemon = !isShell && !info.ssh ? ctx.localDaemon() : undefined;
    if (daemon && info.runtime !== 'pty') {
      let systemText: string | undefined;
      try {
        ctx.beforeLaunch();
        systemText = ctx.settings.systemPromptText(info);
      } catch (err) {
        ctx.startFailed(w, (err as Error).message);
        return;
      }
      const imageBlocks = launchOpts?.imageBlocks?.length ? launchOpts.imageBlocks : undefined;
      const daemonFirst = w.pendingFork?.prompt ?? (imageBlocks ? launchOpts?.daemonPrompt : prompt);
      resetLaunchState(w);
      w.launchPrompt = daemonFirst || imageBlocks ? { text: daemonFirst ?? '', at: Date.now(), ...(imageBlocks ? { imageBlocks } : {}) } : undefined;
      info.runtime = 'daemon';
      const plan = resumeSessionId ? undefined : w.setupPlan;
      if (resumeSessionId) w.setupPlan = undefined;
      startDaemon(w, daemon, {
        cwd,
        systemPrompt: systemText,
        first: daemonFirst,
        imageBlocks,
        resumeSessionId,
        plan,
      });
      return;
    }

    // Interactive PTY path (shells, SSH workers, PTY-handed-off workers, or tests with only sessionProvisioner).
    if (!isShell && !info.ssh) info.runtime = 'pty';
    // The new terminal starts with what the last one showed (on a resume), or with what was saved
    // when the office last stopped, so earlier output is still there to scroll back to and search.
    const restarted = !w.term;
    const before = w.term ? terminalTail(w.term, SCROLLBACK) : ctx.scrollback.load(info.id);
    const prelude = before ? `${before}\r\n${restarted ? RESTORED_NOTE : ''}` : undefined;
    const term = ctx.newTerm(w);
    if (prelude) {
      // Ghostty parses synchronously, so this lands before the responder is wired or new output arrives.
      term.write(prelude);
    }

    const shell = defaultShell();
    const command = workerCommand(info);
    const commandPath = isShell ? undefined : ctx.agentPath();
    const provisionFresh = !isShell && !info.ssh && !resumeSessionId && !w.pendingFork && !!ctx.sessionProvisioner();
    const args = isShell ? (WIN && !process.env.SHELL ? [] : ['-l']) : enforcedAgentArgs(ctx.agentArgs);
    let system: string | undefined;
    let systemText: string | undefined;
    let settingsPath: string | undefined;
    if (!isShell) {
      try {
        ctx.beforeLaunch();
        if (provisionFresh) {
          settingsPath = ctx.settings.droidSettings(info);
          systemText = ctx.settings.systemPromptText(info);
        } else {
          // Interactive droid takes no --model flag: the model is pinned in its settings overlay.
          system = ctx.settings.systemPromptFile(info);
          if (info.ssh) args.unshift('--auto', 'high');
          else args.unshift('--settings', ctx.settings.droidSettings(info), ...(system ? ['--append-system-prompt-file', system] : []), '--auto', 'high');
        }
      } catch (err) {
        ctx.startFailed(w, (err as Error).message);
        return;
      }
      if (!provisionFresh) {
        if (resumeSessionId) args.push('--resume', resumeSessionId);
        else if (w.pendingFork && !info.ssh) args.push('--cwd', cwd, '--fork', w.pendingFork.sessionId);
      }
    }
    // Typed in at SessionStart rather than passed as `droid -- <prompt>`: droid started with a
    // prompt argument never opens /rewind-conversation for the rest of that run.
    w.launchPrompt = !isShell && first ? { text: first, at: Date.now() } : undefined;
    resetLaunchState(w);
    const env = buildWorkerEnv(w, cwd);
    // The host keeps its own copy of the screen for the next office: it starts with the same history.
    if (info.ssh) {
      startSsh(w, args, { cwd, env, prelude }, system);
      return;
    }
    // Only a new worktree's first terminal: a resume finds it ready. Keep w.setupPlan intact until
    // a PTY actually spawns so a failed or canceled daemon provision preserves worktree setup for retry.
    const plan = resumeSessionId ? undefined : w.setupPlan;
    if (resumeSessionId) w.setupPlan = undefined;
    if (provisionFresh) {
      startProvisioned(w, {
        cwd,
        env,
        prelude,
        shell,
        command,
        commandPath,
        settingsPath: settingsPath!,
        systemPrompt: systemText,
        plan,
      });
      return;
    }
    spawnLocalPty(w, term, { cwd, env, prelude, shell, isShell, command, commandPath, args, plan });
  }

  /**
   * Starts a local agent directly on `LocalDaemon` (no PTY spawned), running any worktree setup plan
   * via `WorktreeSetupRunner` first, then initializing/forking/loading the session with
   * `skipPermissionsUnsafe: true` and `OFFICE_MCP_SESSION_NAME`.
   */
  function startDaemon(w: Worker, daemon: LocalDaemon, opts: { cwd: string; systemPrompt?: string; first?: string; imageBlocks?: DaemonImageBlock[]; resumeSessionId?: string; plan?: string }) {
    const { info } = w;
    if (w.provisioning || w.daemonSession || w.ptyExitUnconfirmed) return;
    const attempt = (w.provisionAttempt ?? 0) + 1;
    w.provisionAttempt = attempt;
    w.provisioning = true;
    ctx.emitUpdate(w);
    ctx.persist();

    void (async () => {
      const promptText = opts.first;
      const imageBlocks = opts.imageBlocks;
      let setupRunner: WorktreeSetupRunner | undefined;
      if (opts.plan) {
        w.settingUp = true;
        info.activity = 'Setting up worktree…';
        ctx.emitUpdate(w);
        setupRunner = new WorktreeSetupRunner(opts.plan, (state) => {
          if (w.provisionAttempt !== attempt || ctx.workers.get(info.id) !== w || ctx.closing()) return;
          if (w.daemonSession) {
            w.daemonSession.setSetupState(state);
          } else {
            const frame = syntheticScreen([], { cols: SYNTHETIC_SCREEN_COLS, rows: SYNTHETIC_SCREEN_ROWS, setup: state });
            if (frame) ctx.emitScreen(info.id, { ...frame, full: true });
            ctx.emitThreadLive(info.id);
          }
        });
        w.setupRunner = setupRunner;
        const result = await setupRunner.run();
        if (w.provisionAttempt !== attempt || ctx.workers.get(info.id) !== w || ctx.closing()) return;
        w.settingUp = false;
        w.setupDoneAt = Date.now();
        if (result.ok) {
          w.setupPlan = undefined;
          w.setupFailed = undefined;
          w.setupRunner = undefined;
        } else {
          // Stop launch on failed worktree setup; keep setupPlan, setupRunner, and launchPrompt intact for Retry Setup.
          const what = result.failed.map((f) => `${f.label ? `${f.label}: ` : ''}\`${f.command}\` (exit ${f.code})`).join(', ') || 'Worktree setup failed';
          w.provisioning = false;
          w.setupFailed = true;
          clockWork(info, 'exited');
          info.status = 'exited';
          info.activity = truncate(`Worktree setup failed: ${what}`, 80);
          const frame = syntheticScreen([], { cols: SYNTHETIC_SCREEN_COLS, rows: SYNTHETIC_SCREEN_ROWS, setup: setupRunner.state() });
          if (frame) ctx.emitScreen(info.id, { ...frame, full: true });
          ctx.toast(`🌿 ${info.name}'s worktree setup failed: ${what}.`, 'warn', info.id);
          ctx.emitUpdate(w);
          ctx.emitThreadLive(info.id);
          ctx.persist();
          return;
        }
      }

      const mcp = ctx.mcpConfig(w);
      const denyTask = ctx.denyTask() ?? true;
      let loaded: ProvisionedSession;
      if (w.pendingFork) {
        const forked = await daemon.forkSession({
          sessionId: w.pendingFork.sessionId,
          title: info.task?.name || info.name,
        });
        if (w.provisionAttempt !== attempt || ctx.workers.get(info.id) !== w || ctx.closing()) return;
        loaded = await daemon.loadSession({
          sessionId: forked.newSessionId,
          cwd: opts.cwd,
          mcp,
          denyTask,
        });
        w.pendingFork = undefined;
      } else if (opts.resumeSessionId) {
        loaded = await daemon.loadSession({
          sessionId: opts.resumeSessionId,
          cwd: opts.cwd,
          mcp,
          denyTask,
        });
      } else {
        loaded = await daemon.initializeSession({
          cwd: opts.cwd,
          modelId: info.model,
          reasoningEffort: info.effort,
          title: info.task?.name || info.name,
          workerSystemPrompt: opts.systemPrompt,
          mcp,
          denyTask,
        });
      }

      if (w.provisionAttempt !== attempt || ctx.workers.get(info.id) !== w || ctx.closing()) return;
      w.provisioning = false;
      w.launchPrompt = undefined;
      info.sessionId = loaded.sessionId;
      const runtime = ctx.attachDaemonSession(w, loaded.sessionId, loaded);
      runtime.refreshMcpSummary();
      runtime.refreshContextUsage();
      ctx.emitUpdate(w);
      ctx.persist();

      if (promptText?.trim() || imageBlocks?.length) {
        await runtime.sendPrompt(promptText ?? '', { images: imageBlocks });
      } else if (runtime.currentWorking === 'idle') {
        clockWork(info, 'idle');
        ctx.setStatus(w, 'idle');
      }
    })().catch((err: unknown) => {
      if (w.provisionAttempt !== attempt) return;
      w.provisioning = false;
      w.settingUp = false;
      if (ctx.workers.get(info.id) === w && !ctx.closing()) {
        ctx.startFailed(w, err instanceof Error ? err.message : String(err));
      }
    });
  }

  /** Spawns an interactive PTY resuming `sessionId` (used by Daemon -> PTY handoff). */
  async function spawnPtyResume(w: Worker, sessionId: string, extraEnv?: Record<string, string>): Promise<void> {
    const { info } = w;
    const cwd = ctx.cwd(info);
    ctx.beforeLaunch();
    const settingsPath = ctx.settings.droidSettings(info);
    const restarted = !w.term;
    const before = w.term ? terminalTail(w.term, SCROLLBACK) : ctx.scrollback.load(info.id);
    const prelude = before ? `${before}\r\n${restarted ? RESTORED_NOTE : ''}` : undefined;
    const term = ctx.newTerm(w);
    if (prelude) term.write(prelude);
    const shell = defaultShell();
    const command = workerCommand(info);
    const commandPath = ctx.agentPath();
    const args = ['resume', sessionId, '--settings', settingsPath, '--auto', 'high', ...enforcedAgentArgs(ctx.agentArgs)];
    const env = buildWorkerEnv(w, cwd, extraEnv);
    let proc: Pty | undefined;
    let exited = false;
    let hostLost = false;
    let resolveExit: (() => void) | undefined;
    const exitPromise = new Promise<void>((resolve) => {
      resolveExit = resolve;
    });
    const disposeMirror = () => {
      if (proc && w.pty === proc) w.pty = undefined;
      if (w.term === term) {
        term.dispose();
        w.term = undefined;
        w.snapshot = undefined;
      }
    };
    try {
      proc = spawnLocalPty(w, term, { cwd, env, prelude, shell, isShell: false, command, commandPath, args }, true);
      proc?.onExit((e) => {
        if (e.lost) hostLost = true;
        else exited = true;
        resolveExit?.();
      });
      if (proc?.waitForSpawn) await proc.waitForSpawn();
    } catch (err) {
      // Confirmed failure (synchronous spawn throw or non-lost exit): safe to dispose and roll back.
      if (!proc || exited) {
        w.ptyExitUnconfirmed = false;
        disposeMirror();
        throw err;
      }
      // Ambiguous failure (ack timeout or lost host socket): try to kill and confirm exit before allowing rollback.
      const killWaitMs = ctx.ptyKillWaitMs ?? 1_500;
      if (!hostLost) {
        try {
          proc.kill();
        } catch {
          // ignore kill error
        }
        await Promise.race([exitPromise, new Promise<void>((resolve) => setTimeout(resolve, killWaitMs))]);
      }
      const message = err instanceof Error ? err.message : String(err);
      if (exited) {
        w.ptyExitUnconfirmed = false;
        disposeMirror();
        throw err instanceof PtySpawnAmbiguousError ? new PtySpawnAmbiguousError(message, true) : err;
      }
      w.ptyExitUnconfirmed = true;
      throw new PtySpawnAmbiguousError(message, false);
    }
  }

  function spawnLocalPty(
    w: Worker,
    term: ServerTerminal,
    opts: { cwd: string; env: Record<string, string>; prelude?: string; shell: string; isShell: boolean; command: string; commandPath: string | null | undefined; args: string[]; plan?: string },
    throwOnError = false,
  ): Pty | undefined {
    const { info } = w;
    const { cwd, env, prelude, shell, isShell, command, commandPath, args, plan } = opts;
    const where = { cwd, env, cols: info.cols, rows: info.rows, prelude };
    const launch = isShell ? interactiveShell(shell, args, ctx.shellIntegration()) : { file: commandPath ?? command, args };
    let proc: Pty;
    try {
      if (plan && ctx.setupScript) {
        const line = setupLine({ node: process.execPath, script: ctx.setupScript, plan, ...launch, quoteFile: isShell || !!commandPath, cmd: WIN && !process.env.SHELL });
        w.settingUp = true;
        if (!isShell) info.activity = 'Setting up its worktree';
        proc = ctx.host.spawn({ file: shell, args: shellRun(line), ...where });
      } else if (isShell) {
        proc = ctx.host.spawn({ ...launch, ...where });
      } else if (commandPath) {
        proc = ctx.host.spawn({ file: commandPath, args, ...where });
      } else {
        // Not found on PATH: let a login shell find it (nvm, asdf, ~/.local/bin ...).
        const line = ['exec', command, ...args].map((a, i) => (i < 2 ? a : shq(a))).join(' ');
        proc = ctx.host.spawn({ file: shell, args: shellRun(line), ...where });
      }
    } catch (err) {
      if (throwOnError) throw err;
      ctx.startFailed(w, (err as Error).message);
      return undefined;
    }
    if (plan) w.setupPlan = undefined;
    if (isShell) info.status = 'idle';
    ctx.follow(w, proc, term);
    ctx.emitUpdate(w);
    ctx.persist();
    return proc;
  }

  /**
   * Provisions a fresh local Droid session on the scratch daemon (0-turn `initializeSession` +
   * `closeSession({ preserveEmptyDraft: true })`), then hands it off to the interactive TUI with
   * `droid resume <sessionId> --settings <hooksJson>`.
   */
  function startProvisioned(
    w: Worker,
    opts: { cwd: string; env: Record<string, string>; prelude?: string; shell: string; command: string; commandPath: string | null | undefined; settingsPath: string; systemPrompt?: string; plan?: string },
  ) {
    const { info } = w;
    const provisioner = ctx.sessionProvisioner();
    if (!provisioner || w.provisioning) return;
    const attempt = (w.provisionAttempt ?? 0) + 1;
    w.provisionAttempt = attempt;
    w.provisioning = true;
    ctx.emitUpdate(w);
    ctx.persist();
    void provisioner
      .provisionSession({
        cwd: opts.cwd,
        modelId: info.model,
        reasoningEffort: info.effort,
        title: info.task?.name || info.name,
        workerSystemPrompt: opts.systemPrompt,
        denyTask: ctx.denyTask() ?? true,
      })
      .then(
        (provisioned) => {
          if (w.provisionAttempt !== attempt) return;
          w.provisioning = false;
          if (ctx.workers.get(info.id) !== w || ctx.closing() || !w.term) return;
          info.sessionId = provisioned.sessionId;
          const args = ['resume', provisioned.sessionId, '--settings', opts.settingsPath, ...enforcedAgentArgs(ctx.agentArgs)];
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

  /** Stages launch settings, then joins the remote Droid CLI to this floor's ordinary PTY and hooks. */
  function startSsh(w: Worker, args: string[], where: { cwd: string; env: Record<string, string>; prelude?: string }, systemFile?: string) {
    const { info } = w;
    const target = info.ssh!;
    if (w.sshPreparing) return;
    w.sshPreparing = true;
    info.activity = `Preparing SSH on ${target.computerName}`;
    ctx.emitUpdate(w);
    let systemText = '';
    if (systemFile) {
      try {
        systemText = readFileSync(systemFile, 'utf8');
      } catch {
        systemText = '';
      }
    }
    const systemPrompt = `${systemText}\n\nYou are running on Factory computer ${target.computerName} through Droid Office's SSH transport. Your working directory and Git credentials are on that computer. Do not use paths from the office machine. You cannot hire subagents or use office-managed worktrees in this mode.`;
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
          ctx.follow(w, proc, w.term!);
          ctx.emitUpdate(w);
          ctx.persist();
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

  /** What a worker's terminal runs: the shell, or the configured Droid command. */
  function workerCommand(info: WorkerInfo): string {
    return info.kind === 'shell' ? defaultShell() : ctx.agentCmd;
  }

  return { launch, spawnPtyResume, command: workerCommand };
}
