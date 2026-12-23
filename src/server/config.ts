import os from 'node:os';
import { Engine, execute } from './rust-engine.js';
import { MAX_WORKER_LIMIT } from './machine.js';
export type Config = {
  dir: string;
  dataDir: string;
  projectsDir: string;
  homeFloor?: string;
  skillsDir?: string;
  remoteMcp?: boolean;
  tailnetHttps?: boolean;
  guestSharing?: boolean;
  telemetry?: boolean;
  tailscaleBin?: string;
  renders?: boolean;
  projects?: string;
  project?: string;
  host: string;
  port: number;
  agentCmd: string;
  agentArgs: string[];
  tls?: { cert: string; key: string };
  trustProxy: boolean;
  /** Private Unix socket created for the Rust host. Never set by HTTP headers. */
  hostSocket?: string;
  maxWorkers?: number;
};
const runtime = new Engine('runtime');
function paths() {
  return { cwd: process.cwd(), userHome: os.homedir(), officeHome: process.env.DROID_OFFICE_HOME };
}
export const officeHome = (): string => runtime.call('home', paths());
export function telemetryOverride(): boolean | undefined {
  return runtime.call<boolean | null>('telemetry', process.env.DROID_OFFICE_TELEMETRY) ?? undefined;
}
export function telemetryDataDir(project?: string, home?: string): string {
  return runtime.call('dataDir', { ...paths(), project, home });
}
export function suggestedFolder(fallback: string, home = os.homedir()): string {
  return runtime.call('suggest', { fallback, userHome: home });
}
export const defaultProjectsDir = (): string => suggestedFolder(os.homedir());
export function excludeFromGit(dir: string) {
  runtime.call('exclude', dir);
}
export function loadConfig(argv: string[]): Config {
  const result = runtime.call<{ config: Config } | { exit: number; error?: string; help?: string }>('config', {
    ...paths(),
    argv,
    maxWorkerLimit: MAX_WORKER_LIMIT,
    port: process.env.PORT,
    projects: process.env.DROID_OFFICE_PROJECTS,
    agent: process.env.DROID_OFFICE_AGENT,
    args: process.env.DROID_OFFICE_AGENT_ARGS,
    telemetry: process.env.DROID_OFFICE_TELEMETRY,
    maxWorkers: process.env.DROID_OFFICE_MAX_WORKERS,
    tailscale: process.env.DROID_OFFICE_TAILSCALE_BIN,
  });
  if ('config' in result) return result.config;
  if (result.error) console.error(result.error);
  if (result.help) (result.exit ? process.stderr : process.stdout).write(result.help);
  return process.exit(result.exit);
}
export async function ensureSelfSigned(cfg: Config): Promise<void> {
  if (cfg.tls && !cfg.tls.cert) cfg.tls = await execute('runtime', {}, 'certificate', cfg.dataDir);
}
