import { runGroup, runProcess, type RunResult } from './whiteboard/native.js';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ORCHESTRATOR_ID } from '../shared/mission-control.js';
import { escapeHtml, slugify } from '../shared/whiteboard/artifact-shared.js';
import { findCard, MAX_BUILD_LOG, type Author, type Board, type BuildState, type CardLink, type Op } from '../shared/whiteboard.js';
import { sourceAppDir } from './hot-reload.js';
import { TEMPLATE_LOCK } from './whiteboard-app-template.js';
import { LoadError, loadPackage, pageFromText } from './whiteboard-assets.js';
import type { ApplyOutcome } from './whiteboard/storage.js';
import { resolveCommand } from './worker-runtime/process.js';
import { Engine } from './rust-engine.js';
const engine = new Engine('whiteboard');
export const APP_DEBOUNCE_MS = 300;
export const APP_INSTALL_TIMEOUT_MS = 300_000;
export const APP_BUILD_TIMEOUT_MS = 120_000;
export const MAX_APP_JOBS = 2;
export const APP_OUT_DIR = '.office-build';
export const APP_MARKER = '.office-installed';
export const APP_FILES = ['src/App.tsx', 'src/app.css', 'src/whiteboard.ts', 'index.html', 'AGENTS.md'];
export const APP_STRAY_GRACE_MS = 2000;
const TOOLCHAIN_TTL_MS = 30_000;

