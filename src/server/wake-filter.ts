import { Engine } from './rust-engine.js';
import { emptyWakeFilterTelemetry, type WakeFilterTelemetry, type WakeTraffic } from '../shared/gemini-decisions.js';
import { callGeminiDecisions, type DecisionAnswer, type DecisionQuestion, type FetchLike, type GeminiDecisionsStore, type GeminiDecisionResponse } from './gemini-decisions.js';
export type WakeChannel = 'team_report' | 'done' | 'lead_notify' | 'team_note' | 'visit_tell';

const policy = new Engine('recovery', { kind: 'wake' });
const config = policy.call<{ traffic: number; chatter: number; window: number }>('config');
export const BLOCK_TRAFFIC_MIN = config.traffic;
export const BLOCK_CHATTER_MIN = config.chatter;
export const CHATTER_WINDOW_MS = config.window;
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
export const isActiveTeammate = (t: Pick<WakeTeammate, 'status'>): boolean => policy.call('active', t);
export const pullRequestsOf = (m: Pick<WakeMessage, 'text' | 'prUrl'>): string[] => policy.call('prs', m);
export const asksForAction = (text: string): boolean => policy.call('asks', text);
export const substanceSignals = (text: string): string[] => policy.call('signals', text);
export function wakeGuard(packet: WakePacket): WakeGuard {
  return policy.call('guard', packet);
}
type WakeRequest = { input: string; questions: Record<string, DecisionQuestion>; siblingKeys: [string, WakeTeammate][] };
export function buildWakeRequest(packet: WakePacket, chatter: ChatterStats, secrets: readonly (string | undefined)[] = []): WakeRequest {
  return policy.call('build', { packet, chatter, secrets });
}
export function siblingAddressed(packet: WakePacket, sibling: WakeTeammate): boolean {
  return policy.call('addressed', { packet, sibling });
}
export function coachText(packet: WakePacket): string {
  return policy.call('coach', packet);
}
export function resolveWakeAnswers(packet: WakePacket, guard: WakeGuard, answers: Record<string, DecisionAnswer>, siblingKeys: [string, WakeTeammate][] = []): WakeVerdict {
  return policy.call('resolve', { packet, guard, answers, keys: siblingKeys });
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
  private readonly state = new Engine('recovery', { kind: 'wake', stats: emptyWakeFilterTelemetry() });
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
    const plan = this.state.call<{ packet: WakePacket; guard: WakeGuard; verdict?: WakeVerdict; request?: WakeRequest; timeoutMs: number }>('begin', { packet, now: this.now(), secrets: [apiKey], timeoutMs: this.opts.timeoutMs });
    let response: GeminiDecisionResponse | undefined;
    if (plan.request) {
      const { input, questions } = plan.request;
      try {
        response = await callGeminiDecisions({ apiKey, input, questions, fetchImpl: this.opts.fetchImpl, timeoutMs: plan.timeoutMs, now: this.opts.now });
      } catch (error) {
        response = { ok: false, status: 0, error: error instanceof Error ? error.message : 'failed' };
      }
    }
    const verdict = this.state.call<WakeVerdict>('finish', { packet: plan.packet, guard: plan.guard, verdict: plan.verdict, keys: plan.request?.siblingKeys, response, secrets: [apiKey], now: this.now() });
    this.opts.onChange?.();
    this.opts.onDecision?.(plan.packet, verdict);
    return verdict;
  }
}
