import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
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
const OUTPUT_KEEP = 64 * 1024;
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
  try {
    const lock = JSON.parse(readFileSync(path.join(templateDir, TEMPLATE_LOCK), 'utf8')) as { packages?: Record<string, { engines?: { node?: unknown } }> };
    const range = lock.packages?.['node_modules/vite']?.engines?.node;
    return typeof range === 'string' ? range : undefined;
  } catch {
    return undefined;
  }
}
export function buildEnv(node: string, npm: string, env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...env };
  delete out.ELECTRON_RUN_AS_NODE;
  const dirs = new Set<string>();
  for (const d of [path.dirname(node), path.dirname(npm), ...(env.PATH ?? '').split(path.delimiter)]) if (d) dirs.add(d);
  return (out.PATH = [...dirs].join(path.delimiter)), out;
}
const capture = (cmd: string, args: string[], env: NodeJS.ProcessEnv, timeoutMs = 15_000): Promise<{ code: number | null; out: string }> =>
  new Promise((resolve) => {
    let out = '';
    let child: ChildProcess;
    try {
      child = spawn(cmd, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      resolve({ code: null, out: (e as Error).message });
      return;
    }
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    void (child.stdout?.on('data', (b: Buffer) => (out += b.toString('utf8'))), child.stderr?.on('data', (b: Buffer) => (out += b.toString('utf8'))));
    void (child.on('error', (e) => void (clearTimeout(timer), resolve({ code: null, out: e.message }))), child.on('close', (code) => void (clearTimeout(timer), resolve({ code, out }))));
  });
export async function findToolchain(templateDir: string, resolve: (cmd: string) => string | null = resolveCommand): Promise<ToolchainResult> {
  const range = viteNodeRange(templateDir) ?? '>=20.19.0';
  const node = resolve('node');
  if (!node) return { ok: false, reason: `App cards need Node.js ${range} and npm, and the office can't find \`node\` on its PATH or the login shell's. Install Node.js (https://nodejs.org) and try again.` };
  const npm = resolve('npm');
  if (!npm) return { ok: false, reason: `App cards need npm, and the office can't find \`npm\` on its PATH or the login shell's (node is ${node}). Install npm with Node.js (https://nodejs.org) and try again.` };
  const env = buildEnv(node, npm);
  const v = await capture(node, ['-v'], env);
  const nodeVersion = v.out.trim().replace(/^v/, '');
  if (v.code !== 0 || !engine.call<boolean>('version', { version: nodeVersion })) return { ok: false, reason: `${node} -v failed: ${v.out.trim().slice(0, 300) || `exit ${v.code}`}` };
  if (!satisfiesRange(nodeVersion, range)) return { ok: false, reason: `App cards build with Vite, which needs Node.js ${range}; ${node} is v${nodeVersion}. Install a newer Node.js and try again.` };
  const n = await capture(npm, ['version', '--json'], env);
  let npmNode: unknown;
  try {
    npmNode = (JSON.parse(n.out) as { node?: unknown }).node;
  } catch {
    // reported below
  }
  if (n.code !== 0 || typeof npmNode !== 'string') return { ok: false, reason: `\`${npm} version --json\` failed: ${n.out.trim().slice(0, 300) || `exit ${n.code}`}` };
  if (npmNode !== nodeVersion) return { ok: false, reason: `${npm} runs on Node.js v${npmNode}, not the v${nodeVersion} at ${node}. Put one Node.js install first on your PATH and try again.` };
  return { ok: true, tools: { node, npm, nodeVersion, env } };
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
  const lines = log.split('\n').map((l) => l.trim());
  return (lines.find((l) => /\berror\b|\bERR!|✘|failed/i.test(l)) ?? lines.find(Boolean) ?? '').slice(0, 300);
}
type RunResult = { code: number | null; signal: NodeJS.Signals | null; timedOut: boolean; output: string; error?: string };
const runGroup = (cmd: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, timeoutMs: number, onKill: (kill: () => void) => void): Promise<RunResult> =>
  new Promise((resolve) => {
    let output = '';
    let timedOut = false;
    const keep = (b: Buffer) => {
      output += b.toString('utf8');
      if (output.length > OUTPUT_KEEP * 2) output = output.slice(-OUTPUT_KEEP);
    };
    let child: ChildProcess;
    try {
      child = spawn(cmd, args, { cwd, env, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      resolve({ code: null, signal: null, timedOut, output, error: (e as Error).message });
      return;
    }
    let closed = false;
    const kill = () => {
      if (!closed) killGroup(child);
    };
    onKill(kill);
    const timer = setTimeout(() => void ((timedOut = true), kill()), timeoutMs);
    timer.unref?.();
    let grace: NodeJS.Timeout | undefined;
    void (child.stdout?.on('data', keep), child.stderr?.on('data', keep));
    let spawnError: string | undefined;
    void (child.on('error', (e) => (spawnError = e.message)), child.on('exit', () => void ((grace = setTimeout(kill, APP_STRAY_GRACE_MS)), grace.unref?.())));
    child.on('close', (code, signal) => void ((closed = true), clearTimeout(timer), clearTimeout(grace), resolve({ code, signal, timedOut, output, ...(spawnError ? { error: spawnError } : {}) })));
  });
export function killGroup(child: ChildProcess): void {
  try {
    if (child.pid && process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL');
    else child.kill('SIGKILL');
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      // gone already
    }
  }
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
type Slot = { timer?: NodeJS.Timeout; job?: Job; rerun: boolean; force: boolean; seen?: string; path: string; author: string; failing: boolean };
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
    if (!s) void ((s = { rerun: false, force: false, path: link.path, author: authorKey(link.author), failing: link.app?.build?.state === 'failed' }), this.slots.set(cardId, s));
    return s;
  }
  changed(cardId: string, force = false, delay = this.opts.debounceMs ?? APP_DEBOUNCE_MS): void {
    if (this.stopped) return;
    const link = this.appLink(cardId);
    if (!link) return;
    const s = this.slot(cardId, link);
    if (force) s.force = true;
    if (s.job) {
      s.rerun = true;
      return;
    }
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
    const sig = appSignature(link.path);
    if (!s.force && sig === s.seen) return;
    void ((s.force = false), await this.runJob(cardId, s));
  }
  private async runJob(cardId: string, s: Slot): Promise<void> {
    const job: Job = { gen: ++this.gen, cancelled: false };
    void ((s.job = job), (s.rerun = false));
    const release = await (this.opts.limit ?? appJobLimit).acquire();
    try {
      if (!job.cancelled && !this.stopped) await this.work(cardId, s, job);
    } finally {
      release();
      if (s.job === job) s.job = undefined;
      if (s.rerun && !job.cancelled && !this.stopped && this.slots.get(cardId) === s) void ((s.rerun = false), this.changed(cardId));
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
    if (!this.enabled) {
      if (link.app?.build?.state !== 'off') this.setBuild(cardId, link, 'off');
      return;
    }
    let st: ReturnType<typeof statSync> | undefined;
    try {
      st = statSync(dir);
    } catch {
      // the folder is gone (a pruned worktree): the card keeps its last build
    }
    if (!st?.isDirectory()) {
      const reason = `${dir} doesn't exist`;
      if (link.status !== 'broken' || link.reason !== reason) this.host.applyOffice([{ op: 'card.link', card: cardId, link: { ...link, status: 'broken', reason } }], link.author);
      return;
    }
    const sig = appSignature(dir);
    s.seen = sig;
    const first = !link.app?.builtSig;
    if (sig === link.app?.builtSig) {
      if (link.app.build?.state !== 'ok' || link.status !== 'ok') this.setBuild(cardId, link, 'ok', undefined, { status: 'ok', reason: undefined });
      return;
    }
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
      s.failing = false;
      if (first) this.opts.onFirstBuild?.(cardId, true);
    } finally {
      engine.call('cleanup', { dir, rel });
    }
  }
  private fail(cardId: string, s: Slot, link: CardLink, first: boolean, why: string, output = ''): void {
    const log = cleanLog(`${why}\n\n${output}`);
    const streak = s.failing;
    void ((s.failing = true), this.setBuild(cardId, link, 'failed', log, { status: 'ok', reason: undefined }));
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
function hasWarmCache(entryDir: string, lock: string): boolean {
  try {
    return existsSync(path.join(entryDir, 'node_modules')) && readFileSync(path.join(entryDir, APP_MARKER), 'utf8').trim() === lock;
  } catch {
    return false;
  }
}
function ensureTemplateCache(cacheDir: string, lock: string, templateDir: string, tools: Pick<Toolchain, 'npm' | 'env'>, timeoutMs: number): Promise<string | undefined> {
  const entryDir = path.join(cacheDir, lock);
  if (hasWarmCache(entryDir, lock)) return Promise.resolve(path.join(entryDir, 'node_modules'));
  const key = `${path.resolve(cacheDir)}\0${lock}`;
  const inflight = templateCachePrimes.get(key);
  if (inflight) return inflight;
  const work = (async (): Promise<string | undefined> => {
    const stage = path.join(cacheDir, `.stage-${randomBytes(6).toString('hex')}`);
    try {
      mkdirSync(cacheDir, { recursive: true });
      if (hasWarmCache(entryDir, lock)) return path.join(entryDir, 'node_modules');
      engine.call('init', { template: templateDir, dir: stage, title: 'Whiteboard' });
      const r = await runGroup(tools.npm, ['ci', '--include=dev', '--prefer-offline', '--no-audit', '--no-fund'], stage, tools.env, timeoutMs, () => {});
      if (r.timedOut || r.code !== 0 || r.signal) {
        rmSync(stage, { recursive: true, force: true });
        return undefined;
      }
      engine.call('mark', { dir: stage, lock });
      if (!hasWarmCache(entryDir, lock)) {
        rmSync(entryDir, { recursive: true, force: true });
        renameSync(stage, entryDir);
      } else rmSync(stage, { recursive: true, force: true });
      for (const name of readdirSync(cacheDir)) if (name !== lock && !name.startsWith('.stage-')) rmSync(path.join(cacheDir, name), { recursive: true, force: true });
      return path.join(entryDir, 'node_modules');
    } catch {
      rmSync(stage, { recursive: true, force: true });
      return undefined;
    }
  })().finally(() => {
    if (templateCachePrimes.get(key) === work) templateCachePrimes.delete(key);
  });
  return templateCachePrimes.set(key, work), work;
}
async function cloneNodeModules(src: string, dst: string): Promise<boolean> {
  const args = process.platform === 'darwin' ? ['-cRp', src] : process.platform === 'linux' ? ['--reflink=always', '-a', src] : undefined;
  if (!args) return false;
  const stage = path.join(path.dirname(dst), `.node_modules-clone-${randomBytes(6).toString('hex')}`);
  const ok = await new Promise<boolean>((resolve) => {
    let child: ChildProcess;
    try {
      child = spawn('cp', [...args, stage], { stdio: 'ignore' });
    } catch {
      resolve(false);
      return;
    }
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // already exited
      }
      resolve(false);
    }, 60_000);
    timer.unref?.();
    void (child.on('error', () => void (clearTimeout(timer), resolve(false))), child.on('close', (code, signal) => void (clearTimeout(timer), resolve(code === 0 && !signal))));
  });
  if (!ok) return rmSync(stage, { recursive: true, force: true }), false;
  try {
    rmSync(dst, { recursive: true, force: true });
    renameSync(stage, dst);
    return true;
  } catch {
    return rmSync(stage, { recursive: true, force: true }), false;
  }
}
