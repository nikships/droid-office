import { rmSync } from 'node:fs';
import path from 'node:path';
import type { AgentChoice, AgentEffort, GhPull, TerminalHit, WorkerInfo, WorkerKind, WorkerTask } from '../shared/protocol.js';
import type { TerminalSnapshot } from '../shared/terminal-snapshot.js';
import type { SshWorker } from '../shared/factory-cloud.js';
import { dropOnSshWorker } from './worker-runtime/remote-ssh.js';
import { OFFICE_SHELL_ID } from '../shared/office-shell.js';
import { detectBlockingTool, type BlockingToolState, type WorkerQueueState } from './worker-queue.js';
import type { ThreadLiveInputs } from './thread-live.js';
import type { RewindDriveResult, RewindDriveTarget, RewindRestore } from './worker-rewind.js';
import type { DroidSetting } from './worker-settings.js';
import { Worktrees, workspaceOf, type WorktreeCleanup, type WorktreeState } from './worktrees.js';
import type { DeskDef } from '../shared/layout.js';
import type { PromptSource } from './prompts.js';
import { isAsleep, isBusy } from '../shared/status.js';
import type { WorkerRuntimeSnapshot } from './worker-status.js';
import { githubPulls } from './github.js';
import type { PullHost, PullRef } from './forge.js';
import type { Forge } from '../shared/floors.js';
import { PtyHost } from './ptys.js';
import { DroidSessionReader } from './droid-session.js';
import { validateWorkerEffort, validateWorkerModel } from './agents.js';
import { ScrollbackStore, plainTail } from './history.js';
import { DropStore, type SharedDropImages } from './drops.js';
import type { ScreenFrame } from './screen-frame.js';
import type { DroidScreen } from './droid-screen.js';
import type { Capacity } from './machine.js';
import { writeSetupScript } from './worktree-setup.js';
import type { BuildingAgents } from './building-agent.js';
import { pickUniqueSeat } from './floor-watch.js';
import { screenRows, type Worker } from './worker-runtime/state.js';
import { WorkerDelivery } from './worker-runtime/delivery.js';
import { WorkerHooks, STOP_GRACE_MS } from './worker-runtime/hooks.js';
import { WorkerHookSpool, HOOK_VERSION, SPOOL_MAX_BYTES, safeEq } from './worker-runtime/hook-transport.js';
import { WorkerLaunchSettings, enforcedAgentArgs, syncDroidProfile, trustedRoots } from './worker-runtime/launch-settings.js';
import { childEnv, runAsNode, defaultShell, setupLine, setupFailedNote, resolveAgent } from './worker-runtime/process.js';
import type { LocalDaemon, OfficeMcpConnectionConfig, ProvisionedSession, SessionProvisioner } from './local-daemon.js';
import type { ThreadLive } from '../shared/thread-live.js';
import { SYNTHETIC_SCREEN_COLS, SYNTHETIC_SCREEN_ROWS, syntheticScreen } from '../shared/synthetic-screen.js';
import { DaemonSessionRuntime } from './worker-runtime/daemon-session.js';
import { WorktreeSetupRunner } from './worker-runtime/worktree-setup-runner.js';
import { createHandoffController, type HandoffResult } from './worker-runtime/handoff.js';
import { WorkerStateStore } from './worker-runtime/persistence.js';
import { clockWork } from './worker-runtime/clock-and-banners.js';
import { truncate } from './worker-runtime/activity.js';

import { createPullRequests } from './worker-runtime/pr-workflow.js';
import { createWorkspace } from './worker-runtime/workspace.js';
import { createFloorCheckout } from './worker-runtime/floor-checkout.js';
import { createSeating } from './worker-runtime/worker-seating.js';
import { createWorkerFork } from './worker-runtime/fork-worker.js';
import { createLifecycle, startWorkerTimers, stopWorkerTerminals } from './worker-runtime/lifecycle.js';
import { createTerminal } from './worker-runtime/terminal.js';
import { createSessionLaunch } from './worker-runtime/session-launch.js';
import { createWorkerTurns } from './worker-runtime/worker-turns.js';
import { createSessionSettings, rewindSession } from './worker-runtime/session-settings.js';

import { DEFAULT_COLS, DEFAULT_ROWS, COLORS, type HookEnv, type RepoSource, type OpenedPr, type WorkerEvents, type WorkerHolds } from './worker-runtime/contracts.js';

export { DEFAULT_COLS, DEFAULT_ROWS, NAMES, COLORS, MAX_REPOS, CARRY_ON_PROMPT, type HookEnv, type RepoSource, type OpenedPr, type WorkerEvents } from './worker-runtime/contracts.js';
export { workspaceNames } from './worker-runtime/workspace.js';
export { relatedBlock, withRelated } from './worker-runtime/pr-workflow.js';
export { clockWork } from './worker-runtime/clock-and-banners.js';

export { STOP_GRACE_MS, HOOK_VERSION, SPOOL_MAX_BYTES, childEnv, runAsNode, defaultShell, setupLine, setupFailedNote, resolveAgent, enforcedAgentArgs, syncDroidProfile, trustedRoots };

export class WorkerManager {
  private workers = new Map<string, Worker>();
  /** Which connections receive each worker's raw terminal stream (workerId -> connection IDs). */
  private subscribers = new Map<string, Set<string>>();
  /** Which connections have each worker open in Raw TTY or Thread view (workerId -> connection IDs). */
  private viewers = new Map<string, Set<string>>();
  private state: WorkerStateStore;
  private trees: Worktrees;
  private agentPath: string | null = null;

