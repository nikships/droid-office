import { toolPlan, type Explanation, type Batch } from './native-tools.js';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { extractMarkdownTitle } from '../../shared/whiteboard-markdown.js';
import { ORCHESTRATOR_ID } from '../../shared/mission-control.js';
import { findCard, readerOf, type Card, type Op } from '../../shared/whiteboard.js';
import { formatImageLines, OfficeImageStore, type OfficeImageRef } from '../office-images.js';
import { floorNamed } from '../remote-office.js';
import type { WhiteboardStore } from '../whiteboard.js';
import { readBoard, workerAuthor } from '../whiteboard-agent.js';
import { cardFolder, ensureCardFolder } from '../whiteboard/card-files.js';
import { checkFileSource, inlineRefusal, sourceFields, type CheckedSource } from '../whiteboard/file-source.js';
import { cardDeepLink, enrichWhiteboardRead, floorDeepLink, mcpDeepLinkBase } from './deep-links.js';
import { initCard } from './whiteboard-init.js';
import { formatRead, printable } from './whiteboard-format.js';
import type { PresentResult } from '../server-runtime/whiteboard-present.js';
import { officeAccess, officeError, officeResult, ownFloor, record, type OfficeMcpCaller, type OfficeMcpDeps, type OfficeMcpServer } from './index.js';
const floorArg = z.string().trim().min(1).max(4096).optional().describe('Floor id, name or path; required for building agents with multiple open floors. Floor workers can access only their own floor.');
const point = z.object({ x: z.number(), y: z.number() });
const anchor = z
  .object({
    on: z.string().optional().describe('A data-wb-id.'),
    selector: z.string().optional().describe('A CSS selector, instead of on.'),
    quote: z.string().optional().describe('Text inside the selected element.'),
    at: point.optional().describe('Page position at 1280px width. Alone it anchors to that point; with on or selector, the fallback when the element is missing.'),
    offset: point.optional().describe('From the element top-left, with on or selector.'),
  })
  .strict();
const actionButton = z
  .object({
    action: z.string().describe('Action name recorded in state.actions.<action>.'),
    label: z.string().describe('Button words shown on the card.'),
    ping: z.string().optional().describe('One-shot message to the linked file’s worker, or the last content editor for an unlinked card. The Orchestrator cannot receive it. Clear pinged.<action> to re-arm.'),
    primary: z.boolean().optional().describe('Style as the primary inverted Factory CTA.'),
  })
  .strict();
const source = z
  .object({
    path: z.string().optional().describe('The file or folder the card follows live, normally in the card folder listed by office_whoami: Markdown, HTML, image, video or a folder. A broken link keeps its last good content.'),
    entry: z.string().optional().describe('With a folder: the page inside it, default index.html.'),
    caption: z.string().optional().describe('With an image or video: caption shown on the card.'),
    poster: z.string().optional().describe('With a video: poster image file.'),
    theme: z.enum(['dark', 'light']).optional().describe('With an image or video: dark (default) or light. Markdown sets theme: in its frontmatter.'),
    canvas: z.literal(true).optional().describe('Create only: a blank canvas.'),
    html: z.string().optional().describe('SSH workers only: inline HTML. See whiteboard-guide for the page API and action buttons.'),
    markdown: z.string().optional().describe('SSH workers only: inline Markdown.'),
    actions: z.array(actionButton).optional().describe('SSH workers only, with markdown: buttons at the bottom of the document.'),
  })
  .strict();
