import type { Menu } from '../../shared/asks.js';
import { emptyCloud, type CloudWorker, type SshWorker } from '../../shared/factory-cloud.js';
import { forgeOf, forgeWords, repoWebUrl } from '../../shared/floors.js';
import { PROMPTS, fillPrompt, forgeVars, type PromptVars } from '../../shared/prompts.js';
import type { WorkerInfo } from '../../shared/protocol.js';
import { fallbackTask } from '../tasks.js';
import type { ThreadPage } from '../worker-thread.js';
import { FactoryError, type FactoryApi } from './api.js';
import type { AskReply } from './cloud-ask.js';
import type { CloudStream } from './cloud-stream.js';
import type { CloudThreadReader } from './cloud-thread.js';
import { CloudHiring } from './cloud/hiring.js';
import { CloudLiveSessions } from './cloud/live-sessions.js';
import { cloudMessageHandler } from './cloud/messages.js';
import { pollSession } from './cloud/poll-session.js';
import { MAX_IMAGES, PROMPT_MAX, clip, imageIds } from './cloud/session-data.js';
import type { CloudFloor, CloudOptions } from './cloud/types.js';
import type { ComputersFeature } from './computers.js';
import { SliceFeature, badRequest, notFound, str, type FactoryRoute, type FeatureHost } from './feature.js';
import { alreadyGone, whileNew } from './new-session.js';
import type { FactoryRegistry } from './registry.js';
import type { SessionsFeature } from './sessions.js';

export { cloudRefusal } from './cloud/messages.js';
export type { CloudFloor, CloudMessageContext, CloudOptions } from './cloud/types.js';

// Cloud workers (docs/factory.md): office workers whose Droid session runs on one of the account's
// Factory computers. Hiring makes the session (POST /sessions) and sends the first prompt as its
// first message; after that the office polls each one's session (quickly while it works, slowly at
// rest) and acts its status and latest tool call out at its desk, like a local worker's. Each floor
// keeps its own (cloud-workers.ts); this is the part that talks to Factory.

/** How often a resting cloud worker's session is read: someone may type to it in Factory's web app. */
const IDLE_EVERY_MS = 60_000;

/**
 * What cloud.context fills in for a cloud worker: its floor, the repository, where its session starts
 * and the branch to build on. `clone` is a session started in the repository's clone on its Environment's computer.
 */
function cloudContextVars(floor: Pick<CloudFloor, 'name' | 'repo'>, name: string, c: CloudWorker, branch: string | undefined, clone: boolean): PromptVars {
  const repo = floor.repo;
  const forge = forgeOf(repo);
  const w = forgeWords(forge);
  const url = repo ? repoWebUrl(repo) : '';
  const folder = c.cwd ? `\`${c.cwd}\`` : "the computer's home folder";
  let where = `Your session starts in ${folder}.`;
  if (repo && clone) where = `Your session starts in ${folder}, the repository's clone on this computer.`;
  else if (repo && c.cwd) where = `Your session starts in ${folder}. If it isn't a clone of ${repo}, find the repository's clone on this computer or clone ${url}, and work there.`;
  else if (repo) where = `Your session starts in ${folder}, which may not hold the repository: find its clone on this computer, or clone ${url}, and work there.`;
  return {
    ...forgeVars(forge),
    name,
    floor: floor.name,
    computer: c.computerName,
    repo: repo ?? '',
    url,
    branch: branch ?? '',
    folder: c.cwd ?? '',
    repository: repo ? `Repository: ${repo} on ${w.site} (${url}). Use \`${w.cli}\` for its issues and ${w.pull}s.` : '',
    where,
    base: branch ? `Base new work and ${w.pull}s on \`${branch}\`, the floor branch, unless the task names another.` : '',
  };
}

type Picture = { type: 'base64'; data: string; mediaType: string };

const MEDIA: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };

/** The cloud slice, and the poller and routes of every floor's cloud workers. */
export class CloudFeature extends SliceFeature<'cloud'> {
  readonly interval = IDLE_EVERY_MS;
  readonly fastInterval = 4000;
  /** Workers to read on the next poll whatever their clock says (just prompted, interrupted, asked to check again). */
  private due = new Set<string>();
  private now: () => number;
  /** Each cloud worker's Thread, read from its session's messages (cloud-thread.ts). */
  readonly threads: CloudThreadReader;
  readonly stream?: CloudStream;
  private readonly liveSessions: CloudLiveSessions;
  private readonly hiring: CloudHiring;

