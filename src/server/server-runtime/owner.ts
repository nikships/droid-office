import { Engine } from '../rust-engine.js';
import type { AsyncLocalStorage } from 'node:async_hooks';
import { WebSocket } from 'ws';
import { OWNER_REPLIES, type OwnerOffice, type OwnerReply } from '../office-mcp/owner.js';
import type { Floor } from '../floor.js';
import type { Orchestrator } from '../orchestrator.js';
import type { WorkerManager } from '../workers.js';
import type { mountFactory } from '../factory/index.js';
import type { mountSubscriptions } from '../subscriptions/index.js';
import type { Subagents } from '../subagents.js';
import type { WorkerLabelPreferences } from '../worker-label-settings.js';
import type { RemoteOffice } from '../remote-office.js';
import type { WorkerThreadReader } from '../worker-thread.js';
import { readHeadBranch } from '../floor-watch.js';
import { buildWorkerInspection, inspectTerminalRetry } from '../worker-status.js';
import { ORCHESTRATOR_ID, type MissionControlState } from '../../shared/mission-control.js';
import { isSubscriptionModel } from '../../shared/subscriptions.js';
import { factoryModelTier } from '../../shared/factory-limits.js';
import type { ClientMsg, WorkerInfo } from '../../shared/protocol.js';
import type { Client } from './client.js';
type OwnerContext = {
  floors: Map<string, Floor>;
  orchestrator: Orchestrator;
  missionState(): MissionControlState;
  workerFloor(id: string): Floor | undefined;
  workersOf(id: string): WorkerManager | undefined;
  cloud: NonNullable<ReturnType<typeof mountFactory>['cloud']>;
  factory: ReturnType<typeof mountFactory>;
  subscriptions: ReturnType<typeof mountSubscriptions>;
  subagents: Subagents;
  labelPreferences: WorkerLabelPreferences;
  remoteOffice: RemoteOffice;
  workerThreads: WorkerThreadReader;
  acting: AsyncLocalStorage<(text: string) => void>;
  handleMessage(c: Client, msg: ClientMsg): void;
  isCustomModel?: (id: string) => boolean;
};
export const createOwnerOffice = ({
  floors,
  orchestrator,
  missionState,
  workerFloor,
  workersOf,
  cloud,
  factory,
  subscriptions,
  subagents,
  labelPreferences,
  remoteOffice,
  workerThreads,
  acting,
  handleMessage,
  isCustomModel,
}: OwnerContext): OwnerOffice => ({
  floors: () =>
    [...floors.values()].map((f) => {
      const live = !f.plain ? readHeadBranch(f.dir) : { found: false as const };
      return {
        id: f.id,
        name: f.def.name,
        dir: f.dir,
        plain: f.plain,
        branch: f.plain ? undefined : live.found ? live.branch : f.project.branch,
        baseBranch: f.plain ? undefined : (f.workers.baseBranch ?? f.project.branch),
        watchedBy: (leadId, workerId) => f.team.isWatching(leadId, workerId),
        workers: f.everyone(),
      };
    }),
  mission: () => {
    const agent = orchestrator.rosterAgent();
    return [...(agent ? [agent] : []), ...missionState().bots];
  },
  tail: (id, lines) => workersOf(id)?.tail(id, lines),
  labelsOn: () => labelPreferences.get().on,
  inspect: async (id, floorId) => {
    if (id === ORCHESTRATOR_ID) {
      const w = orchestrator.workers.get(ORCHESTRATOR_ID);
      if (!w) return undefined;
      const runtime = orchestrator.workers.runtime(ORCHESTRATOR_ID);
      const model = w.activeModel ?? w.model;
      const retry = inspectTerminalRetry(runtime?.screenRows, w.status, Boolean(runtime?.currentTool));
      if (w.status === 'working' && model && isSubscriptionModel(model) && subscriptions.availability(model)?.state !== 'exhausted' && retry?.retrying)
        try {
          await subscriptions.recheck();
        } catch {}
      if (model && !isCustomModel?.(model) && factoryModelTier({ id: model }) && retry)
        try {
          await factory.recheckLimits();
        } catch {}
      const now = Date.now();
      return buildWorkerInspection({
        factory: factory.state(),
        worker: w,
        runtime,
        availability: model ? subscriptions.availability(model) : undefined,
        usage: model ? subscriptions.usage(model, now) : undefined,
        labelsOn: labelPreferences.get().on,
        now,
      });
    }
    const floor = floorId ? floors.get(floorId) : workerFloor(id);
    const w = floor?.everyone().find((x) => x.id === id);
    return !floor || !w ? undefined : (await floor.team.recheckIfRetrying([w]), floor.team.inspectWorker(w));
  },
  workerMeta: (id) => {
    const f = workerFloor(id);
    if (!f) return undefined;
    const queue = f.workers.queueState(id);
    const blocking = f.workers.blockingTool(id);
    return queue?.count || blocking ? { ...(queue?.count ? { queuedMessages: queue } : {}), ...(blocking ? { blockingTool: blocking } : {}) } : undefined;
  },
  threadImages: async (workerId, entries, floorId) => {
    const targetWorkers = workerId === ORCHESTRATOR_ID ? orchestrator.workers : ((floorId ? floors.get(floorId) : undefined)?.workers ?? workerFloor(workerId)?.workers);
    const source = targetWorkers?.threadSession(workerId);
    if (!source || !targetWorkers) return [];
    try {
      return await remoteOffice.images.collectThreadImages(entries, { dropPicture: (name) => targetWorkers.dropPicture(workerId, name), sessionPicture: (imageId) => workerThreads.image(source, imageId) });
    } catch {
      return [];
    }
  },
  act: async (by: WorkerInfo, msg, opts = {}) => {
    if (msg.t === 'worker.spawn' && msg.kind !== 'shell' && !opts.owner) {
      const model = typeof msg.model === 'string' && msg.model.trim() ? msg.model.trim() : undefined;
      const cloudSpawn = msg.kind === 'cloud' || Boolean(msg.cloud && typeof msg.cloud === 'object') || Boolean(msg.ssh && typeof msg.ssh === 'object');
      const at = floors.get(opts.floor ?? (typeof msg.floor === 'string' ? msg.floor : ''));
      const refused = at ? await at.team.refuseSpawnModel(by, model, cloudSpawn) : undefined;
      if (refused) return { error: refused, notes: [] };
      const fallback = !model && cloudSpawn && subagents.settings.models?.length ? at?.workers.officeDefault?.model : undefined;
      if (fallback && !fallback.startsWith('custom:')) msg = { ...msg, model: fallback };
    }
    return new Promise<OwnerReply>((resolve) => {
      const request = new Engine('owner', { expect: OWNER_REPLIES[msg.t] });
      const workerId = typeof msg.workerId === 'string' ? msg.workerId : undefined;
      const worksOn = workerId ? (workerFloor(workerId) ?? floors.get(cloud.find(workerId)?.floor.id ?? '')) : undefined;
      const home = [...floors.values()].find((f) => f.workers.get(by.id));
      const { id, requestId, floor, timeout } = request.call<{ id: string; requestId: string; floor: string | null; timeout: number }>('client', {
        target: worksOn?.id,
        selected: opts.floor,
        requested: typeof msg.floor === 'string' && floors.has(msg.floor) ? msg.floor : undefined,
        home: home?.id,
      });
      const onAbort = () => finish(true);
      const finish = (timedOut = false) => {
        const result = request.call<OwnerReply | null>('finish', { timeout: timedOut, unconfirmed: client.owner?.unconfirmed });
        if (!result) return;
        void (clearTimeout(timer), opts.signal?.removeEventListener('abort', onAbort), resolve(result));
      };
      const timer = setTimeout(onAbort, timeout);
      const client: Client = {
        id,
        ws: {
          readyState: WebSocket.OPEN,
          bufferedAmount: 0,
          send: (json: string) => {
            const effect = request.call<{ refused?: string; ready?: boolean } | null>('message', JSON.parse(json));
            if (effect?.refused) client.owner!.refused ??= effect.refused;
            if (effect?.ready) setImmediate(() => finish());
          },
          close() {},
          ping() {},
          terminate() {},
        },
        floor,
        peer: { name: by.name },
        attached: new Set(workerId ? [workerId] : []),
        stale: new Set(),
        isAlive: true,
        dashboard: true,
        boards: new Map(),
        owner: {},
      };
      if (opts.signal?.aborted) return finish(true);
      void (opts.signal?.addEventListener('abort', onAbort, { once: true }),
      acting.run(
        (text) => {
          request.call('note', text);
        },
        () => handleMessage(client, { ...msg, requestId } as unknown as ClientMsg),
      ));
    });
  },
});
