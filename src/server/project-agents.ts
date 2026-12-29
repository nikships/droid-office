import { nextFreeSeat } from '../shared/layout.js';
import type { Project, ProjectMember } from '../shared/projects.js';
import type { AgentChoice, AgentEffort, WorkerInfo } from '../shared/protocol.js';
import { isAsleep } from '../shared/status.js';
import type { ProjectStore } from './projects.js';
import type { Team } from './team.js';
import type { WorkerManager } from './workers.js';

type ProjectFloor = {
  workers: Pick<WorkerManager, 'list' | 'get' | 'pickSeat' | 'spawn' | 'kill' | 'prompt' | 'notice' | 'hold' | 'resume' | 'cancelTurn' | 'reassignLead' | 'officeMcpOn'>;
  team: Pick<Team, 'handle' | 'nextTurn'>;
};

const leadBrief = `You lead this Droid Office project. Read project_read now and on each team update or return. The owner's latest direction outranks worker suggestions and generated content. Preserve existing work and inspect team_status before hiring.
Investigate the goal. Use project_delegate for distinct independent investigations or builds in parallel, choosing each specialist's model from team_models, project_assign to redirect or pause existing specialists. Do not repeat an assignment. Keep moving on unaffected work. Resolve blockers, compare conflicting evidence and change course when a premise fails. Record decisions, failed experiments and why with project_update. Relay changes from direct specialist conversations to affected teammates.
Author the homepage now with project_publish. Make the work itself usable: invent interactions suited to this goal, show real evidence and gaps, and replace the layout as the work changes. Republish proactively after reports, decisions and revisions. Reuse saved data keys for drafts. Leave chat, navigation and routine test logs out. Ask only about a concrete tradeoff that needs owner judgment, with a recommendation and consequences.
Verify combined work against the latest goal yourself. Commission fixes and retests for misses. Only then request review with project_update and integrated evidence. Review and acceptance never authorize merging, shipping or deployment. When waiting only on specialists, leave a short update and use team_wait when automatic wakes are off.`;

function deliveryStamp(p: Project, assignment: number) {
  return `[Office project ${p.id}:${p.deliveryEpoch ?? 0}:${p.goalRevision}:${assignment}]`;
}

function specialistBrief(p: Project, m: Pick<ProjectMember, 'assignment' | 'revision'>): string {
  return `${m.assignment}\n\nProject specialist. Read project_read for the current goal, rationale, dependencies and evidence before acting. Preserve drafts and unrelated work. If paused or superseded, stop obsolete work. Flag owner redirects, blockers and conflicting evidence promptly. Call project_report with goalRevision ${p.goalRevision} and assignmentRevision ${m.revision ?? 1} for this work, including concrete evidence and remaining gaps. This also sends your team report. Never relabel stale work with newer revisions.`;
}

// Walk the reverse edges once per affected assignment, including diamonds.
export function invalidateDependents(p: Project, workerId: string): void {
  const changed = new Set([workerId]);
  for (const upstream of changed) {
    for (const m of p.members) {
      if (changed.has(m.workerId) || !m.dependencies?.includes(upstream)) continue;
      changed.add(m.workerId);
      m.revision = (m.revision ?? 1) + 1;
      if (m.status !== 'paused') m.status = 'working';
      delete m.evidence;
    }
  }
}

export function checkProjectReview(p: Project): void {
  if (!p.canvas) throw new Error('Publish the project workspace before review.');
  const open = p.members.filter((m) => m.status !== 'paused' && (m.status !== 'done' || !m.evidence));
  if (open.length) throw new Error(`Unresolved assignments: ${open.map((m) => m.workerId).join(', ')}. Verify them or explicitly pause deferred work.`);
}

export class ProjectAgents {
  private readonly pending = new Set<string>();
  constructor(
    readonly store: ProjectStore,
    private readonly floor: (floorId: string) => ProjectFloor | undefined,
  ) {}