  readonly routes: readonly FactoryRoute[] = [
    {
      // Hire a cloud worker: { floor, deskId, computerId | environmentId, cwd?, prompt?, model?, effort?, images? }.
      method: 'POST',
      path: '/hire',
      handle: async ({ api, json, by }) => {
        const body = await json<Record<string, unknown>>();
        const worker = await this.hire(api, body, by);
        return { worker };
      },
    },
    {
      // A message to a cloud worker's session: { text, images? }.
      method: 'POST',
      path: '/:id/message',
      handle: async ({ params, json }) => {
        const body = await json<{ text?: unknown; images?: unknown }>();
        const why = await this.send(params.id, str(body.text, PROMPT_MAX), imageIds(body.images));
        if (why) throw typeof why === 'string' ? badRequest(why) : why;
        return { ok: true };
      },
    },
    {
      method: 'POST',
      path: '/:id/interrupt',
      handle: async ({ api, params }) => {
        await this.interrupt(api, params.id);
        return { ok: true };
      },
    },
  ];

  constructor(
    host: FeatureHost,
    private opts: CloudOptions,
  ) {
    super('cloud', host, emptyCloud);
    this.now = opts.now ?? Date.now;
    this.liveSessions = new CloudLiveSessions(
      () => host.api(),
      opts,
      this.now,
      (id) => this.find(id),
    );
    this.threads = this.liveSessions.threads;
    this.stream = this.liveSessions.stream;
    this.hiring = new CloudHiring(opts, this.now, (id, text, images) => this.send(id, text, images));
  }

  /** Immediate credential invalidation, including rejection while the registry stops polling. */
  connectionChanged(): void {
    void this.stream?.sync();
  }

  override reset(): void {
    this.stream?.reset();
    this.threads.clear();
    super.reset();
  }

  stop(): void {
    this.stream?.stop();
    this.liveSessions.stop();
  }

  /**
   * The owner's answer to the question a cloud worker's menu shows: held until the last question is
   * answered, then all of them go to its session together. Undefined when it was taken, else why not.
   */
  answer(id: string, shown: Menu, reply: AskReply): Promise<string | undefined> {
    return this.liveSessions.answer(id, shown, reply);
  }

  /** The office's Factory API now, if it's connected. */
  api(): FactoryApi | undefined {
    return this.host.api();
  }

  private streamState(id: string, state: unknown): void {
    this.liveSessions.streamState(id, state);
  }

  private streamEvent(id: string, n: Record<string, unknown>): void {
    this.liveSessions.streamEvent(id, n);
  }

  /** Stops the turn a cloud worker's session is in. */
  async interrupt(api: FactoryApi, id: string): Promise<void> {
    const found = this.find(id);
    if (!found?.info.sessionId) throw notFound('No such cloud worker');
    const sid = found.info.sessionId;
    await this.whileNew(found.info, () => api.post(`/sessions/${encodeURIComponent(sid)}/interrupt`, {}));
    this.recheck(found.info.id);
  }

  /** A page of a cloud worker's Thread, as `thread.read` answers it; undefined when it isn't one. */
  thread(id: string, before?: number): Promise<ThreadPage> | undefined {
    const found = this.find(id);
    if (!found) return undefined;
    const { info } = found;
    void this.stream?.sync();
    if (!info.sessionId) return Promise.resolve({ entries: [], hasMore: false, error: `${info.name} has no Factory session` });
    return this.threads.read({ sessionId: info.sessionId, createdAt: info.createdAt, busy: info.status === 'working' || info.status === 'starting' }, before);
  }

  /** The floor a cloud worker sits on, and the worker. */
  find(id: string): { floor: CloudFloor; info: WorkerInfo } | undefined {
    for (const floor of this.opts.floors()) {
      const info = floor.cloud.get(id);
      if (info) return { floor, info };
    }
    return undefined;
  }

