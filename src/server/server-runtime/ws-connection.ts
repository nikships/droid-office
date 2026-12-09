import { randomBytes } from 'node:crypto';
import { WebSocket } from 'ws';
import type { GuestGrant } from '../guest-links.js';
import { guestFloorIds } from '../../shared/guest-links.js';
import type { PairedDevice } from '../../shared/devices.js';
import { PhoneSizes } from '../phone-sizes.js';
import type { Floor } from '../floor.js';
import type { Arrival, ClientMsg } from '../../shared/protocol.js';
import { elevatorSpot } from '../../shared/layout.js';
import { returnLanding } from '../../shared/floors.js';
import { ROOF } from '../../shared/rooftop.js';
import { guestName } from './guest-gate.js';
import { guestSeesChat, guestSeesFloor } from '../../shared/guest-policy.js';
import type { Client } from './client.js';
import { str } from './validation.js';
import { spotFrom } from './ws-validation.js';

import type { ClientTransport, FloorOf, WorkersOf, WhiteboardRuntime, OfficeFactory, Automation, GuestGate } from './runtime-types.js';
import type { ThreadWatchHub } from '../thread-watch.js';
import type { Orchestrator } from '../orchestrator.js';
import type { FloorActivity } from '../floor-activity.js';
import type { GuestLinks } from '../guest-links.js';
import type { MessageHandler } from './ws-types.js';
import type { FloorViews } from './floor-views.js';
import type { FloorNavigation } from './floor-navigation.js';
import type { createWelcome } from './ws-welcome.js';

import { COLOR_RE } from './ws-validation.js';

export type SocketConnection = (ws: WebSocket, url: URL, device?: PairedDevice, guest?: GuestGrant) => void;

interface SocketConnectionDependencies {
  floors: Map<string, Floor>;
  guestGate: GuestGate;
  sendTo: ClientTransport['sendTo'];
  leave: FloorNavigation['leave'];
  threadWatches: ThreadWatchHub;
  workersOf: WorkersOf;
  screensOf: FloorViews['screensOf'];
  sendBoard: WhiteboardRuntime['sendBoard'];
  floorsChanged: () => void;
  clients: Map<string, Client>;
  guestLinks: GuestLinks;
  floorActivity: FloorActivity;
  handleMessage: MessageHandler;
  floorOf: FloorOf;
  orchestrator: Orchestrator;
  automation: Automation;
  factory: OfficeFactory;
  sendWelcome: ReturnType<typeof createWelcome>;
}