const box = z.object({ x: z.number().optional(), y: z.number().optional(), w: z.number().optional(), h: z.number().optional() });
function resolvePaths(ops: Record<string, unknown>[], cwd: string): Op[] {
  const absolute = (value: unknown) => (typeof value === 'string' ? path.resolve(cwd, value) : value);
  return ops.map((original) => {
    const op = { ...original };
    if (record(op.content) && record(op.content.load)) {
      const load = { ...op.content.load };
      for (const key of ['path', 'poster']) if (key in load && load[key] !== undefined) load[key] = absolute(load[key]);
      op.content = { ...op.content, load };
    }
    if (record(op.file) && typeof op.file.load === 'string') op.file = { ...op.file, load: absolute(op.file.load) };
    if (op.op === 'card.linkTo') {
      op.path = absolute(op.path);
      if (op.poster !== undefined) op.poster = absolute(op.poster);
    }
    return op as unknown as Op;
  });
}
function takeoverProblem(card: Card | undefined, caller: OfficeMcpCaller, active: (id: string) => boolean, takeover: unknown): string | undefined {
  const link = card?.link;
  const author = link?.author;
  const isActive = author?.kind === 'worker' && active(author.id);
  return toolPlan<string | null>('board.takeover', { card: card?.id, worker: caller.worker.id, takeover, active: isActive, link: link && { author, path: link.path, status: link.status } }) ?? undefined;
}
function htmlFileRefusal(checked: CheckedSource, enabled: boolean): string | undefined {
  return toolPlan<string | null>('board.html', { name: path.basename(checked.path), kind: checked.kind, enabled }) ?? undefined;
}
type Check = { error: string } | { at: string; index: number; fields: Record<string, unknown>; link?: boolean };
type BoardFloor = { id: string; name: string; dir: string; whiteboard: WhiteboardStore; active(id: string): boolean };
function applyOnFloor(floor: BoardFloor, caller: OfficeMcpCaller, ops: Record<string, unknown>[], extra: Record<string, unknown> = {}, linkBase?: string) {
  const store = floor.whiteboard;
  const cwd = caller.cwd ?? floor.dir;
  const ssh = !!caller.worker.ssh;
  const checks = toolPlan<Check[] | string>('board.validate', { ops, ssh, inline: ssh ? undefined : inlineRefusal(cardFolder(cwd, caller.worker.id)) });
  if (typeof checks === 'string') return officeError(checks);
  for (const check of checks) {
    if ('error' in check) return officeError(printable(check.error));
    const op = ops[check.index];
    const checked = checkFileSource(check.fields, cwd, ['dir']);
    const problem =
      typeof checked === 'string'
        ? checked
        : (htmlFileRefusal(checked, store.apps.enabled) ?? (check.link ? takeoverProblem(typeof op.card === 'string' ? findCard(store.board, op.card) : undefined, caller, floor.active, op.takeover) : undefined));
    if (problem) return officeError(printable(`${check.at}: ${problem}`));
  }
  const out = store.apply({ epoch: store.issueEpoch(), seq: 1, ops: resolvePaths(ops, caller.cwd ?? floor.dir) }, workerAuthor(caller.worker), 'agent');
  if (out.kind !== 'ack') return officeError(out.reason === 'invalid' ? printable(out.error.message) : 'The batch expired. Read the board before retrying.');
  const removed = ops.some((op) => op.op === 'card.rm');
  const deepLink = typeof extra.card === 'string' ? cardDeepLink(extra.card, floor.id, linkBase) : undefined;
  const result = toolPlan<Explanation>('board.ack', { rev: out.rev, extra, removed, deepLink });
  return officeResult(result.text, result.data);
}
function resolveBoardFloor(caller: OfficeMcpCaller, deps: OfficeMcpDeps, floorRef?: string): BoardFloor | string {
  const activeOn = (workers: { get(id: string): unknown }) => (id: string) => id === ORCHESTRATOR_ID || !!workers.get(id);
  if (!caller.building) {
    const own = ownFloor(caller);
    const want = floorRef?.trim();
    const route = toolPlan<string>('board.floor', { reference: floorRef, id: own.id, name: own.name, samePath: !!want && path.isAbsolute(want) && path.resolve(want) === path.resolve(own.dir) });
    if (route !== 'own') return route;
    return { id: own.id, name: own.name, dir: own.dir, whiteboard: own.whiteboard, active: activeOn(own.workers) };
  }
  const all = deps.remote?.floors() ?? [];
  const route = toolPlan<string>('board.floor', { building: true, reference: floorRef, count: all.length });
  const of = (f: (typeof all)[number]): BoardFloor => ({ id: f.id, name: f.def.name, dir: f.dir, whiteboard: f.whiteboard, active: activeOn(f.workers) });
  if (route === 'single') return of(all[0]);
  if (route !== 'named' || floorRef === undefined) return route;
  const named = floorNamed(all, floorRef);
  return typeof named === 'string' ? named : of(named);
}
function fileTitle(s: CheckedSource): string {
  if (s.kind === 'markdown') {
    try {
      const h1 = extractMarkdownTitle(readFileSync(s.path, 'utf8'));
      if (h1) return h1;
    } catch {
      // loading reports a missing or unreadable file
    }
  }
  return s.kind === 'package' ? path.basename(s.path) : path.basename(s.path, path.extname(s.path));
}
export function formatPresentLine(result: PresentResult | { status: 'pending' }, floorName: string): string {
  return toolPlan('board.present', { result, floorName });
}
function appendPresentResult(result: ReturnType<typeof officeResult>, present: PresentResult | { status: 'pending' }, floorName: string) {
  const line = formatPresentLine(present, floorName);
  const first = result.content[0];
  if (first?.type === 'text') first.text = `${first.text}\n${line}`;
  else result.content.push({ type: 'text', text: line });
  return (result.structuredContent = { ...(result.structuredContent as Record<string, unknown>), present: present.status, ...(present.status === 'sent' ? { placement: present.placement } : {}) }), result;
}
export function register(server: OfficeMcpServer, deps: OfficeMcpDeps): void {
  const imageStoreFor = (floorDir: string) => deps.images ?? deps.remote?.images ?? new OfficeImageStore(path.join(floorDir, '.droid-office'));
  const attachCardImages = (result: ReturnType<typeof officeResult>, floor: { dir: string; whiteboard: WhiteboardStore }, cardId: string, caller: OfficeMcpCaller) => {
    if (result.isError) return result;
    const found = findCard(floor.whiteboard.board, cardId);
    if (!found) return result;
    const store = imageStoreFor(floor.dir);
    const refs = store.withUrls(store.collectCardImages(floor.whiteboard, found), caller.remoteOrigin);
    if (!refs?.length) return result;
    return (result.structuredContent = { ...(result.structuredContent as Record<string, unknown>), images: refs }), result.content.push({ type: 'text', text: printable(formatImageLines(refs).join('\n')) }), result;
  };
  server.tool(
    {
      name: 'whiteboard_read',
      description: 'Read cards, state, marks, feedback, app build logs and preview errors. Successful reads advance the caller’s read points unless peek is true. With PNG output, cards without a snapshot remain unread.',
      inputSchema: z.object({
        floor: floorArg,
        cards: z.array(z.string()).optional().describe('Card ids; omit for whole board.'),
        onlyChanged: z.boolean().optional().describe('Return only cards and removals with unread changes since your last read.'),
        feedbackOnly: z.boolean().optional().describe('Only unread messages, changed marks and state fields, plus change summaries. Omit page source, assets and old discussion.'),
        peek: z.boolean().optional().describe('Inspect without advancing your read points.'),
        json: z.boolean().optional().describe('Format text output as JSON.'),
        png: z.boolean().optional().describe('Include rendered tiles with marks. png.current, rev and ageMs identify stale snapshots. App snapshots are static at 1280 px; use whiteboard_card preview to test interactions.'),
      }),
      annotations: { destructiveHint: false, openWorldHint: false },
    },
    officeAccess.worker,
    async (args, caller, signal) => {
      const floor = resolveBoardFloor(caller, deps, args.floor);
      if (typeof floor === 'string') return officeError(floor);
      const out = await readBoard(floor.whiteboard, readerOf(workerAuthor(caller.worker)), { id: floor.id, name: floor.name }, { cards: args.cards, onlyChanged: args.onlyChanged, feedbackOnly: args.feedbackOnly, png: args.png, signal });
      const result = officeResult('');
      result.content = [];
      const pngs = new Map<string, string>();
      const cardImages = new Map<string, OfficeImageRef[]>();
      const store = imageStoreFor(floor.dir);
      for (const card of out.cards) {
        if (args.cards && card.link?.app) card.preview = server.previews.report(floor.whiteboard, caller.worker.id, card.id);
        const collected = store.collectCardImages(floor.whiteboard, card, card.png?.ok ? { pngTiles: card.png.tiles, pngRev: card.png.rev } : undefined);
        const refs = store.withUrls(collected, caller.remoteOrigin);
        if (refs?.length) cardImages.set(card.id, refs);
        if (!card.png?.ok) continue;
        const { tiles, ...metadata } = card.png;
        pngs.set(card.id, toolPlan('board.snapshot', { tiles: tiles.length, metadata: { width: metadata.width, height: metadata.height, rev: metadata.rev, ageMs: metadata.ageMs, current: metadata.current, capped: metadata.capped } }));
        tiles.forEach((data, index) => {
          const label = { type: 'text' as const, text: `${card.id}, PNG tile ${index + 1}/${tiles.length} (top to bottom).` };
          result.content.push(label, { type: 'image', data, mimeType: 'image/png' });
        });
      }
      const linkBase = mcpDeepLinkBase(deps);
      const enriched = enrichWhiteboardRead(out, linkBase);
      const structured = {
        ...enriched,
        cards: enriched.cards.map((card) => {
          const imgs = cardImages.get(card.id);
          const pngField = card.png?.ok ? { ...card.png, tiles: undefined, tileCount: card.png.tiles.length } : card.png;
          return { ...card, ...(pngField ? { png: pngField } : {}), ...(imgs?.length ? { images: imgs } : {}) };
        }),
      };
      const text = args.json ? JSON.stringify(structured, null, 2) : printable(formatRead(out, { now: Date.now(), full: !!args.cards, onlyChanged: args.onlyChanged, peek: args.peek, pngs, images: cardImages }));
      void (result.content.unshift({ type: 'text', text }), (result.structuredContent = structured));
      if (signal.aborted) return officeError('The read was cancelled before its result reached you, so nothing was marked read.');
      if (!args.peek) {
        const returned = toolPlan<string[]>('board.read', { returned: out.returned, png: args.png, failed: out.cards.filter((card) => !card.png?.ok).map((card) => card.id) });
        if (returned.length) {
          const moved = applyOnFloor(floor, caller, [{ op: 'read', cards: returned, rev: out.rev }]);
          if (moved.isError) return moved;
        }
      }
      return result;
    },
  );
  server.tool(
    {
      name: 'whiteboard_card',
      description:
        'Create or edit a Whiteboard card. Default to action "init" (template defaults to "app": a Vite + React + TypeScript app that rebuilds on every save and reflows in companion panes) for visual, interactive, structured or custom artifacts. Use action "create" for existing Markdown docs, images, videos or blank canvases; standalone .html files are refused for local workers while app builds are enabled. Preview opens a private test URL for a built app; show makes a card the one the Whiteboard shows; present requests a companion pane without focus (sent does not confirm opening). Update changes the title only for local workers; checkout gives you an editable copy. Card pages have network access: keep secrets out. Load whiteboard-guide for design tokens, SDK hooks and Factory marks.',
      inputSchema: z.object({
        floor: floorArg,
        action: z
          .enum(['init', 'create', 'update', 'remove', 'show', 'checkout', 'preview', 'present'])
          .describe('Default to "init" for new visual/interactive/structured artifacts. Preview: pass card after a successful app build. Present: request the existing card beside the owner.'),
        card: z.string().optional().describe('Card id (optional on init/create).'),
        title: z.string().optional().describe('Required on init, and on create unless inferred from the source file or Markdown heading.'),
        source: source
          .optional()
          .describe(
            'Local create: {path, entry?, caption?, poster?, theme?} for Markdown, image, video or folder (standalone .html files are refused while app builds are enabled), or {canvas: true}. SSH create and update use inline content; canvas is create-only.',
          ),
        show: z.boolean().optional().describe('With init/create/update: make this the card the Whiteboard shows, in the same batch.'),
        grid: z.boolean().optional().describe('Show only: true selects the card grid (omit card).'),
        takeover: z.boolean().optional().describe('Checkout only: take over a card another active worker’s file still drives.'),
        template: z
          .enum(['app', 'markdown'])
          .optional()
          .describe('Init only (default "app"): "app" copies a Vite, React and TypeScript app into your card folder and rebuilds the card after every save; "markdown" writes a Markdown file for plain editable docs.'),
        name: z.string().optional().describe('Init only: the folder or file name (default: a slug of the title).'),
        present: z.boolean().optional().describe('Create/init: request web companion placement, not a readiness check. App init queues until the first good build.'),
      }),
      annotations: { openWorldHint: false },
    },
    officeAccess.worker,
    async (args, caller) => {
      const floor = resolveBoardFloor(caller, deps, args.floor);
      if (typeof floor === 'string') return officeError(floor);
      const linkBase = mcpDeepLinkBase(deps);
      const apply = (ops: Record<string, unknown>[], extra: Record<string, unknown> = {}, base = linkBase) => applyOnFloor(floor, caller, ops, extra, base);
      const ssh = !!caller.worker.ssh;
      const request = toolPlan<string | Batch | { card: string }>('board.request', {
        args: { action: args.action, card: args.card, grid: args.grid, present: args.present },
        ssh,
        local: !caller.worker.remote && !deps.remoteTransport && !!deps.hookUrl,
        floorLink: args.action === 'show' ? floorDeepLink(floor.id, linkBase) : undefined,
      });
      if (typeof request === 'string') return officeError(request);
      if ('ops' in request) return apply(request.ops, request.extra);
      const { card } = request;
      const cwd = caller.cwd ?? floor.dir;
      const presentCard = async (cardId: string): Promise<PresentResult> => {
        if (deps.present) return deps.present({ id: floor.id, name: floor.name }, cardId, { id: caller.worker.id, name: caller.worker.name, color: caller.worker.color });
        return caller.settings.presentCards === false ? { status: 'off' } : { status: 'no_companion' };
      };
      if (args.action === 'preview') {
        const worker = caller.worker.id;
        const preview = server.previews.open(floor.whiteboard, worker, card, deps.hookUrl!, () =>
          !deps.settings().officeMcp || !floor.active(worker) ? false : caller.building ? !!deps.remote?.floors().some((f) => f.whiteboard === floor.whiteboard) : deps.floor(worker)?.whiteboard === floor.whiteboard,
        );
        if (typeof preview === 'string') return officeError(preview);
        return officeResult(
          `Private preview for ${card}, build r${preview.contentRev}: ${preview.previewUrl}\nOpen locally within 10 minutes. Test at 1280, 640 and 360 px. Reload resets state. No live writes or pings; the app can still use the network. Read errors with whiteboard_read({cards:["${card}"],peek:true}). After editing, request a new preview.`,
          { ok: true, card, ...preview },
        );
      }
      if (args.action === 'present') {
        if (!findCard(floor.whiteboard.board, card)) return officeError(`Card ${card} does not exist on this floor.`);
        const rev = floor.whiteboard.board.rev;
        const deepLink = cardDeepLink(card, floor.id, linkBase);
        const res = officeResult(`Done at revision ${rev}. Card: ${card}.`, { ok: true, rev, card, ...(deepLink ? { deepLink } : {}) });
        return appendPresentResult(res, await presentCard(card), floor.name);
      }
      const presented = async (result: ReturnType<typeof officeResult>) => (args.present && !result.isError ? appendPresentResult(result, await presentCard(card), floor.name) : result);
      if (args.action === 'init') return initCard({ ...args, card }, { floor, caller, cwd, apply, deepLink: (id) => cardDeepLink(id, floor.id, linkBase), presented, queuePresent: deps.queuePresent });
      if (args.action === 'checkout') {
        const target = findCard(floor.whiteboard.board, card);
        const problem = takeoverProblem(target, caller, floor.active, args.takeover);
        if (problem) return officeError(printable(problem));
        const out = floor.whiteboard.checkout(card, { folder: ensureCardFolder(cwd, caller.worker.id), actor: workerAuthor(caller.worker) });
        if (!out.ok) return officeError(printable(out.error));
        const checked = toolPlan<Explanation>('board.checkout', { card, out, deepLink: cardDeepLink(card, floor.id, linkBase) });
        return officeResult(checked.text, checked.data);
      }
      const inline = ssh ? undefined : inlineRefusal(ensureCardFolder(cwd, caller.worker.id));
      const linked = args.action === 'update' ? findCard(floor.whiteboard.board, card)?.link?.path : undefined;
      const inferred = ssh && args.source?.markdown && args.title === undefined ? extractMarkdownTitle(args.source.markdown) : undefined;
      type Create = Batch & { images: boolean };
      let plan = toolPlan<Create | string | { check: Record<string, unknown> }>('board.create', { args, card, ssh, inline, linked, inferred });
      let file: string | undefined;
      if (typeof plan !== 'string' && 'check' in plan) {
        const checked = checkFileSource(plan.check, cwd);
        if (typeof checked === 'string') return officeError(printable(checked));
        const htmlProblem = htmlFileRefusal(checked, floor.whiteboard.apps.enabled);
        if (htmlProblem) return officeError(printable(htmlProblem));
        file = checked.path;
        plan = toolPlan<Create | string>('board.create', { args, card, file: sourceFields(checked), inferred: args.title?.trim() ? undefined : fileTitle(checked) });
      }
      if (typeof plan === 'string') return officeError(printable(plan));
      const result = apply(plan.ops, plan.extra);
      if (file && !result.isError) {
        const created = await readBoard(floor.whiteboard, caller.worker.id, floor, { cards: [card] });
        const details = created.cards[0];
        result.content.push({ type: 'text', text: toolPlan('board.fileNote', { file, missing: details?.content?.missing, status: details?.link?.status, reason: details?.link?.reason }) });
      }
      const finished = await presented(result);
      return plan.images ? attachCardImages(finished, floor, card, caller) : finished;
    },
  );
  server.tool(
    {
      name: 'whiteboard_state',
      description: 'Change a card’s state at a dotted path or the root. Merge writes leaves recursively and replaces arrays; same-leaf writes are last-writer-wins.',
      inputSchema: z.object({ floor: floorArg, card: z.string(), op: z.enum(['set', 'merge', 'del']), path: z.string().optional(), value: z.json().optional().describe('JSON value for set/merge (root set and merge require an object).') }),
      annotations: { openWorldHint: false },
    },
    officeAccess.worker,
    (args, caller) => {
      const floor = resolveBoardFloor(caller, deps, args.floor);
      if (typeof floor === 'string') return officeError(floor);
      const linkBase = mcpDeepLinkBase(deps);
      const plan = toolPlan<Batch | string>('board.state', args);
      return typeof plan === 'string' ? officeError(plan) : applyOnFloor(floor, caller, plan.ops, plan.extra, linkBase);
    },
  );
  server.tool(
    {
      name: 'whiteboard_marks',
      description: 'Change a comment thread, sticky or picture. Operations depend on mark kind; all except add require an existing mark id.',
      inputSchema: z.object({
        floor: floorArg,
        card: z.string(),
        kind: z.enum(['comment', 'sticky', 'picture']),
        op: z.enum(['add', 'reply', 'edit', 'resolve', 'reopen', 'move', 'file', 'reattach', 'remove']),
        id: z.string().optional().describe('Existing mark id (generated on add).'),
        message: z.string().optional().describe('Comment message id for edit or single-message remove.'),
        text: z.string().optional().describe('Comment or sticky text.'),
        anchor: anchor.optional().describe('on (data-wb-id), selector (+ optional quote), or at {x,y} at 1280px width.'),
        box: box.optional().describe('Position x,y and/or size w,h.'),
        color: z.enum(['yellow', 'pink', 'blue', 'green', 'purple', 'orange']).optional(),
        file: z.string().optional().describe('Local image path for picture add/file.'),
      }),
      annotations: { openWorldHint: false },
    },
    officeAccess.worker,
    (args, caller) => {
      const floor = resolveBoardFloor(caller, deps, args.floor);
      if (typeof floor === 'string') return officeError(floor);
      const plan = toolPlan<(Batch & { images: boolean }) | string>('board.mark', args);
      if (typeof plan === 'string') return officeError(plan);
      const out = applyOnFloor(floor, caller, plan.ops, plan.extra, mcpDeepLinkBase(deps));
      return plan.images ? attachCardImages(out, floor, args.card, caller) : out;
    },
  );
  server.tool(
    {
      name: 'whiteboard_apply',
      description: 'Apply an atomic batch of Whiteboard ops. Published pages have network access; keep secrets out. Any invalid op rejects the whole batch. The op names and shapes are in the whiteboard-guide skill.',
      inputSchema: z.object({ floor: floorArg, ops: z.array(z.record(z.string(), z.unknown())).describe('Ordered operations.') }),
      annotations: { openWorldHint: false },
    },
    officeAccess.worker,
    (args, caller) => {
      const floor = resolveBoardFloor(caller, deps, args.floor);
      return typeof floor === 'string' ? officeError(floor) : applyOnFloor(floor, caller, args.ops);
    },
  );
}
