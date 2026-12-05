import type { LinearAutopilot, LinearBoardState, LinearComment, LinearConnection, LinearFloorSetup, LinearFloorState, LinearStage, LinearState, LinearStateType, LinearTicket, LinearTicketDetail } from '../../shared/linear.js';
import type { WorkerInfo } from '../../shared/protocol.js';

/** Who autopilot hires as, in toasts and on the worker's card. */
export const AUTOPILOT_NAME = 'Linear autopilot';

export interface RawIssue {
  id: string;
  identifier: string;
  title: string;
  url: string;
  priority?: number;
  priorityLabel?: string;
  estimate?: number | null;
  sortOrder?: number;
  createdAt?: string;
  updatedAt?: string;
  state?: { id: string; name: string; type: string; color: string };
  assignee?: { id: string; name: string } | null;
  labels?: { nodes?: { name: string; color: string }[] };
  project?: { name: string } | null;
}

export interface RawDetail extends RawIssue {
  description?: string | null;
  branchName?: string;
  creator?: { name: string } | null;
  team?: { id: string; key: string; name: string };
  parent?: { identifier: string; title: string } | null;
  children?: { nodes?: { identifier: string; title: string; state?: { name: string } }[] };
  attachments?: { nodes?: { title: string; url: string }[] };
  comments?: { nodes?: { id: string; body: string; createdAt: string; user?: { name: string } | null; botActor?: { name: string } | null }[] };
}

/** One team's workflow and vocabulary: what names in a tool call resolve against. */
export interface TeamContext {
  id: string;
  key: string;
  name: string;
  states: LinearState[];
  labels: { id: string; name: string; color: string }[];
  members: { id: string; name: string; displayName: string; email: string }[];
  projects: { id: string; name: string; state: string }[];
  cycle?: { id: string; number: number; name?: string };
}

export interface SavedConnection extends LinearConnection {
  key: string;
  /** The key's own user, whom the office assigns tickets to when a worker takes one. */
  viewerId: string;
}

/** A ticket a worker on this floor took on, kept past the worker so its pull request can still move it. */
export interface LinearLink {
  issueId: string;
  identifier: string;
  title: string;
  url: string;
  teamId: string;
  workerId: string;
  workerName: string;
  /** Handed out by autopilot, so it counts against autopilot's limit. */
  auto?: boolean;
  /** Where the office has moved it: started, review once its PR opened, completed once that merged. */
  stage: LinearStage;
  pr?: { number: number; url: string };
  at: number;
}

export interface SavedFloor {
  setup?: LinearFloorSetup;
  autopilot?: LinearAutopilot;
  links?: LinearLink[];
  /** Tickets autopilot couldn't hand out, and when it tried. */
  skipped?: Record<string, number>;
  /** The owner took Linear off the floor, so no team is matched to it again. */
  off?: boolean;
}

export interface FloorLinearEvents {
  state(state: LinearFloorState): void;
  board(state: LinearBoardState | null): void;
  toast(text: string, level?: 'info' | 'warn'): void;
  /**
   * Hires a worker for a ticket at the floor's first free desk, with `prompt` and the ticket linked (as
   * the Linear tab's Hand to a worker does). Resolves to the worker's id, or why not.
   */
  hire(prompt: string, identifier: string, model?: string): Promise<{ workerId?: string; error?: string }>;
  /** The floor's workers now. */
  workers(): WorkerInfo[];
  /** How this floor names a pull request: PR #12, or MR !12 on GitLab. */
  pullName(n: number): string;
}

export const stateType = (t: unknown): LinearStateType => (['triage', 'backlog', 'unstarted', 'started', 'completed', 'canceled', 'duplicate'].includes(String(t)) ? (t as LinearStateType) : 'backlog');

/** A card for the Linear tab, from an issue as the API returns it. */
export function ticketOf(raw: RawIssue): LinearTicket {
  return {
    id: raw.id,
    identifier: raw.identifier,
    title: String(raw.title ?? ''),
    url: raw.url,
    priority: Number(raw.priority ?? 0) || 0,
    priorityLabel: String(raw.priorityLabel ?? ''),
    state: { id: raw.state?.id ?? '', name: raw.state?.name ?? '', type: stateType(raw.state?.type), color: raw.state?.color ?? '#888888' },
    ...(raw.assignee?.name ? { assignee: raw.assignee.name } : {}),
    labels: (raw.labels?.nodes ?? []).map((l) => ({ name: l.name, color: l.color })),
    ...(raw.project?.name ? { project: raw.project.name } : {}),
    ...(typeof raw.estimate === 'number' ? { estimate: raw.estimate } : {}),
    createdAt: raw.createdAt ?? '',
    updatedAt: raw.updatedAt ?? '',
    sortOrder: Number(raw.sortOrder ?? 0) || 0,
  };
}

export function detailOf(raw: RawDetail): LinearTicketDetail {
  const comments: LinearComment[] = (raw.comments?.nodes ?? [])
    .map((c) => ({ id: c.id, author: c.user?.name ?? c.botActor?.name ?? 'someone', body: c.body ?? '', createdAt: c.createdAt }))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return {
    ...ticketOf(raw),
    description: raw.description ?? '',
    ...(raw.creator?.name ? { creator: raw.creator.name } : {}),
    branchName: raw.branchName ?? '',
    team: raw.team ?? { id: '', key: '', name: '' },
    ...(raw.parent ? { parent: { identifier: raw.parent.identifier, title: raw.parent.title } } : {}),
    children: (raw.children?.nodes ?? []).map((c) => ({ identifier: c.identifier, title: c.title, state: c.state?.name ?? '' })),
    attachments: (raw.attachments?.nodes ?? []).map((a) => ({ title: a.title, url: a.url })),
    comments,
  };
}

/** A card's own fields, from a ticket or its detail. */
export function pickCard(t: LinearTicket): LinearTicket {
  const { id, identifier, title, url, priority, priorityLabel, state, assignee, labels, project, estimate, createdAt, updatedAt, sortOrder, worker } = t;
  return {
    id,
    identifier,
    title,
    url,
    priority,
    priorityLabel,
    state,
    ...(assignee ? { assignee } : {}),
    labels,
    ...(project ? { project } : {}),
    ...(estimate !== undefined ? { estimate } : {}),
    createdAt,
    updatedAt,
    sortOrder,
    ...(worker ? { worker } : {}),
  };
}
