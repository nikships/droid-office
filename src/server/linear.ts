import path from 'node:path';
import type { GhPull } from '../shared/protocol.js';
import {
  AUTOPILOT_MAX,
  DEFAULT_AUTOPILOT,
  findState,
  guessTeam,
  LINEAR_PICKUPS,
  linearIssueRef,
  stateForStage,
  type LinearAutopilot,
  type LinearBoardState,
  type LinearFloorSetup,
  type LinearFloorState,
  type LinearTicket,
  type LinearTicketDetail,
} from '../shared/linear.js';
import type { ImageResult } from './decor.js';
import type { PromptSource } from './prompts.js';
import { LinearApi, LinearError } from './linear/api.js';
import { runAutopilot, syncFloorLinks } from './linear/autopilot.js';
import { AUTOPILOT_NAME, detailOf, pickCard, ticketOf, type FloorLinearEvents, type LinearLink, type RawIssue, type SavedFloor, type TeamContext } from './linear/mapping.js';
import { LinearOffice } from './linear/office.js';
import { restoreFloorState, writePrivate } from './linear/storage.js';

export { AUTOPILOT_NAME, LinearApi, LinearError, LinearOffice, detailOf, ticketOf, type FloorLinearEvents, type LinearLink, type RawIssue, type TeamContext };

/** After a rate limit, the board waits at least this long, doubling for each one in a row, up to MAX_BACKOFF_MS. */
const BACKOFF_MS = 60_000;
const MAX_BACKOFF_MS = 10 * 60_000;

/**
 * One floor's Linear team, shown as the issue board's Linear tab, and the tickets its workers took on.
 * A worker that takes a ticket moves it to In Progress and is assigned it (as the office's account);
 * its pull request is attached to the ticket and moves it to review, and merging moves it to done.
 * With autopilot on, every new ticket gets a worker of its own. Kept in the floor's
 * .droid-office/linear-floor.json; everything goes through the office's connection (LinearOffice).
 */
export class FloorLinear {
  setup?: LinearFloorSetup;
  autopilot: LinearAutopilot = { ...DEFAULT_AUTOPILOT };
  board: LinearBoardState | null = null;
  private links: LinearLink[] = [];
  private skipped: Record<string, number> = {};
  private off = false;
  private file: string;
  private backoffUntil = 0;
  private strikes = 0;
  private generation = 0;
  private piloting = false;
  private syncing = false;
  /** Hires autopilot started that haven't come back yet, by issue id. */
  private hiring = new Set<string>();
  /** The floor's workers as workersChanged last saw them. */
  private seen = '';

  constructor(
    dataDir: string,
    private office: LinearOffice,
    private prompts: PromptSource | undefined,
    private events: FloorLinearEvents,
    /** The floor's and its repository's names, which a team can be matched to. */
    private names: (string | undefined)[] = [],
  ) {
    this.file = path.join(dataDir, 'linear-floor.json');
    this.restore();
    this.guess();
    this.board = this.emptyBoard();
  }

  state(): LinearFloorState {
    const workers = new Set(this.events.workers().map((w) => w.id));
    return { connection: this.office.connection(), setup: this.setup, autopilot: this.autopilot, working: this.autoBusy(workers) };
  }

  /** Autopilot workers still on their tickets, and hires it started that haven't come back: what counts against its max. */
  private autoBusy(workers: Set<string>): number {
    return this.links.filter((l) => l.auto && l.stage !== 'completed' && workers.has(l.workerId)).length + this.hiring.size;
  }

  /** Connected, with a team: the Linear tab is up. */
  get on(): boolean {
    return !!this.setup && !!this.office.client();
  }

  get fetchedAt(): number {
    return this.board?.fetchedAt ?? 0;
  }

  /** Autopilot is handing out tickets, so the board is read often even with nobody on the floor. */
  get piloted(): boolean {
    return this.on && this.autopilot.on;
  }

  private emptyBoard(): LinearBoardState | null {
    return this.on && this.setup ? { team: this.setup.team.key, ...(this.setup.project ? { project: this.setup.project.name } : {}), items: [], fetchedAt: 0, loading: false } : null;
  }

  /** The office's only team, or the one named like the floor, when the floor has none yet. */
  private guess(): boolean {
    if (this.setup || this.off) return false;
    const team = guessTeam(this.office.connection()?.teams ?? [], this.names);
    if (!team) return false;
    this.setup = { team: { id: team.id, key: team.key, name: team.name }, by: 'the office', at: Date.now() };
    this.persist();
    return true;
  }