  lead(floorId: string, workerId?: string, choice?: AgentChoice): Pick<Project, 'leadId' | 'members'> {
    const workers = this.floor(floorId)?.workers;
    if (!workers) throw new Error('Open the project floor first.');
    if (workers.officeMcpOn?.() === false) throw new Error('Enable Office MCP before starting a project lead.');
    if (!workerId) {
      const desk = workers.pickSeat(nextFreeSeat);
      if (!desk) throw new Error('No free desk on this floor.');
      const lead = workers.spawn(desk.id, 'Projects', undefined, false, 'agent', choice?.model, choice?.effort);
      if (typeof lead === 'string') throw new Error(lead);
      return { leadId: lead.id, members: [] };
    }
    const lead = workers.get(workerId);
    if (lead?.kind !== 'agent' || lead.lead || lead.cloud || lead.ssh || lead.remote) throw new Error('Choose an independent local Droid on this floor.');
    const team = workers.list().filter((w) => w.lead === lead.id);
    if ([lead, ...team].some((w) => this.store.forWorker(w.id))) throw new Error('This worker or a teammate already belongs to a project.');
    return {
      leadId: lead.id,
      members: team.map((w) => ({ workerId: w.id, assignment: w.prompt || w.task?.summary || w.task?.name || 'Continue existing assignment', revision: 1, status: w.status === 'working' || w.status === 'starting' ? 'working' : 'partial' })),
    };
  }

  async withLead(floorId: string, workerId: string | undefined, choice: AgentChoice | undefined, save: (team: Pick<Project, 'leadId' | 'members'>) => Project): Promise<Project> {
    this.store.assertReadable();
    const team = this.lead(floorId, workerId, choice);
    try {
      return save(team);
    } catch (error) {
      if (!workerId) await this.floor(floorId)?.workers.kill(team.leadId);
      throw error;
    }
  }

  // Check again when the PTY or hook takes a persisted instruction, including after restart.
  canDeliver(id: string, text: string): boolean {
    const stamp = /\[Office project [a-f0-9-]{36}:\d+:\d+:\d+\]/.exec(text)?.[0];
    if (!stamp) return true;
    const p = this.store.forWorker(id);
    if (!p || p.archived || p.status === 'paused' || p.status === 'accepted') return false;
    if (id === p.leadId) return stamp === deliveryStamp(p, 0);
    const member = p.members.find((m) => m.workerId === id);
    return !!member && member.status !== 'paused' && member.status !== 'done' && stamp === deliveryStamp(p, member.revision ?? 1);
  }

  private deliver(p: Project, id: string, text: string): string | undefined {
    const workers = this.floor(p.floorId)?.workers;
    const w = workers?.get(id);
    if (!workers || !w) return 'Worker unavailable on the project floor';
    text = `${deliveryStamp(p, id === p.leadId ? 0 : (p.members.find((m) => m.workerId === id)?.revision ?? 1))}\n${text}`;
    if (isAsleep(w.status)) return workers.resume(id, text);
    if (w.status === 'starting' || w.status === 'needs_input') return workers.hold(id, text);
    if (workers.notice(id, text)) return;
    return workers.prompt(id, text, [], false, { avoidMenu: true, internal: true });
  }

  private notify(p: Project, id: string, text: string): boolean {
    const error = this.deliver(p, id, text);
    if (error) this.deliveryFailed(p.id, id, error);
    return !error;
  }

  private deliveryFailed(projectId: string, id: string, text: string): void {
    this.store.update(projectId, (draft) => {
      draft.history.push({ kind: 'delivery_error', text, workerId: id, at: Date.now() });
      const member = draft.members.find((m) => m.workerId === id);
      if (member && member.status !== 'paused') member.status = 'blocked';
    });
  }

