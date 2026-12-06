import path from 'node:path';
import { LocalDaemon } from '../local-daemon.js';
import { mountSetup } from '../setup/index.js';
import { mountSubscriptions } from '../subscriptions/index.js';
import { Machine } from '../machine.js';
import { Benchmarks } from '../benchmarks.js';

import type { Config } from '../config.js';
import type { Floor } from '../floor.js';
import type { ClientTransport, ToastAll, OfficeFactory } from './runtime-types.js';
import type { DroidCatalogue } from '../droid-models.js';
import type { DroidCommandCatalogue } from '../droid-commands.js';
import type { GeminiDecisionsStore } from '../gemini-decisions.js';
import type { Orchestrator } from '../orchestrator.js';
import type { Subagents } from '../subagents.js';

interface OfficeServicesDependencies {
  transport: Pick<ClientTransport, 'broadcast'>;
  cfg: Config;
  missionChanged: () => void;
  toastAll: ToastAll;
  agentPath: () => string | null;
  setAgentPath: (file: string) => void;
  syncDroidSettings: () => void;
  droidModels: DroidCatalogue;
  droidCommands: DroidCommandCatalogue;
  floors: Map<string, Floor>;
  orchestrator: Orchestrator;
  geminiStore: GeminiDecisionsStore;
  factory: OfficeFactory;
  subagents: Subagents;
}

export function createOfficeServices({
  transport: { broadcast },
  cfg,
  missionChanged,
  toastAll,
  agentPath,
  setAgentPath,
  syncDroidSettings,
  droidModels,
  droidCommands,
  floors,
  orchestrator,
  geminiStore,
  factory,
  subagents,
}: OfficeServicesDependencies) {
  // Droid installed and signed in, and the welcome a fresh office opens with (docs/subscriptions.md).
  const setup = mountSetup({
    dataDir: cfg.dataDir,
    agentCmd: cfg.agentCmd,
    broadcast: (state) => {
      broadcast({ t: 'setup', state });
      missionChanged();
    },
    toast: (text, level) => toastAll(text, level),
    agentChanged: (file) => {
      setAgentPath(file);
      syncDroidSettings();
      droidModels.forget();
      droidCommands.forget();
      for (const f of floors.values()) f.workers.setAgentPath(file);
      orchestrator.workers.setAgentPath(file);
      missionChanged();
    },
  });
  // DroidProxy, and the Claude, ChatGPT and other subscriptions workers run on through it.
  let subscriptionsSent = '';
  const subscriptions = mountSubscriptions({
    dataDir: cfg.dataDir,
    broadcast: (state) => {
      const next = JSON.stringify(state);
      if (next === subscriptionsSent) return;
      subscriptionsSent = next;
      broadcast({ t: 'subscriptions', state });
      missionChanged();
    },
    toast: (text, level) => toastAll(text, level),
    modelsChanged: () => {
      syncDroidSettings();
      droidModels.forget();
      missionChanged();
    },
    busyModels: () => {
      const active: string[] = [];
      for (const f of floors.values()) {
        for (const w of f.everyone()) {
          if (w.kind === 'agent' && !w.remote && w.status === 'working') {
            const m = w.activeModel ?? w.model;
            if (m) active.push(m);
          }
        }
      }
      for (const w of orchestrator.workers.list()) {
        if (w.kind === 'agent' && !w.remote && w.status === 'working') {
          const m = w.activeModel ?? w.model;
          if (m) active.push(m);
        }
      }
      return active;
    },
  });
  // Artificial Analysis benchmarks for team_models, read once a day with the owner's key.
  const benchmarks = new Benchmarks({ dataDir: cfg.dataDir, broadcast: (state) => broadcast({ t: 'benchmarks', state }), decisions: geminiStore });

  // The machine's CPU and memory, for the monitor on the wall and a warning before hiring, and the
  // most workers the office runs at once, across every floor (--max-workers, or ⚙️ Settings).
  const machine = new Machine(
    cfg.dataDir,
    cfg.maxWorkers,
    () => {
      let n = 0;
      for (const f of floors.values()) n += f.workers.list().length;
      return n;
    },
    (state) => broadcast({ t: 'machine', state }),
  );
  machine.start();

  // Scratch `droid daemon` for 0-turn SDK session provisioning before TUI `droid resume` handoff.
  // Disabled when `cfg.skillsDir` is unset (tests with fake `--agent` scripts).
  const localDaemon = cfg.skillsDir
    ? new LocalDaemon({
        dataDir: cfg.dataDir,
        agentCmd: () => agentPath() ?? cfg.agentCmd,
        apiKey: () => factory.office.key(),
        home: path.dirname(path.dirname(cfg.skillsDir)),
      })
    : undefined;
  orchestrator.workers.sessionProvisioner = localDaemon;
  orchestrator.workers.localDaemon = localDaemon;
  orchestrator.workers.modelName = (id) => droidModels.peek()?.models.find((m) => m.id === id)?.displayName;
  orchestrator.workers.officeMcpOn = () => subagents.settings.officeMcp;
  orchestrator.workers.denyTask = () => {
    const s = subagents.settings;
    return s.denyTask && s.on && s.officeMcp;
  };

  return { setup, subscriptions, benchmarks, machine, localDaemon };
}