  /** Desks and names taken by other workers (cloud workers on this floor, or live workers on other floors). */
  holds?: WorkerHolds;
  /**
   * ⚙️ Settings → Workers: a fresh worker starts from the latest of the default branch, its worktree
   * cut from origin's and the checkout brought there for one without (see freshen). Off, or unset:
   * from the branch the checkout is on, which is left alone.
   */
  freshMain?: () => boolean;
  shellIntegration: () => boolean = () => true;
  /** ⚙️ Settings → Subagents & visits → Visits: a worker with no lead is told about the visit tools when it starts. */
  visitsOn?: () => boolean;
  /** The floor's pull requests as the board last listed them, to tell a checkout whose branch merged (see settleCheckout). */
  pullList?: () => GhPull[];
  /** Subscriptions: why an agent on this model can't start now (out of quota, say); undefined when it can (docs/subscriptions.md). */
  modelGate?: (model: string | undefined) => string | undefined;
  /** ⚙️ Settings → Subagents & visits: Droid's built-in Task tool is omitted via `disabledToolIds` on provisioned sessions. Unset: omitted. */
  denyTask?: () => boolean;
  /** Scratch `droid daemon` provisioner for 0-turn session init before interactive `droid resume` handoff. */
  sessionProvisioner?: SessionProvisioner;
  /** Multiplexed native `droid daemon` runtime for daemon-first local agents and live handoff. */
  localDaemon?: LocalDaemon;
  /** Resolves a model id to its display name (used by daemon ThreadLive settings). */
  modelName?: (id: string) => string | undefined;
  /** Whether `info` may hire subagents on this floor (see Team.cannotHire). */
  canHire?: (info: WorkerInfo) => boolean;
  /** Whether Office MCP is enabled for SSH profile staging. */
  officeMcpOn?: () => boolean;
  /** The connected Factory key, staged one-shot for an SSH worker's remote Droid process. */
  sshApiKey?: () => string | undefined;
  /** Path to the owner's local Droid settings.json, merged into staged SSH launch settings. */
  droidSettingsFile?: string;
  /** Whether `id` currently manages subagents or watched workers on this floor (see Team.isManaging; standalone fallback checks active subagents). */
  isLeading?: (id: string) => boolean;
  /**
   * What the office adds as context before Droid processes a submitted prompt (UserPromptSubmit),
   * such as the Orchestrator's current floor reminder. Only asked when the hook can carry replies.
   */
  beforePrompt?: (info: WorkerInfo) => string | undefined;
  /**
   * What the office tells a worker whose turn is about to end instead of letting it stop, once: its
   * team's news, or a subagent's reminder to report (see Team.beforeStop). Only asked when its Stop can be blocked.
   */
  beforeStop?: (info: WorkerInfo) => string | undefined;
  /** Current sibling metadata for a fresh subagent brief, separate from its literal task. */
  subagentContext?: (info: WorkerInfo) => string | undefined;
  /** A turn ended and the message queued behind it starts the next one, with no rest between (see stopped). */
  nextTurn?: (info: WorkerInfo) => void;
  /** The system prompt its agents start with, in place of worker.system (the Orchestrator's brief). */
  systemPrompt?: (info: WorkerInfo) => string | undefined;
  /** Tools its agents' droid calls without Droid's permission prompt, by a PreToolUse matcher, and why. */
  allowTools?: { matcher: string; reason: string };
  /** A worker that stays asleep when the floor wakes everyone (the Orchestrator while it is off). */
  asleep?: (info: WorkerInfo) => boolean;
  /** Runs before spawning a Droid session so user-level Droid trust and autonomy settings stay enforced. */
  beforeLaunch?: () => void;

  private get forge(): Forge {
    return this.pulls.forge ?? 'github';
  }
  /** The script a new worktree's terminal runs before its agent (see worktree-setup.ts). */
  private setupScript: string | undefined;
  /** The office is shutting down: workers exiting now are being stopped, not failing to resume. */
  private closing = false;
  /** Closing for good (Ctrl+C), not restarting: whatever the workers were doing is stopped on purpose. */
  private stopping = false;
  /** Runs the workers' terminals outside the office, so they outlive a restart of it (see ptys.ts). */
  private host: PtyHost;
  /**
   * The boss monitor's shell, set by the floor before start(). It claims its terminal in this host
   * before unclaimed sessions are ended. A WorkerManager built on its own (tests) leaves it unset.
   */
  officeShell?: { start(): Promise<void>; shutdown(keep: boolean): void };

  /** The terminal host this floor's workers and the boss shell share. */
  get terminals(): PtyHost {
    return this.host;
  }
  /** Each worker's terminal on disk, so a restart doesn't wipe it (see history.ts). */
  private scrollback: ScrollbackStore;
  private drops: DropStore;
  private stopTimers: () => void;
  private delivery: WorkerDelivery;
  private hooks: WorkerHooks;
  private spool: WorkerHookSpool;
  private pullRequests: ReturnType<typeof createPullRequests>;
  private workspace: ReturnType<typeof createWorkspace>;
  private checkout: ReturnType<typeof createFloorCheckout>;
  private seating: ReturnType<typeof createSeating>;
  private forking: ReturnType<typeof createWorkerFork>;
  private lifecycle: ReturnType<typeof createLifecycle>;
  private terminal: ReturnType<typeof createTerminal>;
  private launchSettings: WorkerLaunchSettings;
  private sessionLaunch: ReturnType<typeof createSessionLaunch>;
  private turns: ReturnType<typeof createWorkerTurns>;
  private sessionSettings: ReturnType<typeof createSessionSettings>;
  private handoff: ReturnType<typeof createHandoffController>;
  private readonly hookEnv: HookEnv;