  /** The office connected, reconnected or disconnected, or the teams changed: start over. */
  connectionChanged(): Promise<void> {
    this.generation++;
    this.backoffUntil = 0;
    this.strikes = 0;
    this.guess();
    this.board = this.emptyBoard();
    this.emitState();
    this.events.board(this.board);
    return this.on ? this.refresh(true) : Promise.resolve();
  }

  emitState() {
    this.events.state(this.state());
  }

  /** Points the floor at a team (and optionally one of its projects); '' takes Linear off the floor. */
  setTeam(teamRef: string, projectRef: string | undefined, by: string): string | undefined {
    if (!this.office.client()) return 'Connect the office to Linear first';
    if (!teamRef) {
      this.setup = undefined;
      this.off = true;
      this.autopilot = { ...this.autopilot, on: false };
      this.persist();
      void this.connectionChanged();
      return undefined;
    }
    const team = this.office.findTeam(teamRef);
    if (!team) return `There's no team ${teamRef} in ${this.office.connection()?.workspace ?? 'Linear'}`;
    const project = projectRef ? team.projects.find((p) => p.id === projectRef || p.name.toLowerCase() === projectRef.toLowerCase()) : undefined;
    if (projectRef && !project) return `${team.name} has no project ${projectRef}`;
    this.setup = { team: { id: team.id, key: team.key, name: team.name }, ...(project ? { project } : {}), by, at: Date.now() };
    this.off = false;
    this.persist();
    void this.connectionChanged();
    return undefined;
  }

  /** Changes autopilot. Turning it on starts its clock: by default only tickets made from now on are handed out. */
  setAutopilot(change: Partial<Pick<LinearAutopilot, 'on' | 'pickup' | 'max' | 'existing' | 'model'>>, by: string): string | undefined {
    if (change.on && !this.on) return 'Pick a Linear team for this floor first';
    const next: LinearAutopilot = { ...this.autopilot, by, at: Date.now() };
    if (typeof change.on === 'boolean') {
      if (change.on && !next.on) next.since = Date.now();
      next.on = change.on;
    }
    if (Array.isArray(change.pickup)) {
      const pickup = LINEAR_PICKUPS.filter((p) => change.pickup!.includes(p));
      if (!pickup.length) return 'Pick at least one state for autopilot to take tickets from';
      next.pickup = pickup;
    }
    if (typeof change.max === 'number' && Number.isInteger(change.max)) next.max = Math.max(1, Math.min(AUTOPILOT_MAX, change.max));
    if (typeof change.existing === 'boolean') next.existing = change.existing;
    if ('model' in change) next.model = change.model || undefined;
    if (!next.model) delete next.model;
    this.autopilot = next;
    this.persist();
    this.emitState();
    if (next.on) void this.pilot();
    return undefined;
  }

  /** Reads the team's tickets again. Skipped while Linear asked the office to back off, unless forced. Autopilot looks after each read. */
  async refresh(force = false) {
    const api = this.office.client();
    const setup = this.setup;
    if (!api || !setup || !this.board || this.board.loading) return;
    if (!force && Date.now() < this.backoffUntil) return;
    void this.office.refreshTeams();
    const generation = this.generation;
    const stale = () => generation !== this.generation || this.setup !== setup || this.office.client() !== api;
    this.board = { ...this.board, loading: true };
    this.events.board(this.board);
    try {
      const items = await api.board(setup.team.id, setup.project?.id);
      if (stale()) return;
      this.strikes = 0;
      this.board = { team: setup.team.key, ...(setup.project ? { project: setup.project.name } : {}), items: this.withWorkers(items), fetchedAt: Date.now(), loading: false };
    } catch (err) {
      if (stale()) return;
      if (err instanceof LinearError && err.status === 429) {
        this.strikes++;
        const wait = Math.max((err.retryAfter ?? 0) * 1000, Math.min(MAX_BACKOFF_MS, BACKOFF_MS * 2 ** (this.strikes - 1)));
        this.backoffUntil = Date.now() + wait;
      }
      this.board = { ...this.board, loading: false, error: (err as Error).message, fetchedAt: Date.now() };
    }
    this.events.board(this.board);
    void this.pilot();
  }

