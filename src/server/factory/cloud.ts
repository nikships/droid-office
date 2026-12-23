import { Engine } from '../rust-engine.js';
import { toolAction } from '../../shared/actions.js';
import { relayClient } from './sdk/relay.js';
import { backgroundActivity } from './sdk/clients.js';
import type { Menu } from '../../shared/asks.js';
import { cloudScreen } from '../../shared/cloud-screen.js';
import * as fc from '../../shared/factory-cloud.js';
import { anyComputer, computerOf, type FactoryComputer, type FactoryComputersState } from '../../shared/factory-computers.js';
import { ENV_PHASE_WORD, canStartFrom, environmentPhase, instanceName, repoFolder, type FactoryEnvironmentsState } from '../../shared/factory-environments.js';
import { mergeMessages, messageOf } from '../../shared/factory-sessions.js';
import { forgeOf, forgeWords, repoWebUrl } from '../../shared/floors.js';
import { PROMPTS, fillPrompt, forgeVars, type PromptId, type PromptVars } from '../../shared/prompts.js';
import type { AgentEffort, ClientMsg, WorkerInfo } from '../../shared/protocol.js';
import type { CloudWorkers } from '../cloud-workers.js';
import { fallbackTask } from '../tasks.js';
import type { ThreadLiveInputs } from '../thread-live.js';
import type { ThreadPage } from '../worker-thread.js';
import { FactoryError, type FactoryApi } from './api.js';
import type { AskReply } from './cloud-ask.js';
import { CloudStream, type CloudStreamOptions } from './cloud-stream.js';
import { record } from './cloud-stream-messages.js';
import { CloudThreadReader } from './cloud-thread.js';
import type { ComputersFeature } from './computers.js';
import { HttpError, SliceFeature, badRequest, enc, list, notFound, rt, str, type FactoryRoute, type FeatureHost } from './feature.js';
import { alreadyGone, whileNew, type NewSessionOptions } from './new-session.js';
import type { FactoryRegistry } from './registry.js';
export type CloudFloor = { id: string; name: string; cloud: CloudWorkers; unstage(ids: readonly string[]): void; repo?: string; branch?(): string | undefined };
export type CloudOptions = { sdkRelay?: boolean; key?: () => string | undefined; streamClient?: CloudStreamOptions['client']; modelName?(id: string): string | undefined; floors(): Iterable<CloudFloor>; agentArgs: readonly string[] } & {
  computers(): FactoryComputersState | undefined;
  environments?(): FactoryEnvironmentsState | undefined;
  computerMade?(c: FactoryComputer): void;
  computerDeleted?(id: string): void;
  toast(floorId: string, text: string, level?: 'info' | 'warn' | 'error'): void;
} & {
  now?: () => number;
  retry?: Omit<NewSessionOptions, 'now'>;
  instanceWait?: { everyMs: number; maxMs: number };
  prompt?(id: PromptId, vars: PromptVars): string;
  onThreadChange?(workerId: string): void;
};
export type CloudMessageContext = { who: string; client: string; warn(text: string): void; done?(error?: string, workerId?: string): void; takeIssue?(issue: number): void };
type Session = { status?: unknown; messageCount?: unknown; updatedAt?: unknown; title?: unknown; sessionSettings?: { model?: unknown; reasoningEffort?: unknown } };
type WorkerMsg = Extract<ClientMsg, { workerId: string }>;
const MEDIA: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
type Projection = { warn?: boolean; changed?: boolean; skip?: boolean };
type HirePlan = { error?: string; images: string[]; model?: string; typedCwd: string; typedWhere: { cwd?: string }; deskId: string; prompt: string; effort?: AgentEffort; settings: { autonomyLevel: fc.CloudAutonomy } };
const policy = new Engine('factory');
// Never marshal image data, tool results or full SDK sessions through the state bridge.
function toolOf(raw: unknown) {
  const b = record(raw);
  if (b.type !== 'tool_use' || typeof b.name !== 'string') return;
  const input = record(b.input);
  const detail: Record<string, string> = {};
  for (const key of ['command', 'file_path', 'path', 'pattern', 'url', 'query', 'description', 'summary']) if (typeof input[key] === 'string') detail[key] = input[key];
  return { type: b.type, name: b.name, action: toolAction(b.name, input), input: detail };
}
function projectMessage(raw: unknown) {
  if (!raw || typeof raw !== 'object') return;
  const m = record(raw);
  const content = Array.isArray(m.content)
    ? m.content.map((v) => {
        const b = record(v);
        return b.type === 'text' ? { type: 'text', text: b.text } : toolOf(b);
      })
    : undefined;
  return { role: m.role, createdAt: Number(m.createdAt), content };
}
const NOT_CONNECTED = "The office isn't connected to Factory: connect it in ⚙️ Settings → Connections";
const clip = (s: string, n: number) => {
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length > n ? `${one.slice(0, n - 1)}…` : one;
};
const imageIds = (raw: unknown) => policy.call<string[]>('cloud.policy.images', raw);
function warnModel(opts: CloudOptions, floor: CloudFloor, info: WorkerInfo) {
  const nm = (id: string) => clip(opts.modelName?.(id) || id, 120);
  opts.toast(floor.id, `☁ Factory runs ${info.name} on ${nm(info.activeModel!)}, not ${nm(info.model!)}`, 'warn');
}
export function cloudRefusal(w: WorkerInfo, t: ClientMsg['t']): string {
  const where = w.cloud ? fc.cloudBadge(w.cloud) : 'a Factory computer';
  if (t === 'worker.pr' || t.startsWith('changes.')) return `${w.name} works on ${where}, not in a checkout on this machine: ask it to commit and open the pull request itself`;
  return `${w.name} works on ${where}: that only works for a worker on this machine`;
}
function cloudContextVars(floor: Pick<CloudFloor, 'name' | 'repo'>, name: string, c: fc.CloudWorker, branch: string | undefined, clone: boolean): PromptVars {
  const repo = floor.repo;
  const forge = forgeOf(repo);
  const w = forgeWords(forge);
  const url = repo ? repoWebUrl(repo) : '';
  const f = c.cwd ? `\`${c.cwd}\`` : "the computer's home folder";
  let where = `Your session starts in ${f}.`;
  if (repo && clone) where = `Your session starts in ${f}, the repository's clone on this computer.`;
  else if (repo && c.cwd) where = `Your session starts in ${f}. If it isn't a clone of ${repo}, find the repository's clone on this computer or clone ${url}, and work there.`;
  else if (repo) where = `Your session starts in ${f}, which may not hold the repository: find its clone on this computer, or clone ${url}, and work there.`;
  const repository = repo ? `Repository: ${repo} on ${w.site} (${url}). Use \`${w.cli}\` for its issues and ${w.pull}s.` : '';
  const base = branch ? `Base new work and ${w.pull}s on \`${branch}\`, the repository’s default branch, unless the task names another.` : '';
  return { ...forgeVars(forge), name, floor: floor.name, computer: c.computerName, repo: repo ?? '', url, branch: branch ?? '', folder: c.cwd ?? '', repository, where, base };
}
export class CloudFeature extends SliceFeature<'cloud'> {
  readonly interval = 60_000;
  readonly fastInterval = 4000;
  private opts: CloudOptions;
  private now: () => number;
  readonly threads: CloudThreadReader;
  readonly stream?: CloudStream;
  private timer?: ReturnType<typeof setTimeout>;
  readonly routes: readonly FactoryRoute[] = [
    rt('POST', '/hire', async ({ api, json, by }) => ({ worker: await this.hire(api, await json<Record<string, unknown>>(), by) })),
    rt('POST', '/:id/message', async ({ params, json }) => {
      const b = await json<{ text?: unknown; images?: unknown }>();
      const why = await this.send(params.id, str(b.text, 20_000), imageIds(b.images));
      if (why) throw typeof why === 'string' ? badRequest(why) : why;
      return { ok: true };
    }),
    rt('POST', '/:id/interrupt', async ({ api, params }) => (await this.interrupt(api, params.id), { ok: true })),
  ];
  constructor(host: FeatureHost, opts: CloudOptions) {
    super('cloud', host, fc.emptyCloud);
    void ((this.opts = opts), (this.now = opts.now ?? Date.now), (this.threads = new CloudThreadReader(() => host.api(), { now: this.now, streaming: (id) => this.stream?.healthy(id) ?? false })));
    if (!opts.key) return;
    const sources = () => [...this.opts.floors()].flatMap((f) => f.cloud.list().flatMap((w) => (w.sessionId && w.cloud && !w.cloud.error ? [{ sessionId: w.sessionId, computerId: w.cloud.computerId }] : [])));
    this.stream = new CloudStream({
      api: () => host.api(),
      key: opts.key,
      now: this.now,
      client: opts.streamClient ?? (opts.sdkRelay ? relayClient : undefined),
      sources,
      reset: () => {
        this.threads.clear();
        for (const f of this.opts.floors()) for (const info of f.cloud.list()) f.cloud.apply(info.id, 'stream.reset');
      },
      snapshot: (id, snap, sup) => {
        const s = record(snap.session);
        const msgs = Array.isArray(s.messages) ? s.messages : [];
        this.threads.streamSnapshot(id, msgs, snap.hasOlderMessages === true);
        const settings = sup.settings ? {} : record(snap.settings);
        const users = msgs
          .map(record)
          .filter((m) => m.role === 'user' && m.visibility !== 'llm_only')
          .map((m) => m.createdAt);
        this.project(id, 'stream.snapshot', {
          users,
          model: settings.modelId,
          effort: settings.reasoningEffort,
          title: sup.title ? undefined : s.title,
          state: sup.state ? undefined : snap.workingState,
          background: snap.activity === backgroundActivity,
        });
      },
      notification: (id, n) => this.streamEvent(id, n),
      liveChanged: (id) => {
        const found = this.session(id);
        if (found) this.opts.onThreadChange?.(found.info.id);
      },
      ask: (id, ask) => {
        const f = this.session(id);
        f?.floor.cloud.apply(f.info.id, 'ask.set', { ask });
      },
      waiting: (id) => {
        const f = this.session(id);
        return !!f?.floor.cloud.waiting(f.info.id);
      },
      otherWait: (id, wait) => {
        const f = this.session(id);
        if (f?.floor.cloud.apply(f.info.id, 'ask.wait', { wait })) this.opts.onThreadChange?.(f.info.id);
      },
    });
    this.stream.start();
  }
  connectionChanged = () => void this.stream?.sync();
  override reset() {
    void (this.stream?.reset(), this.threads.clear());
    super.reset();
  }
  stop() {
    this.stream?.stop();
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }
  api = () => this.host.api();
  recheck = (id: string) => {
    this.find(id)?.floor.cloud.recheck(id);
    this.host.pollSoon();
  };
  private whileNew = <T>(info: WorkerInfo, call: () => Promise<T>) => whileNew(info.createdAt, call, { now: this.now, ...this.opts.retry });
  private fill = (id: PromptId, vars: PromptVars) => (this.opts.prompt ? this.opts.prompt(id, vars) : fillPrompt(PROMPTS[id].text, vars)).trim();
  find(id: string): { floor: CloudFloor; info: WorkerInfo } | undefined {
    for (const floor of this.opts.floors()) {
      const info = floor.cloud.get(id);
      if (info) return { floor, info };
    }
    return undefined;
  }
  private session(id: string): { floor: CloudFloor; info: WorkerInfo } | undefined {
    for (const floor of this.opts.floors()) {
      const info = floor.cloud.list().find((w) => w.sessionId === id);
      if (info) return { floor, info };
    }
    return undefined;
  }
  busy(): boolean {
    const now = this.now();
    for (const f of this.opts.floors()) if (f.cloud.busy(now)) return true;
    return false;
  }
  async interrupt(api: FactoryApi, id: string): Promise<void> {
    const found = this.find(id);
    if (!found?.info.sessionId) throw notFound('No such cloud worker');
    void (await this.whileNew(found.info, () => api.post(`/sessions/${enc(found.info.sessionId!)}/interrupt`, {})), this.recheck(found.info.id));
  }
  thread(id: string, before?: number): Promise<ThreadPage> | undefined {
    const found = this.find(id);
    if (!found) return undefined;
    const { info } = found;
    void this.stream?.sync();
    if (!info.sessionId) return Promise.resolve({ entries: [], hasMore: false, error: `${info.name} has no Factory session` });
    return this.threads.read({ sessionId: info.sessionId, createdAt: info.createdAt, busy: info.status === 'working' || info.status === 'starting' }, before);
  }
  threadLive(workerId: string): ThreadLiveInputs | undefined {
    const found = this.find(workerId);
    if (!found?.info.sessionId) return undefined;
    const { info, floor } = found;
    const sessionId = found.info.sessionId;
    const background = info.status === 'working' && floor.cloud.turn(workerId)?.backgroundSince !== undefined;
    const live = this.stream?.threadLive(sessionId, info.status === 'working');
    return { sessionId, cloud: true, status: live || background ? info.status : 'idle', workingSince: info.workingSince, ask: info.ask, activeTool: new Map(), background, ...live };
  }
  private project(sid: string, op: string, data: Record<string, unknown>) {
    const f = this.session(sid);
    if (!f) return;
    const result = f.floor.cloud.apply<Projection>(f.info.id, op, { ...data, now: this.now() });
    if (result?.warn) warnModel(this.opts, f.floor, f.info);
    if (result?.changed) this.opts.onThreadChange?.(f.info.id);
    if (this.timer) return;
    (this.timer = setTimeout(() => {
      this.timer = undefined;
      for (const floor of this.opts.floors())
        for (const id of floor.cloud.paint()) {
          const session = floor.cloud.get(id)?.sessionId;
          if (!session) continue;
          const frame = cloudScreen(this.threads.messages(session).slice(-20));
          if (frame) floor.cloud.setScreen(id, frame);
        }
    }, 250)).unref?.();
  }
  private streamState(id: string, state: unknown, activity?: unknown) {
    this.project(id, 'stream.event', { type: 'droid_working_state_changed', state, background: activity === backgroundActivity });
  }
  private streamEvent(id: string, n: Record<string, unknown>) {
    this.threads.streamEvent(id, n);
    if (n.type === 'droid_working_state_changed') return this.streamState(id, n.newState, n.activity);
    if (n.type === 'assistant_text_delta' || n.type === 'thinking_text_delta') return this.project(id, 'stream.event', { type: n.type });
    const m = record(n.message),
      settings = record(n.settings);
    const reply =
      n.type === 'agent_turn_completed'
        ? [...this.threads.messages(id)]
            .reverse()
            .find((m) => m.role === 'assistant' && m.blocks.some((b) => b.type === 'text'))
            ?.blocks.flatMap((b) => (b.type === 'text' ? [b.text] : []))
            .join(' ')
        : undefined;
    this.project(id, 'stream.event', {
      type: n.type,
      role: m.role,
      visibility: m.visibility,
      model: settings.modelId,
      effort: settings.reasoningEffort,
      title: n.title,
      requestIds: n.requestIds,
      toolUseId: n.toolUseId,
      tool: toolOf(n.toolUse),
      reason: String(n.reason),
      reply,
    });
  }
  async answer(id: string, shown: Menu, reply: AskReply): Promise<string | undefined> {
    const found = this.find(id);
    const sid = found?.info.sessionId;
    if (!found || !sid || !this.stream) return 'The question changed or was already answered. Your answer was not sent.';
    const cloud = found.floor.cloud;
    const entry = cloud.apply<{ error?: string; token?: number; answers?: { index: number; question: string; answer: string }[]; requestId?: string }>(id, 'ask.begin', { shown, reply });
    if (!entry?.answers || !entry.requestId) return entry?.error;
    try {
      const outcome = await this.stream.answer(sid, entry.requestId, entry.answers);
      if (cloud.apply(id, 'ask.end', { token: entry.token, ok: true })) this.opts.onThreadChange?.(id);
      return outcome === 'stale' ? 'This question is no longer pending in Factory.' : undefined;
    } catch (e) {
      cloud.apply(id, 'ask.end', { token: entry.token, ok: false });
      if (e instanceof FactoryError && (e.status === 403 || e.status === 503)) return 'Factory cannot take this answer over its API. Answer in Factory or try again when the relay reconnects.';
      return 'Factory did not confirm the answer. Check the Factory session before trying again.';
    }
  }
  private computer(id: string): fc.CloudComputer | undefined {
    const c = this.opts.computers() && anyComputer(this.opts.computers()!, id);
    return c && { id: c.id, name: c.name, providerType: c.providerType, status: c.status, remoteUser: c.remoteUser };
  }
  private async startInstance(api: FactoryApi, envId: string, envName: string): Promise<FactoryComputer> {
    const made = computerOf(await api.post('/computers', { name: instanceName(envName, policy.call<string>('cloud.policy.suffix')), source: { kind: 'environment', environmentId: envId, isListed: false } }));
    if (!made) throw new HttpError(502, `Factory made no computer from ${envName} (it didn't say which)`);
    const { everyMs, maxMs } = this.opts.instanceWait ?? { everyMs: 2000, maxMs: fc.CLOUD_INSTANCE_MAX_MS };
    const until = this.now() + maxMs;
    let c: FactoryComputer = made;
    this.opts.computerMade?.(c);
    try {
      while (c.status !== 'active') {
        if (c.status === 'error') throw new HttpError(502, `${c.name} didn't start from ${envName} on Factory`);
        if (this.now() >= until) throw new HttpError(504, `${c.name} didn't start from ${envName} within ${Math.round(maxMs / 60_000)} minutes`);
        void (await new Promise((r) => setTimeout(r, everyMs)), (c = computerOf(await api.get(`/computers/${enc(made.id)}`)) ?? c), this.opts.computerMade?.(c));
      }
    } catch (err) {
      await this.deleteInstance(api, made.id);
      throw err;
    }
    return c;
  }
  async deleteInstance(api: FactoryApi, id: string): Promise<boolean> {
    try {
      await api.delete(`/computers/${enc(id)}`);
    } catch (e) {
      if (!(e instanceof FactoryError && e.status === 404)) return false;
    }
    return this.opts.computerDeleted?.(id), true;
  }
  private validateHire(body: Record<string, unknown>, ssh: boolean) {
    const floor = [...this.opts.floors()].find((f) => f.id === str(body.floor, 64));
    if (!floor) throw badRequest('That floor is no longer in the building');
    const envId = str(body.environmentId, 128);
    const env = envId ? this.opts.environments?.()?.items.find((e) => e.id === envId) : undefined;
    const computer = envId ? undefined : this.computer(str(body.computerId, 128));
    const { images, model, cwd, deskId, prompt, effort } = body;
    const plan = policy.call<HirePlan>('cloud.policy.hire', {
      ssh,
      body: { images, model, cwd, deskId, prompt, effort },
      environment: !!envId,
      env: env && { name: env.name, ready: canStartFrom(env), phase: ENV_PHASE_WORD[environmentPhase(env)] },
      computer,
    });
    if (plan.error) throw badRequest(plan.error);
    return { ...plan, floor, env, computer };
  }
  private async resolveHost(api: FactoryApi, h: ReturnType<CloudFeature['validateHire']>) {
    if (!h.env) return { host: h.computer!, where: h.typedWhere, instance: undefined as FactoryComputer | undefined, catchUp: false };
    const inst = await this.startInstance(api, h.env.id, h.env.name);
    const host: fc.CloudComputer = { id: inst.id, name: inst.name, providerType: inst.providerType, status: inst.status, remoteUser: inst.remoteUser };
    const typed = policy.call<string | { cwd?: string }>('cloud.policy.where', { cwd: h.typedCwd, host });
    if (typeof typed === 'string') {
      await this.deleteInstance(api, inst.id);
      throw badRequest(typed);
    }
    const dir = typed.cwd ? undefined : repoFolder(inst.repos, h.floor.repo);
    return { host, where: dir ? { cwd: dir } : typed, instance: inst, catchUp: !!dir };
  }
  async prepareSsh(api: FactoryApi, body: Record<string, unknown>): Promise<fc.SshWorker> {
    const h = this.validateHire(body, true);
    const { host, where } = await this.resolveHost(api, h);
    const envPart = h.env ? { environmentId: h.env.id, environmentName: h.env.name, instance: true as const } : {};
    return { computerId: host.id, computerName: host.name, provider: host.providerType, ...where, ...(host.remoteUser ? { remoteUser: host.remoteUser } : {}), ...envPart };
  }
  releaseSsh = async (api: FactoryApi, target: fc.SshWorker): Promise<boolean> => !target.instance || this.deleteInstance(api, target.computerId);
  async hire(api: FactoryApi, body: Record<string, unknown>, by: string): Promise<WorkerInfo> {
    const h = this.validateHire(body, false);
    const { deskId, effort, prompt } = h;
    const held = h.floor.cloud.hold(deskId);
    if (held) throw badRequest(held);
    const autonomy = h.settings.autonomyLevel;
    let inst: FactoryComputer | undefined;
    let host!: fc.CloudComputer;
    let where!: { cwd?: string };
    let catchUp = false;
    let made: { sessionId?: unknown; sessionSettings?: Session['sessionSettings'] };
    try {
      const r = await this.resolveHost(api, h);
      ({ host, where, instance: inst, catchUp } = r);
      made = await api.post('/sessions', { computerId: host.id, ...where, sessionSettings: h.settings });
      if (typeof made?.sessionId !== 'string' || !made.sessionId) throw new HttpError(502, "Factory made no session (it didn't say which)");
    } catch (err) {
      h.floor.cloud.release(deskId);
      if (inst) await this.deleteInstance(api, inst.id);
      throw err;
    }
    const envPart = h.env ? { environmentId: h.env.id, environmentName: h.env.name, instance: true as const } : {};
    const place: fc.CloudWorker = { computerId: host.id, computerName: host.name, provider: host.providerType, ...where, autonomy, intro: true, ...envPart, ...(catchUp ? { catchUp: true } : {}) };
    const model = h.model ?? (typeof made.sessionSettings?.model === 'string' ? made.sessionSettings.model : undefined);
    const first = prompt || (h.images.length ? 'See the attached images' : undefined);
    const info = h.floor.cloud.add({ deskId, by, sessionId: made.sessionId, prompt: first, task: first ? fallbackTask(first) : undefined, model, effort, cloud: place });
    this.opts.toast(h.floor.id, `${by} hired ${info.name} on ${fc.cloudBadge(place)}${info.prompt ? ' with a task' : ''}`);
    if (h.floor.cloud.apply<Projection>(info.id, 'stream.meta', { model: made.sessionSettings?.model })?.warn) warnModel(this.opts, h.floor, info);
    if (prompt || h.images.length) void this.send(info.id, prompt, h.images).then((w) => w && this.opts.toast(h.floor.id, `☁ ${info.name} didn't get its first prompt: ${w instanceof Error ? w.message : w}`, 'warn'));
    return h.floor.cloud.get(info.id) ?? info;
  }
  async send(id: string, text: string, images: readonly string[]): Promise<string | Error | undefined> {
    const found = this.find(id);
    if (!found) return 'That worker has gone home';
    const { floor, info } = found;
    const pics = images.slice(0, 10).flatMap((img) => {
      const p = floor.cloud.drops.stagedPicture(img);
      return p ? [{ type: 'base64' as const, data: p.body.toString('base64'), mediaType: MEDIA[p.ext] ?? 'image/png' }] : [];
    });
    floor.unstage(images);
    const message = text.trim() || (pics.length ? 'See the attached images' : '');
    if (!message) return 'Type something to send';
    const api = this.host.api();
    if (!api) return NOT_CONNECTED;
    const sent = floor.cloud.apply<{ token: number; error?: string; intro: boolean; catchUp: boolean }>(id, 'startSend', { message, task: info.task ? undefined : fallbackTask(message), now: this.now() });
    if (!sent || sent.error) return sent?.error ?? 'That worker has gone home';
    const { intro, catchUp, token } = sent;
    const introText = intro ? this.fill('cloud.context', cloudContextVars(floor, info.name, info.cloud!, floor.branch?.(), catchUp)) : '';
    const catchText = catchUp ? this.fill('cloud.environment', { environment: info.cloud!.environmentName ?? 'it was started from', folder: info.cloud!.cwd ?? '.' }) : '';
    const lead = [introText, catchText].filter(Boolean).join('\n\n');
    try {
      await this.whileNew(info, () => api.post(`/sessions/${enc(info.sessionId!)}/messages`, { text: lead ? `${lead}\n\n${message}` : message, ...(pics.length ? { images: pics } : {}) }));
    } catch (err) {
      floor.cloud.apply(id, 'endSend', { token, error: err instanceof Error ? err.message : String(err) });
      return err as Error;
    }
    floor.cloud.apply(id, 'endSend', { token });
    this.host.pollSoon();
  }
  async sendHome(id: string, deleteSession: boolean): Promise<{ note?: string; error?: string }> {
    const found = this.find(id);
    if (!found) return {};
    const { floor, info } = found;
    floor.cloud.remove(id);
    void this.stream?.sync();
    const sid = info.sessionId;
    if (!sid) return {};
    this.threads.forget(sid);
    const {
      instance: inst,
      busy,
      contact,
      interrupt: shouldInterrupt,
    } = policy.call<{ instance: boolean; busy: boolean; contact: boolean; interrupt: boolean }>('cloud.policy.depart', { status: info.status, instance: info.cloud?.instance, deleteSession });
    if (!contact) return {};
    const api = this.host.api();
    if (!api)
      return {
        error: inst
          ? `☁ The office isn't connected to Factory, so ${info.name}'s computer ${info.cloud?.computerName} is still there: delete it in Factory`
          : `☁ The office isn't connected to Factory, so ${info.name}'s session ${deleteSession ? 'is still there' : 'keeps going'} on ${info.cloud?.computerName ?? 'Factory'}`,
      };
    const p = `/sessions/${enc(sid)}`;
    const asked = this.now();
    const interrupt = () => this.whileNew(info, () => api.post(`${p}/interrupt`, {}));
    let sErr: string | undefined;
    try {
      if (shouldInterrupt) await interrupt();
      if (deleteSession) await this.whileNew(info, () => api.delete(p));
    } catch (err) {
      if (!alreadyGone(err, info.createdAt, asked)) sErr = (err as Error).message;
    }
    if (inst) {
      const name = info.cloud?.computerName ?? 'computer';
      if (!(await this.deleteInstance(api, info.cloud!.computerId))) {
        if (busy) await interrupt().catch(() => undefined);
        return { error: `☁ Couldn't delete ${info.name}'s computer ${name}: delete it at app.factory.ai${sErr ? `. Its session: ${sErr}` : ''}` };
      }
      if (sErr) return { error: `☁ ${info.name}'s computer ${name} was deleted, but its session wasn't: ${sErr}` };
      return { note: deleteSession ? `🗑️ ${info.name}'s computer ${name} and its session were deleted` : `🗑️ ${info.name}'s computer ${name} was deleted; its session stays archived in Factory` };
    }
    return sErr ? { error: `☁ ${info.name}'s session: ${sErr}` } : { note: deleteSession ? `🗑️ ${info.name}'s Factory session was deleted` : `☁ ${info.name}'s session was stopped; it stays in Factory's sessions` };
  }
  private async pollOne(api: FactoryApi, floor: CloudFloor, info: WorkerInfo, at: number, revision: number, computer?: string) {
    const { cloud } = floor;
    const { id } = info;
    const sid = info.sessionId!;
    let s: Session;
    try {
      s = await api.get<Session>(`/sessions/${enc(sid)}`);
    } catch (err) {
      if (err instanceof FactoryError && err.status === 404 && cloud.apply(id, 'poll.gone', { at, revision, now: this.now() })) {
        this.opts.onThreadChange?.(id);
        return;
      }
      throw err;
    }
    if (this.stream && cloud.apply(id, 'poll.sample', { revision })) {
      const sample = await this.stream.workingState(sid);
      if (sample && cloud.apply(id, 'poll.state', { state: sample.workingState, background: sample.activity === backgroundActivity, revision, now: this.now() })) this.opts.onThreadChange?.(id);
    }
    const seen = { count: Number(s?.messageCount) || 0, updatedAt: Number(s?.updatedAt) || 0 };
    const detail = () => ({
      at,
      revision,
      seen,
      computer,
      session: { status: s?.status, title: s?.title, sessionSettings: { model: s?.sessionSettings?.model, reasoningEffort: s?.sessionSettings?.reasoningEffort } },
      now: this.now(),
      healthy: this.stream?.healthy(sid),
    });
    const inspect = cloud.apply<{ skip?: boolean; read?: boolean }>(id, 'poll.inspect', detail());
    if (!inspect || inspect.skip) return;
    let messages: unknown[] | undefined;
    if (inspect.read)
      try {
        const r = await api.get<{ messages?: unknown[] }>(`/sessions/${enc(sid)}/messages`, { limit: 20 });
        messages = Array.isArray(r?.messages) ? r.messages : undefined;
      } catch {}
    const result = cloud.apply<Projection>(id, 'poll.apply', { ...detail(), messages: messages?.map(projectMessage) });
    if (result?.warn) warnModel(this.opts, floor, info);
    if (messages && result) {
      this.threads.absorb(sid, messages);
      if (!result.skip) {
        const frame = cloudScreen(mergeMessages([], list(messages, messageOf)));
        if (frame) cloud.setScreen(id, frame);
      }
    }
    if (messages || result?.changed) this.opts.onThreadChange?.(id);
  }
  async poll(api: FactoryApi): Promise<void> {
    void this.stream?.sync();
    const now = this.now();
    const jobs: Promise<void>[] = [];
    const comps = this.opts.computers();
    for (const floor of this.opts.floors())
      for (const info of floor.cloud.list()) {
        if (!info.sessionId) continue;
        const comp = comps && anyComputer(comps, info.cloud?.computerId);
        const plan = floor.cloud.apply<{ revision: number; broken?: boolean }>(info.id, 'poll.begin', {
          now,
          healthy: this.stream?.healthy(info.sessionId),
          missing: !!comps?.fetchedAt && !comps.error && !comp,
          errorName: comp?.status === 'error' ? comp.name : undefined,
        });
        if (plan?.broken) {
          this.opts.onThreadChange?.(info.id);
          jobs.push(Promise.resolve());
        } else if (plan) jobs.push(this.pollOne(api, floor, info, now, plan.revision, comp?.name));
      }
    if (!jobs.length) return void (!this.slice.fetchedAt && this.set({ fetchedAt: now, error: undefined }));
    const results = await Promise.allSettled(jobs);
    const failed = results.flatMap((r) => (r.status === 'rejected' ? [r.reason as Error] : []));
    const rejected = failed.find((e) => e instanceof FactoryError && e.status === 401);
    if (rejected) throw rejected;
    if (failed.length === results.length) throw failed[0];
    this.set({ fetchedAt: now, error: failed.length ? failed[0].message : undefined });
  }
}
export function mountCloud(registry: FactoryRegistry, opts: Omit<CloudOptions, 'computers' | 'environments' | 'computerMade' | 'computerDeleted'>) {
  const feature = registry.register(
    (host) =>
      new CloudFeature(host, {
        ...opts,
        computers: () => registry.feature('computers')?.state(),
        environments: () => registry.feature('environments')?.state(),
        computerMade: (c) => (registry.feature('computers') as ComputersFeature | undefined)?.track(c),
        computerDeleted: (id) => (registry.feature('computers') as ComputersFeature | undefined)?.forget(id),
      }),
  ) as CloudFeature;
  const errStr = (err: unknown, fb: string) => (err instanceof Error ? err.message : fb);
  const message = (msg: WorkerMsg, ctx: CloudMessageContext): boolean => {
    const found = feature.find(msg.workerId);
    if (!found) return false;
    const { floor, info } = found;
    if (msg.t === 'worker.attach') void (floor.cloud.attach(info.id, ctx.client), ctx.done?.(undefined, info.id));
    else if (msg.t === 'worker.detach') void (floor.cloud.detach(info.id, ctx.client), ctx.done?.(undefined, info.id));
    else if (msg.t === 'worker.kill') {
      opts.toast(floor.id, `${ctx.who} sent ${info.name} home`);
      void feature.sendHome(info.id, msg.deleteSession === true).then(
        ({ note, error }) => {
          if (note) opts.toast(floor.id, note);
          if (error) opts.toast(floor.id, error, 'warn');
          ctx.done?.(error, info.id);
        },
        (e) => ctx.done?.(errStr(e, 'The office could not confirm sending the worker home.'), info.id),
      );
    } else if (msg.t === 'worker.prompt') {
      const issue = Number.isInteger(msg.issue) && (msg.issue as number) > 0 ? (msg.issue as number) : undefined;
      void feature.send(info.id, str(msg.prompt, 20_000), imageIds(msg.images)).then(
        (why) => {
          if (why) {
            const error = why instanceof Error ? why.message : why;
            return ctx.warn(error), ctx.done?.(error, info.id);
          }
          ctx.done?.(undefined, info.id);
          if (issue) void (opts.toast(floor.id, `${ctx.who} handed issue #${issue} to ${info.name}`), ctx.takeIssue?.(issue));
        },
        (e) => ctx.done?.(errStr(e, 'The office could not confirm the prompt.'), info.id),
      );
    } else if (msg.t === 'worker.interrupt') {
      const api = feature.api();
      if (!api) void (ctx.warn(NOT_CONNECTED), ctx.done?.(NOT_CONNECTED, info.id));
      else
        void feature.interrupt(api, info.id).then(
          () => ctx.done?.(undefined, info.id),
          (e) => {
            const why = `☁ Couldn't interrupt ${info.name}: ${errStr(e, 'Factory did not answer')}`;
            void (ctx.warn(why), ctx.done?.(why, info.id));
          },
        );
    } else if (msg.t === 'worker.answer') {
      const hasChoice = typeof msg.choice === 'number';
      const hasChoices = Array.isArray(msg.choices) && msg.choices.every((n) => typeof n === 'number');
      const hasText = typeof msg.text === 'string';
      const error = policy.call<string | null>('cloud.question.validate', msg);
      if (error) ctx.done?.(error, info.id);
      else
        void feature.answer(info.id, msg.menu, { ...(hasChoice ? { choice: msg.choice } : {}), ...(hasChoices ? { choices: msg.choices } : {}), ...(hasText ? { text: msg.text } : {}) }).then(
          (why) => ctx.done?.(why, info.id),
          () => ctx.done?.('The office could not confirm the answer.', info.id),
        );
    } else if (msg.t === 'worker.resume') void (ctx.warn(`☁ Checking ${info.name}'s session on Factory again`), feature.recheck(info.id), ctx.done?.(undefined, info.id));
    else if (msg.t === 'term.input' || msg.t === 'term.resize' || msg.t === 'changes.unwatch') ctx.done?.(`${info.name} has no local terminal.`, info.id);
    else {
      const error = cloudRefusal(info, msg.t);
      void (ctx.warn(error), ctx.done?.(error, info.id));
    }
    return true;
  };
  const withApi = async <T>(fn: (api: FactoryApi) => Promise<T>): Promise<T | string> => {
    const api = feature.api();
    if (!api) return NOT_CONNECTED;
    try {
      return await fn(api);
    } catch (e) {
      return errStr(e, 'Factory did not answer');
    }
  };
  return {
    feature,
    message,
    hire: (body: Record<string, unknown>, by: string) => withApi((api) => feature.hire(api, body, by)),
    prepareSsh: (body: Record<string, unknown>) => withApi((api) => feature.prepareSsh(api, body)),
    releaseSsh: async (t: fc.SshWorker): Promise<string | undefined> =>
      !t.instance
        ? undefined
        : !feature.api()
          ? `☁ ${t.computerName} is still there: connect the office to Factory and delete the computer`
          : (await feature.releaseSsh(feature.api()!, t))
            ? undefined
            : `☁ Couldn't delete ${t.computerName} on Factory`,
    find: (id: string) => feature.find(id),
    thread: (id: string, before?: number) => feature.thread(id, before),
  };
}
