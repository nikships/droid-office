import type { SshWorker } from '../../shared/factory-cloud.js';
import { dropName } from '../drops.js';
import { hookScript, HOOK_VERSION } from './hook-transport.js';
import { Engine, execute } from '../rust-engine.js';
const launch = new Engine('launch');
export type SshLaunchRequest = {
  target: SshWorker;
  workerId: string;
  hookUrl: string;
  hookToken: string;
  agentCmd: string;
  agentPath: string | null;
  args: readonly string[];
  settings: string;
  officeMcp?: boolean;
  apiKey?: string;
  systemPrompt?: string;
};
export type SshLaunch = { file: string; args: string[] };
type Staged = { dir: string; user: string; droid: string };
type Stage = (request: SshLaunchRequest, port: number) => Promise<Staged>;
export async function prepareSshLaunch(request: SshLaunchRequest, stage?: Stage): Promise<SshLaunch> {
  const port = launch.call<number>('ssh.port');
  const staged = await stage?.(request, port);
  return execute('launch', {}, 'ssh.prepare', { ...request, port, staged, hook: hookScript(), version: HOOK_VERSION });
}
export function dropOnSshWorker(request: Pick<SshLaunchRequest, 'target' | 'workerId' | 'agentPath' | 'agentCmd'>, name: string, type: string, body: Buffer): Promise<string> {
  return execute('launch', {}, 'ssh.drop', { ...request, name: dropName(name, type), body: body.toString('base64') });
}
export function validateStaged(staged: Partial<Staged>): Staged {
  return launch.call('ssh.validate', staged);
}
export const REMOTE_STAGE_SCRIPT = launch.call<string>('ssh.bootstrap');
