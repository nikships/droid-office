import { fileURLToPath } from 'node:url';
import { Engine, execute } from '../rust-engine.js';
const launch = new Engine('launch');
export function childEnv(): Record<string, string> {
  return launch.call('command.env');
}
export const WIN = process.platform === 'win32';
export const defaultShell = (): string => launch.call('command.shell');
export function workerHelper(): string | undefined {
  return launch.call<string | null>('command.helper', { node: process.execPath, module: fileURLToPath(import.meta.url) }) ?? undefined;
}
export function setupLine(o: { node?: string; script: string; plan: string; file: string; quoteFile: boolean; args: string[]; cmd: boolean }): string {
  return launch.call('command.setup', o);
}
export function setupFailedNote(what: string, output = ''): string {
  return launch.call('command.note', { what, output });
}
export const shellRun = (line: string): string[] => launch.call('command.shellRun', line);
export function resolveCommand(cmd: string): string | null {
  return launch.call('command.resolve', { cmd });
}
export function resolveAgent(cmd: string): string | null {
  return launch.call('command.resolve', { cmd, agent: true });
}
export function shq(s: string): string {
  return launch.call('command.quote', s);
}
export const runCommand = (cmd: string, args: string[], cwd: string, timeout = 30_000): Promise<string> => execute('launch', {}, 'command.log', { cmd, args, cwd, timeout });