  constructor(
    private dir: string,
    dataDir: string,
    private agentCmd: string,
    agentArgs: string[],
    hook: HookEnv,
    private events: WorkerEvents,
    /** The office's worker limit, across every floor (see machine.ts). */
    private capacity?: Capacity,
    /** Where workers' pull requests are opened: GitHub, or the floor's GitLab project. */
    private pulls: PullHost & { forge?: Forge } = githubPulls,
    /** The office's prompts and the worker a new one starts on when nobody picks, as set in Settings (see prompts.ts). */
    private prompts?: PromptSource,
    /** The floor is a plain folder, not a git checkout of its own (see Floor.plain). */
    private plain = false,
    /** The building's agents (docs/mission-control.md), who lead subagents here from no desk: `floor` is this one. */
    private building?: { agents: BuildingAgents; floor: string },
    /** Workers here have no desk: the Orchestrator's own session (see orchestrator.ts). */
    deskless = false,
  ) {
    this.hookEnv = hook;
    const droidSessions = new DroidSessionReader();
    this.trees = new Worktrees(dir, plain);
    if (!plain) this.trees.ensureBranchFile();
    // The branch the checkout was on when this floor opened: a pull request's configured base. The
    // live branch is tried after it (see open-pull.ts). Freshening the checkout does not move this.
    const configuredBase = this.trees.currentBranch();
    this.state = new WorkerStateStore(dataDir, {
      deskless,
      cols: DEFAULT_COLS,
      rows: DEFAULT_ROWS,
      color: COLORS[0],
      buildingKnown: (id) => !!this.building?.agents.known(id),
      heldDesk: (id) => !!this.holds?.desk(id),
    });
    const settings = new WorkerLaunchSettings(dataDir, {
      canHire: (info) => this.canHire?.(info) ?? true,
      isLeading: (id) => this.isLeading?.(id) ?? this.list().some((w) => w.lead === id),
      allowTools: () => this.allowTools,
      systemPrompt: () => this.systemPrompt,
      visitsOn: () => this.visitsOn?.() ?? false,
      userSettingsFile: () => this.droidSettingsFile,
      plain,
      trees: this.trees,
      prompts,
    });
    this.launchSettings = settings;
    // The task queue's command, from before the queue was taken out.
    rmSync(path.join(dataDir, 'bin', 'office-queue'), { force: true });
    rmSync(path.join(dataDir, 'bin', 'office-queue.cmd'), { force: true });
    // The office-workers, office-whiteboard and office-visit commands, from before the Office MCP.
    rmSync(path.join(dataDir, 'bin', 'team'), { recursive: true, force: true });
    try {
      this.setupScript = writeSetupScript(dataDir);
    } catch {
      // without it, new worktrees just aren't set up
    }
    this.agentPath = resolveAgent(agentCmd);
    this.host = new PtyHost(dataDir, () => this.events.toast("The workers' terminal host stopped — resuming them", 'warn'));
    this.scrollback = new ScrollbackStore(dataDir);
    this.drops = new DropStore(dataDir);
    this.delivery = new WorkerDelivery({
      get: (id) => this.workers.get(id),
      closing: () => this.closing,
      persist: () => this.persist(),
      update: (w) => this.emitUpdate(w),
      notePrompt: (w, text) => this.turns.notePrompt(w, text),
      resume: (id, text) => this.resume(id, text),
      drops: this.drops,
    });
    this.hooks = new WorkerHooks({
      get: (id) => this.workers.get(id),
      closing: () => this.closing,
      persist: () => this.persist(),
      update: (w) => this.emitUpdate(w),
      setStatus: (w, status) => this.turns.setStatus(w, status),
      setup: (w, report) => this.turns.setupHook(w, report),
      refreshModel: (w) => this.turns.refreshDroidModel(w),
      syncBranch: (w) => this.workspace.syncBranch(w),
      tool: (id, refresh) => this.events.tool?.(id, refresh),
      notePrompt: (w, text) => this.turns.notePrompt(w, text),
      beforePrompt: (info) => this.beforePrompt?.(info),
      beforeStop: (info) => this.beforeStop?.(info),
      nextTurn: (info) => this.nextTurn?.(info),
      delivery: this.delivery,
    });
    this.spool = new WorkerHookSpool(dataDir, {
      get: (id) => this.workers.get(id),
      workers: () => this.workers.values(),
      accept: (w, event, payload, from) => this.hooks.accept(w, event, payload, from),
    });
    const workerState = { workers: this.workers, emitUpdate: this.emitUpdate.bind(this), persist: this.persist.bind(this) };
    this.pullRequests = createPullRequests({
      ...workerState,
      closing: () => this.closing,
      configuredBase,
      dir: this.dir,
      forge: this.forge,
      pulls: this.pulls,
      syncBranch: (...args) => this.workspace.syncBranch(...args),
      trees: this.trees,
    });
    this.workspace = createWorkspace({
      ...workerState,
      cwd: (...args) => this.cwd(...args),
      dataDir,
      dir: this.dir,
      events: this.events,
      plain: this.plain,
      prompts: this.prompts,
      resume: (...args) => this.resume(...args),
      setupScript: this.setupScript,
      trees: this.trees,
    });
    this.checkout = createFloorCheckout({
      ...workerState,
      buildingIdentity: (...args) => this.buildingIdentity(...args),
      dir: this.dir,
      events: this.events,
      freshMain: () => this.freshMain?.(),
      get: (...args) => this.get(...args),
      pullList: () => this.pullList?.(),
      trees: this.trees,
    });
    this.seating = createSeating({
      ...workerState,
      buildingIdentity: (...args) => this.buildingIdentity(...args),
      capacity: this.capacity,
      closing: () => this.closing,
      dir: this.dir,
      drops: this.drops,
      events: this.events,
      forge: this.forge,
      freshBase: (...args) => this.checkout.freshBase(...args),
      freshenCheckout: (...args) => this.checkout.freshenCheckout(...args),
      get: (...args) => this.get(...args),
      holds: () => this.holds,
      launch: (...args) => this.sessionLaunch.launch(...args),
      leadStart: (...args) => this.checkout.leadStart(...args),
      list: (...args) => this.list(...args),
      localDeskOccupied: (...args) => this.localDeskOccupied(...args),
      makeWorkspace: (...args) => this.workspace.makeWorkspace(...args),
      modelGate: (model) => this.modelGate?.(model),
      notePrompt: (...args) => this.turns.notePrompt(...args),
      officeDefault: () => this.officeDefault,
      plain: this.plain,
      planSetup: (...args) => this.workspace.planSetup(...args),
      prompts: this.prompts,
      selectingBranch: () => this.checkout.selectingBranch,
      subagentContext: (info) => this.subagentContext?.(info),
      trees: this.trees,
      treesOf: (...args) => this.workspace.treesOf(...args),
    });
    this.forking = createWorkerFork({
      ...workerState,
      capacity: this.capacity,
      closing: () => this.closing,
      dir: this.dir,
      holds: () => this.holds,
      launch: (...args) => this.sessionLaunch.launch(...args),
      modelGate: (model) => this.modelGate?.(model),
      pickSeat: (...args) => this.pickSeat(...args),
      plain: this.plain,
      planSetup: (...args) => this.workspace.planSetup(...args),
      selectingBranch: () => this.checkout.selectingBranch,
      trees: this.trees,
      treesOf: (...args) => this.workspace.treesOf(...args),
      writeBrief: (...args) => this.workspace.writeBrief(...args),
    });
    this.lifecycle = createLifecycle({
      ...workerState,
      localDaemon: () => this.localDaemon,
      reattachDaemon: (w, sessionId) => this.reattachDaemon(w, sessionId),
      adopt: (...args) => this.terminal.adopt(...args),
      asleep: (info) => this.asleep?.(info),
      briefed: (...args) => this.seating.briefed(...args),
      buildingIdentity: (...args) => this.buildingIdentity(...args),
      checkLost: (...args) => this.workspace.checkLost(...args),
      clearRepos: (...args) => this.workspace.clearRepos(...args),
      closing: () => this.closing,
      current: (...args) => this.workspace.current(...args),
      dataDir,
      delivery: this.delivery,
      dir: this.dir,
      dismissWorktrees: (...args) => this.workspace.dismissWorktrees(...args),
      drops: this.drops,
      events: this.events,
      host: this.host,
      launch: (...args) => this.sessionLaunch.launch(...args),
      modelGate: (model) => this.modelGate?.(model),
      notePrompt: (...args) => this.turns.notePrompt(...args),
      startOfficeShell: () => this.officeShell?.start(),
      prompt: (...args) => this.prompt(...args),
      replaySpools: (...args) => this.replaySpools(...args),
      scrollback: this.scrollback,
      spool: this.spool,
      subscribers: this.subscribers,
      syncBranches: (...args) => this.syncBranches(...args),
      trees: this.trees,
      treesOf: (...args) => this.workspace.treesOf(...args),
      viewers: this.viewers,
    });
    this.terminal = createTerminal({
      ...workerState,
      closing: () => this.closing,
      command: (...args) => this.sessionLaunch.command(...args),
      events: this.events,
      resume: (...args) => this.resume(...args),
      scrollback: this.scrollback,
      setStatus: (...args) => this.turns.setStatus(...args),
      subscribers: this.subscribers,
      syncBranch: (...args) => this.workspace.syncBranch(...args),
      viewers: this.viewers,
    });
    this.sessionLaunch = createSessionLaunch({
      ...workerState,
      agentArgs,
      agentCmd,
      agentPath: () => this.agentPath,
      attachDaemonSession: (w, sessionId, initial) => this.attachDaemonSession(w, sessionId, initial),
      beforeLaunch: () => this.beforeLaunch?.(),
      checkLost: (...args) => this.workspace.checkLost(...args),
      closing: () => this.closing,
      cwd: (...args) => this.cwd(...args),
      denyTask: () => this.denyTask?.(),
      emitScreen: (id, frame) => this.events.screen(id, frame),
      emitThreadLive: (id) => this.events.threadLive?.(id),
      follow: (...args) => this.terminal.follow(...args),
      hook,
      host: this.host,
      localDaemon: () => this.localDaemon,
      mcpConfig: (w) => this.mcpConfigFor(w),
      newTerm: (...args) => this.terminal.newTerm(...args),
      officeMcpOn: () => this.officeMcpOn?.(),
      scrollback: this.scrollback,
      sessionProvisioner: () => this.sessionProvisioner,
      setStatus: (...args) => this.turns.setStatus(...args),
      settings,
      setupScript: this.setupScript,
      shellIntegration: () => this.shellIntegration(),
      sshApiKey: () => this.sshApiKey?.(),
      startFailed: (...args) => this.terminal.startFailed(...args),
      toast: (text, level, workerId) => this.events.toast(text, level, workerId),
      trees: this.trees,
    });
    this.handoff = createHandoffController({
      localDaemon: () => this.localDaemon,
      emitUpdate: (w) => this.emitUpdate(w),
      emitThreadLive: (id) => this.events.threadLive?.(id),
      persist: () => this.persist(),
      attachDaemonSession: (w, sessionId) => this.reattachDaemon(w, sessionId),
      spawnPtyResume: (w, sessionId, extraEnv) => this.sessionLaunch.spawnPtyResume(w, sessionId, extraEnv),
      saveScrollback: (w) => this.terminal.saveScrollback(w),
      isAlive: (w) => this.workers.get(w.info.id) === w && !this.closing,
    });
    this.turns = createWorkerTurns({
      ...workerState,
      cwd: (...args) => this.cwd(...args),
      delivery: this.delivery,
      droidSessions,
      events: this.events,
      hooks: this.hooks,
      syncBranch: (...args) => this.workspace.syncBranch(...args),
    });
    this.sessionSettings = createSessionSettings({
      ...workerState,
      driveSetting: (id, want) => this.setting(id, want),
      choose: (...args) => this.choose(...args),
      modelGate: (model) => this.modelGate?.(model),
    });
    this.state.restore(this.workers);
    this.scrollback.prune(new Set(this.workers.keys()));
    this.spool.prune();
    // The boss shell's drops live in the same folder and are not a worker's.
    this.drops.prune(new Set([...this.workers.keys(), OFFICE_SHELL_ID]));
    for (const w of this.workers.values()) this.turns.refreshDroidModel(w);
    this.stopTimers = startWorkerTimers(this.workers, this.terminal, this.workspace.watchFolder, () => this.reconcile());
  }