  busy(): boolean {
    const now = this.now();
    for (const f of this.opts.floors()) for (const w of f.cloud.list()) if (w.status === 'working' || w.status === 'starting' || this.awaitingReply(f, w.id, now)) return true;
    return false;
  }

  /** Its turn ended before its reply could be read, and the office still looks for it. */
  private awaitingReply(floor: CloudFloor, id: string, now: number): boolean {
    const by = floor.cloud.turn(id)?.replyBy;
    return by !== undefined && now < by;
  }

  /** `call` on a worker's session, tried again for a while when it 404s because the session was only just made. */
  private whileNew<T>(info: WorkerInfo, call: () => Promise<T>): Promise<T> {
    return whileNew(info.createdAt, call, { now: this.now, ...this.opts.retry });
  }

  /** Reads a worker's session on the next poll, which comes right away. */
  recheck(id: string) {
    this.due.add(id);
    this.host.pollSoon();
  }

  /** Resolves an SSH worker's computer, starting its Environment instance when requested. */
  prepareSsh(api: FactoryApi, body: Record<string, unknown>): Promise<SshWorker> {
    return this.hiring.prepareSsh(api, body);
  }

  /** Deletes an Environment instance owned by an SSH worker. */
  releaseSsh(api: FactoryApi, target: SshWorker): Promise<boolean> {
    return this.hiring.releaseSsh(api, target);
  }

  /** Makes the session on the computer, seats the worker, then sends it its first prompt. */
  hire(api: FactoryApi, body: Record<string, unknown>, by: string): Promise<WorkerInfo> {
    return this.hiring.hire(api, body, by);
  }

  /** What goes before the first message to every cloud worker: where it is and what it works on (cloud.context). */
  private contextNote(floor: CloudFloor, name: string, c: CloudWorker, clone: boolean): string {
    const vars = cloudContextVars(floor, name, c, floor.branch?.(), clone);
    return (this.opts.prompt ? this.opts.prompt('cloud.context', vars) : fillPrompt(PROMPTS['cloud.context'].text, vars)).trim();
  }

  /** What goes before the first message to a worker whose clone is from its Environment's build (cloud.environment). */
  private catchUpNote(c: CloudWorker): string {
    const vars = { environment: c.environmentName ?? 'it was started from', folder: c.cwd ?? '.' };
    return (this.opts.prompt ? this.opts.prompt('cloud.environment', vars) : fillPrompt(PROMPTS['cloud.environment'].text, vars)).trim();
  }

  /** Sends a message to a cloud worker's session; why not, or undefined once Factory has it. */
  async send(id: string, text: string, images: readonly string[]): Promise<string | Error | undefined> {
    const found = this.find(id);
    if (!found) return 'That worker has gone home';
    const { floor, info } = found;
    const pictures: Picture[] = [];
    for (const imageId of images.slice(0, MAX_IMAGES)) {
      const p = floor.cloud.drops.stagedPicture(imageId);
      if (p) pictures.push({ type: 'base64', data: p.body.toString('base64'), mediaType: MEDIA[p.ext] ?? 'image/png' });
    }
    floor.unstage(images);
    const message = text.trim() || (pictures.length ? 'See the attached images' : '');
    if (!message) return 'Type something to send';
    const api = this.host.api();
    if (!api) return "The office isn't connected to Factory: connect it in ⚙️ Settings → Connections";
    if (info.cloud?.error) return `${info.name} can't take prompts right now: ${info.cloud.error}`;
    const before = info.status;
    const intro = info.cloud?.intro === true;
    const catchUp = info.cloud?.catchUp === true;
    const lead = [intro ? this.contextNote(floor, info.name, info.cloud!, catchUp) : '', catchUp ? this.catchUpNote(info.cloud!) : ''].filter(Boolean).join('\n\n');
    const was = floor.cloud.turn(id) ?? {};
    const count = floor.cloud.seen(id)?.count ?? 0;
    floor.cloud.update(id, (i, w) => {
      // Cleared before the message goes, so a second one sent meanwhile doesn't carry the notes too.
      if (i.cloud) {
        delete i.cloud.intro;
        delete i.cloud.catchUp;
      }
      w.turn = { sentAt: this.now(), countAtSend: count };
      i.activity = clip(message, 80);
      i.lastInputAt = this.now();
      if (!i.task) i.task = fallbackTask(message);
      if (!i.prompt) i.prompt = message;
    });
    floor.cloud.setStatus(id, 'working');
    try {
      // The answer's own "running" doesn't count as seeing the turn run: a read right after it can still
      // say idle from before the message, which would end the turn before it began.
      await this.whileNew(info, () => api.post<{ status?: unknown }>(`/sessions/${encodeURIComponent(info.sessionId!)}/messages`, { text: lead ? `${lead}\n\n${message}` : message, ...(pictures.length ? { images: pictures } : {}) }));
    } catch (err) {
      floor.cloud.update(id, (i, w) => {
        w.turn = was;
        if (intro && i.cloud) i.cloud.intro = true;
        if (catchUp && i.cloud) i.cloud.catchUp = true;
        i.activity = clip(`Couldn't send: ${(err as Error).message}`, 80);
      });
      floor.cloud.setStatus(id, before === 'starting' ? 'idle' : before);
      return err as Error;
    }
    this.recheck(id);
    return undefined;
  }

