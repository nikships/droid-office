import { spawn, type ChildProcess } from 'node:child_process';
import { constants, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import type { DaemonSetupState } from '../../shared/daemon.js';
import { copiesFrom, type SetupStep } from '../worktree-setup.js';
import { childEnv, defaultShell, shellRun } from './process.js';

const MAX_SETUP_LINES = 200;
const MAX_FAILURE_OUTPUT = 3000;

export interface SetupFailure {
  command: string;
  code: number;
  label?: string;
  output?: string;
}

export interface SetupRunResult {
  ok: boolean;
  failed: SetupFailure[];
  error?: string;
}

function copyUntrackedFiles(step: SetupStep, emitLine: (line: string) => void): void {
  if (!step.copy.length) return;
  const entries = copiesFrom(step.root, step.copy);
  let copied = 0;
  for (const rel of entries) {
    const src = path.join(step.root, rel);
    const dst = path.join(step.dir, rel);
    if (existsSync(dst)) continue;
    try {
      const st = statSync(src);
      mkdirSync(path.dirname(dst), { recursive: true });
      if (st.isDirectory()) {
        cpSync(src, dst, { recursive: true, force: false, errorOnExist: false });
        copied++;
      } else {
        try {
          copyFileSync(src, dst, constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL);
          copied++;
        } catch {
          copyFileSync(src, dst, constants.COPYFILE_EXCL);
          copied++;
        }
      }
    } catch {
      // skip unreadable or already-created entry
    }
  }
  if (copied > 0) {
    emitLine(`Copied ${copied} untracked file${copied === 1 ? '' : 's'}${step.label ? ` (${step.label})` : ''}`);
  }
}

function readPlanSteps(planFile: string): SetupStep[] {
  try {
    const raw = JSON.parse(readFileSync(planFile, 'utf8')) as { steps?: SetupStep[] };
    return Array.isArray(raw.steps) ? raw.steps : [];
  } catch {
    return [];
  }
}

/**
 * Runs a worktree setup plan directly as a managed child process for daemon-hosted workers
 * (which have no PTY), streaming stdout/stderr into `DaemonSetupState` and supporting `retry()`.
 */
export class WorktreeSetupRunner {
  private steps: SetupStep[];
  private lines: string[] = [];
  private running = false;
  private error?: string;
  private activeChild?: ChildProcess;
  private cancelled = false;

  constructor(
    private readonly planFile: string,
    private readonly onProgress: (state: DaemonSetupState) => void,
    private readonly envBuilder: () => Record<string, string> = childEnv,
  ) {
    this.steps = readPlanSteps(planFile);
  }

  state(): DaemonSetupState {
    return {
      running: this.running,
      lines: [...this.lines],
      ...(this.error ? { error: this.error } : {}),
    };
  }

  hasError(): boolean {
    return Boolean(this.error);
  }

  isRunning(): boolean {
    return this.running;
  }

  cancel(): void {
    this.cancelled = true;
    this.running = false;
    if (this.activeChild) {
      try {
        this.activeChild.kill('SIGTERM');
      } catch {
        // already exited
      }
      this.activeChild = undefined;
    }
  }

  dispose(): void {
    this.cancel();
    try {
      rmSync(this.planFile, { force: true });
    } catch {
      // ignore
    }
  }

  private pushLine(line: string): void {
    const clean = line.replace(/\r$/, '');
    this.lines.push(clean);
    if (this.lines.length > MAX_SETUP_LINES) {
      this.lines.splice(0, this.lines.length - MAX_SETUP_LINES);
    }
    this.onProgress(this.state());
  }

  async run(): Promise<SetupRunResult> {
    if (this.running) return { ok: false, failed: [], error: 'Worktree setup is already running' };
    this.cancelled = false;
    this.running = true;
    this.error = undefined;
    this.lines = [];
    this.onProgress(this.state());

    const failed: SetupFailure[] = [];
    const shell = defaultShell();

    for (const step of this.steps) {
      if (this.cancelled) break;
      copyUntrackedFiles(step, (line) => this.pushLine(line));
      if (!step.setup?.trim()) continue;
      if (this.cancelled) break;
      const prefix = step.label ? `[${step.label}] ` : '';
      this.pushLine(`${prefix}$ ${step.setup}`);
      const out = await this.runCommand(shell, step);
      if (this.cancelled) break;
      if (out.code !== 0) {
        failed.push({
          command: step.setup,
          code: out.code,
          ...(step.label ? { label: step.label } : {}),
          ...(out.output ? { output: out.output.slice(-MAX_FAILURE_OUTPUT) } : {}),
        });
        this.pushLine(`${prefix}✗ Setup failed with exit code ${out.code}`);
      } else {
        this.pushLine(`${prefix}✓ Setup finished`);
      }
    }

    this.running = false;
    if (this.cancelled) {
      this.onProgress(this.state());
      return { ok: false, failed, error: 'Setup cancelled' };
    }
    if (failed.length > 0) {
      this.error = failed.map((f) => `${f.label ? `${f.label}: ` : ''}${f.command} (exit ${f.code})`).join('; ');
      this.onProgress(this.state());
      return { ok: false, failed, error: this.error };
    }
    try {
      rmSync(this.planFile, { force: true });
    } catch {
      // ignore
    }
    this.onProgress(this.state());
    return { ok: true, failed: [] };
  }

  private runCommand(shell: string, step: SetupStep): Promise<{ code: number; output: string }> {
    return new Promise((resolve) => {
      const env: Record<string, string> = {
        ...this.envBuilder(),
        TERM: 'dumb',
        CI: 'true',
        FORCE_COLOR: '0',
        DROID_OFFICE_ROOT_PATH: step.root,
        DROID_OFFICE_WORKTREE_PATH: step.dir,
      };
      let child: ChildProcess;
      try {
        child = spawn(shell, shellRun(step.setup!), {
          cwd: step.dir,
          env,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.pushLine(msg);
        resolve({ code: 1, output: msg });
        return;
      }
      this.activeChild = child;
      let captured = '';
      let partial = '';
      const onChunk = (chunk: Buffer | string) => {
        const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
        captured += text;
        if (captured.length > MAX_FAILURE_OUTPUT * 2) {
          captured = captured.slice(-MAX_FAILURE_OUTPUT * 2);
        }
        const combined = partial + text;
        const parts = combined.split('\n');
        partial = parts.pop() ?? '';
        for (const line of parts) this.pushLine(line);
      };
      child.stdout?.on('data', onChunk);
      child.stderr?.on('data', onChunk);
      child.once('error', (err) => {
        if (this.activeChild === child) this.activeChild = undefined;
        const msg = err instanceof Error ? err.message : String(err);
        this.pushLine(msg);
        resolve({ code: 1, output: `${captured}\n${msg}`.trim() });
      });
      child.once('close', (code) => {
        if (this.activeChild === child) this.activeChild = undefined;
        if (partial.trim()) this.pushLine(partial);
        resolve({ code: typeof code === 'number' ? code : 1, output: captured.trim() });
      });
    });
  }
}