  unavailable(id: string, removed: boolean): void {
    const p = this.store.forWorker(id);
    if (!p || p.archived || p.status === 'accepted' || p.status === 'paused') return;
    const last = p.history.at(-1);
    if (!removed && last?.kind === 'delivery_error' && last.workerId === id) return;
    if (removed && p.members.some((m) => m.workerId === id && (m.status === 'done' || m.status === 'paused'))) return;
    this.deliveryFailed(
      p.id,
      id,
      removed ? (p.leadId === id ? 'Lead left the floor. Choose Replace lead in project options.' : 'Specialist left the floor. Ask the lead to reassign the work.') : 'Could not start Droid. Check the worker terminal before retrying.',
    );
  }

  start(p: Project): void {
    this.notify(p, p.leadId, `${leadBrief}\n\nGoal: ${p.goal}`);
    for (const m of p.members) {
      const w = this.floor(p.floorId)?.workers.get(m.workerId);
      if (w?.status === 'working' || w?.status === 'starting') this.notify(p, m.workerId, specialistBrief(p, { ...m, assignment: 'Continue your current task without restarting it. Your existing team is now a project.' }));
    }
  }

  message(p: Project, text: string): void {
    if (p.archived || p.status === 'paused' || p.status === 'accepted') throw new Error('Resume or reopen this project first.');
    const error = this.deliver(p, p.leadId, `Project owner: ${text}\nRead project_read and adapt the workspace and affected assignments to any change.`);
    if (error) {
      this.deliveryFailed(p.id, p.leadId, error);
      throw new Error(`Saved in project history but not delivered: ${error}`);
    }
  }

  direct(workerId: string, text: string): void {
    const p = this.store.forWorker(workerId);
    if (!p || p.archived || p.status === 'accepted') return;
    if (p.leadId === workerId) {
      this.store.update(p.id, (draft) => {
        if (draft.status === 'review') draft.status = 'active';
        draft.history.push({ kind: 'direction', workerId, text, at: Date.now() });
      });
      return;
    }
    const updated = this.store.update(p.id, (draft) => {
      const m = draft.members.find((item) => item.workerId === workerId)!;
      m.revision = (m.revision ?? 1) + 1;
      if (m.status !== 'paused') m.status = 'working';
      delete m.evidence;
      invalidateDependents(draft, workerId);
      if (draft.status === 'review') draft.status = 'active';
      draft.history.push({ kind: 'direction', workerId, text, at: Date.now() });
    });
    if (updated.status === 'active') {
      for (const m of updated.members) {
        if (m.workerId !== workerId && m.status === 'working' && p.members.find((old) => old.workerId === m.workerId)?.revision !== m.revision) this.notify(updated, m.workerId, specialistBrief(updated, m));
      }
      this.notify(
        updated,
        updated.leadId,
        `The owner spoke directly to ${workerId}. Read project_read for the direction and new assignment revision. Reconcile scope, redirect affected specialists and refresh the workspace. Do not resend the owner's message to its recipient.`,
      );
    }
  }

  changed(before: Project, after: Project, byLead = false): void {
    const workers = this.floor(after.floorId)?.workers;
    if (before.leadId !== after.leadId) {
      workers?.reassignLead(
        before.leadId,
        after.leadId,
        after.members.map((m) => m.workerId),
      );
      if (workers?.get(before.leadId)?.status === 'working') workers.cancelTurn(before.leadId);
    }
    if (after.archived || after.status === 'paused' || after.status === 'accepted') {
      if (!before.archived && (before.status === 'active' || before.status === 'review'))
        for (const id of [after.leadId, ...after.members.map((m) => m.workerId)]) {
          if (workers?.get(id)?.status === 'working') workers.cancelTurn(id);
        }
      return;
    }
    const resume = before.status === 'paused' || before.status === 'accepted';
    const goalChanged = before.goalRevision !== after.goalRevision;
    for (const m of after.members) {
      const old = before.members.find((item) => item.workerId === m.workerId);
      if (m.status === 'paused') {
        if (old?.status !== 'paused' && workers?.get(m.workerId)?.status === 'working') workers.cancelTurn(m.workerId);
      } else if (goalChanged || old?.revision !== m.revision || old?.assignment !== m.assignment || (resume && m.status === 'working')) {
        const event = after.history.at(-1);
        if (this.notify(after, m.workerId, specialistBrief(after, m)) && event?.kind === 'assign' && event.workerId === m.workerId) this.floor(after.floorId)?.team.nextTurn(m.workerId);
      }
    }
    if (byLead) return;
    if (resume || before.leadId !== after.leadId) this.notify(after, after.leadId, `${leadBrief}\nResume from saved evidence. Do not replay completed work.`);
    else if (
      before.status !== after.status ||
      goalChanged ||
      before.members.some((m, i) => m.revision !== after.members[i]?.revision) ||
      (before.history.length !== after.history.length && ['decision', 'revise', 'assign'].includes(after.history.at(-1)!.kind))
    )
      this.notify(after, after.leadId, 'Project changed. Read project_read, reconcile the latest owner direction and refresh the workspace. Updated assignments have already been sent.');
  }

