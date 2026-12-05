import { cloudScreen } from '../../../shared/cloud-screen.js';
import { CLOCK_SKEW_MS, answeredByAssistant, cloudStatus, latestReply, latestTool, type CloudTurn } from '../../../shared/factory-cloud.js';
import { anyComputer } from '../../../shared/factory-computers.js';
import { NEW_SESSION_GRACE_MS, mergeMessages, messageOf, type FactoryMessage } from '../../../shared/factory-sessions.js';
import { isAgentEffort, type WorkerInfo, type WorkerStatus } from '../../../shared/protocol.js';
import { FactoryError, type FactoryApi } from '../api.js';
import type { CloudLiveSessions } from './live-sessions.js';
import { TAIL, clip, reportModel } from './session-data.js';
import type { CloudFloor, CloudOptions, Session } from './types.js';

/** How long after a turn ends the office looks for its reply, when the reply wasn't listed yet. */
const REPLY_WAIT_MS = 90_000;

export async function pollSession(opts: CloudOptions, live: CloudLiveSessions, api: FactoryApi, floor: CloudFloor, info: WorkerInfo, now: number): Promise<void> {
  const id = info.id;
  const revision = live.revision(info.sessionId!);
  const sid = encodeURIComponent(info.sessionId!);
  const computers = opts.computers();
  const computer = computers && anyComputer(computers, info.cloud?.computerId);
  // The computers list has been read and it isn't on it: the computer was deleted.
  if (computers?.fetchedAt && !computers.error && !computer) return broken(opts, floor, id, `its computer ${info.cloud?.computerName ?? ''} is no longer on Factory`.replace('  ', ' '), now);
  if (computer?.status === 'error') return broken(opts, floor, id, `its computer ${computer.name} has a problem on Factory`, now);
  let s: Session;
  try {
    s = await api.get<Session>(`/sessions/${sid}`);
  } catch (err) {
    // Factory 404s a session for a little while right after it was made: only one the office has
    // read before (or has waited out) counts as gone.
    if (err instanceof FactoryError && err.status === 404 && (floor.cloud.seen(id) || now - info.createdAt > NEW_SESSION_GRACE_MS)) return broken(opts, floor, id, 'its session is gone from Factory', now);
    throw err;
  }
  const turn: CloudTurn = floor.cloud.turn(id) ?? {};
  if (live.live(info.sessionId!, turn) || live.revision(info.sessionId!) !== revision) {
    // A slow REST response cannot rewind live state, including one received during this request.
    floor.cloud.polled(id, { count: Number(s?.messageCount) || 0, updatedAt: Number(s?.updatedAt) || 0 }, turn, now);
    return;
  }
  let mapped = cloudStatus({ status: String(s?.status ?? ''), messageCount: Number(s?.messageCount) || 0 }, turn, now);
  const count = Number(s?.messageCount) || 0;
  const updatedAt = Number(s?.updatedAt) || 0;
  const seen = floor.cloud.seen(id);
  const moved = !seen || seen.count !== count || seen.updatedAt !== updatedAt;
  let messages: unknown[] | undefined;
  // The tail is read when the session moved, when a fresh `done` needs its reply, while a turn
  // the office sent is open and idle (its answer may have landed between two reads of a fast turn),
  // and while a turn that ended looks for its reply.
  const watching = mapped.status === 'working' && turn.sentAt !== undefined && s?.status === 'idle';
  const awaiting = mapped.status === undefined && turn.replyBy !== undefined && now < turn.replyBy;
  if (count > 0 && (moved || watching || awaiting || (mapped.status === 'done' && info.status !== 'done'))) {
    try {
      const r = await api.get<{ messages?: unknown[] }>(`/sessions/${sid}/messages`, { limit: TAIL });
      messages = Array.isArray(r?.messages) ? r.messages : undefined;
    } catch {
      // The status is enough to go on: what it's doing shows at the next read.
    }
  }
  if (live.live(info.sessionId!, floor.cloud.turn(id)) || live.revision(info.sessionId!) !== revision) {
    if (messages) {
      live.threads.absorb(info.sessionId!, messages);
      opts.onThreadChange?.(id);
    }
    floor.cloud.polled(id, { count, updatedAt }, floor.cloud.turn(id) ?? {}, now);
    return;
  }
  // Factory lists a message many seconds after it was made, so the newest one listed can still be
  // the last turn's reply: only one made after the message went answers this turn.
  const after = turn.sentAt !== undefined ? turn.sentAt - CLOCK_SKEW_MS : turn.replyAfter;
  const replied = !!messages && answeredByAssistant(messages, after);
  if (watching && replied) mapped = { status: 'done', turn: {} };
  const next: WorkerStatus | undefined = mapped.status ?? (info.status === 'exited' || info.status === 'offline' ? 'idle' : undefined);
  // A turn that ended before its reply was listed reads the tail at every poll for a while, to put
  // the reply at the desk.
  if (next === 'done' && !replied) mapped = { ...mapped, turn: { replyBy: now + REPLY_WAIT_MS, ...(after !== undefined ? { replyAfter: after } : {}) } };
  else if (awaiting && replied) mapped = { ...mapped, turn: {} };
  reportModel(opts, floor, info, s?.sessionSettings?.model);
  floor.cloud.update(id, (i) => {
    if (i.cloud?.error) {
      i.cloud = { ...i.cloud, error: undefined };
      if (i.activity?.startsWith('☁ ')) i.activity = i.task?.summary ?? 'Waiting for a prompt';
    }
    if (computer && i.cloud && computer.name !== i.cloud.computerName) i.cloud = { ...i.cloud, computerName: computer.name };
    const effort = s?.sessionSettings?.reasoningEffort;
    if (isAgentEffort(effort)) i.activeEffort = effort;
    if (typeof s?.title === 'string' && s.title.trim()) i.title = clip(s.title, 120);
    if (!messages) return;
    if (next === 'working' || (next === undefined && i.status === 'working')) {
      const tool = latestTool(messages);
      if (tool) {
        i.activity = tool.activity;
        i.action = tool.action;
      }
    } else if ((next === 'done' || awaiting) && replied) {
      const reply = latestReply(messages);
      if (reply) {
        i.activity = clip(reply, 80);
        if (i.task) i.task = { ...i.task, summary: clip(reply, 140) };
      }
    }
  });
  if (messages) {
    live.threads.absorb(info.sessionId!, messages);
    const parsed = messages.map(messageOf).filter((m): m is FactoryMessage => !!m);
    const frame = cloudScreen(mergeMessages([], parsed));
    if (frame) floor.cloud.setScreen(id, frame);
  }
  floor.cloud.polled(id, { count, updatedAt }, mapped.turn, now);
  // Factory's REST status says only "running" while an AskUser waits: the AskUser the stream holds stands.
  if (next && !live.waiting(info.sessionId!)) floor.cloud.setStatus(id, next);
  if (messages || next) opts.onThreadChange?.(id);
}

/** It can't work: its session or computer is gone. It stays at its desk, saying why, until it's sent home. */
function broken(opts: CloudOptions, floor: CloudFloor, id: string, why: string, now: number) {
  floor.cloud.update(id, (i) => {
    if (i.cloud) i.cloud = { ...i.cloud, error: why };
    i.activity = `☁ ${why[0].toUpperCase()}${why.slice(1)}`;
  });
  floor.cloud.polled(id, undefined, {}, now);
  floor.cloud.setStatus(id, 'exited');
  opts.onThreadChange?.(id);
}