  start() {
    return this.lifecycle.start();
  }

  fetchBase(checkout = false): Promise<void> | undefined {
    return this.checkout.fetchBase(checkout);
  }

  branchState() {
    return this.checkout.branchState();
  }

  get baseBranch(): string | undefined {
    return this.trees.baseBranch();
  }

  get selectedBranch(): string | undefined {
    return this.trees.selectedBranch();
  }

  selectBranch(branch: string | null): Promise<string | undefined> {
    return this.checkout.selectBranch(branch);
  }

  fetchStart(lead: string, from?: string): Promise<void> | undefined {
    return this.checkout.fetchStart(lead, from);
  }

  get resolvedAgent(): string | null {
    return this.agentPath;
  }

  /** Droid was installed after the floor opened (Setup): new workers run it from `file`. */
  setAgentPath(file: string) {
    this.agentPath = file;
  }

  /** What an agent starts on when whoever starts it doesn't pick, when one was set in Settings (else Droid's own default). */
  get officeDefault(): AgentChoice | undefined {
    return this.prompts?.agent();
  }

  list(): WorkerInfo[] {
    return [...this.workers.values()].map((w) => w.info);
  }

  get(id: string): WorkerInfo | undefined {
    return this.workers.get(id)?.info;
  }

  /** Latest requested grid size for this worker, or its current committed grid when settled. */
  targetSize(id: string): { cols: number; rows: number } | undefined {
    const w = this.workers.get(id);
    if (!w) return undefined;
    return w.requestedSize ?? { cols: w.info.cols, rows: w.info.rows };
  }

  /** A building agent (the Orchestrator or an external bot): it leads subagents here from Mission Control, at no desk of this floor. */
  buildingIdentity(id: string): WorkerInfo | undefined {
    return this.workers.has(id) ? undefined : this.building?.agents.identity(id);
  }

  /** `id` is a building agent, leading now or not (the Orchestrator while it is off): what it left here stays its own. */
  buildingAgent(id: string): boolean {
    return !this.workers.has(id) && !!this.building?.agents.known(id);
  }

  /** `id` leads nobody here any more: its subagents carry on as independent workers. */
  releaseLead(id: string) {
    let changed = false;
    for (const w of this.workers.values()) {
      if (w.info.lead !== id) continue;
      delete w.info.lead;
      changed = true;
      this.emitUpdate(w);
    }
    if (changed) this.persist();
  }

  /** The folder an agent's droid runs in, where its project skills and commands come from. */
  agentFolder(id: string): string | undefined {
    const info = this.workers.get(id)?.info;
    return info?.kind === 'agent' && !info.cloud && !info.ssh && !info.remote ? this.cwd(info) : undefined;
  }

  /** Server-owned base directory and process for terminal path links, including shell workers. */
  terminalContext(id: string): { cwd: string; pid?: number } | undefined {
    const worker = this.workers.get(id);
    if (!worker || worker.info.cloud || worker.info.ssh || worker.info.remote) return undefined;
    return { cwd: this.cwd(worker.info), pid: worker.pty?.pid };
  }

