import { Engine } from '../rust-engine.js';
import { statSync, watch, type FSWatcher } from 'node:fs';
import { findCard, type Card, type Author, type Board, type CardLink, type Op } from '../../shared/whiteboard.js';
import { appSignature } from '../whiteboard-apps.js';
import { LoadError, loadLinkedFile, loadPackage, type Loaded } from '../whiteboard-assets.js';
import type { ApplyOutcome } from './storage.js';
const LINK_FALLBACK_POLL_MS = 10_000;
const LINK_DEBOUNCE_MS = 150;
type PathWatch = { watcher: FSWatcher; ino: string; recursive: boolean };
type LinkWatch = { card: string; policy: Engine; watchers: Map<string, PathWatch>; watchComplete: boolean; timer?: NodeJS.Timeout; verifyTimer?: NodeJS.Timeout };
const metadata = (card: Card) => ({ format: card.content?.format, assets: Object.keys(card.content?.files ?? {}) });
export type InitialLinkState = { files: string[]; sig: string };
export type LinkWatcherHost = { getBoard(): Board; applyOffice(ops: Op[], actor?: Author, blobs?: Map<string, Buffer>): ApplyOutcome; linkPollMs?: number; linkDebounceMs?: number; appChanged?(card: string, force: boolean): void };
export const watchedFiles = (loaded: Pick<Loaded, 'files' | 'watch'>): string[] => [...new Set([...loaded.files, ...(loaded.watch ?? [])])];
const filesPolicy = new Engine('store');
export function signatureFor(link: CardLink, files: string[]): string {
  if (link.app) return appSignature(link.path, 'poll');
  return filesPolicy.call('files.signature', { path: link.path, dir: !!link.dir, files });
}
export function settledSignature(link: CardLink, known: readonly string[], before: string, read: readonly string[]): string {
  return filesPolicy.call('files.settled', { dir: !!link.dir, known, before, read });
}
export class LinkWatcher {
  private readonly links = new Map<string, LinkWatch>();
  private poll?: NodeJS.Timeout;
  private stopped = false;
  constructor(private readonly host: LinkWatcherHost) {}
  get polling(): boolean {
    return !!this.poll;
  }
  sync(check: boolean, initial?: ReadonlyMap<string, InitialLinkState>): void {
    if (this.stopped) return;
    const linked = new Set<string>();
    for (const card of this.host.getBoard().cards) {
      if (!card.link) continue;
      const id = card.id;
      linked.add(id);
      let w = this.links.get(id);
      const sync = (registration: LinkWatch, created = false) =>
        registration.policy.call<'replace' | 'check' | 'watch' | 'schedule' | 'idle'>('watch.sync', { link: card.link, check, fresh: initial?.get(id), ...(created && !check ? metadata(card) : {}) });
      let action = w ? sync(w) : 'replace';
      if (!w || action === 'replace') {
        if (w) this.unwatch(w);
        w = { card: id, policy: new Engine('links'), watchers: new Map(), watchComplete: false };
        this.links.set(id, w);
        action = sync(w, true);
      }
      if (action === 'check') this.checkLink(w);
      if (action === 'watch' || action === 'schedule') this.rewatch(w);
      if (action === 'schedule') this.schedule(w);
    }
    for (const [id, w] of this.links)
      if (!linked.has(id)) {
        this.unwatch(w);
        this.links.delete(id);
      }
    this.syncPoll();
  }
  recheck(cardId: string): void {
    const w = this.links.get(cardId);
    if (!w || this.stopped) return;
    this.schedule(w, true);
  }
  stop(): void {
    void ((this.stopped = true), clearInterval(this.poll), (this.poll = undefined));
    for (const w of this.links.values()) this.unwatch(w);
    this.links.clear();
  }
  private needsPoll(): boolean {
    for (const w of this.links.values()) if (!w.watchComplete) return true;
    return false;
  }
  private syncPoll(): void {
    if (this.stopped || !this.needsPoll()) {
      if (this.poll) void (clearInterval(this.poll), (this.poll = undefined));
      return;
    }
    if (!this.poll) {
      const ms = this.host.linkPollMs ?? LINK_FALLBACK_POLL_MS;
      void ((this.poll = setInterval(() => this.pollLinks(), ms)), this.poll.unref?.());
    }
  }
  private pollLinks(): void {
    for (const w of this.links.values())
      if (!w.watchComplete) {
        this.rewatch(w);
        if (w.policy.call<boolean>('watch.poll')) this.schedule(w);
      }
    this.syncPoll();
  }
  private schedule(w: LinkWatch, force = false): void {
    if (this.links.get(w.card) !== w) return;
    const action = w.policy.call<'app' | 'rewatch' | 'debounce'>('watch.schedule', { force, active: [...w.watchers.keys()] });
    if (action !== 'debounce') {
      if (action === 'rewatch') this.rewatch(w);
      this.host.appChanged?.(w.card, force);
      return;
    }
    clearTimeout(w.timer);
    w.timer = setTimeout(() => {
      w.timer = undefined;
      if (this.links.get(w.card) === w) this.checkLink(w);
    }, this.host.linkDebounceMs ?? LINK_DEBOUNCE_MS);
    w.timer.unref?.();
  }
  private checkLink(w: LinkWatch): void {
    const card = findCard(this.host.getBoard(), w.card);
    if (!card?.link) return;
    const link = card.link;
    const check = w.policy.call<{ kind: 'idle' } | { kind: 'app'; force: boolean } | { kind: 'read'; before: string }>('watch.check', metadata(card));
    if (check.kind === 'idle') return;
    if (check.kind === 'app') {
      this.rewatch(w);
      this.host.appChanged?.(w.card, check.force);
      return;
    }
    let loaded: Loaded | undefined;
    let why: string | undefined;
    try {
      loaded = link.dir ? loadPackage(link.path, card.content?.entry ?? 'index.html') : loadLinkedFile(link.path, card.title, link.render);
    } catch (e) {
      why = e instanceof LoadError ? e.message : `${link.path} can't be read: ${(e as Error).message}`;
    }
    const result = w.policy.call<{ ops: Op[]; files: string[]; sig: string }>('watch.loaded', { card: card.id, before: check.before, previous: card.content, content: loaded?.content, files: loaded ? watchedFiles(loaded) : undefined });
    if (result.ops.length) {
      const r = this.host.applyOffice(result.ops, link.author, loaded?.blobs);
      if (r.kind === 'rejected' && r.reason === 'invalid') why = `the file changed, but the card can't take it: ${r.error.reason}`;
    }
    if (why) {
      const op = w.policy.call<Op | null>('watch.broken', { card: card.id, why });
      if (op) this.host.applyOffice([op], link.author);
    }
    if (this.links.get(card.id) !== w) return;
    const again = w.policy.call<boolean>('watch.commit', { files: result.files, sig: result.sig });
    this.rewatch(w);
    if (again) this.schedule(w);
  }
  private rewatch(w: LinkWatch): void {
    const plan = w.policy.call<{ want: Record<string, { recursive: boolean; ino: string | null }>; dir: string | null }>('watch.plan');
    const want = new Map(Object.entries(plan.want));
    for (const [target, cur] of w.watchers) if (want.get(target)?.recursive !== cur.recursive) void (cur.watcher.close(), w.watchers.delete(target));
    let added = false;
    let dirExists = false;
    for (const [target, spec] of want) {
      let ino: string;
      try {
        ino = spec.ino ?? statSync(target, { bigint: true }).ino.toString();
      } catch {
        const old = w.watchers.get(target);
        if (old) void (old.watcher.close(), w.watchers.delete(target));
        continue;
      }
      if (target === plan.dir) dirExists = true;
      const existing = w.watchers.get(target);
      if (existing && existing.ino === ino) {
        continue;
      }
      void (existing?.watcher.close(), w.watchers.delete(target));
      try {
        const entry: PathWatch = {
          watcher: watch(target, { persistent: false, recursive: spec.recursive }, (_event, filename) => {
            if (w.watchers.get(target) === entry && w.policy.call<boolean>('watch.event', { target, filename: filename?.toString() })) this.schedule(w);
          }),
          ino,
          recursive: spec.recursive,
        };
        void (entry.watcher.on('error', () => {
          entry.watcher.close();
          if (w.watchers.get(target) === entry) void (w.watchers.delete(target), (w.watchComplete = false), this.syncPoll());
        }),
        w.watchers.set(target, entry),
        (added = true));
      } catch {
        // gone meanwhile or unsupported recursive watch: fallback poll notices recovery
      }
    }
    w.watchComplete = w.policy.call('watch.coverage', { active: [...w.watchers.keys()], dirExists });
    this.syncPoll();
    if (added) {
      clearTimeout(w.verifyTimer);
      w.verifyTimer = setTimeout(() => {
        w.verifyTimer = undefined;
        if (this.links.get(w.card) === w && w.policy.call<boolean>('watch.verify')) this.checkLink(w);
      }, this.host.linkDebounceMs ?? LINK_DEBOUNCE_MS);
      w.verifyTimer.unref?.();
    }
  }
  private unwatch(w: LinkWatch): void {
    void (clearTimeout(w.timer), clearTimeout(w.verifyTimer));
    for (const x of w.watchers.values()) x.watcher.close();
    w.watchers.clear();
    w.watchComplete = false;
  }
}
