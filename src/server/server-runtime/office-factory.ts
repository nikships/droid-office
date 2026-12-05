import { childEnv } from '../workers.js';
import { readDroidModels } from '../droid-models.js';
import { mountFactory } from '../factory/index.js';
import type { WorkerInfo } from '../../shared/protocol.js';
import { factoryModelTier } from '../../shared/factory-limits.js';
import { officePrompt } from '../prompts.js';
import { ComputerHires } from './computer-hires.js';

import type { Config } from '../config.js';
import type { Floor } from '../floor.js';
import type { ClientTransport, ToastAll, ToastFloor } from './runtime-types.js';
import type { DroidCatalogue } from '../droid-models.js';
import type { Orchestrator } from '../orchestrator.js';
import type { OfficePrompts } from '../prompts.js';

interface OfficeFactoryDependencies {
  notifyWorker: (workerId: string) => void;
  transport: Pick<ClientTransport, 'broadcast'>;
  cfg: Config;
  toastAll: ToastAll;
  toastFloor: ToastFloor;
  floors: Map<string, Floor>;
  orchestrator: Orchestrator;
  droidModels: DroidCatalogue;
  prompts: OfficePrompts;
  agentPath: () => string | null;
}

export function createOfficeFactory({ transport: { broadcast }, cfg, toastAll, toastFloor, floors, orchestrator, droidModels, prompts, agentPath, notifyWorker }: OfficeFactoryDependencies) {
  // The office's Factory API key and every Factory feature read with it (⚙️ Settings → Connections, docs/factory.md).
  // AutoWiki's /wiki runs on a floor's default branch with the office's Droid command (factory/wiki-run.ts).
  const factory = mountFactory({
    dataDir: cfg.dataDir,
    broadcast: (state) => broadcast({ t: 'factory', state }),
    toast: (text, level) => toastAll(text, level),
    hostedWorkers: () => {
      const activeWorkers: WorkerInfo[] = [];
      for (const f of floors.values()) {
        for (const w of f.everyone()) {
          if (w.kind === 'agent' && (w.status === 'working' || w.status === 'starting')) activeWorkers.push(w);
        }
      }
      for (const w of orchestrator.workers.list()) {
        if (w.kind === 'agent' && (w.status === 'working' || w.status === 'starting')) activeWorkers.push(w);
      }
      if (!activeWorkers.length) return false;
      const settings = readDroidModels();
      const models = droidModels.peek() ?? settings;
      return activeWorkers.some((w) => {
        const id = w.activeModel ?? w.model ?? models.defaultModel;
        if (!id) return false;
        const descriptor = settings.models.find((m) => m.id === id && m.custom) ?? models.models.find((m) => m.id === id) ?? { id };
        return !!factoryModelTier(descriptor);
      });
    },
    // Cloud workers: their Droid session runs on a Factory computer (factory/cloud.ts, cloud-workers.ts).
    cloud: {
      floors: () =>
        [...floors.values()].map((f) => ({
          id: f.id,
          name: f.def.name,
          repo: f.def.repo,
          branch: () => (f.plain ? undefined : f.workers.baseBranch),
          cloud: f.cloud,
          unstage: (ids: readonly string[]) => f.workers.unstage(ids),
        })),
      agentArgs: cfg.agentArgs,
      modelName: (id) => droidModels.peek()?.models.find((m) => m.id === id)?.displayName,
      toast: (floorId, text, level) => toastFloor(floors.get(floorId), text, level),
      prompt: (id, vars) => officePrompt(prompts, id, vars),
      onThreadChange: notifyWorker,
    },
    // Every floor's workers (desk and cloud) with a session, so each shows what it has cost.
    // Cloud workers live in the floor's CloudWorkers store, not WorkerManager, hence everyone().
    officeSessions: () =>
      [...floors.values()].flatMap((f) =>
        f.everyone().flatMap((w) => (w.sessionId ? [{ sessionId: w.sessionId, workerId: w.id, name: w.name, floor: f.def.name, color: w.color, working: w.status === 'working', createdAt: w.createdAt }] : [])),
      ),
    wiki: {
      floors: () => [...floors.values()].map((f) => ({ id: f.id, dir: f.dir, repo: f.def.repo, name: f.def.name })),
      runner: { command: agentPath, env: childEnv },
    },
  });
  const cloud = factory.cloud!;
  // Either remote-worker mode reserves an existing computer before its first await.
  const computerHires = new ComputerHires(() => [...floors.values()].flatMap((f) => f.everyone()));

  return { factory, cloud, computerHires };
}
