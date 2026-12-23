import { createHash, randomBytes } from 'node:crypto';
import { spawn as spawnProcess } from 'node:child_process';
import { closeSync, constants, existsSync, lstatSync, openSync, readFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import type { TerminalCheckpoint } from '../shared/terminal-snapshot.js';
export const PTY_PROTOCOL = 8;
const here = fileURLToPath(import.meta.url);
const directory = path.dirname(here);
const packaged = path.basename(path.dirname(process.execPath)) === 'Helpers' && path.basename(path.dirname(path.dirname(process.execPath))) === 'Contents';
function hostExecutable() {
  if (packaged) return path.join(path.dirname(process.execPath), 'office-pty');
  const target = path.resolve(directory, here.endsWith('.ts') ? '../desktop/target' : '../../../src/desktop/target');
  const release = path.join(target, 'release/office-pty');
  return existsSync(release) ? release : path.join(target, 'debug/office-pty');
}
export { SCROLLBACK } from './screen.js';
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
export function readMessages(sock: net.Socket, onMsg: (msg: any) => void) {
  sock.setEncoding('utf8');
  let buf = '';
  sock.on('data', (chunk: string) => {
    buf += chunk;
    let start = 0;
    let nl: number;
    while ((nl = buf.indexOf('\n', start)) >= 0) {
      const line = buf.slice(start, nl);
      start = nl + 1;
      if (!line) continue;
      let msg: unknown;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      onMsg(msg);
    }
    buf = buf.slice(start);
  });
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
  const child = spawnProcess(hostExecutable(), ['--local'], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'], env: {} });
  const send = (msg: ToHost) => {
    if (child.connected)
      child.send(msg, (error) => {
        if (error) child.kill();
      });
  };
  const proc = new RemotePty(undefined, send);
  child.on('message', (msg: FromHost) => {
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
        if (child.connected) child.disconnect();
        proc.emitExit({ exitCode: msg.exitCode, error: msg.error });
        break;
    }
  });
  child.on('error', (error) => proc.emitExit({ exitCode: -1, error: error.message }));
  child.on('close', () => proc.emitExit({ exitCode: -1, error: 'The terminal helper stopped' }));
  send({ t: 'spawn', id: LOCAL, opts });
  return proc;
}

export function ptySocketPath(dataDir: string): string {
  const inData = path.join(dataDir, 'pty.sock');
  if (Buffer.byteLength(inData) < 100) return inData;
  const hash = createHash('sha256').update(dataDir).digest('hex').slice(0, 16);
  return path.join(os.tmpdir(), `droid-office-${hash}.sock`);
}
export class PtyHost {
  private sock: net.Socket | null = null;
  private ptys = new Map<string, RemotePty>();
  private attaching = new Map<string, (msg: FromHost | undefined) => void>();
  private unclaimed = new Set<string>();
  private leaving = false;
  private stopping = false;
  private spawnedPid: number | undefined;
  private socketPath: string;
  private infoPath: string;
  constructor(
    private dataDir: string,
    private onLost: () => void,
  ) {
    void ((this.infoPath = path.join(dataDir, 'pty-host.json')), (this.socketPath = ptySocketPath(dataDir)));
  }
  get hosted(): boolean {
    return this.sock !== null;
  }
  async connect(): Promise<boolean> {
    if (process.platform === 'win32' || this.leaving) return false;
    try {
      let found = await this.hello();
      if (found && found.version !== PTY_PROTOCOL) void (await new Promise<void>((resolve) => void (found!.sock.once('close', () => resolve()), found!.sock.end(frame({ t: 'stop' })), setTimeout(resolve, 5000))), (found = undefined));
      if (!found && !this.leaving) {
        if (!existsSync(hostExecutable())) {
          throw new Error('Missing office-pty. Run npm run build:desktop to build the Rust helpers.');
        }
        this.startHost();
        const deadline = Date.now() + 10_000;
        let waitMs = 10;
        while (!found && !this.leaving && Date.now() < deadline) {
          void (await new Promise((r) => setTimeout(r, waitMs)), (waitMs = Math.min(100, waitMs * 2)));
          if (!this.leaving) found = await this.hello();
        }
      }
      if (!found || found.version !== PTY_PROTOCOL) {
        found?.sock.destroy();
        if (!this.leaving) throw new Error(`Cannot connect to office-pty protocol ${PTY_PROTOCOL}. See ${path.join(this.dataDir, 'pty-host.log')}`);
        return false;
      }
      if (this.leaving) {
        if (this.stopping) found.sock.end(frame({ t: 'stop' }));
        else found.sock.end();
        return false;
      }
      this.spawnedPid = undefined;
      const { sock, sessions } = found;
      return (this.sock = sock), (this.unclaimed = new Set(sessions)), readMessages(sock, (msg) => this.onMessage(msg as FromHost)), sock.on('close', () => this.onClose(sock)), true;
    } catch (error) {
      if (this.leaving) return false;
      throw error;
    }
  }
  spawn(opts: SpawnOpts): Pty {
    if (!this.sock) {
      if (packaged) throw new Error('The terminal host is disconnected');
      return localPty(opts);
    }
    const id = randomBytes(8).toString('hex');
    const p = new RemotePty(id, (m) => this.send(m));
    return this.ptys.set(id, p), this.send({ t: 'spawn', id, opts }), p;
  }
  async attach(id: string): Promise<Adopted | undefined> {
    if (!this.sock || !this.unclaimed.delete(id)) return undefined;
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
    void ((this.leaving = true), this.sock?.end());
  }
  stop() {
    void ((this.leaving = true), (this.stopping = true));
    if (this.sock) {
      this.sock.end(frame({ t: 'stop' }));
      return;
    }
    if (this.spawnedPid) {
      try {
        process.kill(this.spawnedPid, 'SIGTERM');
      } catch {
        // already exited
      }
      this.spawnedPid = undefined;
    }
  }
  private send(msg: ToHost) {
    if (this.sock && !this.sock.destroyed) this.sock.write(frame(msg));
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
  private onClose(sock: net.Socket) {
    if (this.sock !== sock) return;
    this.sock = null;
    for (const resolve of this.attaching.values()) resolve(undefined);
    this.attaching.clear();
    if (this.leaving) return;
    const lost = [...this.ptys.values()];
    void (this.ptys.clear(), this.onLost());
    for (const p of lost) p.emitExit({ exitCode: -1, lost: true });
  }
  private hello(): Promise<{ sock: net.Socket; version: number; sessions: string[] } | undefined> {
    let token: string;
    try {
      const socket = lstatSync(this.socketPath);
      if (!socket.isSocket() || socket.uid !== process.getuid?.()) return Promise.resolve(undefined);
      const info = lstatSync(this.infoPath);
      if (!info.isFile() || info.uid !== socket.uid || (info.mode & 0o077) !== 0) throw new Error('Unsafe terminal host token file');
      token = JSON.parse(readFileSync(this.infoPath, 'utf8')).token;
    } catch {
      return Promise.resolve(undefined);
    }
    return new Promise((resolve) => {
      const sock = net.createConnection(this.socketPath);
      let settled = false;
      const done = (v?: { sock: net.Socket; version: number; sessions: string[] }) => {
        if (settled) return;
        void ((settled = true), clearTimeout(timer), sock.removeAllListeners('data'));
        if (!v) sock.destroy();
        resolve(v);
      };
      const timer = setTimeout(() => done(), 3000);
      void (sock.on('error', () => done()), sock.on('close', () => done()), sock.on('connect', () => sock.write(frame({ t: 'hello', token }))));
      readMessages(sock, (msg: FromHost) => {
        if (msg.t === 'ready') done({ sock, version: msg.version, sessions: Array.isArray(msg.sessions) ? msg.sessions : [] });
      });
    });
  }
  private startHost() {
    const script = path.join(directory, `pty-checkpoint${path.extname(here)}`);
    const flags = here.endsWith('.ts') ? ['--import', 'tsx'] : [];
    const log = openSync(path.join(this.dataDir, 'pty-host.log'), constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW, 0o600);
    try {
      const child = spawnProcess(hostExecutable(), [this.socketPath, this.infoPath, process.execPath, ...flags, script], { detached: true, stdio: ['ignore', 'ignore', log], env: {}, cwd: directory });
      this.spawnedPid = child.pid;
      child.once('error', (error) => console.error('office-pty:', error.message));
      child.once('exit', () => {
        if (this.spawnedPid === child.pid) this.spawnedPid = undefined;
      });
      child.unref();
    } finally {
      closeSync(log);
    }
  }
}
function frame(msg: ToHost): string {
  return `${JSON.stringify(msg)}\n`;
}
