import { DEFAULT_AUTOPILOT } from '../../shared/linear.js';
import type { Floor } from '../floor.js';
import { OFFICE_SHELL_ID } from '../../shared/office-shell.js';
import type { FloorView } from '../../shared/protocol.js';
import { ROOF } from '../../shared/rooftop.js';
import { NO_PIPELINES } from '../../shared/pipelines.js';
import type { Client } from './client.js';

import type { ClientTransport } from './runtime-types.js';
import type { Orchestrator } from '../orchestrator.js';
import type { JiraOffice } from '../jira.js';
import type { LinearOffice } from '../linear.js';

interface FloorViewsDependencies {
  transport: Pick<ClientTransport, 'sendTo'>;
  jira: JiraOffice;
  linear: LinearOffice;
  floors: Map<string, Floor>;
  orchestrator: Orchestrator;
}

export function createFloorViews({ transport: { sendTo }, jira, linear, floors, orchestrator }: FloorViewsDependencies) {
  /** Everything on a floor, for whoever just arrived there. */
  const floorView = (floor: Floor | undefined): FloorView => ({
    floor: floor?.id ?? null,
    project: floor?.project ?? null,
    workers: floor?.everyone() ?? [],
    issues: floor?.board.issues ?? { items: [], fetchedAt: 0, loading: false },
    pulls: floor?.board.pulls ?? { items: [], fetchedAt: 0, loading: false },
    pipelines: floor?.pipelines.state ?? NO_PIPELINES,
    decor: floor?.decor.list() ?? [],
    jira: floor?.jira.state() ?? { connection: jira.connection() },
    jiraBoard: floor?.jira.board ?? null,
    linear: floor?.linear.state() ?? { connection: linear.connection(), autopilot: DEFAULT_AUTOPILOT, working: 0 },
    linearBoard: floor?.linear.board ?? null,
  });
  /** The roof: nobody works up there, so it has none of a floor's things. */
  const roofView = (): FloorView => ({ ...floorView(undefined), floor: ROOF });
  const buildingRoster = () => [...floors.values()].map((f) => ({ floor: f.id, workers: f.everyone(), pulls: f.board.pulls.items }));
  const screensOf = (c: Client, floor: Floor | undefined) => {
    const frames = [...(floor?.workers.fullScreens() ?? []), ...(floor?.cloud.fullScreens() ?? []), ...orchestrator.workers.fullScreens()];
    const shell = floor?.shell.fullScreen();
    if (shell) frames.push({ workerId: OFFICE_SHELL_ID, frame: shell });
    for (const f of floors.values()) {
      if (f === floor) continue;
      for (const w of f.workers.list()) {
        if (w.status !== 'needs_input') continue;
        const frame = f.workers.fullScreen(w.id);
        if (frame) frames.push({ workerId: w.id, frame });
      }
    }
    for (const { workerId, frame } of frames) sendTo(c, { t: 'screen', workerId, ...frame, full: true });
  };

  return { floorView, roofView, buildingRoster, screensOf };
}

export type FloorViews = ReturnType<typeof createFloorViews>;
