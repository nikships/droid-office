import path from 'node:path';
import { ORCHESTRATOR_COLOR, ORCHESTRATOR_ID, ORCHESTRATOR_NAME, type MissionAgent, type OrchestratorBlock, type OrchestratorSettings, type OrchestratorState } from '../shared/mission-control.js';
import { AGENT_EFFORTS, type AgentChoice, type WorkerInfo } from '../shared/protocol.js';
import { Engine } from './rust-engine.js';
import type { ScreenFrame } from './screen-frame.js';
import { missionTeam } from './building-agent.js';
import { BUILDING_TOOLS, ORCHESTRATOR_WHITEBOARD_TOOLS } from './office-mcp/index.js';
import { officePrompt, type PromptSource } from './prompts.js';
import { OFFICE_SAYS, floorHint, withoutReminders } from '../shared/prompts.js';
import { splitImages } from '../shared/drops.js';
import type { Team } from './team.js';
import { WorkerManager, type HookEnv } from './workers.js';
const ORCHESTRATOR_FILE = 'orchestrator.json';
const ORCHESTRATOR_ALLOWED_TOOLS = `^droid-office__(${[...BUILDING_TOOLS, ...ORCHESTRATOR_WHITEBOARD_TOOLS].join('|')})$`;
const ALLOWED = 'The Orchestrator works through the Office MCP: its own tools there need no approval.';
export type OrchestratorFloor = { id: string; def: { name: string }; workers: Pick<WorkerManager, 'list'>; team: Pick<Team, 'leadRested' | 'beforePrompt' | 'beforeStop'> };
export type OrchestratorOptions = {
  dataDir: string;
  agentCmd: string;
  agentArgs: string[];
  hook: HookEnv;
  prompts?: PromptSource;
  floors(): OrchestratorFloor[];
  unready(): OrchestratorBlock | undefined;
  modelGate?(model: string | undefined): string | undefined;
  changed(): void;
  narrationWake?(): void;
  data(workerId: string, data: string, connectionIds: string[]): void;
  resize?(workerId: string, cols: number, rows: number, connectionIds: string[]): void;
  screen(workerId: string, frame: ScreenFrame): unknown;
  toast(text: string, level: 'info' | 'warn' | 'error'): void;
};
export class Orchestrator {
  readonly workers: WorkerManager;
  readonly cwd: string;
  private readonly engine: Engine;
  private get on() {
    return this.engine.call<boolean>('on');
  }
  constructor(private readonly opts: OrchestratorOptions) {
    this.engine = new Engine('workers', { kind: 'orchestrator', file: path.join(opts.dataDir, ORCHESTRATOR_FILE), efforts: AGENT_EFFORTS, notice: OFFICE_SAYS, id: ORCHESTRATOR_ID, name: ORCHESTRATOR_NAME, color: ORCHESTRATOR_COLOR });
    const { cwd, stateDir } = this.engine.call<{ cwd: string; stateDir: string }>('workspace');
    this.cwd = cwd;
    this.workers = new WorkerManager(
      this.cwd,
      stateDir,
      opts.agentCmd,
      opts.agentArgs,
      opts.hook,
      {
        update: (w) => this.updated(w),
        remove: () => void (this.engine.call('removed'), opts.changed()),
        data: (id, data, ids) => opts.data(id, data, ids),
        resize: (id, cols, rows, ids) => opts.resize?.(id, cols, rows, ids),
        screen: (id, frame) => opts.screen(id, frame),
        toast: (text, level) => opts.toast(text, level),
      },
      undefined,
      undefined,
      opts.prompts,
      true,
      undefined,
      true,
    );
    void ((this.workers.systemPrompt = (info) => officePrompt(opts.prompts, 'orchestrator.system', { name: info.name, folder: this.cwd })), (this.workers.allowTools = { matcher: ORCHESTRATOR_ALLOWED_TOOLS, reason: ALLOWED }));
    void ((this.workers.asleep = () => !this.on), (this.workers.modelGate = (model) => opts.modelGate?.(model)));
    this.workers.beforePrompt = (info, prompt) => {
      const notes = opts.floors().map((f) => f.team.beforePrompt(info));
      return this.engine.call<string | null>('context', { notes, prompt: prompt === undefined ? undefined : withoutReminders(prompt) || prompt, now: Date.now() }) ?? undefined;
    };
    this.workers.queueCleared = (_id, cleared) =>
      void this.engine.call(
        'cleared',
        cleared?.map((m) => ({ ...m, bare: splitImages(m.text)?.text })),
      );
    this.workers.onTurnStart = () => void (this.engine.call('advance'), opts.narrationWake?.());
    this.workers.nextTurn = () => void (this.engine.call('advance'), opts.narrationWake?.());
    this.workers.onStop = () => opts.narrationWake?.();
    this.workers.beforeStop = (info) => {
      const notes = opts.floors().flatMap((f) => f.team.beforeStop(info) ?? []);
      return notes.length ? notes.join('\n\n') : undefined;
    };
  }
  start(): Promise<void> {
    return this.workers.start();
  }
  shutdown(keep = false) {
    return this.workers.shutdown(keep);
  }
  get info(): WorkerInfo | undefined {
    return this.workers.get(ORCHESTRATOR_ID);
  }
  rosterAgent(): MissionAgent | undefined {
    const worker = this.identity();
    return worker && { worker, team: missionTeam(this.opts.floors(), ORCHESTRATOR_ID) };
  }
  identity(): WorkerInfo | undefined {
    if (!this.on) return undefined;
    return this.info ?? this.engine.call<WorkerInfo | null>('identity', { choice: this.choice(), blocked: this.blocked() }) ?? undefined;
  }
  authenticate(id: string, token: string): WorkerInfo | undefined {
    return this.on && id === ORCHESTRATOR_ID ? this.workers.authenticate(id, token) : undefined;
  }
  private choice(): AgentChoice {
    return this.engine.call<AgentChoice>('choice', this.workers.officeDefault);
  }
  blocked(): OrchestratorBlock | undefined {
    const unready = this.opts.unready();
    if (unready) return unready;
    const why = this.opts.modelGate?.(this.choice().model);
    return why ? { why } : undefined;
  }
  prompt(text: string, images?: readonly string[], queue = false, floor?: { name: string; dir: string }, viaCall?: { interruption?: string }): string | undefined {
    const blocked = this.on ? this.blocked() : undefined;
    const plan = this.engine.call<{ send: 'spawn' | 'resume' | 'prompt'; message: string } | { error: string }>('plan', {
      text,
      images: !!images?.length,
      interruption: viaCall?.interruption,
      blocked,
      waiting: this.on && !blocked && !!viaCall && this.callTurn().waiting,
      hint: floor ? floorHint(floor) : undefined,
      queue,
      running: this.running(),
      status: this.info?.status,
      legacy: this.workers.legacyHooks(ORCHESTRATOR_ID),
    });
    if ('error' in plan) return plan.error;
    const { message } = plan;
    const error = plan.send === 'spawn' ? this.spawn(message, images) : plan.send === 'resume' ? this.workers.resume(ORCHESTRATOR_ID, message, images) : this.workers.prompt(ORCHESTRATOR_ID, message, images, queue, { avoidMenu: !!viaCall });
    if (error) return error;
    this.engine.call('accepted', { ...plan, now: Date.now() });
    return undefined;
  }
  private spawn(text: string | undefined, images?: readonly string[]): string | undefined {
    const { model, effort } = this.choice();
    const started = this.workers.spawnDeskless(ORCHESTRATOR_ID, ORCHESTRATOR_NAME, ORCHESTRATOR_COLOR, 'owner', text, model, effort, images);
    if (typeof started === 'string') return started;
  }
  private running(): boolean {
    return this.workers.running(ORCHESTRATOR_ID);
  }
  tell(text: string): string | undefined {
    return this.engine.call<string | null>('tell', this.running()) ?? this.workers.tell(ORCHESTRATOR_ID, text);
  }
  callTurn() {
    const info = this.info;
    const turn = this.engine.call<{ id?: string; working: boolean; waiting: boolean }>('turn', { status: info?.status, session: info?.sessionId ?? info?.createdAt, asking: this.workers.turnScreen(ORCHESTRATOR_ID) === 'asking' });
    return { id: turn.id, working: turn.working, waiting: turn.waiting };
  }
  interrupt(): boolean {
    const stopped = this.workers.cancelTurn(ORCHESTRATOR_ID);
    // Escape drops the steers still waiting in the stopped turn; Ctrl+Enter queued turns still run.
    if (stopped) this.engine.call('interrupted');
    return stopped;
  }
  /** Kills its session and, when it can run, starts a fresh one at once. True when a fresh session started. */
  reset(): boolean {
    this.engine.call('reset');
    this.workers.forget(ORCHESTRATOR_ID);
    const fresh = this.on && !this.blocked() && this.spawn(undefined) === undefined;
    return this.opts.changed(), fresh;
  }
  set(next: OrchestratorSettings): string | undefined {
    const chosen = this.engine.call<boolean>('stage', next);
    if (chosen && this.info) {
      const { model, effort } = this.choice();
      const error = this.workers.choose(ORCHESTRATOR_ID, model, effort);
      if (error) {
        this.engine.call('rollback');
        return error;
      }
    }
    const effect = this.engine.call<'halt' | 'resume' | 'restart' | null>('commit', { exists: !!this.info, running: this.running() });
    if (effect === 'halt') {
      this.workers.halt(ORCHESTRATOR_ID);
    } else if (effect === 'resume') this.workers.resume(ORCHESTRATOR_ID);
    else if (effect === 'restart') this.restartIfRested();
    return this.opts.changed(), undefined;
  }
  state(): OrchestratorState {
    const info = this.info;
    const blocked = this.on ? this.blocked() : undefined;
    const team = missionTeam(this.opts.floors(), ORCHESTRATOR_ID);
    return this.engine.call<OrchestratorState>('state', { worker: info, team, choice: info ? undefined : this.choice(), blocked });
  }
  private updated(w: WorkerInfo) {
    const { rested } = this.engine.call<{ rested: boolean }>('updated', { status: w.status, now: Date.now() });
    if (rested) {
      for (const f of this.opts.floors()) f.team.leadRested(ORCHESTRATOR_ID);
      this.restartIfRested();
    }
    this.opts.changed();
  }
  private restartIfRested() {
    if (!this.engine.call<boolean>('restart', this.info?.status)) return;
    this.workers.halt(ORCHESTRATOR_ID);
    this.workers.resume(ORCHESTRATOR_ID);
  }
}
