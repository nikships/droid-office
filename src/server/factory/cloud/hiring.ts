import { randomBytes } from 'node:crypto';
import { CLOUD_INSTANCE_MAX_MS, canHost, cloudBadge, officeAutonomy, sessionCwd, type CloudComputer, type CloudWorker, type SshWorker } from '../../../shared/factory-cloud.js';
import { anyComputer, computerOf, type FactoryComputer } from '../../../shared/factory-computers.js';
import { ENV_PHASE_WORD, canStartFrom, environmentPhase, instanceName, repoFolder } from '../../../shared/factory-environments.js';
import { isAgentEffort, type WorkerInfo } from '../../../shared/protocol.js';
import { fallbackTask } from '../../tasks.js';
import { FactoryError, type FactoryApi } from '../api.js';
import { HttpError, badRequest, str } from '../feature.js';
import { MODEL_MAX, PROMPT_MAX, imageIds, reportModel } from './session-data.js';
import type { CloudOptions, Session } from './types.js';

/** How often a computer started from an Environment is read while it comes up (they usually take seconds). */
const INSTANCE_EVERY_MS = 2000;

/** Resolves or provisions the host for a cloud/SSH worker and makes cloud sessions. */
export class CloudHiring {
  constructor(
    private opts: CloudOptions,
    private now: () => number,
    private send: (id: string, text: string, images: readonly string[]) => Promise<string | Error | undefined>,
  ) {}

  private computer(id: string): CloudComputer | undefined {
    const s = this.opts.computers();
    const c = s && anyComputer(s, id);
    return c && { id: c.id, name: c.name, providerType: c.providerType, status: c.status, remoteUser: c.remoteUser };
  }

  /**
   * A computer of its own for a worker hired on an Environment: unlisted, like the ones Factory's
   * web app starts for a session, and waited for until it's active. Deleted again if it never is.
   */
  private async startInstance(api: FactoryApi, environmentId: string, envName: string): Promise<FactoryComputer> {
    const made = computerOf(await api.post('/computers', { name: instanceName(envName, randomBytes(4).toString('hex')), source: { kind: 'environment', environmentId, isListed: false } }));
    if (!made) throw new HttpError(502, `Factory made no computer from ${envName} (it didn't say which)`);
    const { everyMs, maxMs } = this.opts.instanceWait ?? { everyMs: INSTANCE_EVERY_MS, maxMs: CLOUD_INSTANCE_MAX_MS };
    const until = this.now() + maxMs;
    let c: FactoryComputer = made;
    this.opts.computerMade?.(c);
    try {
      while (c.status !== 'active') {
        if (c.status === 'error') throw new HttpError(502, `${c.name} didn't start from ${envName} on Factory`);
        if (this.now() >= until) throw new HttpError(504, `${c.name} didn't start from ${envName} within ${Math.round(maxMs / 60_000)} minutes`);
        await new Promise((r) => setTimeout(r, everyMs));
        c = computerOf(await api.get(`/computers/${encodeURIComponent(made.id)}`, { includeProvisioningSteps: true })) ?? c;
        this.opts.computerMade?.(c);
      }
    } catch (err) {
      await this.deleteInstance(api, made.id);
      throw err;
    }
    return c;
  }

  /** Deletes a computer the office started for a worker; whether it's gone (a 404 counts). */
  async deleteInstance(api: FactoryApi, id: string): Promise<boolean> {
    try {
      await api.delete(`/computers/${encodeURIComponent(id)}`);
    } catch (err) {
      if (!(err instanceof FactoryError && err.status === 404)) return false;
    }
    this.opts.computerDeleted?.(id);
    return true;
  }