  /**
   * Sends a cloud worker home: it leaves its desk now, its session is interrupted when it's working,
   * and deleted when `deleteSession` (otherwise it stays on the Factory account). A computer the
   * office started for it from an Environment is deleted too (its sessions are archived with it).
   * Resolves to what to tell the floor about the session, if anything.
   */
  async sendHome(id: string, deleteSession: boolean): Promise<{ note?: string; error?: string }> {
    const found = this.find(id);
    if (!found) return {};
    const { floor, info } = found;
    floor.cloud.remove(id);
    void this.stream?.sync();
    this.due.delete(id);
    const sid = info.sessionId;
    if (sid) this.liveSessions.forget(sid);
    const instance = info.cloud?.instance === true;
    const busy = info.status === 'working' || info.status === 'starting';
    if (!sid || (!instance && !busy && !deleteSession)) return {};
    const api = this.host.api();
    if (!api) {
      if (instance) return { error: `☁ The office isn't connected to Factory, so ${info.name}'s computer ${info.cloud?.computerName} is still there: delete it in Factory` };
      return { error: `☁ The office isn't connected to Factory, so ${info.name}'s session ${deleteSession ? 'is still there' : 'keeps going'} on ${info.cloud?.computerName ?? 'Factory'}` };
    }
    const path = `/sessions/${encodeURIComponent(sid)}`;
    const asked = this.now();
    const interrupt = () => this.whileNew(info, () => api.post(`${path}/interrupt`, {}));
    let sessionError: string | undefined;
    try {
      // Deleting its computer stops the session anyway.
      if (busy && !instance) await interrupt();
      if (deleteSession) await this.whileNew(info, () => api.delete(path));
    } catch (err) {
      // A 404 for a session past its first moments: it's gone already, which is what was wanted.
      if (!alreadyGone(err, info.createdAt, asked)) sessionError = (err as Error).message;
    }
    if (deleteSession && !sessionError) this.opts.sessionDeleted?.(sid);
    if (instance) {
      // Its computer goes whatever happened to the session: it was started for this worker alone.
      const name = info.cloud?.computerName ?? 'computer';
      if (!(await this.hiring.deleteInstance(api, info.cloud!.computerId))) {
        // The computer stays, so a session at work there would carry on: stop it.
        if (busy) await interrupt().catch(() => undefined);
        return { error: `☁ Couldn't delete ${info.name}'s computer ${name}: delete it in the Computers window${sessionError ? `. Its session: ${sessionError}` : ''}` };
      }
      if (sessionError) return { error: `☁ ${info.name}'s computer ${name} was deleted, but its session wasn't: ${sessionError}` };
      return { note: deleteSession ? `🗑️ ${info.name}'s computer ${name} and its session were deleted` : `🗑️ ${info.name}'s computer ${name} was deleted; its session stays archived in Factory` };
    }
    if (sessionError) return { error: `☁ ${info.name}'s session: ${sessionError}` };
    if (deleteSession) return { note: `🗑️ ${info.name}'s Factory session was deleted` };
    return { note: `☁ ${info.name}'s session was stopped; it stays in Factory's sessions` };
  }