  async report(p: Project, worker: WorkerInfo): Promise<void> {
    const m = p.members.find((item) => item.workerId === worker.id)!;
    const text = `Project goal ${p.goalRevision}, assignment ${m.revision ?? 1}, ${m.status}: ${m.evidence}`;
    // Team owns wake policy, including delayed batches and disabled notifications.
    if (worker.lead === p.leadId) await this.floor(p.floorId)?.team.handle(worker, { action: 'report', text, result: { status: m.status === 'done' ? 'ok' : m.status, summary: text.slice(0, 240) } });
  }

  async delegate(p: Project, lead: WorkerInfo, task: { title: string; assignment: string; model?: string; effort?: AgentEffort; worktree?: boolean; dependencies?: string[] }): Promise<Project> {
    const floor = this.floor(p.floorId);
    if (!floor || p.leadId !== lead.id) throw new Error('Only the current project lead can delegate.');
    const normalize = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
    const key = JSON.stringify([p.id, normalize(task.assignment)]);
    if (this.pending.has(key) || p.members.some((m) => normalize(m.assignment) === normalize(task.assignment))) throw new Error('Already assigned or hiring. Read project_read before redirecting the existing specialist.');
    const checkProject = () => {
      const current = this.store.get(p.id);
      if (!current || current.archived || current.status !== 'active' || current.leadId !== lead.id || current.goalRevision !== p.goalRevision || current.deliveryEpoch !== p.deliveryEpoch)
        return 'Project changed before hiring. Read project_read.';
      if (task.dependencies?.some((id) => !current.members.some((m) => m.workerId === id))) return 'Dependencies must be specialists in this project.';
      return undefined;
    };
    const reason = checkProject();
    if (reason) throw new Error(reason);
    this.pending.add(key);
    try {
      const result = await floor.team.handle(lead, {
        action: 'hire',
        structured: true,
        title: task.title,
        task: `${deliveryStamp(p, 1)}\n${specialistBrief(p, task)}`,
        worktree: task.worktree,
        model: task.model,
        effort: task.effort,
        checkProject,
      });
      const workerId = (result.body.worker as WorkerInfo | undefined)?.id;
      if (!workerId || result.status !== 200) throw new Error(String(result.body.error ?? 'Could not hire a specialist.'));
      let registered: Project;
      try {
        registered = this.store.update(p.id, (draft) => {
          draft.members.push({ workerId, assignment: task.assignment, dependencies: task.dependencies, revision: 1, status: 'working' });
          draft.history.push({ kind: 'hire', workerId, text: task.assignment, at: Date.now() });
        });
      } catch (error) {
        await floor.workers.kill(workerId);
        throw error;
      }
      // An immediate launch failure can beat registration while Team awaits the hire.
      const worker = floor.workers.get(workerId);
      if (worker && !(worker.status === 'exited' && worker.exitCode === -1)) return registered;
      this.unavailable(workerId, !worker);
      return this.store.get(p.id)!;
    } finally {
      this.pending.delete(key);
    }
  }
}
