import { Engine } from './rust-engine.js';
import { existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { MAX_HTML_BYTES, OWNER, OWNER_AUTHOR, applyOps, findCard, jsonEqual, pruneTombstones, type Author, type Board, type BoardPatch, type Card, type FileRef, type Op, type OpEnvelope, type ReaderId } from '../shared/whiteboard.js';
import { AppBuilds, type AppBuildOptions } from './whiteboard-apps.js';
import { LoadError, fileRef, loadMarkdownFile, loadPackage } from './whiteboard-assets.js';
import { exportName, exportPlan, isInside } from './whiteboard/checkout.js';
import { ExpandError, expandAgentOps, invalidOutcome, type LoadSpec } from './whiteboard/expand.js';
import { CARD_HEADERS, CARD_ROUTE, CARD_SANDBOX, byteRange, cardResponse, encodePath, injectSdk, respondCard, type CardRequest, type CardResponse } from './whiteboard/http.js';
import { LinkWatcher, type InitialLinkState } from './whiteboard/links.js';
import {
  NoRenderer,
  renderInfo,
  renderKey,
  renderStatus,
  sameKey,
  type CardRenders,
  type DrawnMark,
  type PinnedCard,
  type RenderImage,
  type RenderKey,
  type RenderOutcome,
  type RenderStatus,
  type WhiteboardRenderer,
} from './whiteboard/render-contract.js';
import { Storage, readBlobRange, statBlob, type ApplyOutcome, type ApplySource, type CrashPoint } from './whiteboard/storage.js';
export {
  CARD_HEADERS,
  CARD_ROUTE,
  CARD_SANDBOX,
  NoRenderer,
  byteRange,
  cardResponse,
  respondCard,
  injectSdk,
  renderInfo,
  renderKey,
  renderStatus,
  sameKey,
  type ApplyOutcome,
  type ApplySource,
  type CardRequest,
  type CardRenders,
  type CardResponse,
  type CrashPoint,
  type DrawnMark,
  type LoadSpec,
  type PinnedCard,
  type RenderImage,
  type RenderKey,
  type RenderOutcome,
  type RenderStatus,
  type WhiteboardRenderer,
};
const STAGE_TTL_MS = 60 * 60 * 1000;
export type WhiteboardOptions = {
  readers?: () => ReaderId[];
  onPatch?: (patch: BoardPatch, info: { origin?: { epoch: string; seq: number }; caps: Record<string, string> }) => void;
  renderer?: WhiteboardRenderer;
  now?: () => number;
  epochTtlMs?: number;
  epochMax?: number;
  linkPollMs?: number;
  linkDebounceMs?: number;
  apps?: AppBuildOptions;
  crash?: (point: CrashPoint) => void;
};
type PostCommit = { fresh: string[]; removed: string[]; changed: string[]; links: boolean; apps: boolean; recheck: string[]; prune: boolean };
const projection = ({ cards }: Board) => cards.map((c) => ({ id: c.id, key: renderKey(c), title: c.title, format: c.content?.format, linked: !!c.link }));
export class WhiteboardStore {
  private readonly canvas = new Engine('canvas');
  readonly dir: string;
  private readonly blobDir: string;
  private readonly storage = new Storage();
  private current: Board;
  private readonly snapshots = new Map<string, PinnedCard>();
  private readonly linkWatcher: LinkWatcher;
  readonly apps: AppBuilds;
  private stopped = false;
  readonly renderer: WhiteboardRenderer;
  private readonly now: () => number;
  constructor(
    checkout: string,
    private readonly opts: WhiteboardOptions = {},
  ) {
    this.dir = path.join(checkout, '.droid-office', 'whiteboard');
    this.blobDir = path.join(this.dir, 'blobs');
    this.now = opts.now ?? Date.now;
    this.renderer = opts.renderer ?? new NoRenderer();
    this.current = this.storage.load(this.dir, this.now(), opts);
    this.indexCaps();
    this.apps = new AppBuilds({ getBoard: () => this.current, applyOffice: (ops, actor, blobs) => this.applyOffice(ops, actor, blobs) }, { now: this.now, ...opts.apps });
    this.linkWatcher = new LinkWatcher({
      getBoard: () => this.current,
      applyOffice: (ops, actor, blobs) => this.applyOffice(ops, actor, blobs),
      linkPollMs: opts.linkPollMs,
      linkDebounceMs: opts.linkDebounceMs,
      appChanged: (card, force) => this.apps.changed(card, force),
    });
  }
  get board(): Board {
    return this.current;
  }
  get linkPolling(): boolean {
    return this.linkWatcher.polling;
  }
  start() {
    if (this.stopped) return;
    void (this.linkWatcher.sync(true), this.prune(), this.renderer.prune?.(new Set(this.current.cards.map((c) => c.id))));
    for (const card of this.current.cards) this.renderer.changed(card.id, renderKey(card), () => this.pin(card.id));
  }
  stop() {
    void ((this.stopped = true), this.linkWatcher.stop(), this.apps.stop(), this.renderer.stop());
  }
  resolveMarks(cardId: string, key: RenderKey, marks: { id: string; detached: boolean }[]): ApplyOutcome | undefined {
    if (this.stopped) return undefined;
    const card = findCard(this.current, cardId);
    if (!card) return;
    const op = this.canvas.call<Op | null>('marks', { current: renderKey(card, key.width), key, resolved: marks, marks: [...card.threads, ...card.stickies, ...card.pictures].map((m) => ({ id: m.id, detached: m.detached })) });
    return op ? this.applyOffice([op]) : undefined;
  }
  issueEpoch(): string {
    return this.storage.epoch(this.now());
  }
  cardCap(cardId: string): string {
    return this.storage.cap(cardId);
  }
  allCaps(): Record<string, string> {
    return this.canvas.call('allCaps');
  }
  serve(cap: string, rel: string, opts: CardRequest = {}): CardResponse | undefined {
    const held = this.held(cap);
    return !held ? undefined : cardResponse(held.content, rel, (h) => this.readBlob(h), opts);
  }
  readCard(cap: string, rel: string, opts: CardRequest = {}): Promise<CardResponse | undefined> {
    const held = this.held(cap);
    return !held ? Promise.resolve(undefined) : this.answer(held.content, rel, opts);
  }
  private held(cap: string): { content: Card['content'] } | undefined {
    const pinned = this.snapshots.get(cap);
    if (pinned) return { content: pinned.card.content };
    const id = this.canvas.call<string | null>('held', cap);
    if (!id) return undefined;
    const card = findCard(this.current, id);
    return !card ? undefined : { content: card.content };
  }
  private answer(content: Card['content'], rel: string, opts: CardRequest): Promise<CardResponse> {
    let leaseId: number | undefined;
    return respondCard(
      content,
      rel,
      (h) => this.readBlob(h),
      opts,
      (h, start, length) => readBlobRange(this.blobDir, h, start, length),
      (h) => ((leaseId = this.storage.lease([h]).id), statBlob(this.blobDir, h)),
    ).finally(() => {
      if (leaseId !== undefined) this.storage.release(leaseId);
    });
  }
  cardFile(cardId: string, hash: string): { ref: FileRef; body: Buffer } | undefined {
    const card = findCard(this.current, cardId);
    if (!card) return undefined;
    const ref = [...Object.values(card.content?.files ?? {}), ...card.pictures.map((p) => p.file)].find((f) => f.hash === hash);
    const body = ref && this.readBlob(ref.hash);
    return ref && body ? { ref, body } : undefined;
  }
  private indexCaps() {
    this.canvas.call('index', Object.fromEntries(this.current.cards.map((c) => [c.id, this.cardCap(c.id)])));
  }
  pin(cardId: string, board: Board = this.current): PinnedCard | undefined {
    const card = findCard(board, cardId);
    if (!card) return undefined;
    const frozen: Card = JSON.parse(JSON.stringify(card));
    const files = frozen.content?.files ?? {};
    const lease = this.storage.lease([...Object.values(files), ...frozen.pictures.map((p) => p.file)].map((f) => f.hash));
    const cap = this.canvas.call<string>('cap');
    let released = false;
    const pinned: PinnedCard = {
      card: frozen,
      rev: board.rev,
      key: renderKey(frozen),
      files,
      ...(frozen.content ? { entryUrl: `${CARD_ROUTE}${cap}/${encodePath(frozen.content.entry)}` } : {}),
      serve: (rel, o) => this.answer(frozen.content, rel, o ?? {}),
      blob: (hash) => (lease.hashes.includes(hash) ? this.readBlob(hash) : undefined),
      release: () => {
        if (released) return;
        void ((released = true), this.snapshots.delete(cap), this.storage.release(lease.id));
      },
    };
    return this.snapshots.set(cap, pinned), pinned;
  }
  stage(bytes: Buffer, mime: string): FileRef {
    const ref = fileRef(bytes, mime);
    return this.storage.write(new Map([[ref.hash, bytes]])), this.storage.lease([ref.hash], this.now() + STAGE_TTL_MS), ref;
  }
  apply(env: OpEnvelope, actor: Author, source: Exclude<ApplySource, 'office'>): ApplyOutcome {
    const verified = this.storage.verify(env.epoch, env.seq);
    if ('kind' in verified) return verified;
    const { issued } = verified;
    const blocked = this.canvas.call<{ index: number; op?: string; reason: string } | null>(
      'guard',
      Array.isArray(env.ops) ? env.ops.map((o) => ({ op: typeof o?.op === 'string' ? o.op : undefined, viaLink: !!(o?.op === 'card.content' && o.viaLink) })) : null,
    );
    if (blocked) return invalidOutcome(blocked.index, blocked.op, blocked.reason);
    if (source !== 'agent') return this.commitBatch(env.ops, actor, new Map(), { epoch: env.epoch, seq: env.seq, issued });
    let expanded: ReturnType<typeof expandAgentOps>;
    try {
      expanded = expandAgentOps(this.current, env.ops, actor);
    } catch (e) {
      if (e instanceof ExpandError) return invalidOutcome(e.index, e.op, e.message);
      throw e;
    }
    const out = this.commitBatch(expanded.ops, actor, expanded.blobs, { epoch: env.epoch, seq: env.seq, issued }, expanded.linked);
    if (out.kind === 'rejected' && out.reason === 'invalid' && out.error.index >= 0) {
      const i = expanded.from[out.error.index] ?? out.error.index;
      const sent = env.ops[i] as unknown;
      const name = sent && typeof sent === 'object' && typeof (sent as Op).op === 'string' ? (sent as Op).op : out.error.op;
      return invalidOutcome(i, name, out.error.reason);
    }
    return out;
  }
  applyOffice(ops: Op[], actor: Author = OWNER_AUTHOR, blobs = new Map<string, Buffer>()): ApplyOutcome {
    return this.commitBatch(ops, actor, blobs);
  }
  forgetReader(reader: ReaderId) {
    if (reader === OWNER || !Object.hasOwn(this.current.reads, reader)) return;
    this.applyOffice([{ op: 'reader.forget', reader }]);
  }
  private commitBatch(ops: Op[], actor: Author, blobs: Map<string, Buffer>, origin?: { epoch: string; seq: number; issued: number }, linked?: ReadonlyMap<string, InitialLinkState>): ApplyOutcome {
    if (this.stopped) return { kind: 'rejected', reason: 'expired' };
    const bad = this.storage.check(ops, blobs);
    if (bad) return { kind: 'rejected', reason: 'invalid', error: bad };
    const now = this.now();
    const rev = this.current.rev + 1;
    const result = applyOps(this.current, ops, actor, rev, now);
    if (!result.ok) return { kind: 'rejected', reason: 'invalid', error: result.error };
    const before = this.current;
    const post = this.canvas.call<PostCommit>('post', { before: projection(before), after: projection(result.board), ops: ops.map((o) => ({ op: o.op, card: 'card' in o ? o.card : undefined })) });
    this.storage.commit(result.board, now, origin && { ...origin, rev }, blobs, this.opts.crash);
    this.current = result.board;
    const { fresh } = post;
    if (fresh.length || result.board.cards.length !== before.cards.length) this.indexCaps();
    this.opts.onPatch?.({ rev, at: now, actor, ops }, { ...(origin ? { origin: { epoch: origin.epoch, seq: origin.seq } } : {}), caps: Object.fromEntries(fresh.map((id) => [id, this.cardCap(id)])) });
    return this.afterCommit(post, linked), { kind: 'ack', rev };
  }
  private afterCommit(post: PostCommit, linked?: ReadonlyMap<string, InitialLinkState>) {
    if (post.links) this.linkWatcher.sync(false, linked);
    for (const id of post.recheck) this.linkWatcher.recheck(id);
    if (post.apps) this.apps.sync();
    for (const id of post.changed) {
      const card = findCard(this.current, id);
      if (card) this.renderer.changed(id, renderKey(card), () => this.pin(id));
    }
    for (const id of post.removed) this.renderer.forget(id);
    if (post.prune) this.prune();
    this.storage.collect(this.now());
  }
  prune() {
    const readers = this.opts.readers?.();
    const pruned = pruneTombstones(this.current, this.now(), readers);
    if (pruned.tombstones.length === this.current.tombstones.length && jsonEqual(pruned.reads, this.current.reads)) return;
    this.applyOffice([readers ? { op: 'prune', readers } : { op: 'prune' }]);
  }
  readBlob(hash: string): Buffer | undefined {
    return this.storage.read(hash);
  }
  blobFile(hash: string): string {
    return path.join(this.blobDir, hash);
  }
  checkout(cardId: string, opts: { folder: string; actor: Author }): CheckoutOutcome {
    const card = findCard(this.current, cardId);
    if (!card) return { ok: false, error: `No card "${cardId}" on this board. whiteboard_read lists cards.` };
    const link = card.link;
    const existing = this.canvas.call<CheckoutOutcome | null>('checkout.existing', { link, actor: opts.actor, inside: link && isInside(link.path, opts.folder) });
    if (existing) return existing;
    const pinned = this.pin(cardId);
    if (!pinned) return { ok: false, error: `No card "${cardId}" on this board.` };
    try {
      const plan = exportPlan(pinned.card, (h) => pinned.blob(h)?.toString('utf8'));
      if (typeof plan === 'string') return { ok: false, error: plan };
      const name = exportName((n) => existsSync(path.join(opts.folder, n)), cardId);
      const dest = path.join(opts.folder, name);
      try {
        const staging = this.storage.checkout(opts.folder, name, plan.files);
        if (plan.dir) {
          const kept = Object.keys(loadPackage(staging, plan.entry).content.files);
          const refusal = this.canvas.call<string | null>('checkout.validate', { kept, files: plan.files.map((f) => f.rel) });
          if (refusal) throw new CheckoutRefusal(refusal);
        }
        this.storage.publish();
      } catch (e) {
        return this.storage.discard(), { ok: false, error: e instanceof CheckoutRefusal || e instanceof LoadError ? e.message : `Checkout couldn't write the export: ${(e as Error).message}` };
      }
      const version = (c?: Card) => c && { content: c.revs.content, link: c.link };
      const result = this.canvas.call<{ error: string } | { op: Op; target: string }>('checkout.link', {
        card: cardId,
        dest,
        target: plan.target,
        dir: plan.dir,
        entry: plan.entry,
        render: plan.render,
        current: version(findCard(this.current, cardId)),
        pinned: version(pinned.card),
      });
      if ('error' in result) return rmSync(dest, { recursive: true, force: true }), { ok: false, error: result.error };
      const { op, target } = result;
      const out = this.apply({ epoch: this.issueEpoch(), seq: 1, ops: [op] }, opts.actor, 'agent');
      if (out.kind !== 'ack') return rmSync(dest, { recursive: true, force: true }), { ok: false, error: out.reason === 'invalid' ? out.error.message : 'The batch expired. Try again.' };
      return { ok: true, path: target, rev: out.rev, notes: plan.notes };
    } finally {
      pinned.release();
    }
  }
  writeLinkedMarkdown(req: { card: string; baseLink: { path: string; author: Author }; baseHash: string; markdown: string }, bases: readonly string[]): LinkedMarkdownOutcome {
    const card = findCard(this.current, req.card);
    const link = card?.link;
    const start = this.canvas.call<{ staged: string } | LinkedMarkdownOutcome>('markdown.stage', {
      req,
      link,
      file: link && path.resolve(link.path),
      format: card?.content?.format,
      bases: bases.map((b) => path.resolve(b)),
      max: MAX_HTML_BYTES,
    });
    if (!('staged' in start)) return start;
    let ops: Op[];
    let blobs: Map<string, Buffer>;
    try {
      const loaded = loadMarkdownFile(start.staged, card!.title);
      ops = [{ op: 'card.content', card: req.card, content: loaded.content, viaLink: true }];
      blobs = loaded.blobs;
      const bad =
        this.storage.check(ops, blobs) ??
        (() => {
          const tried = applyOps(this.current, ops, OWNER_AUTHOR, this.current.rev + 1, this.now());
          return tried.ok ? undefined : tried.error;
        })();
      if (bad) return { status: 409, error: `The card can't take this text: ${bad.reason}` };
      const rejected = this.canvas.call<LinkedMarkdownOutcome | null>('markdown.publish');
      if (rejected) return rejected;
    } catch (e) {
      return { status: 400, error: e instanceof LoadError ? e.message : `The file couldn't be saved: ${(e as Error).message}` };
    } finally {
      this.canvas.call('markdown.discard');
    }
    try {
      return this.canvas.call('markdown.result', this.applyOffice(ops, OWNER_AUTHOR, blobs));
    } catch (e) {
      return this.canvas.call('markdown.result', { error: (e as Error).message });
    }
  }
}
export type CheckoutOutcome = { ok: true; path: string; rev?: number; noop?: boolean; notes: string[] } | { ok: false; error: string };
export type LinkedMarkdownOutcome = { status: number; rev?: number; error?: string; stale?: boolean; saved?: boolean };
class CheckoutRefusal extends Error {}
