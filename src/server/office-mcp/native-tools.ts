// SDK callback objects and effect handles stay here. The planner receives
// only protocol data, never a server, socket, or live worker.
import { Engine } from '../rust-engine.js';
import { ORCHESTRATOR_ID } from '../../shared/mission-control.js';
const planner = new Engine('tools', { orchestrator: ORCHESTRATOR_ID });
export function toolPlan<T>(action: string, data: unknown): T {
  return planner.call(action, data);
}
export type Explanation = { text: string; data: Record<string, unknown> };
export type Batch = { ops: Record<string, unknown>[]; extra: Record<string, unknown> };
