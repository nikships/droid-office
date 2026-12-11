import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { extractMarkdownTitle } from '../../shared/whiteboard-markdown.js';
import { findCard, readerOf, type Anchor, type Op } from '../../shared/whiteboard.js';
import { formatImageLines, OfficeImageStore, type OfficeImageRef } from '../office-images.js';
import { floorNamed } from '../remote-office.js';
import type { WhiteboardStore } from '../whiteboard.js';
import { readBoard, workerAuthor } from '../whiteboard-agent.js';
import { cardDeepLink, enrichWhiteboardRead, floorDeepLink, mcpDeepLinkBase } from './deep-links.js';
import { floorArg } from './team-events.js';
import { formatRead, printable } from './whiteboard-format.js';
import type { PresentResult } from '../server-runtime/whiteboard-present.js';
import { officeAccess, officeError, officeResult, ownFloor, record, type OfficeMcpCaller, type OfficeMcpDeps, type OfficeMcpServer } from './index.js';

export const instructions = `The Whiteboard holds reviewable screenshots, recordings, mockups, diagrams, plans, decisions, and forms (keep short answers in your terminal). Prefer dedicated sources in whiteboard_card (markdown, markdownFile, video, image, or link) before hand-writing HTML; load the whiteboard-guide skill first when building custom HTML or using Factory brand marks. Pass show: true on create/update/link to display on the 3D wall, and after creating a card, name its title and id in your terminal. Pass present: true on create (or action: "present" later) when the owner should look now. Don't present routine updates; editing the file updates the card the owner sees. Read feedback with whiteboard_read (onlyChanged: true for unread only, peek: true without advancing reads) before editing a card (CHANGED marks updates since your last read). Use stable data-wb-id anchors and a 1280px-wide layout. Never put secrets in cards (opaque-origin sandbox has network access; persist data in card JSON state).
window.whiteboard API: state.get(path?), state.set([path,]val), state.merge([path,]obj), state.del(path), on('state'|'ready'|'mode'|'seek',fn), action(name,data?), card {id,title,author}, rendering (skip side effects when true). Plain inputs save to state.fields; data-wb-action buttons record state.actions[name]. Decision buttons that notify you need data-wb-ping="message" (e.g. <button data-wb-action="accept" data-wb-ping="Approved">Approve</button>): pressing types into the last HTML editor's terminal, sets state.pinged[name], and disables the button (data-wb-ping-state="ready"|"sent"|"unavailable") until re-armed via whiteboard_state del pinged.<name>.
Disk paths resolve against your working folder. Linked cards follow their local file (.html, .md, image, video) or folder until unlinked. Board state lives in .droid-office/whiteboard/board.json with read-only blob paths; mutate only via whiteboard_* tools.`;

// Each argument is one flat, closed object checked by the handler, never a union of closed objects: Droid validates
// Script tool calls with Ajv removeAdditional, which strips keys while trying each anyOf branch and empties the value.
const point = z.object({ x: z.number(), y: z.number() });
const anchor = z
  .object({
    on: z.string().optional().describe('A data-wb-id.'),
    selector: z.string().optional().describe('A CSS selector, instead of on.'),
    quote: z.string().optional().describe('Text inside the selected element.'),
    at: point.optional().describe('Page position, the fallback when the element is missing.'),
    offset: point.optional().describe('From the element top-left, with on or selector.'),
  })
  .strict();
const actionButton = z
  .object({
    action: z.string().describe('Action name recorded in state.actions.<action>.'),
    label: z.string().describe('Button words shown on the card.'),
    ping: z.string().optional().describe('Message typed into your terminal when the owner presses this button.'),
    primary: z.boolean().optional().describe('Style as the primary inverted Factory CTA.'),
  })
  .strict();