export function createSocketConnection({
  floors,
  guestGate,
  sendTo,
  leave,
  threadWatches,
  workersOf,
  screensOf,
  sendBoard,
  floorsChanged,
  clients,
  guestLinks,
  floorActivity,
  handleMessage,
  floorOf,
  orchestrator,
  automation,
  factory,
  sendWelcome,
}: SocketConnectionDependencies) {
  /**
   * Where a guest arrives: a single-worker link on its own floor, a floor link on the floor it asks for when
   * that is in its scope and open (else its first open floor), an office-wide link on the floor it asks for
   * when that is open (else the first floor). Never the roof; lobby when none of its floors are open.
   */
  const guestLanding = (grant: GuestGrant, wanted: string | null): Floor | undefined => {
    if (grant.session.scope === 'worker') return grant.floorId ? floors.get(grant.floorId) : undefined;
    if (grant.session.scope === 'floor') {
      const allowed = guestFloorIds(grant);
      if (wanted && allowed.includes(wanted) && floors.has(wanted)) return floors.get(wanted);
      for (const id of allowed) {
        const f = floors.get(id);
        if (f) return f;
      }
      return undefined;
    }
    return (wanted ? floors.get(wanted) : undefined) ?? floors.values().next().value;
  };

  const joinChat = (c: Client, floor: Floor) => {
    if (c.dashboard && (!c.guest || guestSeesChat(c.guest, floor.id, guestGate.world))) floor.chat.join(c, sendTo);
  };
  /** Applies an updated floor list to a live guest socket without dropping the connection. */
  const resyncGuest = (client: Client, nextGrant: GuestGrant) => {
    const prevFloor = client.floor;
    client.guest = nextGrant;
    const keepFloor = prevFloor !== null && floors.has(prevFloor) && guestSeesFloor(nextGrant, prevFloor) ? floors.get(prevFloor) : undefined;
    const targetFloor = keepFloor ?? guestLanding(nextGrant, null);
    const moved = prevFloor !== (targetFloor?.id ?? null);
    if (moved) {
      leave(client);
      client.floor = targetFloor?.id ?? null;
    } else {
      targetFloor?.changes.unwatchAll(client.id);
      threadWatches?.unwatchClient(client.id, true);
      for (const wid of [...client.attached]) {
        if (guestGate.sees(client, wid)) continue;
        workersOf(wid)?.detach(wid, client.id);
        client.attached.delete(wid);
      }
    }
    const spot = { ...elevatorSpot(), y: 0, rotY: 0 };
    const arrival: Arrival = {
      floor: targetFloor?.id ?? null,
      ...(targetFloor ? { at: spot } : {}),
      via: !targetFloor ? 'lobby' : moved ? 'elevator' : 'saved',
    };
    sendWelcome(client, targetFloor, false, arrival);
    screensOf(client, targetFloor);
    if (targetFloor) {
      sendBoard(client, targetFloor);
      sendTo(client, { t: 'visits', visits: targetFloor.visits.list() });
      joinChat(client, targetFloor);
    }
    if (moved) {
      if (prevFloor !== null && !keepFloor) {
        sendTo(client, {
          t: 'toast',
          text: targetFloor ? `Access for this link was updated, so you moved to ${targetFloor.def.name}.` : 'This floor is no longer shared.',
          level: 'warn',
        });
      }
      floorsChanged();
    }
  };

  const onConnection: SocketConnection = (ws: WebSocket, url: URL, device?: PairedDevice, guest?: GuestGrant) => {
    const id = randomBytes(5).toString('hex');
    // Back on the floor they were on before a reload, a restart or closing the tab, else the first floor.
    const wanted = url.searchParams.get('floor');
    // A floor that's gone since (taken off the building, or its checkout deleted) sends them up to the roof.
    const landing = guest ? { onRoof: false, floorId: guestLanding(guest, wanted)?.id, back: false, gone: false } : returnLanding(wanted, [...floors.keys()], ROOF);
    const onRoof = landing.onRoof;
    const floor = landing.floorId ? floors.get(landing.floorId) : undefined;
    // Back where they were standing on it too; anywhere else, they arrive by elevator.
    const saved = landing.back ? spotFrom(url.searchParams) : undefined;
    const spot = saved ?? { ...elevatorSpot(), y: 0, rotY: 0 };
    const arrival: Arrival = {
      floor: onRoof ? ROOF : (floor?.id ?? null),
      ...(onRoof || floor ? { at: { x: spot.x, y: spot.y, z: spot.z, rotY: spot.rotY } } : {}),
      via: !onRoof && !floor ? 'lobby' : saved ? 'saved' : landing.gone ? 'roof' : 'elevator',
      ...(landing.gone ? { removed: true } : {}),
    };
    // The connection names itself (?name=, or the `profile` message): display provenance only. A guest is named by its link.
    const name = guest ? guestName(guest) : str(url.searchParams.get('name'), 24).trim() || `Guest ${id.slice(0, 3)}`;
    const colorParam = url.searchParams.get('color') ?? '';
    const client: Client = {
      id,
      ws,
      floor: onRoof ? ROOF : (floor?.id ?? null),
      attached: new Set(),
      stale: new Set(),
      lastGongAt: 0,
      isAlive: true,
      peer: { name, color: COLOR_RE.test(colorParam) ? colorParam : '#4f86f7' },
      ...(device ? { device: device.id, ...(device.kind !== 'browser' ? { phoneSizes: new PhoneSizes() } : {}) } : {}),
      dashboard: !!guest || url.searchParams.get('client') === 'dashboard' || device?.kind === 'browser',
      requests: new Set(),
      boards: new Map(),
      ...(guest ? { guest } : {}),
    };
    clients.set(id, client);
    ws.on('pong', () => (client.isAlive = true));
    // Revoking the link, its expiry or turning sharing off closes this socket with the contract's code;
    // editing the link's floors pushes a live update without disconnecting.
    const unregisterGuest = guest
      ? guestLinks.register(
          guest,
          (code, reason) => ws.close(code, reason),
          (nextGrant) => resyncGuest(client, nextGrant),
        )
      : undefined;
    if (floor && !guest) floorActivity.visited(floor.id);

    sendWelcome(client, floor, onRoof, arrival);
    screensOf(client, floor);
    if (floor) sendBoard(client, floor);
    if (floor) sendTo(client, { t: 'visits', visits: floor.visits.list() });
    if (floor) joinChat(client, floor);
    floorsChanged();
    if (floor) {
      floor.arrived(!guest);
      // Anyone whose process ended since (exited, or failed to resume) gets up as you walk in. A guest wakes nobody.
      if (!guest) floor.workers.wakeAll();
    }

    ws.on('message', (raw) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      let msg: ClientMsg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;
      handleMessage(client, msg);
    });
    ws.on('close', () => {
      clients.delete(id);
      floorOf(client)?.chat.leave(client);
      unregisterGuest?.();
      // This socket can close after the same phone has already reconnected. Restoring then latches
      // the new socket out of phone view, because its own record does not know the desktop size.
      const survivor = client.device ? [...clients.values()].find((other) => other.device === client.device && other.phoneSizes && other.ws.readyState === WebSocket.OPEN) : undefined;
      if (survivor?.phoneSizes && client.phoneSizes) client.phoneSizes.handOff(survivor.phoneSizes);
      else for (const r of client.phoneSizes?.restores((wid) => workersOf(wid)?.targetSize(wid)) ?? []) workersOf(r.workerId)?.resize(r.workerId, r.size.cols, r.size.rows);
      orchestrator.workers.detachAll(id);
      automation.disconnect(id);
      for (const f of floors.values()) {
        f.workers.detachAll(id);
        f.shell.detach(id);
        f.cloud.detachAll(id);
        f.changes.unwatchAll(id);
      }
      factory.drop(id);
      threadWatches?.unwatchClient(id);
      floorsChanged();
    });
    ws.on('error', () => ws.terminate());
  };

  return { onConnection, joinChat };
}
