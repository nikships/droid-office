import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import type { HostUpdateState } from '../../shared/host-update.js';
import { officeError, officeResult, type OfficeMcpDeps, type OfficeMcpServer } from './index.js';
const CHECK_POLL_MS = 250;
const CHECK_WAIT_MS = 30_000;
const RECONNECT =
  'When the download finishes, the app restarts and this connection drops, usually for about 20 seconds. The URL and your key stay the same: retry until the office answers, then call office_update again to confirm currentVersion. If the connection never drops, that call says why.';
export function register(server: OfficeMcpServer, deps: OfficeMcpDeps) {
  const updates = deps.hostUpdates;
  if (!updates) return;
  const check = async (signal: AbortSignal): Promise<HostUpdateState> => {
    let state = await updates.request({ action: 'check' });
    for (const until = Date.now() + CHECK_WAIT_MS; state.phase === 'checking' && Date.now() < until; ) {
      await sleep(CHECK_POLL_MS, undefined, { signal });
      state = await updates.request({ action: 'status' });
    }
    return state;
  };
  const report = (state: HostUpdateState, more = '') =>
    officeResult([state.title, state.detail, more].filter(Boolean).join('\n'), {
      currentVersion: state.currentVersion,
      phase: state.phase,
      ...(state.version ? { version: state.version } : {}),
      ...(state.progress === undefined ? {} : { progress: state.progress }),
    });
  server.tool(
    {
      name: 'office_update',
      description:
        'Check for a newer Droid Office release and, with install: true, download it and restart the Mac app into it. If the release restarts worker terminals, Droid workers resume their sessions; shells and background commands stop. Call without install to read progress, a failed install, or the version now running.',
      inputSchema: z.object({
        install: z.boolean().default(false).describe('Install the newest release. Default false only checks.'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    },
    (c) => (c.worker.remote ? undefined : 'Only external bots update the office app.'),
    async ({ install }, _, signal) => {
      try {
        let state = await updates.request({ action: 'status' });
        if (!state.supported) return officeError(state.detail ?? state.title, 'update_unavailable');
        if (state.busy && state.phase !== 'checking') return report(state, RECONNECT);
        // A check would replace the failure the caller is asking about.
        if (!install && state.phase === 'error' && state.canInstall) return officeError(`${state.title}: ${state.detail} Call office_update with install: true to try again.`, 'update_failed');
        state = await check(signal);
        if (state.phase === 'error') return officeError(`${state.title}: ${state.detail}`, 'update_failed');
        if (!state.canInstall || !state.version) return report(state);
        if (!install)
          return officeResult(`Droid Office ${state.version} is available; ${state.currentVersion} is running. Call office_update with install: true to install it.`, {
            currentVersion: state.currentVersion,
            phase: state.phase,
            version: state.version,
          });
        if (signal.aborted) return officeError('Request cancelled; nothing was installed.');
        return report(await updates.request({ action: 'install', version: state.version }), RECONNECT);
      } catch (err) {
        if (signal.aborted) return officeError('Request cancelled; nothing was installed.');
        return officeError(`${(err as Error).message} Call office_update without install to read the current state.`, 'update_failed');
      }
    },
  );
}
