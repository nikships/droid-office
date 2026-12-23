import os from 'node:os';
import { Engine } from '../rust-engine.js';
import { localPty, type Pty } from '../ptys.js';
import { screenBuffer } from '../history.js';
import { ServerTerminal } from '../screen.js';
import type { Runner } from './droid-install.js';
export type DoctorAuth = { signedIn: boolean | null; account: string | null };
const setup = new Engine('setup');
export function parseDoctor(stdout: string): DoctorAuth {
  return setup.call('signin.doctor', stdout);
}
export function fromScreen(text: string): { code: string; url: string } | null {
  return setup.call('signin.screen', text);
}
export async function doctorAuth(droid: string, run: Runner, env?: Record<string, string>): Promise<DoctorAuth> {
  const r = await run(droid, ['doctor', '--json', '--checks', 'auth'], { timeout: 60_000, env });
  return parseDoctor(r.stdout);
}
export type SignInOptions = { droid: string; env: Record<string, string>; signedIn(): Promise<boolean | null>; onCode(code: string, url: string): void; tmpRoot?: string; pollMs?: number; recognizeMs?: number; timeoutMs?: number };
export type SignInResult = { ok: true } | { ok: false; cancelled: boolean; error: string };
export type SignIn = { cancel(): void; readonly done: Promise<SignInResult> };
export const UNRECOGNIZED = "Droid's sign-in showed something Droid Office doesn't recognize. Run `droid` in a terminal and sign in there, then Check again.";
export const TIMED_OUT = 'The Droid sign-in timed out after 15 minutes. Try again.';
export function startSignIn(o: SignInOptions): SignIn {
  const pollMs = o.pollMs ?? 3000;
  const recognizeMs = o.recognizeMs ?? 20_000;
  const timeoutMs = o.timeoutMs ?? 15 * 60_000;
  const login = new Engine('setup');
  const { cwd, env } = login.call<{ cwd: string; env: Record<string, string> }>('signin.start', { root: o.tmpRoot ?? os.tmpdir(), path: o.env.PATH });
  let finish!: (r: SignInResult) => void;
  const done = new Promise<SignInResult>((resolve) => void (finish = resolve));
  const cols = 200;
  const rows = 60;
  const term = new ServerTerminal({ cols, rows, scrollback: 2000 });
  const timers = new Set<NodeJS.Timeout>();
  const later = (fn: () => void, ms: number) => {
    const t = setTimeout(() => void (timers.delete(t), fn()), ms);
    timers.add(t);
  };
  let proc: Pty | null = null;
  let exited = false;
  let ended = false;
  let tick: NodeJS.Timeout | undefined;
  const end = (r: SignInResult) => {
    if (ended) return;
    ended = true;
    for (const t of timers) clearTimeout(t);
    void (clearInterval(tick), term.dispose());
    const cleanup = () => {
      login.call('signin.end');
      finish(r);
    };
    if (proc && !exited) void kill(proc).then(cleanup);
    else cleanup();
  };
  const fail = (error: string) => end({ ok: false, cancelled: false, error });
  const cancel = () => end({ ok: false, cancelled: true, error: 'Cancelled' });
  try {
    proc = localPty({ file: o.droid, args: [], cols, rows, cwd, env: { ...o.env, ...env } });
  } catch (err) {
    return fail(`Couldn't start Droid's sign-in: ${(err as Error).message}`), { cancel, done };
  }
  const look = () => {
    if (ended) return;
    const { press, found } = login.call<{ press: boolean; found?: { code: string; url: string } }>('signin.look', screenText(term));
    if (press) {
      later(() => proc?.write('\r'), 300);
      later(() => !login.call<boolean>('signin.shown') && fail(UNRECOGNIZED), recognizeMs);
      later(poll, pollMs);
    }
    if (found) o.onCode(found.code, found.url);
  };
  const poll = async () => {
    if (ended) return;
    const yes = await o.signedIn().catch(() => null);
    if (ended) return;
    if (yes) end({ ok: true });
    else later(poll, pollMs);
  };
  proc.onData((d) => {
    if (!ended) void (term.write(d), look());
  });
  proc.onExit(({ error }) => {
    exited = true;
    if (ended) return;
    if (error) return fail(`Couldn't start Droid's sign-in: ${error}`);
    void o
      .signedIn()
      .catch(() => null)
      .then((yes) => (yes ? end({ ok: true }) : fail(login.call<boolean>('signin.pressed') ? "Droid's sign-in stopped before it finished. Try again." : UNRECOGNIZED)));
  });
  return (tick = setInterval(look, 250)), later(() => !login.call<boolean>('signin.pressed') && fail(UNRECOGNIZED), recognizeMs), later(() => fail(TIMED_OUT), timeoutMs), { cancel, done };
}
function kill(p: Pty): Promise<void> {
  return new Promise((resolve) => {
    // The Rust helper sends TERM, escalates to KILL and reaps the worker.
    p.onExit(() => resolve());
    p.kill();
  });
}
function screenText(term: ServerTerminal): string {
  const b = screenBuffer(term.screenView('active'));
  const lines: string[] = [];
  for (let i = 0; i < b.length; i++) {
    const line = b.getLine(i);
    if (!line) continue;
    const text = line.translateToString(true);
    if (line.isWrapped && lines.length) lines[lines.length - 1] += text;
    else lines.push(text);
  }
  return lines.join('\n');
}