  /** The board's tickets, each with the worker on this floor linked to it, if one is at a desk. */
  private withWorkers(items: LinearTicket[]): LinearTicket[] {
    const workers = new Map(this.events.workers().map((w) => [w.id, w]));
    return items.map((t) => {
      const link = this.links.find((l) => l.issueId === t.id && l.stage !== 'completed' && workers.has(l.workerId));
      const { worker: _, ...rest } = t;
      return link ? { ...rest, worker: { id: link.workerId, name: workers.get(link.workerId)?.name ?? link.workerName } } : rest;
    });
  }

  /** The floor's workers changed: the cards' worker chips follow. */
  workersChanged() {
    const who = this.events
      .workers()
      .map((w) => `${w.id}:${w.name}`)
      .join(',');
    if (who === this.seen) return;
    this.seen = who;
    if (!this.board?.fetchedAt) return this.emitState();
    const items = this.withWorkers(this.board.items);
    if (JSON.stringify(items) === JSON.stringify(this.board.items)) return;
    this.board = { ...this.board, items };
    this.events.board(this.board);
    this.emitState();
  }

  /** The ticket the worker is linked to, if any: what linear_* tools act on when no issue is named. */
  linkOf(workerId: string): LinearLink | undefined {
    return [...this.links].reverse().find((l) => l.workerId === workerId && l.stage !== 'completed');
  }

  /** Description, comments and the rest, for the ticket window: only the floor's own team's tickets. */
  async detail(rawRef: string): Promise<LinearTicketDetail> {
    const api = this.office.client();
    if (!api || !this.setup) throw new LinearError('This floor has no Linear team set up', 400);
    const ref = linearIssueRef(rawRef);
    if (!ref) throw new LinearError('An issue looks like DOFF-12', 400);
    const d = await api.issue(ref);
    if (d.team.id !== this.setup.team.id) throw new LinearError(`${d.identifier} isn't one of ${this.setup.team.name}'s tickets`, 403);
    if (this.office.client() !== api) throw new LinearError('The office’s Linear connection changed while that was read. Open the ticket again.', 409);
    const link = this.links.find((l) => l.issueId === d.id && l.stage !== 'completed');
    const worker = link && this.events.workers().find((w) => w.id === link.workerId);
    return worker ? { ...d, worker: { id: worker.id, name: worker.name } } : d;
  }

  /** An image on `uploads.linear.app` for this floor's Linear ticket window. */
  image(rawUrl: string): Promise<ImageResult> {
    if (!this.on) return Promise.resolve({ status: 400, error: 'This floor has no Linear team set up' });
    return this.office.image(rawUrl);
  }

  /**
   * A worker takes a ticket: it's linked to the worker, moved to the team's In Progress and assigned to
   * the office's account when nobody has it. Resolves to the ticket as it is now, or why not.
   */
  async take(rawRef: string, worker: { id: string; name: string }, opts: { auto?: boolean } = {}): Promise<{ ticket?: LinearTicketDetail; error?: string }> {
    const api = this.office.client();
    if (!api) return { error: 'Linear is not connected' };
    const ref = linearIssueRef(rawRef);
    if (!ref) return { error: 'An issue looks like DOFF-12' };
    let ticket: LinearTicketDetail;
    try {
      ticket = await api.issue(ref);
      const team = await this.office.teamContext(ticket.team.id);
      const started = stateForStage(team.states, 'started');
      const input: Record<string, unknown> = {};
      // A ticket already further along (in review, or done and being redone) keeps its state.
      if (started && !['started', 'completed'].includes(ticket.state.type)) input.stateId = started.id;
      if (!ticket.assignee && this.office.viewerId) input.assigneeId = this.office.viewerId;
      if (Object.keys(input).length) ticket = await api.updateIssue(ticket.id, input);
    } catch (err) {
      return { error: (err as Error).message };
    }
    this.links = this.links.filter((l) => !(l.issueId === ticket.id && l.stage !== 'completed') && !(l.workerId === worker.id && l.stage === 'started' && !l.pr));
    this.links.push({
      issueId: ticket.id,
      identifier: ticket.identifier,
      title: ticket.title,
      url: ticket.url,
      teamId: ticket.team.id,
      workerId: worker.id,
      workerName: worker.name,
      ...(opts.auto ? { auto: true } : {}),
      stage: 'started',
      at: Date.now(),
    });
    delete this.skipped[ticket.id];
    this.persist();
    this.emitState();
    if (this.board && this.setup?.team.id === ticket.team.id) {
      const card: LinearTicket = { ...ticket, worker: { id: worker.id, name: worker.name } };
      const items = this.board.items.some((t) => t.id === ticket.id) ? this.board.items.map((t) => (t.id === ticket.id ? { ...t, ...pickCard(card) } : t)) : [pickCard(card), ...this.board.items];
      this.board = { ...this.board, items };
      this.events.board(this.board);
    }
    return { ticket: { ...ticket, worker: { id: worker.id, name: worker.name } } };
  }

