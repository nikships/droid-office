import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { native } from './rust-engine.js';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import type { TerminalCheckpoint } from '../shared/terminal-snapshot.js';
export const PTY_PROTOCOL = 9;
const here = fileURLToPath(import.meta.url);
const directory = path.dirname(here);
const packaged = path.basename(path.dirname(process.execPath)) === 'Helpers' && path.basename(path.dirname(path.dirname(process.execPath))) === 'Contents';
export function hostExecutable() {
  if (packaged) return path.join(path.dirname(process.execPath), 'office-pty');
  const target = path.resolve(directory, here.endsWith('.ts') ? '../desktop/target' : '../../../src/desktop/target');
  const release = path.join(target, 'release/office-pty');
  return existsSync(release) ? release : path.join(target, 'debug/office-pty');
}
export const SCROLLBACK = 3000;
export type SpawnOpts = { file: string; args: string[]; cwd: string; env: Record<string, string>; cols: number; rows: number; prelude?: string };
export type PtyExit = { exitCode: number; error?: string; lost?: boolean };
export type Pty = {
  readonly id?: string;
  readonly pid: number;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
  onData(cb: (data: string) => void): void;
  onResize?(cb: (cols: number, rows: number) => void): void;
  onExit(cb: (e: PtyExit) => void): void;
};
export type Adopted = { pty: Pty; cols: number; rows: number; title: string; snapshot: TerminalCheckpoint };
export type ToHost =
  | { t: 'hello'; token: string }
  | { t: 'spawn'; id: string; opts: SpawnOpts }
  | { t: 'attach'; id: string }
  | { t: 'write'; id: string; data: string }
  | { t: 'resize'; id: string; cols: number; rows: number }
  | { t: 'kill'; id: string }
  | { t: 'stop' };
export type FromHost =
  | { t: 'ready'; version: number; sessions: string[] }
  | { t: 'spawned'; id: string; pid: number }
  | ({ t: 'attached'; id: string; pid: number } & Omit<Adopted, 'pty'>)
  | { t: 'gone'; id: string }
  | { t: 'data'; id: string; data: string }
  | { t: 'resized'; id: string; cols: number; rows: number }
  | { t: 'exit'; id: string; exitCode: number; error?: string };

type Link = { send(message: string): void; close(stop: boolean): void };
type LinkMessage = FromHost | { t: 'disconnected'; error?: string };
type TerminalBindings = {
  TerminalLink: new (options: string, receive: (message: string) => void) => Link;
  terminalSocket(dataDir: string, tmpDir: string): string;
};
function openLink(dataDir: string | undefined, receive: (message: LinkMessage) => void): Link {
  const config = { dataDir, directory, executable: hostExecutable(), tmpDir: os.tmpdir(), version: PTY_PROTOCOL };
  return new (native<TerminalBindings>().TerminalLink)(JSON.stringify(config), (line) => receive(JSON.parse(line)));
}
class RemotePty implements Pty {
  pid = 0;
  private dataCbs: ((data: string) => void)[] = [];
  private resizeCbs: ((cols: number, rows: number) => void)[] = [];
  private exitCbs: ((e: PtyExit) => void)[] = [];
  private held: ({ t: 'data'; data: string } | { t: 'resized'; cols: number; rows: number })[] = [];
  private exited?: PtyExit;
  constructor(
    readonly id: string | undefined,
    private send: (msg: ToHost) => void,
  ) {}
  write(data: string) {
    this.send({ t: 'write', id: this.id ?? LOCAL, data });
  }
  resize(cols: number, rows: number) {
    this.send({ t: 'resize', id: this.id ?? LOCAL, cols, rows });
  }
  kill() {
    this.send({ t: 'kill', id: this.id ?? LOCAL });
  }
  onResize(cb: (cols: number, rows: number) => void) {
    this.resizeCbs.push(cb);
  }
  onData(cb: (data: string) => void) {
    this.dataCbs.push(cb);
    for (const item of this.held.splice(0))
      if (item.t === 'data') cb(item.data);
      else for (const rcb of this.resizeCbs) rcb(item.cols, item.rows);
  }
  onExit(cb: (e: PtyExit) => void) {
    this.exitCbs.push(cb);
    if (this.exited) cb(this.exited);
  }
  emitData(data: string) {
    if (!this.dataCbs.length) this.held.push({ t: 'data', data });
    else for (const cb of this.dataCbs) cb(data);
  }
  emitResize(cols: number, rows: number) {
    if (!this.dataCbs.length) this.held.push({ t: 'resized', cols, rows });
    else for (const cb of this.resizeCbs) cb(cols, rows);
  }
  emitExit(e: PtyExit) {
    if (this.exited) return;
    this.exited = e;
    for (const cb of this.exitCbs) cb(e);
  }
}
const LOCAL = 'local';
// Sign-in and unhosted workers live only as long as their caller. Their
// private channel has no filesystem socket, checkpoint subprocess or token.
export function localPty(opts: SpawnOpts): Pty {
  if (process.platform === 'win32') {
    const pty = createRequire(import.meta.url)('@lydell/node-pty') as { spawn(file: string, args: string[], options: object): Pty };
    return pty.spawn(opts.file, opts.args, { name: 'xterm-256color', cols: opts.cols, rows: opts.rows, cwd: opts.cwd, env: opts.env });
  }

  const proc = new RemotePty(undefined, (message) => link.send(JSON.stringify(message)));
  const link = openLink(undefined, (msg) => {
    switch (msg.t) {
      case 'spawned':
        proc.pid = msg.pid;
        break;
      case 'data':
        proc.emitData(msg.data);
        break;
      case 'resized':
        proc.emitResize(msg.cols, msg.rows);
        break;
      case 'exit':
        link.close(false);
        proc.emitExit({ exitCode: msg.exitCode, error: msg.error });
        break;
      case 'disconnected':
        link.close(false);
        proc.emitExit({ exitCode: -1, error: msg.error ?? 'The terminal helper stopped' });
    }
  });
  link.send(JSON.stringify({ t: 'spawn', id: LOCAL, opts }));
  return proc;
}

