import type { WorkerInfo } from '../shared/protocol.js';
import { Engine } from './rust-engine.js';
const service = new Engine('dispatch');
export const STATUS_WAITING_MAX = 20;
export type StatusWaiting = { id: string; name: string; status: 'needs_input' | 'done'; floor: string; floorName: string; task?: string; since: number };
export type OfficeStatus = { workers: number; working: number; needsInput: number; done: number; phones: number; browsers: number; floors: number; waiting: StatusWaiting[] };
export type StatusConnection = { device?: string; phone: boolean };
export type StatusFloor = { id: string; name: string; workers: Iterable<Pick<WorkerInfo, 'id' | 'name' | 'kind' | 'status' | 'acked' | 'lead' | 'waitingSince' | 'createdAt'> & { task?: { name: string } }> };
export const waitingStatus = (w: Pick<WorkerInfo, 'kind' | 'status' | 'acked' | 'lead'>): 'needs_input' | 'done' | undefined =>
  service.call<'needs_input' | 'done' | null>('waiting', { kind: w.kind, status: w.status, acked: w.acked, lead: w.lead }) ?? undefined;
const roster = (workers: StatusFloor['workers']) => Array.from(workers, ({ id, name, kind, status, acked, lead, waitingSince, createdAt, task }) => ({ id, name, kind, status, acked, lead, waitingSince, createdAt, task: task?.name }));
export function officeStatus(floors: Iterable<StatusFloor>, connections: Iterable<StatusConnection>, missionControl: StatusFloor['workers'] = []): OfficeStatus {
  return service.call('summary', { floors: Array.from(floors, ({ id, name, workers }) => ({ id, name, workers: roster(workers) })), connections: [...connections], missionControl: roster(missionControl) });
}