  /**
   * Read-only conversation identity. Never accepts a caller-supplied path or session: the file is the
   * one the worker's own hooks named for its session, when they have.
   */
  threadSession(id: string): { sessionId: string; cwd: string; drops?: string; transcript?: string } | undefined {
    const w = this.workers.get(id);
    const info = w?.info;
    if (!w || info?.kind !== 'agent' || info.cloud || info.ssh || !info.sessionId) return undefined;
    return { sessionId: info.sessionId, cwd: this.cwd(info), drops: this.drops.folder(id), ...(w.transcript ? { transcript: w.transcript } : {}) };
  }

  /** The local inputs of its live Thread, read when a watched terminal or conversation changes. */
  threadLive(id: string): ThreadLiveInputs | undefined {
    const w = this.workers.get(id);
    const info = w?.info;
    if (!w || info?.kind !== 'agent' || info.cloud || info.ssh || info.remote) return undefined;
    return {
      ...(info.sessionId ? { sessionId: info.sessionId } : {}),
      status: info.status,
      ...(info.workingSince ? { workingSince: info.workingSince } : {}),
      ...(info.activity ? { activity: info.activity } : {}),
      ...(info.ask ? { ask: info.ask } : {}),
      ...(w.asking ? { asking: w.asking } : {}),
      activeTool: w.activeTool,
      ...(w.term ? { screen: screenRows(w.term) } : {}),
      ...(w.rewind ? { rewind: w.rewind } : {}),
    };
  }

  /** Whether the worker is in a turn, so its newest Thread activity can still be working. */
  threadBusy(id: string): boolean {
    const status = this.workers.get(id)?.info.status;
    return !!status && isBusy(status);
  }

  /** The global sign writer never accepts an external path, nor writes after this manager closes. */
  labelSession(id: string): { sessionId: string; cwd: string; transcript?: string; epoch: number; since?: number } | undefined {
    if (this.closing) return;
    const w = this.workers.get(id);
    const session = this.threadSession(id);
    if (w && session) return { ...session, epoch: w.taskEpoch, since: w.info.taskSince };
  }

  localDeskOccupied(deskId: string): boolean {
    return this.ownDesk(deskId) || !!this.holds?.desk(deskId);
  }

  deskOccupied(deskId: string): boolean {
    return this.localDeskOccupied(deskId) || !!this.holds?.liveDeskElsewhere?.(deskId);
  }

  /** The seat `choose` picks for an automatic hire, avoiding desks live workers hold on other floors while another is free. */
  pickSeat(choose: (taken: (id: string) => boolean) => DeskDef | undefined): DeskDef | undefined {
    return pickUniqueSeat(choose, (id) => this.localDeskOccupied(id), this.holds?.liveDeskElsewhere ? (id) => !!this.holds?.liveDeskElsewhere?.(id) : undefined);
  }

  /** Whether one of the office's own workers sits there. */
  ownDesk(deskId: string): boolean {
    for (const w of this.workers.values()) if (w.info.deskId === deskId) return true;
    return false;
  }

  spawn(
    deskId: string,
    by: string,
    prompt?: string,
    worktree = false,
    kind: Exclude<WorkerKind, 'cloud'> = 'agent',
    model?: string,
    effort?: AgentEffort,
    repos: RepoSource[] = [],
    lead?: string,
    /** Pictures staged for its first prompt (see stageImage), listed after it. */
    images?: readonly string[],
    from?: string,
    branch?: string,
    ssh?: SshWorker,
  ): WorkerInfo | string {
    return this.seating.spawn(deskId, by, prompt, worktree, kind, model, effort, repos, lead, images, from, branch, ssh);
  }

  fork(id: string, by: string, prompt?: string): Promise<WorkerInfo | string> {
    return this.forking.fork(id, by, prompt);
  }

  settleCheckout(): Promise<void> {
    return this.checkout.settleCheckout();
  }

  /** Why nobody can be hired anywhere in the office right now (its worker limit), if so. */
  full(): string | undefined {
    return this.capacity?.full();
  }

  /** The end of a worker's terminal as plain text, its scrollback included: what a lead reads of its subagent. */
  tail(id: string, lines: number): string | undefined {
    const w = this.workers.get(id);
    if (w?.info.remote) return `${w.info.name} is an external worker. No local terminal is available.\nStatus: ${w.info.status}\n${w.info.activity ?? ''}`;
    if (w?.daemonSession) return w.daemonSession.plainTail(lines);
    const term = w?.term;
    return term ? plainTail(term, lines) : undefined;
  }

  recordPull(id: string, pr: PullRef) {
    return this.pullRequests.recordPull(id, pr);
  }

  /** The card over a worker's head, until its own sign writer has something better (a subagent's title from its lead). */
  setTask(id: string, task: WorkerTask) {
    const w = this.workers.get(id);
    if (!w || this.closing) return;
    w.info.task = {
      name: task.name.trim().slice(0, 60),
      summary: task.summary.trim().slice(0, 140),
      ...(task.generated
        ? {
            generated: true,
            ...(typeof task.textHash === 'string' && /^[a-f0-9]{64}$/.test(task.textHash) ? { textHash: task.textHash } : {}),
            ...(typeof task.updatedAt === 'number' && Number.isFinite(task.updatedAt) && task.updatedAt > 0 ? { updatedAt: task.updatedAt } : {}),
          }
        : {}),
    };
    this.emitUpdate(w);
    this.persist();
  }

  resume(id: string, prompt?: string, images?: readonly string[]): string | undefined {
    return this.lifecycle.resume(id, prompt, images);
  }

  spawnDeskless(id: string, name: string, color: string, by: string, prompt: string, model?: string, effort?: AgentEffort, images?: readonly string[]): WorkerInfo | string {
    return this.seating.spawnDeskless(id, name, color, by, prompt, model, effort, images);
  }

  halt(id: string): boolean {
    return this.lifecycle.halt(id);
  }

  forget(id: string): boolean {
    return this.lifecycle.forget(id);
  }

  /** The model and effort an agent runs on from its next launch; a running one keeps its current process until then. */
  choose(id: string, model: string | undefined, effort: AgentEffort | undefined): string | undefined {
    const w = this.workers.get(id);
    if (!w) return 'No such worker';
    const error = validateWorkerModel('agent', model) ?? validateWorkerEffort('agent', effort);
    if (error) return error;
    w.info.model = model;
    w.info.effort = effort;
    w.info.activeModel = undefined;
    w.info.activeEffort = undefined;
    this.emitUpdate(w);
    this.persist();
    return undefined;
  }

  /** Keeps a picture pasted into a prompt that isn't sent yet; its id, or undefined when it isn't a picture or couldn't be kept. */
  stageImage(name: string, body: Buffer): string | undefined {
    return this.drops.stage(name, body);
  }

  /** Throws away staged pictures: taken out of the prompt, or the prompt was never sent. */
  unstage(ids: readonly string[]) {
    this.drops.unstage(ids);
  }

