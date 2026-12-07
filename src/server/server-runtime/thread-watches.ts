import { ORCHESTRATOR_ID } from '../../shared/mission-control.js';
import { ThreadWatchHub } from '../thread-watch.js';

import type { Client } from './client.js';
import type { ClientTransport, WorkerFloor, OfficeFactory } from './runtime-types.js';
import type { DroidCatalogue } from '../droid-models.js';
import type { WorkerThreadReader } from '../worker-thread.js';
import type { ThreadLiveTracker } from '../thread-live.js';
import type { Orchestrator } from '../orchestrator.js';

interface ThreadWatchesDependencies {
  transport: Pick<ClientTransport, 'sendTo'>;
  workerThreads: WorkerThreadReader;
  orchestrator: Orchestrator;
  cloud: NonNullable<OfficeFactory['cloud']>;
  workerFloor: WorkerFloor;
  droidModels: DroidCatalogue;
  threadLive: ThreadLiveTracker;
  clients: Map<string, Client>;
}

export function createThreadWatches({ transport: { sendTo }, workerThreads, orchestrator, cloud, workerFloor, droidModels, threadLive, clients }: ThreadWatchesDependencies) {
  return new ThreadWatchHub({
    workerThreads,
    resolveWorker: (workerId) => {
      if (workerId === ORCHESTRATOR_ID) {
        if (!orchestrator.info) return undefined;
        return {
          kind: 'local',
          floorId: null,
          busy: orchestrator.workers.threadBusy(ORCHESTRATOR_ID),
          local: orchestrator.workers.threadSession(ORCHESTRATOR_ID),
        };
      }
      const cloudOwner = cloud.find(workerId);
      if (cloudOwner) {
        return {
          kind: 'cloud',
          floorId: cloudOwner.floor.id,
          busy: cloudOwner.info.status === 'working' || cloudOwner.info.status === 'starting',
        };
      }
      const floor = workerFloor(workerId);
      const info = floor?.workers.get(workerId);
      if (!floor || !info || info.kind !== 'agent') return undefined;
      return {
        kind: 'local',
        floorId: floor.id,
        busy: floor.workers.threadBusy(workerId),
        local: floor.workers.threadSession(workerId),
      };
    },
    readCloud: (workerId) => cloud.thread(workerId),
    live: async (workerId, entries, session) => {
      const manager = workerId === ORCHESTRATOR_ID ? orchestrator.workers : workerFloor(workerId)?.workers;
      const daemonLive = manager?.daemonThreadLive(workerId);
      if (daemonLive) return daemonLive;
      const inputs = manager?.threadLive(workerId);
      if (!inputs) return undefined;
      inputs.modelName = (id) => droidModels.peek()?.models.find((m) => m.id === id)?.displayName;
      inputs.modelId = (name) => droidModels.peek()?.models.find((m) => m.displayName === name)?.id;
      const source = session ?? manager?.threadSession(workerId);
      const file = source?.transcript ?? (source ? (await workerThreads.sessionPaths(source))?.file : undefined);
      const result = await threadLive.compute(workerId, inputs, entries, file, manager?.liveRev(workerId));
      manager?.noteLiveRev(workerId, result.live.rev);
      return result.live;
    },
    send: (clientId, msg) => {
      const target = clients.get(clientId);
      if (target) sendTo(target, msg);
    },
  });
}
