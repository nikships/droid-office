import os from 'node:os';
import { Engine } from './rust-engine.js';
const runtime = new Engine('runtime');
const { name, args: argv } = runtime.call<{ name: string; args: string[] }>('command', process.argv.slice(2));
if (name === 'prune') {
  const { prune } = await import('./prune.js');
  process.exit(await prune(argv));
}
if (name === 'setup') {
  const { setupCommand } = await import('./setup.js');
  process.exit(await setupCommand(argv));
}
if (name === 'browser') {
  const { browserCommand } = await import('./whiteboard-browser.js');
  process.exit(await browserCommand(argv));
}
if (name === 'telemetry') {
  const { telemetryCommand } = await import('./telemetry-cli.js');
  process.exit(await telemetryCommand(argv));
}
const { loadConfig, ensureSelfSigned } = await import('./config.js');
const cfg = loadConfig(argv);
const [{ startServer }, { FACTORY_SKILLS_DIR }, { COMPANION_PATH }, { enforcedAgentArgs }, { onStopSignals }] = await Promise.all([
  import('./server.js'),
  import('./subagents.js'),
  import('../shared/devices.js'),
  import('./workers.js'),
  import('./stop-signals.js'),
]);
const { options, welcome: showWelcome } = runtime.call<{ options: Partial<typeof cfg>; welcome: boolean }>('startup', {
  connected: !!process.connected,
  socket: process.env.DROID_OFFICE_HOST_SOCKET,
  home: os.homedir(),
  skillsDir: FACTORY_SKILLS_DIR,
  remoteMcp: process.env.DROID_OFFICE_REMOTE_MCP,
  tailnetHttps: process.env.DROID_OFFICE_TAILNET_HTTPS,
  guestSharing: process.env.DROID_OFFICE_GUEST_SHARING,
  project: cfg.project,
});
Object.assign(cfg, options);
if (cfg.hostSocket) delete process.env.DROID_OFFICE_HOST_SOCKET;
await ensureSelfSigned(cfg);
if (showWelcome) {
  const { interactive, welcome } = await import('./setup.js');
  if (interactive()) await welcome(cfg);
}
let office: Awaited<ReturnType<typeof startServer>>;
try {
  office = await startServer(cfg);
} catch (err) {
  const e = err as NodeJS.ErrnoException;
  console.error(runtime.call<string>('error', { code: e.code, port: cfg.port, message: e.message }));
  process.exit(1);
}
onStopSignals((keep) => office.shutdown(keep));
// The Rust listener and its private socket go away together on a host crash.
// Preserve detached terminals and don't leave an unreachable domain process.
if (cfg.hostSocket) {
  if (process.connected) process.once('disconnect', () => process.kill(process.pid, 'SIGTERM'));
  else process.kill(process.pid, 'SIGTERM');
}
process.on('unhandledRejection', (err) => console.error('droid-office: unhandled rejection', err));
console.log(
  runtime.call<string>('banner', {
    floors: office.floors().map(({ def }) => ({ name: def.name, dir: def.dir })),
    home: os.homedir(),
    cwd: process.cwd(),
    projectsDir: office.projectsDir(),
    project: cfg.project,
    port: cfg.port,
    tls: !!cfg.tls,
    path: COMPANION_PATH,
    companion: !!office.companion(),
    resolved: office.resolvedAgent,
    agent: cfg.agentCmd,
    args: enforcedAgentArgs(cfg.agentArgs),
  }),
);
await office.httpsReady;
const pairing = await office.pairing().catch(() => undefined);
const lines = runtime.call<string[]>('pairing', { link: pairing?.link, reason: pairing?.reason, origin: pairing?.addresses[0]?.url, path: COMPANION_PATH, token: pairing?.link ? office.lanToken : undefined });
for (const line of lines) console.log(line);