const SOURCES = ['html', 'markdown', 'markdownFile', 'file', 'dir', 'video', 'image', 'link', 'canvas'] as const;
const source = z
  .object({
    html: z.string().optional().describe('Inline HTML (1280px wide; load the whiteboard-guide skill for Factory CSS).'),
    markdown: z.string().optional().describe('Inline GitHub-Flavored Markdown rendered in Factory design.'),
    markdownFile: z.string().optional().describe('A local .md file; relative images inside its folder are collected.'),
    file: z.string().optional().describe('An HTML file; its referenced assets are collected.'),
    dir: z.string().optional().describe('A folder package, shown from entry.'),
    video: z.string().optional().describe('A local MP4, WebM, MOV or Ogg video file.'),
    poster: z.string().optional().describe('With video: optional local poster image (PNG/JPEG/WebP/GIF/SVG).'),
    image: z.string().optional().describe('A PNG, JPEG, GIF, WebP or SVG file.'),
    caption: z.string().optional().describe('With video or image: optional caption shown on the card.'),
    theme: z.enum(['dark', 'light']).optional().describe('With markdown, markdownFile, video or image: dark (default) or light Factory mood.'),
    actions: z.array(actionButton).optional().describe('With markdown or markdownFile: decision/ping buttons rendered at the bottom of the document.'),
    link: z.string().optional().describe('A file (.html, .md, image, video) or folder the card follows live.'),
    entry: z.string().optional().describe('With dir or link: the page inside the folder, default index.html.'),
    canvas: z.literal(true).optional().describe('Create only: a blank canvas.'),
  })
  .strict();
type Source = z.infer<typeof source>;
type SourceKind = (typeof SOURCES)[number];
const box = z.object({ x: z.number().optional(), y: z.number().optional(), w: z.number().optional(), h: z.number().optional() });
const newId = (prefix: string) => `${prefix}-${randomBytes(5).toString('hex')}`;
const dotted = (value?: string) => (!value || value === '.' ? [] : value.split('.'));

/** Resolve relative disk sources against the caller's working folder, leaving package entries and URLs as given. */
function resolvePaths(ops: Record<string, unknown>[], cwd: string): Op[] {
  const absolute = (value: unknown) => (typeof value === 'string' ? path.resolve(cwd, value) : value);
  return ops.map((original) => {
    const op = { ...original };
    if (record(op.content) && record(op.content.load)) {
      const load = { ...op.content.load };
      for (const key of ['file', 'markdownFile', 'dir', 'video', 'poster', 'image', 'link']) {
        if (key in load && load[key] !== undefined) load[key] = absolute(load[key]);
      }
      op.content = { ...op.content, load };
    }
    if (record(op.file) && typeof op.file.load === 'string') op.file = { ...op.file, load: absolute(op.file.load) };
    if (op.op === 'card.linkTo') op.path = absolute(op.path);
    return op as unknown as Op;
  });
}

function usesDisk(op: Record<string, unknown>): boolean {
  if (op.op === 'card.linkTo') return true;
  if (record(op.file) && typeof op.file.load === 'string') return true;
  const content = op.content;
  if (!record(content) || !record(content.load)) return false;
  const load = content.load;
  return ['file', 'markdownFile', 'dir', 'video', 'poster', 'image', 'link'].some((key) => load[key] !== undefined);
}

function applyOnFloor(floor: { id: string; dir: string; whiteboard: WhiteboardStore }, caller: OfficeMcpCaller, ops: Record<string, unknown>[], extra: Record<string, unknown> = {}, linkBase?: string) {
  if (caller.worker.ssh && ops.some(usesDisk)) return officeError('SSH workers can use inline Whiteboard content, but the office cannot read files from the remote checkout.');
  const store = floor.whiteboard;
  const out = store.apply({ epoch: store.issueEpoch(), seq: 1, ops: resolvePaths(ops, caller.cwd ?? floor.dir) }, workerAuthor(caller.worker), 'agent');
  if (out.kind !== 'ack') return officeError(out.reason === 'invalid' ? printable(out.error.message) : 'The batch expired. Read the board before retrying.');
  const removed = ops.some((op) => op.op === 'card.rm');
  const deepLink = typeof extra.deepLink === 'string' ? extra.deepLink : !removed && typeof extra.card === 'string' ? cardDeepLink(extra.card, floor.id, linkBase) : undefined;
  return officeResult(`Done at revision ${out.rev}.${extra.card ? ` Card: ${extra.card}.` : ''}${extra.id ? ` Mark: ${extra.id}.` : ''}`, { ok: true, rev: out.rev, ...(deepLink ? { deepLink } : {}), ...extra });
}

