import { officePrompt } from '../prompts.js';
import { WorkerThreadReader } from '../worker-thread.js';
import { WorkerLabels } from '../worker-labels.js';
import { WorkerLabelModel } from '../worker-label-model.js';
import { WorkerLabelPreferences } from '../worker-label-settings.js';
import { sameEndpointOrigin } from '../../shared/worker-labels.js';

import type { Config } from '../config.js';
import type { Floor } from '../floor.js';
import type { ClientTransport, OfficeFactory } from './runtime-types.js';
import type { OfficePrompts } from '../prompts.js';

interface WorkerLabelsDependencies {
  transport: Pick<ClientTransport, 'broadcast'>;
  cfg: Config;
  agentPath: () => string | null;
  factory: OfficeFactory;
  prompts: OfficePrompts;
  floors: Map<string, Floor>;
}

export function createWorkerLabels({ transport: { broadcast }, cfg, agentPath, factory, prompts, floors }: WorkerLabelsDependencies) {
  const labelPreferences = new WorkerLabelPreferences(cfg.dataDir);
  const labelThreads = new WorkerThreadReader(undefined, { sessions: 500, entries: 0, bytes: 0 }, true);
  const labelModel = new WorkerLabelModel({
    droid: agentPath,
    key: () => factory.office.key(),
    endpointApiKey: (settings) => (sameEndpointOrigin(labelPreferences.get().baseUrl, settings.baseUrl) ? labelPreferences.apiKey() : undefined),
    system: () => officePrompt(prompts, 'office.namer'),
  });
  let workerLabelsSent = '';
  const workerLabels = new WorkerLabels({
    settings: () => labelPreferences.get(),
    workers: () =>
      [...floors.values()].flatMap((floor) =>
        floor.workers.list().flatMap((worker) => {
          const source = floor.workers.labelSession(worker.id);
          if (!source) return [];
          return [
            {
              ...source,
              id: `${floor.id}:${worker.id}`,
              status: worker.status,
              task: worker.task,
              apply: (task) => {
                const current = floor.workers.labelSession(worker.id);
                if (current && current.sessionId === source.sessionId && current.cwd === source.cwd && current.epoch === source.epoch && current.since === source.since) floor.workers.setTask(worker.id, task);
              },
            },
          ];
        }),
      ),
    read: (source) => labelThreads.readTextWithStamp(source),
    generate: (input, settings, signal) => labelModel.generate(input, settings, signal),
    changed: (state) => {
      const next = JSON.stringify(state);
      if (next === workerLabelsSent) return;
      workerLabelsSent = next;
      broadcast({ t: 'workerLabels', state });
    },
  });

  return { labelPreferences, workerLabels };
}
