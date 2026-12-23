import type { IncomingMessage } from 'node:http';
import { Engine } from './rust-engine.js';
import { cleanDeviceName } from './devices.js';
import { GUEST_CLOSE_DISABLED, GUEST_CLOSE_ENDED, GUEST_QUERY_KEY, type GuestLinkItem, type GuestPreset, type GuestSession, type GuestUnavailableReason } from '../shared/guest-links.js';
export const GUEST_LINKS_FILE = 'guest-links.json';
export const GUEST_FAILS_PER_SOURCE = 20;
export const GUEST_FAIL_WINDOW_MS = 60_000;
const policy = new Engine('access', { kind: 'policy' });
export type GuestGrant = { linkId: string; label: string; preset: GuestPreset; floorId?: string; floorIds?: string[]; workerId?: string; expiresAt?: number; session: GuestSession };
export type GuestVerify = { ok: true; grant: GuestGrant } | { ok: false; reason: GuestUnavailableReason; retryAfterMs?: number };
export type GuestNames = (target: { floorId?: string; workerId?: string }) => { floorName?: string; workerName?: string };
export type GuestLinkInput = { label: unknown; preset: unknown; floorId?: unknown; floorIds?: unknown; workerId?: unknown; expiry: unknown };
export type GuestCreateResult = { ok: true; link: GuestLinkItem; token: string } | { ok: false; status: 400 | 409; error: string };
export type GuestUpdateResult = { ok: true; link: GuestLinkItem } | { ok: false; status: 400 | 404 | 409; error: string };
export type GuestLinksOptions = { dataDir: string; names?: GuestNames; now?: () => number; timers?: boolean };
type Session = { close(code: number, reason: string): void; update?(grant: GuestGrant): void };
export const cleanGuestLabel = (raw: unknown): string => cleanDeviceName(raw, '');
function credentials(req: IncomingMessage, url?: URL, query = false) {
  const forwarded = req.headers['x-forwarded-for'];
  return { authorization: req.headers.authorization, protocol: req.headers['sec-websocket-protocol'], query: query ? url?.searchParams.get(GUEST_QUERY_KEY) : undefined, forwarded: Array.isArray(forwarded) ? forwarded[0] : forwarded };
}
export function guestTokenOf(req: IncomingMessage, url?: URL, query = false): string | undefined {
  return policy.call<string | null>('guestToken', credentials(req, url, query)) ?? undefined;
}
type Target = Pick<GuestLinkItem, 'floorId' | 'floorIds' | 'workerId'>;
type StoredItem = Omit<GuestLinkItem, 'guests'>;
export class GuestLinks {
  private readonly registry: Engine;
  private readonly now: () => number;
  private readonly names: GuestNames;
  private readonly sessions = new Map<string, Set<Session>>();
  private readonly listeners = new Set<() => void>();
  private timer?: NodeJS.Timeout;
  private timers: boolean;
  constructor(opts: GuestLinksOptions) {
    this.now = opts.now ?? Date.now;
    this.names = opts.names ?? (() => ({}));
    this.timers = opts.timers ?? true;
    this.registry = new Engine('access', { kind: 'guests', dataDir: opts.dataDir, now: this.now() });
    this.schedule();
  }
  private call<T>(action: string, data?: object): T {
    return this.registry.call(action, { ...data, now: this.now() });
  }
  get on(): boolean {
    return this.call('on');
  }
  setOn(enabled: boolean): void {
    if (!this.call<boolean>('setOn', { enabled })) return;
    if (!enabled) this.closeAll(GUEST_CLOSE_DISABLED, 'disabled');
    this.emit();
  }
  verify(token: string | null | undefined): GuestVerify {
    return this.call('verify', { token });
  }
  authenticate(req: IncomingMessage, url?: URL, query = false): GuestVerify {
    return this.call('authenticate', credentials(req, url, query));
  }
  check(id: string): GuestUnavailableReason | undefined {
    return this.call<GuestUnavailableReason | null>('check', { id }) ?? undefined;
  }
  // Rust normalizes the target before asking the live office to resolve it.
  private resolve(input: object) {
    const { floorId, floorIds, workerId } = this.call<Target>('targets', { input });
    if (floorIds) return { open: floorIds.filter((id) => this.names({ floorId: id }).floorName !== undefined) };
    return { names: floorId ? this.names({ floorId, workerId }) : {} };
  }
  create(input: GuestLinkInput): GuestCreateResult {
    const result = this.call<GuestCreateResult>('create', { input, ...this.resolve(input) });
    if (!result.ok) return result;
    this.schedule();
    this.emit();
    return { ...result, link: this.item(result.link) };
  }
  updateFloors(id: string, floorIds: unknown): GuestUpdateResult {
    const input = { preset: 'view-floor', floorIds };
    const result = this.call<GuestUpdateResult & { grant: GuestGrant }>('update', { id, input, ...this.resolve(input) });
    if (!result.ok) return result;
    const set = this.sessions.get(id);
    if (set)
      for (const session of [...set])
        try {
          session.update?.(result.grant);
        } catch (err) {
          console.error('droid-office: guest link session update failed:', err);
        }
    this.emit();
    return { ok: true, link: this.item(result.link) };
  }
  revoke(id: string): boolean {
    if (!this.call<boolean>('revoke', { id })) return false;
    this.closeLink(id, GUEST_CLOSE_ENDED, 'revoked');
    this.schedule();
    this.emit();
    return true;
  }
  private item(link: StoredItem): GuestLinkItem {
    const guests = this.liveCount(link.id);
    if (link.floorIds) {
      const floors = link.floorIds.map((id) => {
        const name = this.names({ floorId: id }).floorName;
        return name === undefined ? { id } : { id, name };
      });
      const first = floors[0]?.name;
      return { ...link, floors, ...(first !== undefined ? { floorName: first } : {}), guests };
    }
    const names = link.floorId ? this.names({ floorId: link.floorId, workerId: link.workerId }) : {};
    return { ...link, ...names, guests };
  }
  list(): GuestLinkItem[] {
    return this.call<StoredItem[]>('list').map((link) => this.item(link));
  }
  get(id: string): GuestLinkItem | undefined {
    const link = this.call<StoredItem | null>('get', { id });
    return link ? this.item(link) : undefined;
  }
  register(grant: Pick<GuestGrant, 'linkId'>, close: (code: number, reason: string) => void, update?: (grant: GuestGrant) => void): () => void {
    const session: Session = { close, ...(update ? { update } : {}) };
    const reason = this.check(grant.linkId);
    if (reason) return close(reason === 'disabled' ? GUEST_CLOSE_DISABLED : GUEST_CLOSE_ENDED, reason), () => undefined;
    let set = this.sessions.get(grant.linkId);
    if (!set) this.sessions.set(grant.linkId, (set = new Set()));
    void (set.add(session), this.emit());
    let done = false;
    return () => {
      if (done) return;
      done = true;
      const current = this.sessions.get(grant.linkId);
      if (!current?.delete(session)) return;
      if (!current.size) this.sessions.delete(grant.linkId);
      this.emit();
    };
  }
  liveCount(linkId?: string): number {
    if (linkId !== undefined) return this.sessions.get(linkId)?.size ?? 0;
    let n = 0;
    for (const set of this.sessions.values()) n += set.size;
    return n;
  }
  onChange(fn: () => void): () => void {
    return this.listeners.add(fn), () => this.listeners.delete(fn);
  }
  sweep(): void {
    const { expired, changed } = this.call<{ expired: string[]; changed: boolean }>('sweep');
    for (const id of expired) this.closeLink(id, GUEST_CLOSE_ENDED, 'expired');
    if (changed) this.emit();
    this.schedule();
  }
  stop(): void {
    this.timers = false;
    clearTimeout(this.timer);
  }
  private closeLink(id: string, code: number, reason: string) {
    const set = this.sessions.get(id);
    if (!set) return;
    this.sessions.delete(id);
    for (const s of set) s.close(code, reason);
  }
  private closeAll(code: number, reason: string) {
    for (const id of [...this.sessions.keys()]) this.closeLink(id, code, reason);
  }
  private emit() {
    for (const fn of this.listeners)
      try {
        fn();
      } catch (err) {
        console.error('droid-office: guest link listener failed:', err);
      }
  }
  private schedule(): void {
    clearTimeout(this.timer);
    if (!this.timers) return;
    const ms = this.call<number | null>('delay');
    if (ms !== null) this.timer = setTimeout(() => this.sweep(), ms).unref();
  }
}
