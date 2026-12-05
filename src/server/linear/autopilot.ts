import { autopilotPicks, linearPromptVars, stateForStage, type LinearAutopilot, type LinearBoardState } from '../../shared/linear.js';
import type { GhPull, WorkerInfo } from '../../shared/protocol.js';
import { officePrompt, type PromptSource } from '../prompts.js';
import { LinearError, type LinearApi } from './api.js';
import type { FloorLinearEvents, LinearLink } from './mapping.js';
import type { LinearOffice } from './office.js';

/** A ticket autopilot couldn't hand out isn't tried again for this long. */
const RETRY_MS = 10 * 60_000;
/** Links whose work landed are forgotten after this long. */
const LANDED_KEEP_MS = 7 * 24 * 60 * 60_000;

export interface LinkSyncHost {
  office: LinearOffice;
  events: FloorLinearEvents;
  getLinks(): LinearLink[];
  setLinks(links: LinearLink[]): void;
  persist(): void;
  emitState(): void;
  refreshBoardWorkers(): void;
  refresh(): void;
}

export interface AutopilotHost {
  office: LinearOffice;
  prompts: PromptSource | undefined;
  events: FloorLinearEvents;
  isPiloted(): boolean;
  getBoard(): LinearBoardState | null;
  getAutopilot(): LinearAutopilot;
  getLinks(): LinearLink[];
  getSkipped(): Record<string, number>;
  hiring: Set<string>;
  autoBusy(workers: Set<string>): number;
  persist(): void;
}

/**
 * Moves linked tickets along with their workers' pull requests: attached and to review when one opens,
 * to done (with a comment) when it merges. Links whose worker left with no pull request are forgotten,
 * so a ticket put back in Todo can be taken again.
 */
export async function syncFloorLinks(host: LinkSyncHost, pulls: GhPull[]): Promise<void> {
  const api = host.office.client();
  const initialLinks = host.getLinks();
  if (!api || !initialLinks.length) return;
  const workers = new Map(host.events.workers().map((w) => [w.id, w]));
  let dirty = false;
  for (const link of [...initialLinks]) {
    const worker = workers.get(link.workerId);
    if (!link.pr && worker?.pr) {
      link.pr = { ...worker.pr };
      dirty = true;
    }
    const pull = link.pr ? pulls.find((p) => p.number === link.pr!.number) : undefined;
    if (link.stage === 'started' && link.pr && pull?.state !== 'MERGED') {
      await advanceLinkStage(host, api, link, 'review', worker);
      dirty = true;
    }
    if (link.stage !== 'completed' && pull?.state === 'MERGED') {
      await advanceLinkStage(host, api, link, 'completed', worker);
      dirty = true;
    }
    const gone = !worker && !link.pr && link.stage === 'started';
    const old = link.stage === 'completed' && Date.now() - link.at > LANDED_KEEP_MS;
    if (gone || old) {
      host.setLinks(host.getLinks().filter((l) => l !== link));
      dirty = true;
    }
  }
  if (dirty) {
    host.persist();
    host.emitState();
    host.refreshBoardWorkers();
  }
}

async function advanceLinkStage(host: LinkSyncHost, api: LinearApi, link: LinearLink, stage: 'review' | 'completed', worker?: WorkerInfo) {
  const pr = link.pr;
  try {
    const team = await host.office.teamContext(link.teamId);
    const state = stateForStage(team.states, stage);
    if (stage === 'review' && pr) await api.attach(link.issueId, pr.url, `${host.events.pullName(pr.number)} by ${worker?.name ?? link.workerName}`);
    if (state) await api.updateIssue(link.issueId, { stateId: state.id });
    if (stage === 'completed' && pr) await api.comment(link.issueId, `Merged in [${host.events.pullName(pr.number)}](${pr.url}). Done by ${link.workerName} in Droid Office.`);
    link.stage = stage;
    link.at = Date.now();
    if (stage === 'completed') host.events.toast(`✅ ${link.identifier} is done: ${host.events.pullName(pr?.number ?? 0)} merged`);
    host.refresh();
  } catch (err) {
    // It tries again on the next change; a ticket that's gone stops trying.
    if (err instanceof LinearError && err.status === 404) link.stage = stage;
    else console.error(`droid-office: couldn't move ${link.identifier} in Linear: ${(err as Error).message}`);
  }
}

/** Hands the next waiting tickets to workers of their own, while autopilot has room. */
export async function runAutopilot(host: AutopilotHost): Promise<void> {
  const board = host.getBoard();
  if (!host.isPiloted() || !board?.fetchedAt || board.error) return;
  const workers = new Set(host.events.workers().map((w) => w.id));
  const busy = host.autoBusy(workers);
  const linked = new Set([
    ...host
      .getLinks()
      .filter((l) => l.stage !== 'completed' && (workers.has(l.workerId) || l.pr))
      .map((l) => l.issueId),
    ...host.hiring,
  ]);
  const now = Date.now();
  const skipped = host.getSkipped();
  for (const [id, at] of Object.entries(skipped)) if (now - at > RETRY_MS) delete skipped[id];
  for (const id of Object.keys(skipped)) linked.add(id);
  const autopilot = host.getAutopilot();
  const picks = autopilotPicks(board.items, autopilot, linked, autopilot.max - busy, host.office.viewerName);
  for (const t of picks) {
    if (!host.isPiloted()) break;
    host.hiring.add(t.id);
    let result: { workerId?: string; error?: string };
    try {
      const detail = await host.office.client()!.issue(t.id);
      const team = await host.office.teamContext(detail.team.id);
      const prompt = officePrompt(host.prompts, 'linear.work', linearPromptVars(detail, stateForStage(team.states, 'started')?.name));
      result = await host.events.hire(prompt, detail.identifier, host.getAutopilot().model);
    } catch (err) {
      result = { error: (err as Error).message };
    } finally {
      host.hiring.delete(t.id);
    }
    if (result.error) {
      skipped[t.id] = Date.now();
      host.persist();
      host.events.toast(`🛰️ Linear autopilot couldn't start ${t.identifier}: ${result.error}`, 'warn');
      // A full floor stays full for the rest of this look.
      if (/desk|bean bag|capacity|limit/i.test(result.error)) break;
    }
  }
}