function resolveBoardFloor(caller: OfficeMcpCaller, deps: OfficeMcpDeps, floorRef?: string): { id: string; name: string; dir: string; whiteboard: WhiteboardStore } | string {
  if (!caller.building) {
    const own = ownFloor(caller);
    if (floorRef !== undefined) {
      const want = floorRef.trim();
      const matchesOwn = want === own.id || want.toLowerCase() === own.name.toLowerCase() || (path.isAbsolute(want) && path.resolve(want) === path.resolve(own.dir));
      if (!matchesOwn) return 'Floor workers can access only their own floor’s Whiteboard';
    }
    return own;
  }
  const all = deps.remote?.floors() ?? [];
  if (!all.length) return 'No floor is open.';
  if (floorRef === undefined) {
    if (all.length === 1) return { id: all[0].id, name: all[0].def.name, dir: all[0].dir, whiteboard: all[0].whiteboard };
    return 'Name the floor whose Whiteboard to read or write: pass floor with an open floor’s id, name or path from office_floors.';
  }
  const named = floorNamed(all, floorRef);
  if (typeof named === 'string') return named;
  return { id: named.id, name: named.def.name, dir: named.dir, whiteboard: named.whiteboard };
}

/** The one kind of content a source names, and the load it becomes, or what is wrong with it. */
function sourceOf(value: Source): { kind: SourceKind; load: Record<string, unknown> } | string {
  const given = SOURCES.filter((key) => value[key] !== undefined);
  const list = 'html, markdown, markdownFile, file, dir, video, image, link or canvas';
  if (given.length !== 1) {
    const example = 'for example {"markdown": "# Plan\\n..."}, {"video": "demo.mp4"}, {"dir": "artifacts/report", "entry": "index.html"} or {"file": "report.html"}';
    return given.length ? `source takes exactly one of ${list}, not ${given.join(' and ')}.` : `source needs one of ${list}, ${example}.`;
  }
  const kind = given[0];
  if (value.entry !== undefined && kind !== 'dir' && kind !== 'link') return `entry goes with dir or link, not ${kind}. Use {"dir": "folder", "entry": "page.html"} for a page inside a folder.`;
  if (value.poster !== undefined && kind !== 'video') return `poster goes with video, not ${kind}.`;
  if (value.caption !== undefined && kind !== 'video' && kind !== 'image') return `caption goes with video or image, not ${kind}.`;
  if (value.theme !== undefined && !['markdown', 'markdownFile', 'video', 'image'].includes(kind)) return `theme goes with markdown, markdownFile, video or image, not ${kind}.`;
  if (value.actions !== undefined && kind !== 'markdown' && kind !== 'markdownFile') return `actions goes with markdown or markdownFile, not ${kind}.`;
  const load: Record<string, unknown> = { [kind]: value[kind] };
  if (value.entry !== undefined) load.entry = value.entry;
  if (value.poster !== undefined) load.poster = value.poster;
  if (value.caption !== undefined) load.caption = value.caption;
  if (value.theme !== undefined) load.theme = value.theme;
  if (value.actions !== undefined) load.actions = value.actions;
  return { kind, load };
}

function inferTitle(explicit: string | undefined, picked: { kind: SourceKind; load: Record<string, unknown> } | undefined, cwd: string): string {
  if (explicit !== undefined) return explicit.trim();
  if (!picked) return '';
  if (picked.kind === 'markdown' && typeof picked.load.markdown === 'string') return extractMarkdownTitle(picked.load.markdown) ?? '';
  if (picked.kind === 'markdownFile' && typeof picked.load.markdownFile === 'string') {
    const abs = path.resolve(cwd, picked.load.markdownFile);
    try {
      const text = readFileSync(abs, 'utf8');
      const h1 = extractMarkdownTitle(text);
      if (h1) return h1;
    } catch {
      // let loadMarkdownFile report missing/unreadable files
    }
    return path.basename(abs, path.extname(abs));
  }
  if ((picked.kind === 'video' || picked.kind === 'image') && typeof picked.load[picked.kind] === 'string') {
    const raw = String(picked.load[picked.kind]);
    return path.basename(raw, path.extname(raw));
  }
  return '';
}

function anchorProblem(value: z.infer<typeof anchor>): string | undefined {
  if (value.on !== undefined && value.selector !== undefined) return 'An anchor takes on or selector, not both.';
  if (value.on === undefined && value.selector === undefined) {
    if (!value.at) return 'An anchor needs on (a data-wb-id), selector or at {x,y}.';
    if (value.offset) return 'offset goes with on or selector; use at alone for a page position.';
  }
  if (value.quote !== undefined && value.selector === undefined) return 'quote goes with selector.';
  return undefined;
}