  /** Connects the office-wide image store so prompts and team messages can adopt Tailnet-uploaded image ids. */
  setSharedImages(shared: SharedDropImages | undefined) {
    this.drops.setShared(shared);
  }

  /** Whether `id` names a staged or office-uploaded image this worker can adopt. */
  hasImage(id: string): boolean {
    return this.drops.hasImage(id);
  }

  /** Reads a staged or office-uploaded image's raw bytes. */
  stagedPicture(id: string): { body: Buffer; ext: string } | undefined {
    return this.drops.stagedPicture(id);
  }

  /** Whether its process or daemon session is running. */
  running(id: string): boolean {
    const w = this.workers.get(id);
    return !!(w?.pty || w?.daemonSession);
  }

  /** The worker whose terminal, daemon session, or active daemon provisioning holds this hook token: how a worker proves it's asking for itself. */
  authenticate(id: string, token: string): WorkerInfo | undefined {
    const w = this.workers.get(id);
    return (w?.pty || w?.daemonSession || w?.provisioning) && token && safeEq(token, w.hookToken) ? w.info : undefined;
  }

  /** Active native daemon session runtime for a worker, if running on `droid daemon`. */
  daemonSession(id: string): DaemonSessionRuntime | undefined {
    return this.workers.get(id)?.daemonSession;
  }

  /** Whether a live `daemon <-> pty` handoff is currently in progress for `id`. */
  handingOff(id: string): boolean {
    const w = this.workers.get(id);
    return Boolean(w?.handoffLock || w?.info.runtime === 'handing_off_to_pty' || w?.info.runtime === 'handing_off_to_daemon');
  }

  /** Authoritative `ThreadLive` state from a daemon-backed worker (or its in-flight worktree setup). */
  daemonThreadLive(id: string): ThreadLive | undefined {
    const w = this.workers.get(id);
    if (!w) return undefined;
    if (w.daemonSession) return w.daemonSession.threadLive();
    if (w.setupRunner) {
      const setup = w.setupRunner.state();
      const rev = Math.max(w.liveRev + 1, setup.lines.length + (setup.running ? 1 : 2));
      w.liveRev = rev;
      return {
        rev,
        at: Date.now(),
        runtime: w.info.runtime,
        status: setup.running ? 'pondering' : 'idle',
        working: setup.running ? 'executing_tool' : 'idle',
        ...(setup.running ? { label: 'Setting up worktree…' } : {}),
        tools: [],
        setup,
      };
    }
    if (w.setupFailed && w.setupPlan) {
      const rev = Math.max(w.liveRev + 1, 1);
      w.liveRev = rev;
      return {
        rev,
        at: Date.now(),
        runtime: w.info.runtime,
        status: 'idle',
        working: 'idle',
        tools: [],
        setup: { running: false, lines: [], error: w.info.activity || 'Worktree setup failed' },
      };
    }
    return undefined;
  }

  /** Highest monotonic `thread.live.rev` observed for `id` across runtime switches. */
  liveRev(id: string): number {
    return this.workers.get(id)?.liveRev ?? 0;
  }

  /** Records the latest `thread.live.rev` produced by either `DaemonSessionRuntime` or `ThreadLiveTracker`. */
  noteLiveRev(id: string, rev: number): void {
    const w = this.workers.get(id);
    if (w && rev > w.liveRev) w.liveRev = rev;
  }

  /** Live bidirectional handoff between `daemon` and interactive `pty`. */
  handOff(id: string, to: 'pty' | 'daemon', opts?: { interrupt?: boolean }): Promise<HandoffResult> {
    const w = this.workers.get(id);
    if (!w) return Promise.resolve({ ok: false, error: 'No such worker' });
    return this.handoff.handOff(w, to, opts);
  }

  /** Retries a failed worktree setup plan on a daemon-first worker. */
  async daemonRetrySetup(id: string): Promise<{ ok: boolean; error?: string }> {
    const w = this.workers.get(id);
    if (!w) return { ok: false, error: 'No such worker' };
    if (w.handoffLock || w.info.runtime === 'handing_off_to_pty' || w.info.runtime === 'handing_off_to_daemon') {
      return { ok: false, error: `${w.info.name} is switching runtimes. Try again in a moment.` };
    }
    if (w.settingUp || w.provisioning) return { ok: false, error: `${w.info.name} is already setting up its worktree.` };
    if (w.pty || w.sshPreparing) return { ok: false, error: `${w.info.name} is already running.` };
    const plan = w.setupPlan;
    const attempt = (w.provisionAttempt ?? 0) + 1;
    w.provisionAttempt = attempt;
    const onState = (state: ReturnType<WorktreeSetupRunner['state']>) => {
      if (w.provisionAttempt !== attempt || this.workers.get(id) !== w || this.closing) return;
      if (w.daemonSession) {
        w.daemonSession.setSetupState(state);
      } else {
        const frame = syntheticScreen([], { cols: SYNTHETIC_SCREEN_COLS, rows: SYNTHETIC_SCREEN_ROWS, setup: state });
        if (frame) this.events.screen(id, { ...frame, full: true });
        this.events.threadLive?.(id);
      }
    };
    const runner = plan ? new WorktreeSetupRunner(plan, onState) : w.setupRunner;
    if (!runner) return { ok: false, error: 'No worktree setup plan to retry' };
    w.setupRunner = runner;
    w.settingUp = true;
    w.info.activity = 'Retrying worktree setup…';
    this.emitUpdate(w);
    const result = await runner.run();
    if (w.provisionAttempt !== attempt || this.workers.get(id) !== w || this.closing) {
      return { ok: false, error: 'Worktree setup retry was cancelled' };
    }
    w.settingUp = false;
    w.setupDoneAt = Date.now();
    if (result.ok) {
      w.setupPlan = undefined;
      w.setupFailed = undefined;
      w.setupRunner = undefined;
      if (w.daemonSession) {
        w.daemonSession.setSetupState(undefined);
        this.persist();
        this.events.threadLive?.(id);
        return { ok: true };
      }
      const saved = w.launchPrompt;
      clockWork(w.info, 'starting');
      w.info.status = 'starting';
      w.info.activity = undefined;
      this.emitUpdate(w);
      this.persist();
      this.sessionLaunch.launch(w, saved?.text || undefined, w.info.sessionId);
      this.events.threadLive?.(id);
      return { ok: true };
    }
    w.setupFailed = true;
    const err = result.failed.map((f) => `${f.label ? `${f.label}: ` : ''}${f.command} (exit ${f.code})`).join(', ') || 'Worktree setup failed';
    w.info.activity = truncate(`Worktree setup failed: ${err}`, 80);
    this.emitUpdate(w);
    this.events.threadLive?.(id);
    this.persist();
    return { ok: false, error: err };
  }

  wakeAll() {
    return this.lifecycle.wakeAll();
  }

