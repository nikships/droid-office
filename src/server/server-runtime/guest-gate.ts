import type { GuestAudit } from '../guest-audit.js';
import type { GuestGrant, GuestLinks } from '../guest-links.js';
import type { Floor } from '../floor.js';
import { GUEST_CLOSE_DISABLED, GUEST_CLOSE_ENDED, type GuestAuditAction, type GuestAuditTarget } from '../../shared/guest-links.js';
import { GUEST_REFUSED, guestAdmit, guestPolicy, guestFacts, repoFloors, type GuestAdmitted, type GuestWorld } from '../guest-policy.js';
import type { ClientMsg, WorkerInfo } from '../../shared/protocol.js';
import type { Client, SendTo } from './client.js';
export function guestWorld(floors: Map<string, Floor>, lookup: (floor: Floor, id: string) => WorkerInfo | undefined = (f, id) => f.workers.get(id) ?? f.cloud.get(id)): GuestWorld {
  const find = (workerId: string) => {
    for (const f of floors.values()) {
      const w = lookup(f, workerId);
      if (w) return { floor: f.id, w };
    }
    return undefined;
  };
  return {
    floorOf: (id) => find(id)?.floor,
    isOpen: (id) => floors.has(id),
    reposOf: (id) => {
      const hit = find(id);
      return hit ? repoFloors(hit.w) : undefined;
    },
    kindOf: (id) => find(id)?.w.kind,
  };
}
export const guestName = (grant: Pick<GuestGrant, 'label'>): string => `${grant.label} (guest)`;
type GuestGateContext = { floors: Map<string, Floor>; guestLinks: Pick<GuestLinks, 'check'>; guestAudit: Pick<GuestAudit, 'record' | 'tty'>; sendTo: SendTo; workerInfo(workerId: string): WorkerInfo | undefined };
export function guestAuditDetail(msg: ClientMsg, worker: Pick<WorkerInfo, 'ask'> | undefined): { action?: GuestAuditAction; detail?: string } {
  return guestPolicy('audit', { msg, ask: worker?.ask });
}
export function createGuestGate({ floors, guestLinks, guestAudit, sendTo, workerInfo }: GuestGateContext) {
  const world = guestWorld(floors);
  const targetOf = (admitted: GuestAdmitted): GuestAuditTarget => {
    const t = admitted.target;
    if (t.kind === 'missionControl' || t.kind === 'none') return { kind: 'missionControl' };
    const floor = floors.get(t.floorId);
    const floorPart = { floorId: t.floorId, ...(floor ? { floorName: floor.def.name } : {}) };
    if (t.kind === 'floor') return { kind: 'floor', ...floorPart };
    const name = workerInfo(t.workerId)?.name;
    return { kind: 'worker', ...floorPart, workerId: t.workerId, ...(name ? { workerName: name } : {}) };
  };
  return {
    world,
    sees(c: Client, workerId: string): boolean {
      return !c.guest || guestPolicy<boolean>('visible', { grant: c.guest, worker: workerId, world: guestFacts(world, [workerId], []) });
    },
    admit(c: Client & { guest: GuestGrant }, msg: ClientMsg): GuestAdmitted | undefined {
      const ended = guestLinks.check(c.guest.linkId);
      if (ended) return c.ws.close(ended === 'disabled' ? GUEST_CLOSE_DISABLED : GUEST_CLOSE_ENDED, ended), undefined;
      const admitted = guestAdmit(c.guest, msg, c.floor, world);
      if (!admitted) {
        const requestId = typeof msg?.requestId === 'string' ? msg.requestId.slice(0, 64) : '';
        if (requestId) sendTo(c, { t: 'action.result', requestId, ok: false, error: GUEST_REFUSED });
      }
      return admitted;
    },
    record(c: Client & { guest: GuestGrant }, msg: ClientMsg, admitted: GuestAdmitted, ask: WorkerInfo['ask']) {
      if (!admitted.write || !admitted.audit) return;
      const target = targetOf(admitted);
      if (msg.t === 'term.input') {
        if (typeof msg.workerId === 'string' && c.attached.has(msg.workerId) && typeof msg.data === 'string') guestAudit.tty({ grant: c.guest, target }, msg.data);
        return;
      }
      const { action, detail } = guestAuditDetail(msg, { ask });
      guestAudit.record({ grant: c.guest, target, action: action ?? admitted.audit, ...(detail ? { detail } : {}) });
    },
  };
}