export function formatPresentLine(result: PresentResult | { status: 'pending' }, floorName: string): string {
  switch (result.status) {
    case 'sent':
      return "Present: sent — sent to the owner's open companion (not confirmation they looked).";
    case 'off':
      return result.reason === 'companion' ? 'Present: off — the web companion is turned off in Settings → Phone & web.' : 'Present: off — presenting is turned off in Settings → Subagents & visits (Workers can open cards beside you).';
    case 'no_companion':
      return `Present: no_companion — no owner web companion is open on floor "${floorName}".`;
    case 'suppressed':
      return result.scope === 'card' ? 'Present: suppressed — cooldown applied (this card was presented within the last 30 s).' : `Present: suppressed — cooldown applied (a card on "${floorName}" was presented within the last 10 s).`;
    case 'pending':
      return 'Present: pending — will present after the first good build completes.';
  }
}

function appendPresentResult(result: ReturnType<typeof officeResult>, present: PresentResult | { status: 'pending' }, floorName: string) {
  const line = formatPresentLine(present, floorName);
  const first = result.content[0];
  if (first?.type === 'text') first.text = `${first.text}\n${line}`;
  else result.content.push({ type: 'text', text: line });
  result.structuredContent = { ...(result.structuredContent as Record<string, unknown>), present: present.status };
  return result;
}