  /** Resolves an SSH worker's computer, starting its Environment instance when requested. */
  async prepareSsh(api: FactoryApi, body: Record<string, unknown>): Promise<SshWorker> {
    const floor = [...this.opts.floors()].find((f) => f.id === str(body.floor, 64));
    if (!floor) throw badRequest('That floor is no longer in the building');
    if (imageIds(body.images).length) throw badRequest('Pictures are not available to SSH workers yet');
    const environmentId = str(body.environmentId, 128);
    const env = environmentId ? this.opts.environments?.()?.items.find((e) => e.id === environmentId) : undefined;
    const existing = environmentId ? undefined : this.computer(str(body.computerId, 128));
    if (environmentId) {
      if (!env) throw badRequest("That Environment isn't on Factory any more");
      if (!canStartFrom(env)) throw badRequest(`${env.name} is ${ENV_PHASE_WORD[environmentPhase(env)].toLowerCase()}: a computer starts from an Environment once it has built`);
    } else {
      if (!existing) throw badRequest("That computer isn't on Factory any more");
      if (!canHost(existing)) throw badRequest(`${existing.name} is ${existing.status}: only an active computer can take a worker`);
    }
    const model = str(body.model, MODEL_MAX + 1) || undefined;
    if (model && (model.length > MODEL_MAX || /[\s\p{Cc}]/u.test(model))) throw badRequest('That model id is not valid');
    if (model?.startsWith('custom:')) throw badRequest("Your own (BYOK) models only run on this machine: pick one of Factory's for an SSH worker");
    const typedCwd = str(body.cwd, 5000);
    const probe = existing ?? (env ? { name: env.name, providerType: 'e2b', remoteUser: 'factory-user' } : undefined);
    if (!probe) throw badRequest("That computer isn't on Factory any more");
    const typedWhere = sessionCwd(typedCwd, probe);
    if (typeof typedWhere === 'string') throw badRequest(typedWhere);
    let where = typedWhere;
    let instance: FactoryComputer | undefined;
    try {
      let resolved = existing;
      if (env) {
        instance = await this.startInstance(api, env.id, env.name);
        resolved = { id: instance.id, name: instance.name, providerType: instance.providerType, status: instance.status, remoteUser: instance.remoteUser };
        const typed = sessionCwd(typedCwd, resolved);
        if (typeof typed === 'string') throw badRequest(typed);
        const dir = typed.cwd ? undefined : repoFolder(instance.repos, floor.repo);
        where = dir ? { cwd: dir } : typed;
      }
      if (!resolved) throw badRequest("That computer isn't on Factory any more");
      return {
        computerId: resolved.id,
        computerName: resolved.name,
        provider: resolved.providerType,
        ...where,
        ...(resolved.remoteUser ? { remoteUser: resolved.remoteUser } : {}),
        ...(env ? { environmentId: env.id, environmentName: env.name, instance: true } : {}),
      };
    } catch (err) {
      if (instance) await this.deleteInstance(api, instance.id);
      throw err;
    }
  }

  /** Deletes an Environment instance owned by an SSH worker. */
  async releaseSsh(api: FactoryApi, target: SshWorker): Promise<boolean> {
    return !target.instance || this.deleteInstance(api, target.computerId);
  }

