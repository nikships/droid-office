// The app queue holds the cancellation handle while Rust supervises the
// process group and drains the combined stdout and stderr pipe.
import { native } from '../rust-engine.js';

export type RunResult = { code: number | null; signal: NodeJS.Signals | null; timedOut: boolean; output: string; error?: string };
type Builds = { runWhiteboard(payload: string, done: (error: Error | null, result: string) => void): { cancel(): void } };
export function runGroup(cmd: string, args: string[], cwd: string | undefined, env: NodeJS.ProcessEnv | undefined, timeoutMs: number, onKill?: (kill: () => void) => void, graceMs = 2000): Promise<RunResult> {
  return runProcess({ cmd, args, cwd, env, timeoutMs, graceMs }, onKill);
}
export function runProcess(request: unknown, onKill?: (kill: () => void) => void): Promise<RunResult> {
  return new Promise((resolve) => {
    const fail = (e: unknown) => resolve({ code: null, signal: null, timedOut: false, output: '', error: (e as Error).message });
    try {
      const worker = native<Builds>().runWhiteboard(JSON.stringify(request), (err, json) => {
        if (err) return fail(err);
        try {
          resolve(JSON.parse(json) as RunResult);
        } catch (e) {
          fail(e);
        }
      });
      onKill?.(() => worker.cancel());
    } catch (e) {
      fail(e);
    }
  });
}