  /** Keeps a terminal drop on the worker's machine and returns the path the terminal should type. */
  async drop(id: string, name: string, type: string, body: Buffer): Promise<string | undefined> {
    const worker = this.workers.get(id);
    if (!worker) return undefined;
    const target = worker.info.ssh;
    if (target) return dropOnSshWorker({ target, workerId: id, agentCmd: this.agentCmd, agentPath: this.agentPath }, name, type, body);
    return this.drops.save(id, name, type, body);
  }

  /** A picture the worker was sent with a prompt, for its Thread; undefined when it's gone or isn't one. */
  dropPicture(id: string, name: string): { body: Buffer; type: string } | undefined {
    return this.workers.has(id) ? this.drops.picture(id, name) : undefined;
  }

  shoot(id: string, superShot = false): string | undefined {
    return this.lifecycle.shoot(id, superShot);
  }

  dismissTeam(id: string, pruneWorktree: boolean, keepBranch: boolean): Promise<{ note?: string; error?: string }> {
    return this.lifecycle.dismissTeam(id, pruneWorktree, keepBranch);
  }

  kill(id: string, cleanup?: WorktreeCleanup, landed?: string, landedRepos?: Record<string, string | undefined>, shot = false): Promise<{ note?: string; error?: string }> {
    return this.lifecycle.kill(id, cleanup, landed, landedRepos, shot);
  }

  holdsWork(id: string, landed?: string, landedRepos?: Record<string, string | undefined>): Promise<boolean> {
    return this.workspace.holdsWork(id, landed, landedRepos);
  }

  inspectWorktree(id: string): Promise<WorktreeState | undefined> {
    return this.workspace.inspectWorktree(id);
  }

  syncBranches(): Promise<void> {
    return this.workspace.syncBranches();
  }

  rebuild(id: string): Promise<{ rebuilt?: boolean; note?: string; error?: string }> {
    return this.workspace.rebuild(id);
  }

  open(id: string, clientId: string, watch = true): boolean {
    return this.terminal.open(id, clientId, watch);
  }

  attach(id: string, clientId: string, watch = true): TerminalSnapshot | undefined {
    return this.terminal.attach(id, clientId, watch);
  }

  search(needle: string, perWorker: number): { hits: TerminalHit[]; more: boolean } {
    return this.terminal.search(needle, perWorker);
  }

  detach(id: string, clientId: string) {
    return this.terminal.detach(id, clientId);
  }

  detachAll(clientId: string) {
    return this.terminal.detachAll(clientId);
  }

  /**
   * Cancels a Droid agent's turn with one Escape, and only while it's really mid-turn: its status
   * is working and its screen shows droid's busy spinner. Says whether it sent it. An agent at rest
   * never gets the key. Not Ctrl+C: droid only arms "press again to exit" with one, and two quit it.
   */
  cancelTurn(id: string): boolean {
    return this.delivery.cancelTurn(id);
  }

  /** What a Droid agent's screen shows now: busy on a turn, asking, or at rest. */
  turnScreen(id: string): DroidScreen | undefined {
    return this.delivery.turnScreen(id);
  }

  write(id: string, data: string) {
    return this.turns.write(id, data);
  }

  /**
   * Types a prompt into the agent's input box and submits it, with any staged pictures listed after
   * it. With `queue`, an agent gets Ctrl+Enter instead of Enter, as a desktop terminal sends it, so
   * Droid queues the message behind its current turn.
   */
  prompt(id: string, text: string, images?: readonly string[], queue = false): string | undefined {
    if (this.workers.get(id)?.info.ssh && images?.length) return 'Pictures are not available to SSH workers yet';
    if (this.building && this.buildingIdentity(id)) {
      if (images?.length) return 'Building agents take text, not pictures, from a floor';
      return this.building.agents.tell(id, text, this.building.floor);
    }
    return this.delivery.prompt(id, text, images, queue);
  }

  /** Async prompt delivery that awaits native daemon acknowledgment before returning. */
  async promptAsync(id: string, text: string, images?: readonly string[], queue = false): Promise<string | undefined> {
    if (this.workers.get(id)?.info.ssh && images?.length) return 'Pictures are not available to SSH workers yet';
    if (this.building && this.buildingIdentity(id)) {
      if (images?.length) return 'Building agents take text, not pictures, from a floor';
      return this.building.agents.tell(id, text, this.building.floor);
    }
    return this.delivery.promptAsync(id, text, images, queue);
  }

  /** Active blocking tool call on `id` (watch command or tool running >= BLOCKING_TOOL_MS), if any. */
  blockingTool(id: string, now = Date.now()): BlockingToolState | undefined {
    const w = this.workers.get(id);
    return w ? detectBlockingTool(w.info.status, w.activeTool, now) : undefined;
  }

  /** Pending notices and Droid messages, in their delivery order. */
  queueState(id: string, now = Date.now()): WorkerQueueState | undefined {
    return this.delivery.queueState(id, now);
  }

  /** Stops a running turn before delivering a prompt, never answering an interactive dialog. */
  async urgentPrompt(id: string, text: string, images?: readonly string[]): Promise<{ error?: string; interrupted?: boolean }> {
    if (this.workers.get(id)?.info.ssh && images?.length) return { error: 'Pictures are not available to SSH workers yet' };
    if (this.building && this.buildingIdentity(id)) return { error: this.prompt(id, text, images, false) };
    return this.delivery.urgentPrompt(id, text, images);
  }

  rewind(id: string, entryId: string, sessionId: string, target: RewindDriveTarget, restore: RewindRestore): Promise<RewindDriveResult> {
    return rewindSession(
      this.workers.get(id),
      entryId,
      sessionId,
      target,
      restore,
      () => this.sessionSettings.changing(id),
      (info) => this.events.update(info),
    );
  }

  setting(id: string, want: DroidSetting): Promise<string | undefined> {
    return this.sessionSettings.setting(id, want);
  }

  switchModel(id: string, model: { id: string; name: string }, effort?: AgentEffort): Promise<{ applied: 'now' | 'next_launch' } | { error: string }> {
    return this.sessionSettings.switchModel(id, model, effort);
  }
  closeSideChat(id: string): string | undefined {
    return this.sessionSettings.closeSideChat(id);
  }

  /** Clears all pending messages, or the single 1-based item. */
  clearQueue(id: string, index?: number) {
    return this.delivery.clearQueue(id, index);
  }

  /** Moves pending messages forward, with rollback if urgent delivery fails. */
  promoteQueue(id: string, opts: { index?: number; all?: boolean; urgent?: boolean } = {}) {
    return this.delivery.promoteQueue(id, opts);
  }

  openPr(id: string, by: string): Promise<{ prs: OpenedPr[]; failed: string[] } | string> {
    return this.pullRequests.openPr(id, by);
  }

