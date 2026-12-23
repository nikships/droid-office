import type { FloorInfo, FloorRoster, FloorView, ServerMsg, WorkerInfo, WorkerKind } from '../shared/protocol.js';
import type { GuestAdmitted, GuestRules, GuestScopeGrant, GuestSendContext, GuestServerMsg, GuestWorld } from '../shared/guest-policy.js';
import type { MissionControlState } from '../shared/mission-control.js';
import { Engine } from './rust-engine.js';
export * from '../shared/guest-policy.js';

const engine = new Engine('access', { kind: 'policy' });
export function guestPolicy<T>(name: string, data: unknown): T {
  return engine.call(`guest.${name}`, data);
}
export const { inbound: GUEST_INBOUND, outbound: GUEST_OUTBOUND } = guestPolicy<GuestRules>('rules', {});
export const repoFloors = (w: Pick<WorkerInfo, 'repos'>): string[] | undefined => w.repos?.map((r) => r.floor);

// Snapshot only the live facts referenced by this frame. Departed workers
// retain separate about[] metadata; the Rust policy checks both sources.
export function guestFacts(world: Omit<GuestWorld, 'reposOf'> & Partial<Pick<GuestWorld, 'reposOf'>>, ids: unknown[], floors: unknown[]) {
  const valid = (v: unknown): v is string => typeof v === 'string' && !!v;
  const workers = Object.fromEntries([...new Set(ids.filter(valid))].map((id) => [id, { floor: world.floorOf(id), kind: world.kindOf(id), repos: world.reposOf?.(id) }] as const));
  const referenced = new Set([...floors, ...Object.values(workers).map((w) => w.floor)].filter(valid));
  const open = Object.fromEntries([...referenced].map((id) => [id, world.isOpen(id)]));
  return { workers, open };
}
export function guestSeesWorker(grant: GuestScopeGrant, worker: string, floor: string | undefined, repos: readonly string[] | undefined, kind?: WorkerKind): boolean {
  return guestPolicy('worker', { grant, worker, world: { workers: { [worker]: { floor, repos, kind } } } });
}
export const guestWorkerInfo = (info: WorkerInfo, grant: GuestScopeGrant): WorkerInfo => guestPolicy('info', { info, grant });
export const guestSeesFloor = (grant: GuestScopeGrant, floor: string | null | undefined): boolean => guestPolicy('floor', { grant, floor });
export const guestSeesChat = (grant: GuestScopeGrant, floor: string, world: Pick<GuestWorld, 'isOpen' | 'floorOf' | 'kindOf'>): boolean => guestPolicy('chat', { grant, floor, world: guestFacts(world, [grant.workerId], [floor]) });

export function guestAdmit(grant: GuestScopeGrant, raw: unknown, here: string | null, world: GuestWorld): GuestAdmitted | undefined {
  const { t, kind, workerId, worker, floor, repos } = (raw ?? {}) as Record<string, unknown>;
  const facts = guestFacts(world, [workerId, worker, grant.workerId], [here, floor, ...(Array.isArray(repos) ? repos : [])]);
  return guestPolicy<GuestAdmitted | null>('admit', { grant, msg: { t, kind, workerId, worker, floor, repos }, here, world: facts }) ?? undefined;
}
export const guestFloorView = (view: FloorView, grant: GuestScopeGrant, world: GuestWorld): FloorView =>
  guestPolicy('view', {
    view,
    grant,
    world: guestFacts(
      world,
      view.workers.map((w) => w.id),
      [view.floor],
    ),
  });
export const guestFloors = (floors: readonly FloorInfo[], grant: GuestScopeGrant): FloorInfo[] => guestPolicy('floors', { floors, grant });
export const guestBuilding = (roster: readonly FloorRoster[], grant: GuestScopeGrant, world: GuestWorld): FloorRoster[] =>
  guestPolicy('building', {
    roster,
    grant,
    world: guestFacts(
      world,
      roster.flatMap((r) => r.workers.map((w) => w.id)),
      [],
    ),
  });
export const guestMission = (state: MissionControlState, grant: GuestScopeGrant): MissionControlState | undefined => guestPolicy<MissionControlState | null>('mission', { state, grant }) ?? undefined;

export function guestOutbound(grant: GuestScopeGrant, msg: ServerMsg, ctx: GuestSendContext, world: GuestWorld): GuestServerMsg | undefined {
  const data = msg as { workerId?: string; worker?: string | WorkerInfo; floor?: string; state?: { workerId?: string }; workers?: WorkerInfo[]; building?: FloorRoster[] };
  const worker = typeof data.worker === 'string' ? data.worker : data.worker?.id;
  const ids = [grant.workerId, data.workerId, worker, data.state?.workerId, ...(ctx.about ?? []).map((w) => w.id)];
  if (msg.t === 'welcome' || msg.t === 'floor.enter') {
    for (const w of data.workers ?? []) ids.push(w.id);
    for (const roster of data.building ?? []) for (const w of roster.workers) ids.push(w.id);
  }
  const facts = guestFacts(world, ids, [ctx.here, ctx.floor, data.floor]);
  // Large read-only payloads (terminal screens, threads) stay on the socket
  // side. Only frames that require rewriting need to cross the bridge whole.
  const input = GUEST_OUTBOUND[msg.t]?.pass === 'redact' ? msg : { t: msg.t, workerId: data.workerId, worker, floor: data.floor, state: { workerId: data.state?.workerId } };
  const out = guestPolicy<true | GuestServerMsg | null>('outbound', { grant, msg: input, ctx, world: facts });
  return out === true ? (msg as GuestServerMsg) : (out ?? undefined);
}
