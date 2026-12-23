import { Engine, execute } from './rust-engine.js';
import { questionDeepLink, workerDeepLink } from '../shared/deep-links.js';
import { DESK_BY_ID } from '../shared/layout.js';
import type { WorkerInfo } from '../shared/protocol.js';
import { withImageOrigin, type OfficeImageRef } from './office-images.js';
import type { OpenQuestion } from './office-mcp/team-events.js';
import type { TeamEvent, TeamMember, WorkerResult } from './team.js';
export type GrokBotCredentials = { webhookUrl: string; webhookToken: string };
export type GrokWebhookItemKind = 'report' | 'progress' | 'question' | 'blocker' | 'pr' | 'needs_input' | 'stopped' | 'done' | 'left' | 'sent_home' | 'update' | 'message' | 'test';
export type GrokWebhookFloor = { id: string; name: string; cwd: string };
export type GrokWebhookWorker = {
  id: string;
  name: string;
  status: string;
  state?: string;
  watched?: true;
  settled?: boolean;
  desk?: string;
  task?: string;
  cwd?: string;
  branch?: string;
  worktree?: string;
  prUrl?: string;
  deepLink?: string;
};
export type GrokWebhookTerminalAsk = {
  kind: 'terminal' | 'permission';
  question: string;
  options?: Array<{ id: string; label: string; description?: string; selected?: boolean }>;
  multiSelect?: boolean;
  takesText?: boolean;
  answerable: boolean;
  why?: string;
};
export type GrokWebhookItem = {
  id: string;
  ackId?: string;
  kind: GrokWebhookItemKind;
  at: string;
  floor?: GrokWebhookFloor;
  worker?: GrokWebhookWorker;
  deepLink?: string;
  text?: string;
  options?: string[];
  questionId?: string;
  terminalAsk?: GrokWebhookTerminalAsk;
  pushedSha?: string;
  prUrl?: string;
  result?: WorkerResult;
  images?: OfficeImageRef[];
  reportId?: string;
  reportPhase?: 'progress' | 'final' | 'question' | 'blocked';
  taskComplete?: boolean;
  actionHint: string;
};
export type GrokWebhookPayload = {
  source: 'droid-office';
  version: 1;
  deliveryId?: string;
  ackIds?: string[];
  event: GrokWebhookItemKind;
  test?: true;
  summary: string;
  sentAt: string;
  lead: { id: string; name: string };
  items: GrokWebhookItem[];
};
export type GrokWebhookResult = { ok: boolean; status?: number; error?: string };
const grok = new Engine('grok');
export const redactWebhookSecret = (text: string, secret?: string) => grok.call<string>('redact', { text, webhookToken: secret });
function references(member?: TeamMember, w?: WorkerInfo) {
  // Keep unrelated worker credentials, prompts, and session state out of the bridge.
  const worker = w ? { id: w.id, name: w.name, status: w.status, task: { name: w.task?.name }, worktree: { branch: w.worktree?.branch }, pr: { url: w.pr?.url } } : undefined;
  const desk = w ? (DESK_BY_ID.get(w.deskId)?.label ?? w.deskId) : undefined;
  return { member, worker, desk };
}
export function webhookWorkerFromMember(m: TeamMember | undefined, w?: WorkerInfo, fallback?: { id: string; name: string }): GrokWebhookWorker | undefined {
  return grok.call<GrokWebhookWorker | null>('worker', { ...references(m, w), fallback }) ?? undefined;
}
export function buildTeamWebhookItem(args: { event: TeamEvent; floor: GrokWebhookFloor; member?: TeamMember; worker?: WorkerInfo; openQuestion?: OpenQuestion; imageOrigin?: string; deepLinkBase?: string }): GrokWebhookItem {
  const { event, floor, member, worker, openQuestion, imageOrigin, deepLinkBase } = args;
  const item = grok.call<GrokWebhookItem>('item', {
    event,
    floor,
    openQuestion,
    ...references(member, worker),
    fallback: { id: event.worker, name: event.name },
    at: new Date(event.at).toISOString(),
    images: withImageOrigin(event.images, imageOrigin),
  });
  if (deepLinkBase) {
    const link = workerDeepLink(event.worker, floor.id, deepLinkBase);
    if (item.worker) item.worker.deepLink = link;
    item.deepLink = item.kind === 'question' || item.kind === 'needs_input' ? questionDeepLink(event.worker, floor.id, item.questionId, deepLinkBase) : link;
  }
  return item;
}
export function buildGrokWebhookPayload(lead: { id: string; name: string }, items: GrokWebhookItem[], now = Date.now(), deliveryId?: string): GrokWebhookPayload {
  return grok.call('payload', { lead, items, sentAt: new Date(now).toISOString(), deliveryId });
}
export async function sendGrokWebhook(target: GrokBotCredentials, payload: GrokWebhookPayload, opts: { fetchImpl?: typeof fetch; timeoutMs?: number } = {}): Promise<GrokWebhookResult> {
  const timeoutMs = opts.timeoutMs ?? 15000;
  try {
    if (!opts.fetchImpl) return await execute<GrokWebhookResult>('grok', {}, 'send', { target, payload, timeoutMs });
    const plan = grok.call<{ url: string; headers: Record<string, string>; body: string }>('plan', { target, payload });
    const response = await opts.fetchImpl(plan.url, { method: 'POST', headers: plan.headers, body: plan.body, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
    const body = response.ok
      ? await response
          .arrayBuffer()
          .then(() => '')
          .catch(() => '')
      : await response.text().catch(() => '');
    return grok.call('result', { target, status: response.status, body });
  } catch (err) {
    const e = err as Error & { cause?: { code?: string; message?: string } };
    const why = e.name === 'TimeoutError' ? 'Webhook timed out' : (e.cause?.code ?? e.cause?.message ?? e.message ?? 'Webhook request failed');
    return grok.call('result', { target, body: String(why) });
  }
}