export function ptySocketPath(dataDir: string): string {
  return native<TerminalBindings>().terminalSocket(dataDir, os.tmpdir());
}
export class PtyHost {
  private link?: Link;
  private ready = false;
  private connecting?: Promise<boolean>;
  private drained: Promise<void> = Promise.resolve();
  private ptys = new Map<string, RemotePty>();
  private attaching = new Map<string, (msg: FromHost | undefined) => void>();
  private unclaimed = new Set<string>();
  private leaving = false;

  constructor(
    private dataDir: string,
    private onLost: () => void,
  ) {}
  get hosted(): boolean {
    return this.ready;
  }
  async connect(): Promise<boolean> {
    if (process.platform === 'win32' || this.leaving) return false;
    if (this.ready) return true;
    if (this.connecting) return this.connecting;
    this.connecting = new Promise<boolean>((resolve, reject) => {
      let drained!: () => void;
      const done = new Promise<void>((finish) => {
        drained = finish;
      });
      const link = openLink(this.dataDir, (msg) => {
        if (msg.t === 'disconnected') {
          drained();
          link.close(false);
          this.link = undefined;
          const wasReady = this.ready;
          this.ready = false;
          if (!wasReady) {
            if (this.leaving) resolve(false);
            else reject(new Error(msg.error ?? 'Terminal disconnected during startup'));
          } else this.onClose();
          return;
        }
        if (msg.t === 'ready') {
          if (this.leaving) return resolve(false);
          this.ready = true;
          this.unclaimed = new Set(msg.sessions);
          resolve(true);
        } else if (!this.leaving) this.onMessage(msg);
      });
      this.link = link;
      this.drained = done;
    }).finally(() => {
      this.connecting = undefined;
    });
    return this.connecting;
  }
  spawn(opts: SpawnOpts): Pty {
    if (!this.ready) {
      if (packaged) throw new Error('The terminal host is disconnected');
      return localPty(opts);
    }
    const id = randomBytes(8).toString('hex');
    const p = new RemotePty(id, (m) => this.send(m));
    return this.ptys.set(id, p), this.send({ t: 'spawn', id, opts }), p;
  }
  async attach(id: string): Promise<Adopted | undefined> {
    if (!this.ready || !this.unclaimed.delete(id)) return undefined;
    const p = new RemotePty(id, (m) => this.send(m));
    this.ptys.set(id, p);
    const msg = await new Promise<FromHost | undefined>((resolve) => {
      const timer = setTimeout(() => void (this.attaching.delete(id), resolve(undefined)), 5000);
      void (this.attaching.set(id, (m) => void (clearTimeout(timer), resolve(m))), this.send({ t: 'attach', id }));
    });
    return msg?.t !== 'attached' ? (this.ptys.delete(id), this.send({ t: 'kill', id }), undefined) : ((p.pid = msg.pid), { pty: p, cols: msg.cols, rows: msg.rows, title: msg.title, snapshot: msg.snapshot });
  }
  killUnclaimed() {
    for (const id of this.unclaimed) this.send({ t: 'kill', id });
    this.unclaimed.clear();
  }

  detach() {
    this.leaving = true;
    this.link?.close(false);
    return this.drained;
  }
  stop() {
    this.leaving = true;
    this.link?.close(true);
    return this.drained;
  }
  private send(msg: ToHost) {
    if (!this.leaving) this.link?.send(JSON.stringify(msg));
  }
  private onMessage(msg: FromHost) {
    switch (msg.t) {
      case 'spawned': {
        const p = this.ptys.get(msg.id);
        if (p) p.pid = msg.pid;
        break;
      }
      case 'attached':
      case 'gone':
        this.attaching.get(msg.id)?.(msg);
        this.attaching.delete(msg.id);
        break;
      case 'data':
        this.ptys.get(msg.id)?.emitData(msg.data);
        break;
      case 'resized':
        this.ptys.get(msg.id)?.emitResize(msg.cols, msg.rows);
        break;
      case 'exit': {
        const p = this.ptys.get(msg.id);
        void (this.ptys.delete(msg.id), p?.emitExit({ exitCode: msg.exitCode, error: msg.error }));
        break;
      }
    }
  }
  private onClose() {
    for (const resolve of this.attaching.values()) resolve(undefined);
    this.attaching.clear();
    if (this.leaving) return;
    const lost = [...this.ptys.values()];
    void (this.ptys.clear(), this.onLost());
    for (const p of lost) p.emitExit({ exitCode: -1, lost: true });
  }
}