export class AppError extends Error {}
export function appTemplateDir(): string | undefined {
  const app = sourceAppDir();
  const dir = app && path.join(app, 'dist', 'templates', 'whiteboard-app');
  return dir && existsSync(path.join(dir, 'package.json')) ? dir : undefined;
}
export type Toolchain = { node: string; npm: string; nodeVersion: string; env: NodeJS.ProcessEnv };
export type ToolchainResult = { ok: true; tools: Toolchain } | { ok: false; reason: string };
export function satisfiesRange(version: string, range: string): boolean {
  return engine.call('range', { version, range });
}
export function viteNodeRange(templateDir: string): string | undefined {
  return engine.call<string | null>('vite', { template: templateDir }) ?? undefined;
}
export function buildEnv(node: string, npm: string, env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...env };
  delete out.ELECTRON_RUN_AS_NODE;
  const dirs = new Set<string>();
  for (const d of [path.dirname(node), path.dirname(npm), ...(env.PATH ?? '').split(path.delimiter)]) if (d) dirs.add(d);
  return (out.PATH = [...dirs].join(path.delimiter)), out;
}
export async function findToolchain(templateDir: string, resolve: (cmd: string) => string | null = resolveCommand): Promise<ToolchainResult> {
  const range = viteNodeRange(templateDir) ?? '>=20.19.0';
  const node = resolve('node');
  const npm = node ? resolve('npm') : null;
  const env = node && npm ? buildEnv(node, npm) : undefined;
  const probe = await runProcess({ task: 'probe', range, node, npm, env });
  if (!node || !npm || !env || probe.code !== 0) return { ok: false, reason: probe.error ?? 'Toolchain check failed' };
  return { ok: true, tools: { node, npm, nodeVersion: probe.output, env } };
}
export function appSignature(dir: string, mode: 'build' | 'poll' = 'build'): string {
  return engine.call('signature', { dir, mode });
}
function sha256File(file: string): string | undefined {
  return engine.call<string | null>('digest', { file }) ?? undefined;
}
export function installedTreeMatches(dir: string): boolean {
  return engine.call('matches', { dir, platform: process.platform, arch: process.arch });
}
export function needsInstall(dir: string): boolean {
  return engine.call('needsInstall', { dir, platform: process.platform, arch: process.arch });
}
export function cleanLog(raw: string, max = MAX_BUILD_LOG): string {
  return engine.call('cleanLog', { raw, max });
}
export function firstErrorLine(log: string): string {
  return engine.call('errorLine', { log });
}
export class JobLimit {
  private active = 0;
  private readonly waiting: (() => void)[] = [];
  constructor(readonly max: number) {}
  acquire(): Promise<() => void> {
    return new Promise((resolve) => {
      const grant = () => {
        this.active++;
        let done = false;
        resolve(() => {
          if (done) return;
          void ((done = true), this.active--, this.waiting.shift()?.());
        });
      };
      if (this.active < this.max) grant();
      else this.waiting.push(grant);
    });
  }
}
export const appJobLimit = new JobLimit(MAX_APP_JOBS);
export type AppHost = { getBoard(): Board; applyOffice(ops: Op[], actor?: Author, blobs?: Map<string, Buffer>): ApplyOutcome };
export type AppBuildOptions = {
  enabled?: () => boolean;
  notice?: (author: Author, text: string) => void;
  onFirstBuild?: (card: string, ok: boolean) => boolean | undefined;
  toolchain?: () => Promise<ToolchainResult>;
  templateDir?: () => string | undefined;
  cacheDir?: string;
  limit?: JobLimit;
  debounceMs?: number;
  installTimeoutMs?: number;
  buildTimeoutMs?: number;
  now?: () => number;
};
type Job = { gen: number; cancelled: boolean; kill?: () => void };
type Slot = { timer?: NodeJS.Timeout; job?: Job; policy: Engine; path: string; author: string };
const authorKey = (a: Author) => (a.kind === 'owner' ? 'owner' : `w:${a.id}`);
export type InitApp = { card: string; title: string; folder: string; name?: string; author: Author };
export function initName(title: string, name?: string): string {
  const raw = (name ?? '').trim();
  if (raw) {
    if (raw.length > 80 || raw.startsWith('.') || /[\\/\u0000-\u001f]/.test(raw)) throw new AppError(`name must be a plain folder or file name (no slashes, not hidden): ${JSON.stringify(raw)}`);
    return raw;
  }
  const slug = slugify(title);
  return slug === 'section' ? 'app' : slug;
}
export function freePath(folder: string, name: string, ext = ''): string {
  for (let i = 1; ; i++) {
    const p = path.join(folder, `${i === 1 ? name : `${name}-${i}`}${ext}`);
    if (!existsSync(p)) return p;
  }
}
export function markdownTemplate(title: string): string {
  const fence = '```';
  return `---
theme: dark
---

# ${title.replace(/\n/g, ' ')}

Write here. Every save updates the card.

[//]: # "Hidden note: the wb-actions fence below is a button that pings you when the owner presses it. Change its label and ping, add more objects to the list, or remove the fence."

${fence}wb-actions
[{ "action": "approve", "label": "Approve", "ping": "Approved", "primary": true }]
${fence}
`;
}
export function initMarkdown(folder: string, title: string, name?: string): string {
  const base = initName(title, name).replace(/\.(md|markdown)$/i, '');
  const file = freePath(folder, base, '.md');
  return writeFileSync(file, markdownTemplate(title), { flag: 'wx' }), file;
}
function appPlaceholder(title: string, state: BuildState) {
  const message = state === 'installing' ? 'Installing…' : state === 'building' ? 'Building…' : state === 'off' ? 'Builds off' : 'Waiting for the first successful build';
  const page = pageFromText(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="color-scheme" content="dark"><title>${escapeHtml(title)}</title>
<style>:root{color-scheme:dark}body{margin:0;color:#aaa;font:500 14px/1.5 system-ui,sans-serif}main{padding:clamp(16px,5vw,40px);overflow-wrap:anywhere}h1{font-size:22px;color:#fff;margin:0 0 8px}</style>
</head><body><main data-wb-id="installing"><h1>${escapeHtml(title)}</h1>${message}</main></body></html>`);
  return (page.content.format = 'app'), page;
}
export class AppBuilds {
  private readonly slots = new Map<string, Slot>();
  private gen = 0;
  private stopped = false;
  private readonly pending = new Set<Promise<void>>();
  private readonly now: () => number;
  private toolchainCache?: { at: number; result: Promise<ToolchainResult> };
  constructor(
    private readonly host: AppHost,
    private readonly opts: AppBuildOptions = {},
  ) {
    this.now = opts.now ?? Date.now;
  }
  get enabled(): boolean {
    return this.opts.enabled?.() ?? true;
  }
  private templateDir(): string | undefined {
    return this.opts.templateDir ? this.opts.templateDir() : appTemplateDir();
  }
  toolchain(): Promise<ToolchainResult> {
    if (this.opts.toolchain) return this.opts.toolchain();
    const now = this.now();
    if (!this.toolchainCache || now - this.toolchainCache.at > TOOLCHAIN_TTL_MS) {
      const dir = this.templateDir();
      this.toolchainCache = { at: now, result: dir ? findToolchain(dir) : Promise.resolve({ ok: false, reason: "This office has no app template (run `npm run build` in the office's checkout)." }) };
    }
    return this.toolchainCache.result;
  }
  async refusal(): Promise<string | undefined> {
    if (!this.enabled) return 'App cards are off (⚙️ Settings → Subagents & visits → Build app cards automatically). Write a Markdown or HTML card file instead, or ask the owner to turn them on.';
    if (!this.templateDir()) return "This office has no app template (run `npm run build` in the office's checkout).";
    const tc = await this.toolchain();
    return tc.ok ? undefined : tc.reason;
  }
  async init(o: InitApp): Promise<{ dir: string; files: string[] }> {
    const why = await this.refusal();
    if (why) throw new AppError(why);
    const template = this.templateDir()!;
    mkdirSync(o.folder, { recursive: true });
    const dir = freePath(o.folder, initName(o.title, o.name));
    try {
      engine.call('init', { template, dir, title: escapeHtml(o.title) });
    } catch (e) {
      throw new AppError(`Couldn't copy the app template into ${dir}: ${(e as Error).message}`);
    }
    const page = appPlaceholder(o.title, 'installing');
    const link: CardLink = { path: dir, dir: true, status: 'ok', author: o.author, app: { build: { state: 'installing', at: this.now() } } };
    const out = this.host.applyOffice(
      [
        { op: 'card.create', card: o.card, kind: 'html', title: o.title, content: page.content },
        { op: 'card.link', card: o.card, link },
      ],
      o.author,
      page.blobs,
    );
    if (out.kind !== 'ack') {
      rmSync(dir, { recursive: true, force: true });
      throw new AppError(out.reason === 'invalid' ? out.error.reason : 'The board changed; try again.');
    }
    return this.changed(o.card, true, 0), { dir, files: APP_FILES.map((f) => path.join(dir, f)) };
  }
  private appLink(cardId: string): CardLink | undefined {
    const link = findCard(this.host.getBoard(), cardId)?.link;
    return link?.app ? link : undefined;
  }
  private slot(cardId: string, link: CardLink): Slot {
    let s = this.slots.get(cardId);
    if (s && (s.path !== link.path || s.author !== authorKey(link.author))) void (this.cancel(cardId), (s = undefined));
    if (!s) {
      const policy = new Engine('whiteboard');
      policy.call('job.init', { failed: link.app?.build?.state === 'failed' });
      s = { policy, path: link.path, author: authorKey(link.author) };
      this.slots.set(cardId, s);
    }
    return s;
  }
  changed(cardId: string, force = false, delay = this.opts.debounceMs ?? APP_DEBOUNCE_MS): void {
    if (this.stopped) return;
    const link = this.appLink(cardId);
    if (!link) return;
    const s = this.slot(cardId, link);
    if (!s.policy.call<boolean>('job.changed', { force })) return;
    void (clearTimeout(s.timer), (s.timer = setTimeout(() => void ((s.timer = undefined), this.track(this.settle(cardId, s).catch((e: unknown) => this.crashed(cardId, s, e)))), delay)), s.timer.unref?.());
  }
  private track(p: Promise<void>) {
    void (this.pending.add(p), void p.finally(() => this.pending.delete(p)));
  }
  private crashed(cardId: string, s: Slot, e: unknown): void {
    const why = `The office couldn't finish this job: ${e instanceof Error ? e.message : String(e)}`;
    console.error(`droid-office: app card ${cardId}: ${why}`);
    if (this.stopped || this.slots.get(cardId) !== s) return;
    try {
      const link = this.appLink(cardId);
      if (link && link.path === s.path && authorKey(link.author) === s.author) this.fail(cardId, s, link, !link.app?.builtSig, why);
    } catch (e2) {
      console.error(`droid-office: app card ${cardId} couldn't be marked failed: ${e2 instanceof Error ? e2.message : String(e2)}`);
    }
  }
  private async settle(cardId: string, s: Slot): Promise<void> {
    if (this.slots.get(cardId) !== s || s.job) return;
    const link = this.appLink(cardId);
    if (!link) return;
    if (s.policy.call<boolean>('job.settle', { dir: link.path })) await this.runJob(cardId, s);
  }
  private async runJob(cardId: string, s: Slot): Promise<void> {
    const job: Job = { gen: ++this.gen, cancelled: false };
    s.job = job;
    const release = await (this.opts.limit ?? appJobLimit).acquire();
    try {
      if (!job.cancelled && !this.stopped) await this.work(cardId, s, job);
    } finally {
      release();
      if (s.job === job) s.job = undefined;
      if (s.policy.call<boolean>('job.finish') && !job.cancelled && !this.stopped && this.slots.get(cardId) === s) this.changed(cardId);
    }
  }
  private live(cardId: string, s: Slot, job: Job): CardLink | undefined {
    if (job.cancelled || this.stopped || this.slots.get(cardId) !== s) return undefined;
    const link = this.appLink(cardId);
    return link && link.path === s.path && authorKey(link.author) === s.author ? link : undefined;
  }
  private setBuild(cardId: string, link: CardLink, state: BuildState, log?: string, extra: Partial<CardLink> = {}): void {
    const app = { ...link.app, build: { state, at: this.now(), ...(log ? { log } : {}) } };
    const ops: Op[] = [{ op: 'card.link', card: cardId, link: { ...link, ...extra, app } }];
    const page = app.builtSig ? undefined : appPlaceholder(findCard(this.host.getBoard(), cardId)!.title, state);
    if (page) ops.unshift({ op: 'card.content', card: cardId, content: page.content, viaLink: true });
    this.host.applyOffice(ops, link.author, page?.blobs);
  }
  private async work(cardId: string, s: Slot, job: Job): Promise<void> {
    let link = this.live(cardId, s, job);
    if (!link) return;
    const dir = link.path;
    const plan = s.policy.call<{ state: 'idle' | 'ok' | 'broken' | 'off'; reason?: string } | { state: 'run'; first: boolean; sig: string }>('job.plan', { dir, link, enabled: this.enabled });
    if (plan.state !== 'run') {
      if (plan.state === 'off') this.setBuild(cardId, link, 'off');
      if (plan.state === 'ok') this.setBuild(cardId, link, 'ok', undefined, { status: 'ok', reason: undefined });
      if (plan.state === 'broken') this.host.applyOffice([{ op: 'card.link', card: cardId, link: { ...link, status: 'broken', reason: plan.reason } }], link.author);
      return;
    }
    const { sig, first } = plan;
    const tc = await this.toolchain();
    link = this.live(cardId, s, job);
    if (!link) return;
    if (!tc.ok) return this.fail(cardId, s, link, first, tc.reason);
    const { npm, env } = tc.tools;
    if (needsInstall(dir)) {
      if (link.app?.build?.state !== 'installing') this.setBuild(cardId, link, 'installing', undefined, { status: 'ok', reason: undefined });
      rmSync(path.join(dir, APP_MARKER), { force: true });
      const lock = sha256File(path.join(dir, 'package-lock.json'));
      const timeoutMs = this.opts.installTimeoutMs ?? APP_INSTALL_TIMEOUT_MS;
      let installedFromCache = false;
      const cacheDir = this.opts.cacheDir;
      const tpl = cacheDir && lock ? this.templateDir() : undefined;
      if (cacheDir && lock && tpl && canCowClone() && lock === sha256File(path.join(tpl, TEMPLATE_LOCK))) {
        const cached = await ensureTemplateCache(cacheDir, lock, tpl, { npm, env }, timeoutMs);
        link = this.live(cardId, s, job);
        if (!link) return;
        if (cached) {
          installedFromCache = await cloneNodeModules(cached, path.join(dir, 'node_modules'));
          link = this.live(cardId, s, job);
          if (!link) return;
        }
      }
      if (!installedFromCache) {
        const r = await runGroup(npm, ['ci', '--include=dev', '--prefer-offline', '--no-audit', '--no-fund'], dir, env, timeoutMs, (kill) => (job.kill = kill));
        void ((job.kill = undefined), (link = this.live(cardId, s, job)));
        if (!link) return;
        if (r.timedOut || r.code !== 0 || r.signal) return this.fail(cardId, s, link, first, outcome('npm ci', r, timeoutMs), r.output);
      }
      if (lock) engine.call('mark', { dir, lock });
    }
    link = this.live(cardId, s, job);
    if (!link) return;
    this.setBuild(cardId, link, 'building', undefined, { status: 'ok', reason: undefined });
    const rel = engine.call<string>('prepare', { dir, gen: job.gen });
    const out = path.join(dir, rel);
    try {
      const r = await runGroup(npm, ['run', 'build', '--', '--outDir', rel, '--emptyOutDir'], dir, env, this.opts.buildTimeoutMs ?? APP_BUILD_TIMEOUT_MS, (kill) => (job.kill = kill));
      void ((job.kill = undefined), (link = this.live(cardId, s, job)));
      if (!link) return;
      if (!this.enabled) return;
      if (r.timedOut || r.code !== 0 || r.signal) return this.fail(cardId, s, link, first, outcome('npm run build', r, this.opts.buildTimeoutMs ?? APP_BUILD_TIMEOUT_MS), r.output);
      if (!engine.call<boolean>('ready', { dir, rel })) return this.fail(cardId, s, link, first, `The build exited 0 but wrote nothing to ${rel}: the \`build\` script must end in \`vite build\` (the office appends --outDir).`, r.output);
      let loaded: ReturnType<typeof loadPackage>;
      try {
        loaded = loadPackage(out, 'index.html');
      } catch (e) {
        return this.fail(cardId, s, link, first, `The build can't go on the card: ${e instanceof LoadError ? e.message : (e as Error).message}`, r.output);
      }
      const content = { ...loaded.content, format: 'app' as const };
      const app = { builtSig: sig, build: { state: 'ok' as const, at: this.now() } };
      const done = this.host.applyOffice(
        [
          { op: 'card.content', card: cardId, content, viaLink: true },
          { op: 'card.link', card: cardId, link: { ...link, status: 'ok', reason: undefined, app } },
        ],
        link.author,
        loaded.blobs,
      );
      if (done.kind !== 'ack') return this.fail(cardId, s, link, first, `The build can't go on the card: ${done.reason === 'invalid' ? done.error.reason : done.reason}`, r.output);
      s.policy.call('job.success');
      if (first) this.opts.onFirstBuild?.(cardId, true);
    } finally {
      engine.call('cleanup', { dir, rel });
    }
  }
  private fail(cardId: string, s: Slot, link: CardLink, first: boolean, why: string, output = ''): void {
    const log = cleanLog(`${why}\n\n${output}`);
    const streak = s.policy.call<boolean>('job.failed');
    this.setBuild(cardId, link, 'failed', log, { status: 'ok', reason: undefined });
    const dropped = first ? this.opts.onFirstBuild?.(cardId, false) === true : false;
    if (streak || !this.opts.notice || (link.author.kind === 'worker' && link.author.id === ORCHESTRATOR_ID)) return;
    const card = findCard(this.host.getBoard(), cardId);
    const errLine = firstErrorLine(cleanLog(output)) || firstErrorLine(why);
    this.opts.notice(
      link.author,
      `Droid Office notice: app card "${card?.title ?? cardId}" (${cardId}) failed to build\n${why === errLine ? why : `${why}\n${errLine}`}\nThe card keeps its last good build${dropped ? ", and it wasn't opened beside the owner" : ''}. Read the whole log with whiteboard_read { cards: ["${cardId}"] }, fix ${link.path}, and save: the office rebuilds by itself. You hear about this streak only once.`,
    );
  }
  private cancel(cardId: string): void {
    const s = this.slots.get(cardId);
    if (!s) return;
    clearTimeout(s.timer);
    if (s.job) void ((s.job.cancelled = true), s.job.kill?.());
    this.slots.delete(cardId);
  }
  sync(): void {
    for (const [id, s] of this.slots) {
      const link = this.appLink(id);
      if (link && link.path === s.path && authorKey(link.author) === s.author) continue;
      this.cancel(id);
      if (link) this.changed(id, true);
    }
  }
  settingsChanged(): void {
    if (this.stopped) return;
    const on = this.enabled;
    for (const card of this.host.getBoard().cards) {
      if (!card.link?.app) continue;
      if (on) {
        if (card.link.app.build?.state === 'off') this.changed(card.id, true, 0);
        continue;
      }
      this.cancel(card.id);
      if (card.link.app.build?.state !== 'off') this.setBuild(card.id, card.link, 'off');
    }
  }
  async idle(): Promise<void> {
    for (;;)
      if ([...this.slots.values()].some((s) => s.timer)) await new Promise((r) => setTimeout(r, 10));
      else if (this.pending.size) await Promise.allSettled([...this.pending]);
      else return;
  }
  stop(): void {
    this.stopped = true;
    for (const id of [...this.slots.keys()]) this.cancel(id);
  }
}
function outcome(what: string, r: RunResult, timeoutMs: number): string {
  if (r.timedOut) return `${what} took longer than ${Math.round(timeoutMs / 1000)} s and was stopped.`;
  return r.error && r.code === null && !r.signal ? `${what} couldn't start: ${r.error}` : r.signal ? `${what} was killed (${r.signal}).` : `${what} exited with code ${r.code}.`;
}
const canCowClone = (): boolean => process.platform === 'darwin' || process.platform === 'linux';
const templateCachePrimes = new Map<string, Promise<string | undefined>>();
function ensureTemplateCache(cacheDir: string, lock: string, template: string, tools: Pick<Toolchain, 'npm' | 'env'>, timeoutMs: number): Promise<string | undefined> {
  const key = `${path.resolve(cacheDir)}\0${lock}`;
  const inflight = templateCachePrimes.get(key);
  if (inflight) return inflight;
  const work = runProcess({ task: 'prime', cacheDir, lock, template, npm: tools.npm, env: tools.env, timeoutMs })
    .then((r) => (r.code === 0 ? r.output : undefined))
    .finally(() => templateCachePrimes.delete(key));
  templateCachePrimes.set(key, work);
  return work;
}
async function cloneNodeModules(src: string, dst: string): Promise<boolean> {
  return (await runProcess({ task: 'clone', src, dst })).code === 0;
}