  /** Makes the session on the computer, seats the worker, then sends it its first prompt. */
  async hire(api: FactoryApi, body: Record<string, unknown>, by: string): Promise<WorkerInfo> {
    const floor = [...this.opts.floors()].find((f) => f.id === str(body.floor, 64));
    if (!floor) throw badRequest('That floor is no longer in the building');
    const images = imageIds(body.images);
    const deskId = str(body.deskId, 32);
    const environmentId = str(body.environmentId, 128);
    const env = environmentId ? this.opts.environments?.()?.items.find((e) => e.id === environmentId) : undefined;
    let computer = environmentId ? undefined : this.computer(str(body.computerId, 128));
    // A hire that fails leaves its pictures staged: the dialog stays open to try again, and drops them when it closes.
    if (environmentId) {
      if (!env) throw badRequest("That Environment isn't on Factory any more");
      if (!canStartFrom(env)) throw badRequest(`${env.name} is ${ENV_PHASE_WORD[environmentPhase(env)].toLowerCase()}: a computer starts from an Environment once it has built`);
    } else {
      if (!computer) throw badRequest("That computer isn't on Factory any more");
      if (!canHost(computer)) throw badRequest(`${computer.name} is ${computer.status}: only an active computer can take a session`);
    }
    const typedCwd = str(body.cwd, 5000);
    // On an Environment the folder is checked again against the computer once it's started; this
    // catches a folder that's wrong on any computer before one is started for nothing.
    const typedWhere = sessionCwd(typedCwd, computer ?? { name: env!.name, providerType: 'e2b', remoteUser: 'factory-user' });
    if (typeof typedWhere === 'string') throw badRequest(typedWhere);
    const model = str(body.model, MODEL_MAX + 1) || undefined;
    if (model && (model.length > MODEL_MAX || /[\s\p{Cc}]/u.test(model))) throw badRequest('That model id is not valid');
    if (model?.startsWith('custom:')) throw badRequest("Your own (BYOK) models only run on this machine: pick one of Factory's for a cloud worker");
    const effort = isAgentEffort(body.effort) ? body.effort : undefined;
    const prompt = str(body.prompt, PROMPT_MAX);
    const held = floor.cloud.hold(deskId);
    if (held) throw badRequest(held);
    const autonomy = officeAutonomy(this.opts.agentArgs);
    let where: { cwd?: string } = typedWhere;
    let instance: FactoryComputer | undefined;
    let catchUp = false;
    let made: { sessionId?: unknown; sessionSettings?: Session['sessionSettings'] };
    try {
      if (env) {
        instance = await this.startInstance(api, env.id, env.name);
        computer = { id: instance.id, name: instance.name, providerType: instance.providerType, status: instance.status, remoteUser: instance.remoteUser };
        const typed = sessionCwd(typedCwd, computer);
        if (typeof typed === 'string') throw badRequest(typed);
        // Left empty: the floor's repository's clone, where the Environment put it.
        const dir = typed.cwd ? undefined : repoFolder(instance.repos, floor.repo);
        where = dir ? { cwd: dir } : typed;
        catchUp = !!dir;
      }
      made = await api.post('/sessions', {
        computerId: computer!.id,
        ...where,
        sessionSettings: { interactionMode: 'auto', autonomyLevel: autonomy, ...(model ? { model } : {}), ...(effort ? { reasoningEffort: effort } : {}) },
      });
      if (typeof made?.sessionId !== 'string' || !made.sessionId) throw new HttpError(502, "Factory made no session (it didn't say which)");
    } catch (err) {
      floor.cloud.release(deskId);
      if (instance) await this.deleteInstance(api, instance.id);
      throw err;
    }
    const host = computer!;
    const place: CloudWorker = {
      computerId: host.id,
      computerName: host.name,
      provider: host.providerType,
      ...where,
      autonomy,
      intro: true,
      ...(env ? { environmentId: env.id, environmentName: env.name, instance: true } : {}),
      ...(catchUp ? { catchUp: true } : {}),
    };
    const info = floor.cloud.add({
      deskId,
      by,
      sessionId: made.sessionId as string,
      prompt: prompt || (images.length ? 'See the attached images' : undefined),
      model: model ?? (typeof made.sessionSettings?.model === 'string' ? made.sessionSettings.model : undefined),
      effort,
      cloud: place,
    });
    if (info.prompt) {
      const task = fallbackTask(info.prompt);
      floor.cloud.update(info.id, (i) => {
        i.task = task;
      });
    }
    this.opts.toast(floor.id, `${by} hired ${info.name} on ${cloudBadge(place)}${info.prompt ? ' with a task' : ''}`);
    reportModel(this.opts, floor, info, made.sessionSettings?.model);
    if (prompt || images.length) {
      void this.send(info.id, prompt, images).then((why) => {
        if (why) this.opts.toast(floor.id, `☁ ${info.name} didn't get its first prompt: ${why instanceof Error ? why.message : why}`, 'warn');
      });
    }
    return floor.cloud.get(info.id) ?? info;
  }
}