  resize(id: string, cols: number, rows: number) {
    return this.terminal.resize(id, cols, rows);
  }

  /**
   * A hook from a worker's droid, with the version of the command that sent it (see HOOK_VERSION).
   * Resolves to what the command prints back to Droid ('' for nothing), or undefined when the hook
   * isn't this worker's. It answers at once: Droid waits for each hook before it carries on.
   */
  hookReply(workerId: string, token: string, event: string, payload: unknown, version = 0): string | undefined {
    const w = this.workers.get(workerId);
    if (!w?.pty || !safeEq(token, w.hookToken)) return undefined;
    return this.hooks.accept(w, event, payload, { version });
  }

  /** Every running worker's spooled hooks, replayed. */
  replaySpools() {
    this.spool.replayAll();
  }

  /**
   * Hands an office notice to a worker in the middle of a turn: its droid reads it on its next
   * UserPromptSubmit or PostToolUse as `additionalContext`, or as the reason its turn goes on when
   * it tries to stop. Says whether it took it; a worker at rest, asking, or on a hook command that
   * can't carry it (one its droid started before this office) is typed into by the caller instead,
   * as before. One still waiting when the worker comes to rest is typed in then.
   */
  notice(id: string, text: string, images?: readonly string[]): boolean {
    return this.delivery.notice(id, text, images);
  }

  /** Whether `id` is running on a hook command older than `HOOK_VERSION` (cannot carry hook replies). */
  legacyHooks(id: string): boolean {
    const w = this.workers.get(id);
    return !!w?.pty && w.hookAt > 0 && w.hookVersion < HOOK_VERSION;
  }

  /**
   * An office message for a worker (a visit, a lead's message, a Whiteboard ping): mid-turn it goes
   * through its hooks (see notice), otherwise it's typed in like a prompt.
   */
  tell(id: string, text: string): string | undefined {
    return this.notice(id, text) ? undefined : this.prompt(id, text);
  }

  /** Holds a notice until the worker can safely receive it. */
  hold(id: string, text: string): string | undefined {
    return this.delivery.hold(id, text);
  }

  reconcile(now = Date.now()) {
    return this.turns.reconcile(now);
  }

  /**
   * The office is closing. On a restart (`keep`), terminals in the host keep running for the next
   * office to pick back up; otherwise every worker stops.
   */
  shutdown(keep = false) {
    if (this.closing) return;
    this.closing = true;
    this.stopping = !keep;
    this.officeShell?.shutdown(keep);
    this.stopTimers();
    this.lifecycle.stopRecoveryTimer();
    stopWorkerTerminals(this.workers.values(), keep, this.terminal.saveScrollback);
    this.persist(true);
    if (keep) this.host.detach();
    else this.host.stop();
  }

  private mcpConfigFor(w: Worker): OfficeMcpConnectionConfig | undefined {
    if (this.officeMcpOn?.() === false || !this.hookEnv.url) return undefined;
    return {
      hookUrl: this.hookEnv.url,
      workerId: w.info.id,
      workerHookToken: w.hookToken,
    };
  }

  private attachDaemonSession(w: Worker, sessionId: string, initial?: ProvisionedSession): DaemonSessionRuntime {
    const daemon = this.localDaemon;
    if (!daemon) throw new Error('LocalDaemon is not available');
    if (w.daemonSession) {
      w.daemonSession.detach();
      w.daemonSession = undefined;
    }
    const runtime = new DaemonSessionRuntime({
      daemon,
      worker: w,
      sessionId,
      initial,
      initialRev: w.liveRev,
      onRev: (rev) => this.noteLiveRev(w.info.id, rev),
      callbacks: {
        emitUpdate: (worker) => this.emitUpdate(worker),
        setStatus: (worker, status) => this.turns.setStatus(worker, status),
        emitScreen: (id, frame) => this.events.screen(id, frame),
        emitThreadLive: (id) => this.events.threadLive?.(id),
        persist: () => this.persist(),
        syncBranch: (worker) => this.workspace.syncBranch(worker),
        onTool: (id, refresh) => this.events.tool?.(id, refresh),
        onMcpList: (id, servers, summary) => this.events.daemonMcpList?.(id, servers, summary),
        onMcpAuth: (id, event) => this.events.daemonMcpAuth?.(id, event),
        beforeStop: (info) => this.beforeStop?.(info),
        modelName: (id) => this.modelName?.(id),
        toast: (msg, level, id) => this.events.toast(msg, level, id),
        mcpConfig: (worker) => this.mcpConfigFor(worker),
        denyTask: () => this.denyTask?.() ?? true,
        cwd: (info) => this.cwd(info),
        systemPrompt: (info) => this.launchSettings.systemPromptText(info),
      },
    });
    w.daemonSession = runtime;
    return runtime;
  }

  private async reattachDaemon(w: Worker, sessionId: string): Promise<void> {
    const daemon = this.localDaemon;
    if (!daemon) return;
    const loaded = await daemon.loadSession({
      sessionId,
      cwd: this.cwd(w.info),
      mcp: this.mcpConfigFor(w),
      denyTask: this.denyTask?.() ?? true,
    });
    if (this.workers.get(w.info.id) !== w || this.closing) return;
    w.info.runtime = 'daemon';
    w.info.sessionId = loaded.sessionId;
    const runtime = this.attachDaemonSession(w, loaded.sessionId, loaded);
    runtime.refreshMcpSummary();
    runtime.refreshContextUsage();
    if (isAsleep(w.info.status) || w.info.status === 'starting') {
      clockWork(w.info, 'idle');
      this.turns.setStatus(w, 'idle');
    } else {
      this.emitUpdate(w);
    }
    this.persist();
  }

  /** Where a worker works: its worktree, a workspace for a worker across repositories, or the project itself. */
  private cwd(info: WorkerInfo): string {
    const rel = workspaceOf(info);
    return rel ? path.join(this.dir, rel) : this.dir;
  }

  private emitUpdate(w: Worker) {
    this.events.update({ ...w.info });
  }

  runtime(id: string): WorkerRuntimeSnapshot | undefined {
    return this.terminal.runtime(id);
  }

  screenLines(id: string): string[] | undefined {
    return this.terminal.screenLines(id);
  }

  screenMenu(id: string) {
    return this.terminal.screenMenu(id);
  }

  fullScreen(id: string): ScreenFrame | undefined {
    return this.terminal.fullScreen(id);
  }

  fullScreens() {
    return this.terminal.fullScreens();
  }

  private makeWorkspace(...args: Parameters<typeof this.workspace.makeWorkspace>) {
    return this.workspace.makeWorkspace(...args);
  }

  private persist(onShutdown = false) {
    this.state.save(this.workers.values(), { closing: this.closing, stopping: this.stopping, onShutdown });
  }
}
