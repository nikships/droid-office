import { Engine } from '../rust-engine.js';
import type { Browser } from 'playwright-core';
import type { WhiteboardRendererStatus } from '../../shared/protocol.js';
import { BrowserError, browserStatus, classifyLaunchError, closeBrowser, ensureBrowser, installCommand, launchBrowser, type InstallProgress } from '../whiteboard-browser.js';
import type { RenderEngineOptions } from './types.js';
export class BrowserLifecycle {
  private readonly state: Engine;
  private closed = false;
  private idleTimer?: NodeJS.Timeout;
  constructor(
    private readonly opts: RenderEngineOptions,
    private readonly now: () => number,
    private readonly onRecovered: () => void,
  ) {
    this.state = new Engine('renderer', { custom: !!opts.capture, download: opts.download });
  }
  status(): WhiteboardRendererStatus {
    const { status, probe } = this.state.call<{ status: WhiteboardRendererStatus; probe: boolean }>('browser.status', { installed: this.opts.capture ? true : this.browser().installed, now: this.now(), command: installCommand() });
    if (probe)
      void this.prepare()
        .catch(() => {})
        .finally(() => this.state.call('browser.probed'));
    return status;
  }
  async prepare(): Promise<Browser> {
    const b = this.browser();
    const step = this.state.call<{ error?: string; missing?: boolean; install?: boolean }>('browser.prepare', { installed: b.installed, now: this.now() });
    if (step.error) throw new Error(step.error);
    if (step.missing) throw this.fail(new BrowserError(classifyLaunchError(`Executable doesn't exist in ${b.path} (chromium-headless-shell ${b.revision} is not downloaded)`)));
    if (step.install) {
      this.emit();
      try {
        await (this.opts.ensure ?? ensureBrowser)({
          onProgress: (p: InstallProgress) => {
            if (this.state.call<boolean>('browser.progress', p)) this.emit();
          },
        });
      } catch (err) {
        throw this.fail(err, true);
      }
      this.state.call('browser.downloaded');
      this.emit();
    }
    try {
      const browser = await (this.opts.launch ?? launchBrowser)();
      if (this.state.call<boolean>('browser.ready')) {
        this.emit();
        this.onRecovered();
      }
      return browser;
    } catch (err) {
      throw this.fail(err);
    }
  }
  clearIdleClose() {
    if (this.idleTimer) void (clearTimeout(this.idleTimer), (this.idleTimer = undefined));
  }
  scheduleIdleClose(isIdle: () => boolean) {
    this.clearIdleClose();
    if (this.closed || !isIdle() || this.opts.launch || this.opts.capture) return;
    void ((this.idleTimer = setTimeout(() => {
      this.idleTimer = undefined;
      if (!this.closed && isIdle()) void closeBrowser();
    }, 60_000)),
    this.idleTimer.unref?.());
  }
  async close(): Promise<void> {
    this.state.call('browser.close');
    this.closed = true;
    this.clearIdleClose();
    if (!this.opts.launch && !this.opts.capture) await closeBrowser();
  }
  private browser() {
    try {
      return (this.opts.browserStatus ?? browserStatus)();
    } catch {
      return { installed: false, path: '', revision: '' };
    }
  }
  private fail(err: unknown, download = false): Error {
    const e = err instanceof Error ? err : new Error(String(err));
    const failure = e instanceof BrowserError ? { kind: e.kind, summary: e.summary, fix: e.fix || e.detail.split('\n').slice(-3).join(' ') } : { kind: 'other', summary: 'Chromium did not start.', fix: e.message };
    this.state.call('browser.failed', { failure, now: this.now(), download });
    this.emit();
    return e;
  }
  private emit() {
    const s = this.status();
    if (!this.state.call<boolean>('browser.emit', s)) return;
    try {
      this.opts.onStatus?.(s);
    } catch (err) {
      console.error(`droid-office: the renderer's status couldn't be announced: ${(err as Error).message}`);
    }
  }
}
export function createOfficeBlocker(office?: () => { hosts: string[]; ports: number[] }): ((url: URL) => boolean) | undefined {
  const cfg = office?.();
  if (!cfg) return undefined;
  const hosts = new Set(cfg.hosts.map((h) => h.toLowerCase().replace(/^\[|\]$/g, '')));
  const ports = new Set(cfg.ports);
  return (url) => {
    const port = Number(url.port) || (url.protocol === 'https:' || url.protocol === 'wss:' ? 443 : 80);
    if (!ports.has(port)) return false;
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    return hosts.has(host) || host === 'localhost' || host.endsWith('.localhost') || /^127\./.test(host) || host === '::1' || host === '0.0.0.0';
  };
}
