import { Engine } from './rust-engine.js';
import { emptyWakeFilterTelemetry, type WakeFilterTelemetry, type WakeTraffic } from '../shared/gemini-decisions.js';
import { callGeminiDecisions, type DecisionAnswer, type DecisionQuestion, type FetchLike, type GeminiDecisionsStore, redactGeminiSecrets } from './gemini-decisions.js';
export type WakeChannel = 'team_report' | 'done' | 'lead_notify' | 'team_note' | 'visit_tell';
const WAKE_TIMEOUT_MS = 2500;
const policy = new Engine('mission', { kind: 'wake' });
const config = policy.call<{ traffic: number; chatter: number; window: number }>('config');
export const BLOCK_TRAFFIC_MIN = config.traffic;
export const BLOCK_CHATTER_MIN = config.chatter;
export const CHATTER_WINDOW_MS = config.window;
const MAX_SIBLING_QUESTIONS = 12;
const MAX_TEAMMATES = 14;
const MAX_INPUT_CHARS = 14_000;
const TEXT_MAX = 3000;
const TAIL_MAX = 1400;
const TASK_MAX = 600;
const STEPS_MAX = 12;
export type WakeLeadView = { id: string; name: string; building?: boolean; status?: string; task?: string; steps?: { content: string; status: string }[]; tail?: string };
export type WakeTeammate = { id: string; name: string; status: string; task?: string; areas?: string[]; note?: string; report?: { kind: string; summary: string; status?: string }; floor?: string };
export type WakeMessage = {
  text: string;
  progress?: boolean;
  question?: boolean;
  kind?: string;
  urgent?: boolean;
  resultStatus?: string;
  conflicts?: number;
  pushedSha?: string;
  previousSha?: string;
  previousPrs?: string[];
  prUrl?: string;
  commits?: number;
  files?: string[];
  images?: number;
  areas?: string[];
  areasChanged?: boolean;
};
export type WakePacket = { channel: WakeChannel; lead: WakeLeadView; sender: { id: string; name: string; task?: string; areas?: string[] }; teammates: WakeTeammate[]; siblings?: WakeTeammate[]; message: WakeMessage };
export type WakeSource = 'model' | 'guard' | 'bypass' | 'fail_open';
export type WakeVerdict = { traffic: WakeTraffic; source: WakeSource; reason: string; coach?: string; notify?: string[]; probabilities?: Partial<Record<WakeTraffic, number>>; pureChatter?: number; latencyMs?: number; inputTokens?: number };
export type WakeGate = { active(): boolean; decide(packet: WakePacket): Promise<WakeVerdict> };
export type ChatterStats = { routine: number; total: number; sinceLastMs?: number };
export type WakeGuard = { forced?: WakeTraffic; reason?: string; blockable: boolean; noBlock: string[] };
const ACTIVE = new Set(['working', 'starting']);
export const isActiveTeammate = (t: Pick<WakeTeammate, 'status'>): boolean => ACTIVE.has(t.status);
const SUBSTANCE: [string, RegExp][] = [
  ['question mark', /\?/],
  ['link', /\bhttps?:\/\//i],
  ['code span', /`/],
  ['file path', /(?:^|[\s(])[\w.@-]+\/[\w./@-]+|\b[\w-]+\.(?:ts|tsx|js|mjs|cjs|json|md|css|html|kt|kts|swift|py|go|rs|java|rb|yml|yaml|toml|sh|sql|mm|m|h|c|cc|cpp)\b/i],
  ['commit or hash', /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,64}\b/i],
  ['measured result', /\b\d+\s*(?:\/\s*\d+\s*)?(?:tests?|specs?|passed|passing|pass|failed|failing|fails?|files?|ms|sec|seconds?|minutes?|%|errors?|warnings?|lines?|commits?|prs?|issues?|cases?|events?|messages?)\b/i],
  ['issue or PR reference', /(?:^|\s)#\d+\b/],
  [
    'problem or decision word',
    /\b(?:error|errors|fail\w*|broke\w*|block\w*|stuck|conflict\w*|regress\w*|bug\w*|crash\w*|exception|warn\w*|breaking|contract|schema|interface|signature|migrat\w*|renam\w*|deprecat\w*|decid\w*|decision|question|unsure|unclear|help|permission|denied|timeout|timed out|cannot|can't|unable|revert\w*|secret|leak\w*|overlap\w*|merge\w*|rebase\w*|depend\w*|wait\w* on|need\w*|ask\w*|approve\w*|review\w*)\b/i,
  ],
];
const ASKS_FOR_ACTION =
  /\b(?:blocked on|blocker|need (?:your|a|the lead'?s?|an?) (?:decision|answer|call|approval|review|input|help|guidance)|needs? (?:your|lead) (?:decision|approval|input|review)|awaiting (?:your|lead|the lead|approval|a decision)|waiting (?:for|on) (?:your|you|the lead|lead|approval|a decision)|please (?:send|forward|confirm|approve|advise|decide|review|merge|reply|answer|let me know)|ready for (?:your|lead) (?:merge|review|approval)|requests? (?:ownership|approval|permission)|can you|could you|should i|do you want|which (?:option|approach) (?:do|should))\b/i;
const PR_LINK = /https:\/\/(?:github\.com|gitlab\.com)\/[^\s)<>\]]+\/(?:pull|merge_requests)\/\d+/g;
export const pullRequestsOf = (m: Pick<WakeMessage, 'text' | 'prUrl'>): string[] => [...new Set([...(m.prUrl ? [m.prUrl] : []), ...(m.text.match(PR_LINK) ?? [])])];
export const asksForAction = (text: string): boolean => ASKS_FOR_ACTION.test(text);
export const substanceSignals = (text: string): string[] => SUBSTANCE.filter(([, re]) => re.test(text)).map(([name]) => name);
export function wakeGuard(p: WakePacket): WakeGuard {
  const { text, ...message } = p.message;
  return policy.call('guard', { channel: p.channel, message, active: p.teammates.filter(isActiveTeammate).length, asks: asksForAction(text), prs: pullRequestsOf(p.message), signals: substanceSignals(text), length: text.trim().length });
}
const clip = (s: string | undefined, n: number): string => {
  const flat = (s ?? '').replace(/\s+/g, ' ').trim();
  return flat.length > n ? `${flat.slice(0, n - 1)}…` : flat;
};
const quote = (s: string) => s.replace(/"/g, "'");
const CHANNEL_WORDS: Record<WakeChannel, string> = {
  team_report: 'team_report (a subagent reporting to its lead as it ends its turn)',
  done: 'done (a subagent ended its turn without sending a report)',
  lead_notify: 'lead_notify (a mid-turn push from a working subagent to its Grok Bot lead webhook)',
  team_note: 'team_note (a short sibling note shown on the team board and, mid-turn, to working siblings)',
  visit_tell: 'visit_message tell (an informational message from one independent worker to another busy worker)',
};
const TRAFFIC_CRITERIA: Record<WakeTraffic, string> = {
  wake_immediately:
    'The recipient should act on this now: a real blocker, error or failure, a question or decision fork, a contract, schema or shared-file discovery that changes others’ work, a concrete result the lead is specifically waiting on, or the final expected teammate finishing so the batch is complete.',
  hold_for_batch: 'A clean completion from one teammate while other teammates on the same lead are still actively working, and the lead needs the whole set before acting or merging; nothing here needs action before the others finish.',
  record_silently: 'A routine mid-task status or progress update (a phase done, starting the next step, checks green so far, waiting on CI, diary-style narration) worth keeping on record but needing no action or interruption now.',
  block_and_coach: 'Purely performative chatter: repetitive self-narration, empty courtesy or enthusiasm, with zero concrete findings, file paths, contract details, test outcomes, blockers or questions.',
};
const PURE_CHATTER =
  'Is this incoming message purely performative status chatter, repetitive self-narration, or empty courtesy containing ZERO concrete technical findings, file paths, contract details, test outcomes, blockers, or questions?';
const teammateLine = (t: WakeTeammate): string =>
  [
    `- [${isActiveTeammate(t) ? 'active' : 'settled'}] ${t.name}${t.floor ? ` (floor ${t.floor})` : ''}: status ${t.status}`,
    t.task ? `task: ${clip(t.task, 160)}` : '',
    t.areas?.length ? `areas: ${clip(t.areas.join(', '), 160)}` : '',
    t.note ? `note: ${clip(t.note, 160)}` : '',
    t.report ? `latest ${t.report.kind}${t.report.status ? ` (${t.report.status})` : ''}: ${clip(t.report.summary, 180)}` : '',
  ]
    .filter(Boolean)
    .join(' | ');
export function buildWakeRequest(p: WakePacket, chatter: ChatterStats, secrets: readonly (string | undefined)[] = []): { input: string; questions: Record<string, DecisionQuestion>; siblingKeys: [string, WakeTeammate][] } {
  const scrub = (s: string) => redactGeminiSecrets(s, secrets);
  const lead = p.lead;
  const active = p.teammates.filter(isActiveTeammate);
  const resting = lead.status === 'done' || lead.status === 'idle' || lead.status === undefined;
  const m = p.message;
  const lines: string[] = [
    '## What the lead waits on',
    `Lead "${quote(lead.name)}" (${lead.building ? 'building lead whose team spans every open floor' : 'floor lead'}), status ${lead.status ?? 'unknown'} (${resting ? 'resting: delivering wakes it for a new turn' : 'mid-turn: it reads news at its next status check'}).`,
    ...(lead.task ? [`Lead task: ${clip(lead.task, TASK_MAX)}`] : []),
    ...(lead.steps?.length ? ['Lead plan (TodoWrite):', ...lead.steps.slice(0, STEPS_MAX).map((s) => `  [${s.status}] ${clip(s.content, 140)}`)] : []),
    ...(lead.tail?.trim()
      ? [
          'Lead recent terminal:',
          ...lead.tail
            .trim()
            .slice(-TAIL_MAX)
            .split('\n')
            .map((l) => `  ${l}`),
        ]
      : []),
    '',
    `## Team board: ${p.teammates.length} other teammates, ${active.length} actively mid-turn, ${p.teammates.length - active.length} settled`,
    ...p.teammates.slice(0, MAX_TEAMMATES).map(teammateLine),
    ...(p.teammates.length > MAX_TEAMMATES ? [`(${p.teammates.length - MAX_TEAMMATES} more not shown)`] : []),
    '',
    '## Sender',
    `${p.sender.name}${p.sender.task ? `, task: ${clip(p.sender.task, 240)}` : ''}${p.sender.areas?.length ? `, areas: ${clip(p.sender.areas.join(', '), 200)}` : ''}.`,
    `Sender chatter: ${chatter.routine} routine updates in the last 5 minutes without a new commit, PR, blocker or question (${chatter.total} messages total)${chatter.sinceLastMs !== undefined ? `; previous update ${Math.round(chatter.sinceLastMs / 1000)}s ago` : '; no earlier update'}.`,
    '',
    '## Incoming message',
    `Channel: ${CHANNEL_WORDS[p.channel]}${m.kind ? `, kind ${m.kind}` : ''}${m.progress ? ', progress: true (not finished; waits on its own background job)' : ''}${m.urgent ? ', urgent' : ''}.`,
    `Artifacts: ${
      [
        m.pushedSha ? `pushed commit ${m.pushedSha.slice(0, 12)}${m.pushedSha === m.previousSha ? ' (unchanged since its last message)' : ''}` : '',
        m.prUrl ? `PR ${m.prUrl}` : '',
        m.commits ? `${m.commits} commits` : '',
        m.files?.length ? `files ${clip(m.files.join(', '), 240)}` : '',
        m.images ? `${m.images} images` : '',
        m.conflicts ? `${m.conflicts} conflicts` : '',
        m.areas?.length ? `${m.areasChanged ? 'new ' : ''}areas ${clip(m.areas.join(', '), 200)}` : '',
      ]
        .filter(Boolean)
        .join('; ') || 'none'
    }.`,
    ...(m.resultStatus ? [`Result status: ${m.resultStatus}.`] : []),
    'Text:',
    m.text.trim().slice(0, TEXT_MAX),
  ];
  let input = scrub(lines.join('\n'));
  if (input.length > MAX_INPUT_CHARS) input = `${input.slice(0, MAX_INPUT_CHARS - 1)}…`;
  const recipient = p.channel === 'team_note' ? 'working siblings' : p.channel === 'visit_tell' ? 'the busy recipient' : `lead "${quote(lead.name)}"`;
  const questions: Record<string, DecisionQuestion> = {
    traffic: {
      type: 'choice',
      instructions: scrub(
        `You route inter-agent traffic. Decide how this one incoming ${p.channel} message from "${quote(p.sender.name)}" should reach ${recipient}, weighing what the lead waits on (all teammates in a batch, one specific dependency, or any first finding), how many teammates are still actively mid-turn, how chatty the sender has been, and what the message concretely says.`,
      ),
      criteria: TRAFFIC_CRITERIA,
    },
    pure_chatter: { type: 'noul', instructions: PURE_CHATTER },
  };
  const siblingKeys: [string, WakeTeammate][] = [];
  if (p.channel === 'team_note')
    (p.siblings ?? []).slice(0, MAX_SIBLING_QUESTIONS).forEach((s, i) => {
      const key = `sib_${i}`;
      siblingKeys.push([key, s]);
      questions[key] = {
        type: 'noul',
        instructions: scrub(
          `Teammate "${quote(s.name)}" is working on: ${clip(s.task, 220) || 'an unstated task'}. Declared edit areas: ${s.areas?.length ? clip(s.areas.join(', '), 200) : 'none'}. Does this note from "${quote(p.sender.name)}" contain a contract or interface change, a shared file overlap, or a finding that directly affects ${quote(s.name)}'s task or areas, so ${quote(s.name)} should be interrupted mid-turn to read it now?`,
        ),
      };
    });
  return { input, questions, siblingKeys };
}
const areaKey = (a: string) => a.trim().replace(/[*]+$/, '').replace(/\/+$/, '');
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const citable = (area: string): boolean => /\.[a-z0-9]{1,8}$/i.test(area) || area.includes('/') || area.length >= 6;
const citesArea = (text: string, area: string): boolean => new RegExp(`(?<![\\w./-])${escapeRe(area)}(?![\\w-]|\\.\\w)`, 'i').test(text);
export function siblingAddressed(p: WakePacket, s: WakeTeammate): boolean {
  const text = p.message.text;
  const name = s.name.replace(/ 🐚$/, '').trim();
  if (name && new RegExp(`(?:^|[^\\w])${escapeRe(name)}(?:[^\\w]|$)`, 'i').test(text)) return true;
  const theirs = (s.areas ?? []).map(areaKey).filter((a) => a.length >= 3);
  if (theirs.some((a) => citable(a) && citesArea(text, a))) return true;
  const mine = (p.message.areas ?? []).map(areaKey).filter((a) => a.length >= 3);
  return mine.some((m) => theirs.some((t) => m.startsWith(t) || t.startsWith(m)));
}
export function coachText(p: WakePacket): string {
  const to = p.channel === 'team_note' ? 'your siblings' : p.lead.name;
  return `Noise gate: this read as status chatter with no concrete findings, so it was not delivered to ${to}. Stay heads-down on your task, and send it again once you have concrete outcomes (files, test results, commits or PRs), a blocker, or a question.`;
}
export function resolveWakeAnswers(p: WakePacket, guard: WakeGuard, answers: Record<string, DecisionAnswer>, siblingKeys: [string, WakeTeammate][] = []): WakeVerdict {
  const verdict = policy.call<WakeVerdict>('resolve', {
    channel: p.channel,
    message: { progress: p.message.progress },
    guard,
    answers,
    active: p.teammates.filter(isActiveTeammate).length,
    siblings: p.siblings?.map((s) => ({ id: s.id, addressed: siblingAddressed(p, s) })),
    keys: siblingKeys.map(([key, s]) => ({ key, id: s.id })),
  });
  if (verdict.traffic === 'block_and_coach') verdict.coach = coachText(p);
  return verdict;
}
export type WakeFilterOptions = {
  store: Pick<GeminiDecisionsStore, 'apiKey' | 'connected' | 'wakeFilterOn' | 'rejected'>;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  now?: () => number;
  onChange?: () => void;
  onDecision?: (packet: WakePacket, verdict: WakeVerdict) => void;
};
export class WakeFilter implements WakeGate {
  private readonly state = new Engine('mission', { kind: 'wake', stats: emptyWakeFilterTelemetry() });
  constructor(private readonly opts: WakeFilterOptions) {}
  private now(): number {
    return (this.opts.now ?? Date.now)();
  }
  active(): boolean {
    const s = this.opts.store;
    return s.wakeFilterOn() && s.connected() && !s.rejected();
  }
  telemetry(): WakeFilterTelemetry {
    return this.state.call('stats');
  }
  chatterOf(sender: string): ChatterStats {
    return this.state.call('chatter', { sender, now: this.now() });
  }
  private history(sender: string): Pick<WakeMessage, 'previousSha' | 'previousPrs'> {
    return this.state.call('history', { sender });
  }
  previousSha(sender: string): string | undefined {
    return this.history(sender).previousSha;
  }
  async decide(packet: WakePacket): Promise<WakeVerdict> {
    if (!this.active()) return { traffic: 'wake_immediately', source: 'bypass', reason: 'noise gate off' };
    const apiKey = this.opts.store.apiKey();
    if (!apiKey) return { traffic: 'wake_immediately', source: 'bypass', reason: 'no key' };
    const history = this.history(packet.sender.id);
    const message = { ...packet.message };
    message.previousSha ??= history.previousSha;
    message.previousPrs ??= history.previousPrs;
    const p: WakePacket = { ...packet, message };
    const guard = wakeGuard(p);
    let verdict: WakeVerdict;
    if (guard.forced && p.channel !== 'team_note') verdict = { traffic: guard.forced, source: 'guard', reason: `guard: ${guard.reason}` };
    else {
      const { input, questions, siblingKeys } = buildWakeRequest(p, this.chatterOf(p.sender.id), [apiKey]);
      const res = await callGeminiDecisions({ apiKey, input, questions, fetchImpl: this.opts.fetchImpl, timeoutMs: this.opts.timeoutMs ?? WAKE_TIMEOUT_MS, now: this.opts.now }).catch((err: unknown) => ({
        ok: false as const,
        status: 0,
        error: err instanceof Error ? err.message : 'failed',
      }));
      if (!res.ok || res.blockedReason) {
        this.state.call('failure', { now: this.now() });
        this.opts.onChange?.();
        void ((verdict = { traffic: 'wake_immediately', source: 'fail_open', reason: res.ok ? `skipped (${res.blockedReason})` : redactGeminiSecrets(res.error, [apiKey]).slice(0, 160) }), this.opts.onDecision?.(p, verdict));
        return verdict;
      }
      verdict = { ...resolveWakeAnswers(p, guard, res.answers, siblingKeys), latencyMs: res.latencyMs, inputTokens: res.inputTokens };
    }
    return this.count(p, verdict, guard), this.opts.onDecision?.(p, verdict), verdict;
  }
  private count(p: WakePacket, v: WakeVerdict, guard: WakeGuard): void {
    const { pushedSha, previousSha, commits } = p.message;
    this.state.call('record', { sender: p.sender.id, now: this.now(), channel: p.channel, verdict: v, siblings: p.siblings?.length, forced: guard.forced, prs: pullRequestsOf(p.message), message: { pushedSha, previousSha, commits } });
    this.opts.onChange?.();
  }
}