  /** Reads every cloud worker's session that's due: each working one at every poll, the rest on the slow clock. */
  async poll(api: FactoryApi): Promise<void> {
    void this.stream?.sync();
    const now = this.now();
    const jobs: Promise<void>[] = [];
    for (const floor of this.opts.floors()) {
      for (const info of floor.cloud.list()) {
        if (!info.sessionId) continue;
        const busy = info.status === 'working' || info.status === 'starting' || this.awaitingReply(floor, info.id, now);
        const wait = busy && !this.liveSessions.live(info.sessionId, floor.cloud.turn(info.id)) ? 0 : IDLE_EVERY_MS - this.fastInterval;
        if (!this.due.delete(info.id) && now - floor.cloud.polledAt(info.id) < wait) continue;
        jobs.push(pollSession(this.opts, this.liveSessions, api, floor, info, now));
      }
    }
    if (!jobs.length) {
      if (!this.slice.fetchedAt) this.set({ fetchedAt: now, error: undefined });
      return;
    }
    const results = await Promise.allSettled(jobs);
    const failed = results.flatMap((r) => (r.status === 'rejected' ? [r.reason as Error] : []));
    const rejected = failed.find((e) => e instanceof FactoryError && e.status === 401);
    if (rejected) throw rejected;
    // Some answered: the ones that didn't keep their last status and try again next time.
    if (failed.length === results.length) throw failed[0];
    this.set({ fetchedAt: now, error: failed.length ? failed[0].message : undefined });
  }
}

/**
 * Cloud workers in the office: the feature registered with the Factory registry, and what server.ts
 * calls for a ws message about one. Returns undefined when `workerId` isn't a cloud worker's.
 */
export function mountCloud(registry: FactoryRegistry, opts: Omit<CloudOptions, 'computers' | 'environments' | 'computerMade' | 'computerDeleted'>) {
  const feature = registry.register(
    (host) =>
      new CloudFeature(host, {
        ...opts,
        computers: () => registry.feature('computers')?.state(),
        environments: () => registry.feature('environments')?.state(),
        computerMade: (c) => (registry.feature('computers') as ComputersFeature | undefined)?.track(c),
        computerDeleted: (id) => (registry.feature('computers') as ComputersFeature | undefined)?.forget(id),
        sessionDeleted: (id) => (registry.feature('sessions') as SessionsFeature | undefined)?.forget(id),
      }),
  ) as CloudFeature;

  const message = cloudMessageHandler(feature, opts);

  /**
   * Hires a cloud worker for a `worker.spawn` with `cloud`, as the hire route does; the worker, or why
   * not. Over the WebSocket, so a companion on another device can hire one too (the route's writes
   * only take the office's own page or a paired phone).
   */
  const hire = async (body: Record<string, unknown>, by: string): Promise<WorkerInfo | string> => {
    const api = feature.api();
    if (!api) return "The office isn't connected to Factory: connect it in ⚙️ Settings → Connections";
    try {
      return await feature.hire(api, body, by);
    } catch (error) {
      return error instanceof Error ? error.message : 'Factory did not answer';
    }
  };

  const prepareSsh = async (body: Record<string, unknown>): Promise<SshWorker | string> => {
    const api = feature.api();
    if (!api) return "The office isn't connected to Factory: connect it in ⚙️ Settings → Connections";
    try {
      return await feature.prepareSsh(api, body);
    } catch (error) {
      return error instanceof Error ? error.message : 'Factory did not answer';
    }
  };
  const releaseSsh = async (target: SshWorker): Promise<string | undefined> => {
    if (!target.instance) return undefined;
    const api = feature.api();
    if (!api) return `☁ ${target.computerName} is still there: connect the office to Factory and delete the computer`;
    return (await feature.releaseSsh(api, target)) ? undefined : `☁ Couldn't delete ${target.computerName} on Factory`;
  };
  return { feature, message, hire, prepareSsh, releaseSsh, find: (id: string) => feature.find(id), thread: (id: string, before?: number) => feature.thread(id, before) };
}
