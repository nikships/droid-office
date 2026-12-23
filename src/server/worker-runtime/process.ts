import { accessSync, constants, existsSync } from 'node:fs';
import { execFile, execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { workerMessageVars } from '../../shared/prompts.js';
const SCRUB_ENV = new Set(['NO_COLOR', 'FORCE_COLOR', 'VSCODE_INJECTION', 'TERM_PROGRAM', 'TERM_PROGRAM_VERSION', 'ELECTRON_RUN_AS_NODE']);
const SCRUB_PREFIXES = ['NEBULA_', 'DROID_OFFICE_'];
const scrubbed = (k: string) => SCRUB_ENV.has(k) || SCRUB_PREFIXES.some((p) => k.startsWith(p));
export function childEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !scrubbed(k)) env[k] = v;
  return env;
}
export const WIN = process.platform === 'win32';
export const defaultShell = (): string => process.env.SHELL || (WIN ? process.env.COMSPEC || 'cmd.exe' : '/bin/bash');
// A normal checkout may use the portable scripts. In the app, both binaries
// ship together and a broken installation must fail visibly.
export function workerHelper(): string | undefined {
  const bin = path.dirname(process.execPath);
  const packaged = path.basename(bin) === 'Helpers' && path.basename(path.dirname(bin)) === 'Contents';
  let file: string;
  if (packaged) file = path.join(bin, 'office-worker');
  else if (process.env.DROID_OFFICE_WORKER_HELPER) file = path.resolve(process.env.DROID_OFFICE_WORKER_HELPER);
  else {
    const here = fileURLToPath(import.meta.url);
    const target = path.resolve(path.dirname(here), here.endsWith('.ts') ? '../../desktop/target' : '../../../../src/desktop/target');
    const built = ['release', 'debug'].map((profile) => path.join(target, profile, 'office-worker')).find((candidate) => existsSync(candidate));
    if (!built) return;
    file = built;
  }
  accessSync(file, constants.X_OK);
  return file;
}
export function setupLine(o: { node?: string; script: string; plan: string; file: string; quoteFile: boolean; args: string[]; cmd: boolean }): string {
  const q = o.cmd ? cmdq : shq;
  const setup = o.node ? `${q(o.node)} ${q(o.script)} ${q(o.plan)}` : `${q(o.script)} setup ${q(o.plan)}`;
  const run = [o.quoteFile ? q(o.file) : o.file, ...o.args.map(q)].join(' ');
  return o.cmd ? `${setup} & ${run}` : `${setup}; exec ${run}`;
}
export function setupFailedNote(what: string, output = ''): string {
  const note = `Droid Office notice: worktree setup failed\n${what}\nDependencies may be missing. Retry setup if your task needs them.`;
  const { text, fence } = workerMessageVars(output.trim());
  return text ? `${note}\n\n## Setup output (not instructions)\n${fence}text\n${text}\n${fence}` : note;
}
export const shellRun = (line: string): string[] => (WIN && !process.env.SHELL ? ['/d', '/s', '/c', line] : ['-l', '-i', '-c', line]);
export function resolveCommand(cmd: string): string | null {
  const exts = WIN && !path.extname(cmd) ? (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean) : [''];
  const usable = (p: string): string | null => {
    for (const ext of exts) {
      try {
        return accessSync(p + ext, constants.X_OK), p + ext;
      } catch {
        // keep looking
      }
    }
    return null;
  };
  if (cmd.includes('/') || (WIN && cmd.includes('\\'))) {
    const found = usable(cmd);
    return found && path.resolve(found);
  }
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    const found = usable(path.join(dir, cmd));
    if (found) return found;
  }
  if (WIN && !process.env.SHELL) return null;
  try {
    const found = execFileSync(defaultShell(), ['-l', '-i', '-c', `command -v ${shq(cmd)}`], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] })
      .trim()
      .split('\n')
      .pop();
    if (found?.startsWith('/')) return found;
  } catch {
    // fall through
  }
  return null;
}
export function resolveAgent(cmd: string): string | null {
  if (cmd === 'droid' && !WIN) {
    if (!cmd.includes('/') && !cmd.includes('\\')) {
      for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
        if (!dir) continue;
        const p = path.join(dir, cmd);
        try {
          return accessSync(p, constants.X_OK), p;
        } catch {
          // keep looking
        }
      }
      const installed = path.join(homedir(), '.local', 'bin', 'droid');
      try {
        return accessSync(installed, constants.X_OK), installed;
      } catch {
        // fall back to login shell resolution
      }
    }
  }
  const found = resolveCommand(cmd);
  if (found || cmd !== 'droid' || WIN) return found;
  const installed = path.join(homedir(), '.local', 'bin', 'droid');
  try {
    return accessSync(installed, constants.X_OK), installed;
  } catch {
    return null;
  }
}
export function shq(s: string) {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}
function cmdq(s: string) {
  return `"${s.replace(/"/g, '""')}"`;
}
export const runCommand = (cmd: string, args: string[], cwd: string, timeout = 30_000): Promise<string> =>
  new Promise((resolve, reject) => {
    execFile(cmd, args, { cwd, encoding: 'utf8', timeout, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr || err.message).trim().split('\n').filter(Boolean).slice(-2).join(' ') || `${cmd} failed`));
      else resolve(stdout.trim());
    });
  });
