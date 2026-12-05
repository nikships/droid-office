import { Building } from '../building.js';
import { FloorActivity } from '../floor-activity.js';
import { ChatProfile } from '../chat-profile.js';
import type { Floor } from '../floor.js';
import type { FloorInfo } from '../../shared/protocol.js';
import type { GuestNamed } from '../../shared/guest-policy.js';
import type { Client, ToastLevel } from './client.js';

import type { Config } from '../config.js';
import type { AsyncLocalStorage } from 'node:async_hooks';
import type { ClientTransport } from './runtime-types.js';

interface FloorStateDependencies {
  transport: Pick<ClientTransport, 'toFloor' | 'broadcast'>;
  cfg: Config;
  floors: Map<string, Floor>;
  acting: AsyncLocalStorage<(text: string) => void>;
}

export function createFloorState({ transport: { toFloor, broadcast }, cfg, floors, acting }: FloorStateDependencies) {
  // --- The building: a floor per project, each with its own workers and boards -----------------
  const building = new Building(cfg.dataDir, cfg.projectsDir);
  if (cfg.projects) {
    const err = building.setProjectsDir(cfg.projects, 'the command line');
    if (err) console.error(`droid-office: --projects: ${err}`);
  }
  const floorActivity = new FloorActivity(cfg.dataDir);
  const chatProfile = new ChatProfile(cfg.dataDir);
  const floorOf = (c: Client): Floor | undefined => (c.floor ? floors.get(c.floor) : undefined);
  /** The floor a worker sits on. Worker ids are unique across the building. */
  const workerFloor = (workerId: string): Floor | undefined => {
    for (const f of floors.values()) if (f.workers.get(workerId)) return f;
    return undefined;
  };
  /** `workerId`: the worker it is about; `about`: other workers its text names (one that left keeps its repos), so guests see it only when they see them all. */
  const toastFloor = (floor: Floor | undefined, text: string, level: ToastLevel = 'info', workerId?: string, about?: readonly GuestNamed[]) => {
    if (!floor) return;
    acting.getStore()?.(text);
    toFloor(floor, workerId === undefined ? { t: 'toast', text, level } : { t: 'toast', text, level, workerId }, false, about);
  };
  const floorInfos = (): FloorInfo[] =>
    [...floors.values()].map((f) => {
      floorActivity.observe(
        f.id,
        f.everyone().map((w) => w.id),
      );
      return { ...f.info(), ...floorActivity.info(f.id), ...(building.isLocal(f.id) ? { local: true } : {}), ...(building.isHome(f.id) ? { home: true } : {}) };
    });
  // The elevator's counts change with every worker update; tell everyone at most a few times a second.
  let floorsSent = '';
  let floorsTimer: NodeJS.Timeout | undefined;
  const publishFloors = () => {
    if (floorsTimer) {
      clearTimeout(floorsTimer);
      floorsTimer = undefined;
    }
    const list = floorInfos();
    const json = JSON.stringify(list);
    if (json === floorsSent) return;
    floorsSent = json;
    broadcast({ t: 'floors', floors: list });
  };
  const floorsChanged = () => {
    floorsTimer ??= setTimeout(publishFloors, 250);
  };
  const publishBeforeRemoval = (floor: Floor) => {
    const list = floorInfos().filter((f) => f.id !== floor.id);
    floorsSent = JSON.stringify(list);
    broadcast({ t: 'floors', floors: list });
  };
  const stopFloorUpdates = () => clearTimeout(floorsTimer);

  return { building, floorActivity, chatProfile, floorOf, workerFloor, toastFloor, floorInfos, publishFloors, floorsChanged, publishBeforeRemoval, stopFloorUpdates };
}
