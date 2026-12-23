import { Engine } from './rust-engine.js';
import type { GuestAuditAction, GuestAuditEntry, GuestAuditPage, GuestAuditTarget } from '../shared/guest-links.js';
import type { GuestGrant } from './guest-links.js';
export const GUEST_AUDIT_FILE = 'guest-audit.jsonl';
export const GUEST_AUDIT_OLD_FILE = 'guest-audit.1.jsonl';
export const GUEST_AUDIT_MAX_BYTES = 2 * 1024 * 1024;
export const GUEST_TTY_QUIET_MS = 5_000;
export const GUEST_TTY_BURST_MS = 60_000;
export type GuestAuditInput = { grant: Pick<GuestGrant, 'linkId' | 'label' | 'preset'>; target: GuestAuditTarget; action: GuestAuditAction; detail?: string };
export type GuestAuditOptions = { dataDir: string; now?: () => number; maxBytes?: number; onAppend?: () => void; timers?: boolean };
const policy = new Engine('access', { kind: 'policy' });
export const auditDetail = (raw: unknown): string | undefined => policy.call<string | null>('guest.detail', raw ?? null) ?? undefined;
export const ttyPreview = (data: string): string => policy.call('guest.preview', data);
type Outcome = { appended: number; error?: string };
export class GuestAudit {
  private readonly log: Engine;
  private readonly now: () => number;
  private readonly timers = new Map<string, NodeJS.Timeout>();
  constructor(private readonly opts: GuestAuditOptions) {
    this.log = new Engine('access', { kind: 'audit', dataDir: opts.dataDir, maxBytes: opts.maxBytes ?? GUEST_AUDIT_MAX_BYTES, duration: GUEST_TTY_BURST_MS });
    this.now = opts.now ?? Date.now;
  }
  private write<T = unknown>(action: string, payload?: unknown) {
    const result = this.log.call<Outcome & T>(action, payload);
    if (result.error) console.error(result.error);
    for (let i = 0; i < result.appended; i++) this.opts.onAppend?.();
    return result;
  }
  record(input: GuestAuditInput): GuestAuditEntry {
    return this.write<{ entry: GuestAuditEntry }>('record', { ...input, now: this.now() }).entry;
  }
  tty(input: Omit<GuestAuditInput, 'action' | 'detail'>, data: string): void {
    const { key } = this.write<{ key: string }>('tty', { ...input, data, now: this.now() });
    if (this.opts.timers === false) return;
    clearTimeout(this.timers.get(key));
    this.timers.set(
      key,
      setTimeout(() => {
        void (this.timers.delete(key), this.write('end', { key }));
      }, GUEST_TTY_QUIET_MS).unref(),
    );
  }
  flush(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    void (this.timers.clear(), this.write('flush'));
  }
  read(opts: { before?: string; limit?: number } = {}): GuestAuditPage {
    return this.log.call('read', opts);
  }
  stop(): void {
    this.flush();
  }
}
