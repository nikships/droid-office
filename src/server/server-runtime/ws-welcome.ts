import type { Floor } from '../floor.js';
import type { Arrival } from '../../shared/protocol.js';
import type { Client } from './client.js';

import type { FloorInfo, FloorView } from '../../shared/protocol.js';
import type { ClientTransport, OfficeFactory } from './runtime-types.js';
import type { GeminiConnection } from '../gemini-connection.js';
import type { MissionControlState } from '../../shared/mission-control.js';
import type { Building } from '../building.js';
import type { HiddenModels } from '../hidden-models.js';
import type { WorkerLabels } from '../worker-labels.js';
import type { Machine } from '../machine.js';
import type { Upgrader } from '../upgrade.js';
import type { Jukebox } from '../jukebox.js';
import type { FloorViews } from './floor-views.js';
import type { createOfficePreferences } from './office-preferences.js';
import type { createOfficeServices } from './office-services.js';

interface WelcomeDependencies {
  preferences: Pick<ReturnType<typeof createOfficePreferences>, 'sky' | 'leaveOnMerge' | 'freshMain' | 'shellIntegration' | 'subagents' | 'bundledSkills' | 'prompts'>;
  services: Pick<ReturnType<typeof createOfficeServices>, 'benchmarks' | 'setup' | 'subscriptions'>;
  sendTo: ClientTransport['sendTo'];
  floorInfos: () => FloorInfo[];
  building: Building;
  upgrader: Upgrader;
  machine: Machine;
  jukebox: Jukebox;
  hiddenModels: HiddenModels;
  workerLabels: WorkerLabels;
  factory: OfficeFactory;
  gemini: GeminiConnection;
  missionState: () => MissionControlState;
  buildingRoster: FloorViews['buildingRoster'];
  roofView: () => FloorView;
  floorView: (floor: Floor | undefined) => FloorView;
}

export function createWelcome({
  preferences: { sky, leaveOnMerge, freshMain, shellIntegration, subagents, bundledSkills, prompts },
  services: { benchmarks, setup, subscriptions },
  sendTo,
  floorInfos,
  building,
  upgrader,
  machine,
  jukebox,
  hiddenModels,
  workerLabels,
  factory,
  gemini,
  missionState,
  buildingRoster,
  roofView,
  floorView,
}: WelcomeDependencies) {
  return (client: Client, floor: Floor | undefined, onRoof: boolean, arrival: Arrival) => {
    // An already-open Settings pane on the previous build formats these counters before it can see the new version and reload.
    const legacyUsage = { calls: 0, inputTokens: 0 };
    sendTo(client, {
      t: 'welcome',
      connection: client.id,
      arrival,
      floors: floorInfos(),
      projectsDir: building.projectsDirState(),
      version: upgrader.version,
      upgrade: upgrader.state,
      machine: machine.state(),
      sky: sky.state,
      jukebox: jukebox.state(),
      leaveOnMerge: leaveOnMerge.state(),
      freshMain: freshMain.state(),
      shellIntegration: shellIntegration.state(),
      subagents: subagents.state(),
      bundledSkills: bundledSkills.state(),
      hiddenModels: hiddenModels.state(),
      hideNativeModels: hiddenModels.hideNative(),
      workerLabels: workerLabels.state(),
      workerAnswerMultiSelect: true,
      threadActions: true,
      prompts: prompts.state(),
      factory: factory.state(),
      gemini: { ...gemini.state(), ...legacyUsage },
      benchmarks: benchmarks.state(),
      setup: setup.state(),
      subscriptions: subscriptions.state(),
      missionControl: missionState(),
      building: buildingRoster(),
      ...(client.guest ? { guest: client.guest.session } : {}),
      ...(onRoof ? roofView() : floorView(floor)),
    });
  };
}