  /**
   * The owner writes a ticket from the Linear tab: made in the floor's team (and project), in Todo by
   * default so autopilot can take it, or in Backlog to park it.
   */
  async create(input: { title: string; description?: string; priority?: number; state?: 'backlog' | 'unstarted' }): Promise<LinearTicketDetail> {
    const api = this.office.client();
    const setup = this.setup;
    if (!api || !setup) throw new LinearError('This floor has no Linear team set up', 400);
    const title = input.title.trim();
    if (!title) throw new LinearError('A ticket needs a title', 400);
    const team = await this.office.teamContext(setup.team.id);
    const state = findState(team.states, input.state ?? 'unstarted');
    const ticket = await api.createIssue({
      teamId: setup.team.id,
      title: title.slice(0, 250),
      ...(input.description?.trim() ? { description: input.description.trim() } : {}),
      ...(input.priority !== undefined ? { priority: input.priority } : {}),
      ...(setup.project ? { projectId: setup.project.id } : {}),
      ...(state ? { stateId: state.id } : {}),
    });
    this.changed(ticket);
    void this.pilot();
    return ticket;
  }

  /** A tool changed or made one of the floor's team's tickets: the board shows it at once. */
  changed(ticket: LinearTicketDetail) {
    if (!this.board?.fetchedAt || ticket.team.id !== this.setup?.team.id) return;
    const card = pickCard(ticket);
    const items = this.board.items.some((t) => t.id === ticket.id) ? this.board.items.map((t) => (t.id === ticket.id ? card : t)) : [card, ...this.board.items];
    this.board = { ...this.board, items: this.withWorkers(items) };
    this.events.board(this.board);
  }

  /**
   * Moves linked tickets along with their workers' pull requests: attached and to review when one opens,
   * to done (with a comment) when it merges. Links whose worker left with no pull request are forgotten,
   * so a ticket put back in Todo can be taken again. Called whenever workers or pull requests change.
   */
  async sync(pulls: GhPull[]) {
    if (!this.office.client() || this.syncing || !this.links.length) return;
    this.syncing = true;
    try {
      await syncFloorLinks(
        {
          office: this.office,
          events: this.events,
          getLinks: () => this.links,
          setLinks: (links) => {
            this.links = links;
          },
          persist: () => this.persist(),
          emitState: () => this.emitState(),
          refreshBoardWorkers: () => {
            if (this.board?.fetchedAt) {
              this.board = { ...this.board, items: this.withWorkers(this.board.items) };
              this.events.board(this.board);
            }
          },
          refresh: () => void this.refresh(),
        },
        pulls,
      );
    } finally {
      this.syncing = false;
    }
  }

  /** Hands the next waiting tickets to workers of their own, while autopilot has room. */
  async pilot() {
    if (!this.piloted || this.piloting || !this.board?.fetchedAt || this.board.error) return;
    this.piloting = true;
    try {
      await runAutopilot({
        office: this.office,
        prompts: this.prompts,
        events: this.events,
        isPiloted: () => this.piloted,
        getBoard: () => this.board,
        getAutopilot: () => this.autopilot,
        getLinks: () => this.links,
        getSkipped: () => this.skipped,
        hiring: this.hiring,
        autoBusy: (workers) => this.autoBusy(workers),
        persist: () => this.persist(),
      });
    } finally {
      this.piloting = false;
    }
  }

  private persist() {
    try {
      const data: SavedFloor = { setup: this.setup, autopilot: this.autopilot, links: this.links, skipped: this.skipped, ...(this.off ? { off: true } : {}) };
      writePrivate(this.file, data);
    } catch (err) {
      console.error(`droid-office: couldn't save the floor's Linear setup: ${(err as Error).message}`);
    }
  }

  private restore() {
    const restored = restoreFloorState(this.file);
    this.off = restored.off;
    this.setup = restored.setup;
    this.autopilot = restored.autopilot;
    this.links = restored.links;
    this.skipped = restored.skipped;
  }
}