function anchorOf(value?: z.infer<typeof anchor>): Anchor {
  const fallback = value?.at ?? { x: 40, y: 40 };
  if (value?.on !== undefined || value?.selector !== undefined) {
    const target = value.on !== undefined ? { wbId: value.on } : { selector: value.selector, ...(value.quote === undefined ? {} : { quote: value.quote }) };
    return { kind: 'element', ...target, point: fallback, offset: value.offset ?? { x: 0, y: 0 } };
  }
  return { kind: 'point', point: fallback };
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
    result.structuredContent = { ...(result.structuredContent as Record<string, unknown>), images: refs };
    result.content.push({ type: 'text', text: printable(formatImageLines(refs).join('\n')) });
    return result;
  };
  server.tool(
    {
      name: 'whiteboard_read',
      description:
        'Read board/cards (Markdown/HTML, state, marks, CHANGED pieces, and downloadable image ids/URLs). Building agents pass floor when more than one floor is open; floor workers omit floor. Returned cards advance read points unless peek: true; failed reads do not. Use onlyChanged: true for unread updates only. With png: true, current-snapshot tiles advance reads, cards without images stay unread; older images carry their actual revision and age.',
      inputSchema: z.object({
        floor: floorArg,
        cards: z.array(z.string()).optional().describe('Card ids; omit for whole board.'),
        onlyChanged: z.boolean().optional().describe('Return only cards and removals with unread changes since your last read.'),
        peek: z.boolean().optional().describe('Inspect without advancing your read points.'),
        json: z.boolean().optional().describe('Format text output as JSON.'),
        png: z.boolean().optional().describe('Include rendered PNG tiles with marks.'),
      }),
      annotations: { destructiveHint: false, openWorldHint: false },
    },
    officeAccess.worker,
    async (args, caller, signal) => {
      const floor = resolveBoardFloor(caller, deps, args.floor);
      if (typeof floor === 'string') return officeError(floor);
      const out = await readBoard(floor.whiteboard, readerOf(workerAuthor(caller.worker)), { id: floor.id, name: floor.name }, { cards: args.cards, onlyChanged: args.onlyChanged, png: args.png, signal });
      const result = officeResult('');
      result.content = [];
      const pngs = new Map<string, string>();
      const cardImages = new Map<string, OfficeImageRef[]>();
      const store = imageStoreFor(floor.dir);
      for (const card of out.cards) {
        const collected = store.collectCardImages(floor.whiteboard, card, card.png?.ok ? { pngTiles: card.png.tiles, pngRev: card.png.rev } : undefined);
        const refs = store.withUrls(collected, caller.remoteOrigin);
        if (refs?.length) cardImages.set(card.id, refs);
        if (!card.png?.ok) continue;
        const { tiles, ...metadata } = card.png;
        pngs.set(
          card.id,
          `${tiles.length} image tile(s), ${metadata.width}×${metadata.height}, revision ${metadata.rev}, ${metadata.ageMs}ms old; ${metadata.current ? 'current' : 'card changed since snapshot'}${metadata.capped ? `; cut off at ${metadata.capped.capPx}px` : ''}`,
        );
        tiles.forEach((data, index) => {
          const label = { type: 'text' as const, text: `${card.id}, PNG tile ${index + 1}/${tiles.length} (top to bottom).` };
          result.content.push(label, { type: 'image', data, mimeType: 'image/png' });
        });
      }
      // Do not duplicate base64 tiles in JSON text or structuredContent; expose clean {id, url} image references and deep links instead.
      const linkBase = mcpDeepLinkBase(deps);
      const enriched = enrichWhiteboardRead(out, linkBase);
      const structured = {
        ...enriched,
        cards: enriched.cards.map((card) => {
          const imgs = cardImages.get(card.id);
          const pngField = card.png?.ok ? { ...card.png, tiles: undefined, tileCount: card.png.tiles.length } : card.png;
          return {
            ...card,
            ...(pngField ? { png: pngField } : {}),
            ...(imgs?.length ? { images: imgs } : {}),
          };
        }),
      };
      const text = args.json ? JSON.stringify(structured, null, 2) : printable(formatRead(out, { now: Date.now(), full: !!args.cards, onlyChanged: args.onlyChanged, peek: args.peek, pngs, images: cardImages }));
      result.content.unshift({ type: 'text', text });
      result.structuredContent = structured;
      // Build the complete response before recording a read. Rendering failures stay unread.
      if (signal.aborted) return officeError('The read was cancelled before its result reached you, so nothing was marked read.');
      if (!args.peek) {
        const returned = out.returned.filter((id) => !args.png || !out.cards.some((card) => card.id === id && !card.png?.ok));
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
        'Create, update, link/unlink, remove, show, or present a Markdown, video, image, HTML, or canvas card. Create needs source (title inferred from # Heading or filename for markdown/video/image when omitted); update needs title and/or non-canvas source and preserves marks/state. Unlink linked content before replacing it. Pass show: true on create/update/link to select on the 3D wall; action: "show" with grid: true selects the grid. Pass present: true on create (or action: "present" later) to open the card beside the owner in the web companion.',
      inputSchema: z.object({
        floor: floorArg,
        action: z.enum(['create', 'update', 'link', 'unlink', 'remove', 'show', 'present']),
        card: z.string().optional().describe('Card id (optional on create).'),
        title: z.string().optional(),
        source: source.optional().describe('Object with one of html, markdown, markdownFile, file, dir, video, image, link, or canvas (create only), plus optional entry, poster, caption, theme, or actions.'),
        show: z.boolean().optional().describe('With create/update/link: select this card on the 3D wall in the same batch.'),
        present: z.boolean().optional().describe('With create (or init): open this card beside the owner in the web companion.'),
        grid: z.boolean().optional().describe('Show only: true selects the card grid (omit card).'),
      }),
      annotations: { openWorldHint: false },
    },
    officeAccess.worker,
    async (args, caller) => {
      const floor = resolveBoardFloor(caller, deps, args.floor);
      if (typeof floor === 'string') return officeError(floor);
      const linkBase = mcpDeepLinkBase(deps);
      const apply = (ops: Record<string, unknown>[], extra: Record<string, unknown> = {}, base = linkBase) => applyOnFloor(floor, caller, ops, extra, base);
      if (args.present !== undefined && args.action !== 'create' && (args.action as string) !== 'init') {
        return officeError('present is only valid on create or init. Use action: "present" to present an existing card.');
      }
      const presentCard = (cardId: string): PresentResult => {
        if (deps.present) return deps.present({ id: floor.id, name: floor.name }, cardId, { id: caller.worker.id, name: caller.worker.name, color: caller.worker.color });
        return caller.settings.presentCards === false ? { status: 'off', reason: 'setting' } : { status: 'no_companion' };
      };
      const card = args.card ?? (args.action === 'create' ? newId('c') : undefined);
      if (args.action === 'show') {
        if (args.grid && card) return officeError('Choose a card or grid:true, not both.');
        return apply([{ op: 'show', selection: card ? { kind: 'card', id: card } : { kind: 'grid' } }], card ? { card, shown: true } : { deepLink: floorDeepLink(floor.id, linkBase) });
      }
      if (!card) return officeError('Give the card id. whiteboard_read lists cards.');
      if (args.action === 'present') {
        if (!findCard(floor.whiteboard.board, card)) return officeError(`Card ${card} does not exist on this floor.`);
        const rev = floor.whiteboard.board.rev;
        const deepLink = cardDeepLink(card, floor.id, linkBase);
        const res = officeResult(`Done at revision ${rev}. Card: ${card}.`, { ok: true, rev, card, ...(deepLink ? { deepLink } : {}) });
        return appendPresentResult(res, presentCard(card), floor.name);
      }
      const picked = args.source ? sourceOf(args.source) : undefined;
      if (typeof picked === 'string') return officeError(picked);
      if (caller.worker.ssh && picked && !['html', 'markdown', 'canvas'].includes(picked.kind)) {
        return officeError('SSH workers can use inline HTML, Markdown or canvas Whiteboard content; the office cannot read remote files.');
      }
      const content = picked && picked.kind !== 'canvas' ? { load: picked.load } : undefined;
      const cwd = caller.cwd ?? floor.dir;
      if (args.action === 'create') {
        const title = inferTitle(args.title, picked, cwd);
        if (!title || !picked) return officeError('Create needs a nonempty title and a source: html, markdown, markdownFile, file, dir, video, image, link or canvas.');
        const ops: Record<string, unknown>[] = [{ op: 'card.create', card, title, kind: picked.kind === 'canvas' ? 'canvas' : 'html', ...(content ? { content } : {}) }];
        if (args.show) ops.push({ op: 'show', selection: { kind: 'card', id: card } });
        const result = apply(ops, { card, ...(args.show ? { shown: true } : {}) });
        if (!result.isError) {
          const created = await readBoard(floor.whiteboard, caller.worker.id, floor, { cards: [card] });
          const details = created.cards[0];
          const warnings = [...(details?.content?.missing ?? []).map((missing) => `Not collected: ${missing.ref} (${missing.reason})`), ...(details?.link?.status === 'broken' ? [`The link is broken: ${details.link.reason}`] : [])];
          if (warnings.length) result.content.push({ type: 'text', text: printable(warnings.join('\n')) });
          if (args.present) appendPresentResult(result, presentCard(card), floor.name);
        }
        return attachCardImages(result, floor, card, caller);
      }
      if (args.action === 'update') {
        if (picked?.kind === 'canvas' || picked?.kind === 'link') {
          return officeError('Update takes html, markdown, markdownFile, file, dir, video or image. Use the link action to link a source; canvas is only for create.');
        }
        const ops: Record<string, unknown>[] = [];
        if (args.title !== undefined) ops.push({ op: 'card.title', card, title: args.title.trim() });
        if (content) ops.push({ op: 'card.content', card, content });
        if (!ops.length) return officeError('Update needs a title or source.');
        if (args.show) ops.push({ op: 'show', selection: { kind: 'card', id: card } });
        return attachCardImages(apply(ops, { card, ...(args.show ? { shown: true } : {}) }), floor, card, caller);
      }
      if (args.action === 'link') {
        if (picked?.kind !== 'link') return officeError('Link needs source: {link: "file-or-folder", entry?: "index.html"}.');
        const ops: Record<string, unknown>[] = [{ op: 'card.linkTo', card, path: picked.load.link, ...(picked.load.entry === undefined ? {} : { entry: picked.load.entry }) }];
        if (args.show) ops.push({ op: 'show', selection: { kind: 'card', id: card } });
        return attachCardImages(apply(ops, { card, ...(args.show ? { shown: true } : {}) }), floor, card, caller);
      }
      return apply([{ op: args.action === 'remove' ? 'card.rm' : 'card.unlink', card }], { card });
    },
  );
  server.tool(
    {
      name: 'whiteboard_state',
      description:
        'Set, merge, or delete a dotted state path (e.g. fields.email, pinged.accept; omit for root). Merge recursively writes leaves and replaces arrays; same-leaf writes are last-writer-wins. Use whiteboard_read (with peek: true to leave read points unchanged) to read state.',
      inputSchema: z.object({
        floor: floorArg,
        card: z.string(),
        op: z.enum(['set', 'merge', 'del']),
        path: z.string().optional(),
        value: z.json().optional().describe('JSON value for set/merge (root set and merge require an object).'),
      }),
      annotations: { openWorldHint: false },
    },
    officeAccess.worker,
    (args, caller) => {
      const floor = resolveBoardFloor(caller, deps, args.floor);
      if (typeof floor === 'string') return officeError(floor);
      const linkBase = mcpDeepLinkBase(deps);
      const path = dotted(args.path);
      if (args.op !== 'del' && args.value === undefined) return officeError('Give a JSON value for set or merge.');
      return applyOnFloor(floor, caller, [{ op: `state.${args.op}`, card: args.card, path, ...(args.op === 'del' ? {} : { value: args.value }) }], { card: args.card }, linkBase);
    },
  );
  server.tool(
    {
      name: 'whiteboard_marks',
      description: 'Add or modify a comment thread (add/reply/edit/resolve/reopen/reattach/remove), sticky (add/edit/move/reattach/remove), or picture (add/file/move/reattach/remove) on a card.',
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
      const allowed = { comment: ['add', 'reply', 'edit', 'resolve', 'reopen', 'reattach', 'remove'], sticky: ['add', 'edit', 'move', 'reattach', 'remove'], picture: ['add', 'file', 'move', 'reattach', 'remove'] };
      if (!allowed[args.kind].includes(args.op)) return officeError(`${args.kind} supports ${allowed[args.kind].join(', ')}.`);
      if (args.op !== 'add' && !args.id) return officeError('Give the existing mark id. Read the card to find it.');
      if (args.op === 'reattach' && !args.anchor) return officeError('Reattach needs an anchor: on, selector or at.');
      const badAnchor = args.anchor && anchorProblem(args.anchor);
      if (badAnchor) return officeError(badAnchor);
      if (args.op === 'move' && !Object.keys(args.box ?? {}).length && !args.anchor?.at) return officeError('Move needs a box position/size or anchor.at.');
      if (args.kind === 'comment' && ['add', 'reply', 'edit'].includes(args.op) && !args.text?.trim()) return officeError('Give nonempty text for the comment.');
      if (args.kind === 'comment' && args.op === 'edit' && !args.message) return officeError('Editing a comment needs its message id.');
      if (args.kind === 'picture' && ['add', 'file'].includes(args.op) && !args.file) return officeError('Give the local picture file path.');
      const id = args.op === 'add' ? newId({ comment: 't', sticky: 's', picture: 'p' }[args.kind]) : args.id!;
      const op: Record<string, unknown> = { op: `${args.kind}.${args.op === 'remove' ? 'rm' : args.op}`, card: args.card, ...(args.kind === 'comment' ? { thread: id } : { id }) };
      if (args.text !== undefined) op.text = args.text;
      if (args.color !== undefined) op.color = args.color;
      if (args.op === 'add' || args.op === 'reattach') op.anchor = anchorOf(args.anchor);
      if (args.box !== undefined) op.box = args.box;
      if (args.op === 'move' && args.anchor?.at) op.box = { ...args.box, ...args.anchor.at };
      if (args.kind === 'picture' && args.file !== undefined) op.file = { load: args.file };
      if (args.kind === 'comment') {
        if (args.op === 'add' || args.op === 'reply') op.message = newId('m');
        else if (args.message !== undefined) op.message = args.message;
      }
      const out = applyOnFloor(floor, caller, [op], { card: args.card, id, ...(typeof op.message === 'string' ? { message: op.message } : {}) }, mcpDeepLinkBase(deps));
      return args.kind === 'picture' && (args.op === 'add' || args.op === 'file') ? attachCardImages(out, floor, args.card, caller) : out;
    },
  );
  server.tool(
    {
      name: 'whiteboard_apply',
      description: 'Apply an atomic batch of Whiteboard ops, all or nothing. See whiteboard_card / whiteboard_state / whiteboard_marks (or the whiteboard-guide skill) for op shapes.',
      inputSchema: z.object({ floor: floorArg, ops: z.array(z.record(z.string(), z.unknown())).describe('Ordered operations; any invalid op rejects the whole batch.') }),
      annotations: { openWorldHint: false },
    },
    officeAccess.worker,
    (args, caller) => {
      const floor = resolveBoardFloor(caller, deps, args.floor);
      return typeof floor === 'string' ? officeError(floor) : applyOnFloor(floor, caller, args.ops);
    },
  );
}
