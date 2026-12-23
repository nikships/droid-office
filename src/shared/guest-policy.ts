// Protocol coverage is checked by both TypeScript builds. The Rust service
// embeds the same table and is the sole authority for decisions and redaction.
import type { ClientMsg, FloorView, ServerMsg, WorkerInfo, WorkerKind } from './protocol.js';
import type { GuestAuditAction, GuestPreset } from './guest-links.js';
import type rules from './guest-rules.json';
export type GuestScopeGrant = { preset: GuestPreset; floorId?: string; floorIds?: readonly string[]; workerId?: string };
export type GuestWorld = {
  floorOf(workerId: string): string | undefined;
  isOpen(floorId: string): boolean;
  reposOf(workerId: string): readonly string[] | undefined;
  kindOf(workerId: string): WorkerKind | undefined;
};
export const GUEST_REFUSED = 'This share link doesn’t allow that.';
export const GUEST_ORCHESTRATOR_BLOCKED = 'Not available right now';
export type GuestTargetRef = { kind: 'worker'; workerId: string; floorId: string } | { kind: 'missionControl' } | { kind: 'floor'; floorId: string } | { kind: 'none' };
export type GuestAdmitted = { write: boolean; audit: GuestAuditAction | null; target: GuestTargetRef };
export type GuestWelcome = Pick<
  Extract<ServerMsg, { t: 'welcome' }>,
  't' | 'connection' | 'arrival' | 'floors' | 'version' | 'workerAnswerMultiSelect' | 'threadActions' | 'missionControl' | 'building' | 'guest' | 'hiddenModels' | 'hideNativeModels'
> &
  FloorView;
export type GuestServerMsg = Exclude<ServerMsg, { t: 'welcome' }> | GuestWelcome;
export type GuestSendContext = { via: 'direct' | 'floor' | 'all'; floor?: string; here: string | null; about?: readonly GuestNamed[] };
export type GuestNamed = Pick<WorkerInfo, 'id'> & Partial<Pick<WorkerInfo, 'repos' | 'kind'>>;
type Classified<T extends Record<ClientMsg['t'], { access: string }>, U extends Record<ServerMsg['t'], { pass: string }>> = { inbound: T; outbound: U };
export type GuestRules = Classified<typeof rules.inbound, typeof rules.outbound>;
