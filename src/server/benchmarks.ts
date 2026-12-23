import path from 'node:path';
import type { BenchmarkModel, BenchmarksState } from '../shared/benchmarks.js';
import { Engine } from './rust-engine.js';
import { callGeminiDecisions, type DecisionQuestion } from './gemini-decisions.js';
import { durationWords } from '../shared/subscriptions.js';
export const BENCHMARKS_URL = 'https://artificialanalysis.ai/api/v2/language/models/free';
export const BENCHMARKS_REFRESH_MS = 24 * 60 * 60_000;
const CHECK_EVERY_MS = 60 * 60_000;
const FIRST_CHECK_MS = 15_000;

const TIMEOUT_MS = 20_000;
export const NAME_MATCH_MIN_PROBABILITY = 0.8;
const ASK_AFTER_MS = 1_000;

export type BenchmarksTimers = { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(handle: unknown): void };
export type BenchmarksOptions = { dataDir: string; broadcast(state: BenchmarksState): void; fetchImpl?: typeof fetch; now?: () => number; timers?: BenchmarksTimers; decisions?: { apiKey(): string | undefined } };
const helpers = new Engine('usage');
export const isValidBenchmarksKey = (key: unknown): key is string => typeof key === 'string' && helpers.call<boolean>('bench.valid', { key });
export function groupBenchmarks(rows: readonly unknown[], into: BenchmarkModel[] = []): BenchmarkModel[] {
  const grouped = helpers.call<BenchmarkModel[]>('bench.group', { rows, into });
  into.splice(0, into.length, ...grouped);
  return into;
}
type Read = { key: string; gen: number } | { error: string };
type Page = { page?: number; ask?: string[]; error?: string };
const NAME_MATCH_INPUT = "Droid Office shows each Droid model the Artificial Analysis benchmarks of the same model. A wrong family shows another model's numbers, which is worse than showing none.";
export function nameMatchQuestions(names: readonly string[], models: readonly BenchmarkModel[]): { questions: Record<string, DecisionQuestion>; families: Map<string, string> } {
  const families = new Map(Object.entries(helpers.call<Record<string, string>>('bench.options', { models })));
  return { questions: questionsFor(names, families), families };
}
function questionsFor(names: readonly string[], families: Map<string, string>) {
  const criteria: Record<string, string> = Object.fromEntries([...families].map(([option, name]) => [option, name]));
  criteria.none = 'None of these families is exactly this model and version.';
  const questions = Object.fromEntries(
    names.map((name, i): [string, DecisionQuestion] => [
      `m${i}`,
      {
        type: 'choice',
        instructions: `Which Artificial Analysis benchmark family is the model Droid calls "${name}"? Labels for where "${name}" runs (a "DroidProxy:" or "Antigravity:" prefix, a gateway or company name in front, a note such as "(Interactions proxy)") don't change the model. Answer none unless "${name}" is exactly that family's model and version, not another size, edition, fine-tune or modified copy.`,
        criteria,
      },
    ]),
  );
  return questions;
}
export class Benchmarks {
  private readonly engine: Engine;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly timers: BenchmarksTimers;
  private asking = new Set<string>();
  private askTimer: unknown;
  private matching: Promise<void> | null = null;
  private reading: Promise<string | undefined> | null = null;
  private connecting = 0;
  private timer: unknown;
  private stopped = false;
  constructor(private readonly opts: BenchmarksOptions) {
    void ((this.engine = new Engine('usage', { bench: path.join(opts.dataDir, 'artificial-analysis.json') })), (this.fetchImpl = opts.fetchImpl ?? fetch), (this.now = opts.now ?? Date.now));
    this.timers = opts.timers ?? {
      setTimeout: (fn, ms) => {
        const t = setTimeout(fn, ms);
        return t.unref?.(), t;
      },
      clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout),
    };
    this.schedule(FIRST_CHECK_MS);
  }
  state(): BenchmarksState {
    return this.engine.call('bench.state', { checking: !!this.reading || this.connecting > 0 });
  }
  forModel(name: string): BenchmarkModel | undefined {
    const result = this.engine.call<{ model?: BenchmarkModel | null; ask?: boolean }>('bench.lookup', { name, at: this.now() });
    if (result.ask) this.ask([name]);
    return result.model ?? undefined;
  }
  async namesMatched(): Promise<void> {
    await this.matching;
  }
  private ask(names: readonly string[]): void {
    if (this.stopped || !names.length || !this.opts.decisions?.apiKey()) return;
    for (const name of names) this.asking.add(name);
    if (this.askTimer !== undefined) return;
    this.askTimer = this.timers.setTimeout(() => {
      this.askTimer = undefined;
      const run = this.matchNames().finally(() => {
        if (this.matching === run) this.matching = null;
      });
      this.matching = run;
    }, ASK_AFTER_MS);
  }
  private async matchNames(): Promise<void> {
    const names = [...this.asking];
    this.asking.clear();
    const apiKey = this.opts.decisions?.apiKey();
    if (!names.length || !apiKey) return;
    const { gen, options } = this.engine.call<{ gen: number; options: Record<string, string> }>('bench.ask', { names, at: this.now() });
    if (!Object.keys(options).length) return;
    const questions = questionsFor(names, new Map(Object.entries(options)));
    const res = await callGeminiDecisions({ apiKey, input: NAME_MATCH_INPUT, questions, fetchImpl: this.fetchImpl, now: this.now });
    if (res.ok && !res.blockedReason && !this.stopped) this.engine.call('bench.answers', { gen, names, answers: res.answers });
  }
  async connect(key: string, by: string): Promise<string | undefined> {
    const start = this.engine.call<Read>('bench.begin', { key, by, connect: true });
    if ('error' in start) return start.error;
    this.connecting++;
    this.publish();
    try {
      return await this.read(start, true);
    } finally {
      this.connecting--;
      this.publish();
    }
  }
  disconnect(): string | undefined {
    const error = this.engine.call<string | null>('bench.disconnect');
    this.publish();
    return error ?? undefined;
  }
  async refresh(): Promise<string | undefined> {
    if (this.connecting > 0) return 'An Artificial Analysis key check is already under way.';
    if (this.reading) return this.reading;
    const start = this.engine.call<Read>('bench.begin', { at: this.now() });
    if ('error' in start) return start.error;
    this.reading = this.read(start, false);
    this.publish();
    try {
      return await this.reading;
    } finally {
      this.reading = null;
      this.publish();
    }
  }
  stop(): void {
    void ((this.stopped = true), this.timers.clearTimeout(this.timer), this.timers.clearTimeout(this.askTimer));
  }
  private schedule(ms: number): void {
    if (this.stopped) return;
    this.timer = this.timers.setTimeout(() => {
      const t = this.now();
      const due = !this.connecting && this.engine.call<boolean>('bench.due', { at: t });
      void (due ? this.refresh() : Promise.resolve()).finally(() => this.schedule(CHECK_EVERY_MS));
    }, ms);
  }
  private async read({ key, gen }: { key: string; gen: number }, connect: boolean): Promise<string | undefined> {
    let page = 1;
    for (;;) {
      let body: unknown;
      let error: string | undefined;
      try {
        const response = await this.fetchImpl(`${BENCHMARKS_URL}?page=${page}`, { headers: { 'x-api-key': key, accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
        if (!response.ok) error = await this.failure(response, key);
        else
          try {
            body = await response.json();
          } catch {
            error = 'Artificial Analysis sent something that is not JSON.';
          }
      } catch {
        error = 'Could not reach Artificial Analysis.';
      }
      if (connect && this.stopped) return 'The Artificial Analysis connection changed while the key was being checked; nothing was saved.';
      const result = this.engine.call<Page>('bench.page', { gen, connect, at: this.now(), body, error });
      if (result.ask) this.ask(result.ask);
      if (!result.page) return result.error;
      page = result.page;
    }
  }
  private async failure(res: Response, key: string): Promise<string> {
    if (res.status === 401) return 'Artificial Analysis rejected the key.';
    if (res.status === 429) {
      const wait = Number(res.headers.get('retry-after'));
      return `Artificial Analysis's daily request limit is used up${Number.isFinite(wait) && wait > 0 ? `; it resets in ${durationWords(wait * 1000)}` : ''}.`;
    }
    let said = '';
    try {
      const e = ((await res.json()) as { error?: unknown } | null)?.error;
      if (typeof e === 'string') said = e.split(key).join('…').slice(0, 200);
    } catch {}
    return `Artificial Analysis answered ${res.status}${said ? `: ${said}` : ''}.`;
  }
  private publish(): void {
    if (!this.stopped) this.opts.broadcast(this.state());
  }
}
