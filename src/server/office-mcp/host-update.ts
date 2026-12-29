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
  const liveWorkers = () =>
    [...(deps.owner?.floors() ?? []).flatMap((f) => f.workers), ...(deps.owner?.mission() ?? []).map((a) => a.worker)]
      .filter((w) => !w.remote && w.kind !== 'cloud' && w.status !== 'exited' && w.status !== 'offline')
      .map(({ id, name, kind, status }) => ({ id, name, kind, status }));
  const check = async (signal: AbortSignal): Promise<HostUpdateState> => {
    let state = await updates.request({ action: 'check' });
    for (const until = Date.now() + CHECK_WAIT_MS; state.phase === 'checking' && Date.now() < until; ) {
      await sleep(CHECK_POLL_MS, undefined, { signal });
      state = await updates.request({ action: 'status' });
    }
    return state;
  };
  const report = (state: HostUpdateState, more = '', extra: Record<string, unknown> = {}) =>
    officeResult([state.title, state.detail, more].filter(Boolean).join('\n'), {
      currentVersion: state.currentVersion,
      phase: state.phase,
      ...(state.version ? { version: state.version } : {}),
      ...(state.progress === undefined ? {} : { progress: state.progress }),
      ...extra,
    });
  server.tool(
    {
      name: 'office_update',
      description:
        'Check for a newer Droid Office release and, with install: true, download it and restart the Mac app into it. Workers normally keep running through the restart; a release that would restart their terminals is refused unless restartTerminals is true. Call without install to read progress, a failed install, or the version now running.',
      inputSchema: z.object({
        install: z.boolean().default(false).describe('Install the newest release. Default false only checks.'),
        restartTerminals: z.boolean().default(false).describe('Accept a release that ends every local terminal. Droid workers resume their sessions; shells and background commands stop.'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    },
    (c) => (c.worker.remote ? undefined : 'Only external bots update the office app.'),
    async ({ install, restartTerminals }, _, signal) => {
      try {
        let state = await updates.request({ action: 'status' });
        if (!state.supported) return officeError(state.detail ?? state.title, 'update_unavailable');
        if (state.busy && state.phase !== 'checking') return report(state, RECONNECT);
        // A check would replace the failure the caller is asking about.
        if (!install && state.phase === 'error' && state.canInstall) return officeError(`${state.title}: ${state.detail} Call office_update with install: true to try again.`, 'update_failed');
        state = await check(signal);
        if (state.phase === 'error') return officeError(`${state.title}: ${state.detail}`, 'update_failed');
        if (!state.canInstall || !state.version) return report(state);
        const keepsTerminals = await updates.keepsTerminals(state.version);
        const workers = keepsTerminals ? [] : liveWorkers();
        const impact = keepsTerminals
          ? 'Workers keep running.'
          : `${keepsTerminals === undefined ? 'The office could not confirm that this release keeps terminals running, so it may end' : 'This release ends'} every local terminal${workers.length ? ` (${workers.map((w) => `${w.name}: ${w.status}`).join(', ')})` : ''}. Droid workers resume their sessions; shells and background commands stop.`;
        const facts = { keepsTerminals: keepsTerminals ?? null, ...(keepsTerminals ? {} : { workers }) };
        if (!install)
          return officeResult(`Droid Office ${state.version} is available; ${state.currentVersion} is running. ${impact} Call office_update with install: true${keepsTerminals ? '' : ' and restartTerminals: true'} to install it.`, {
            currentVersion: state.currentVersion,
            phase: state.phase,
            version: state.version,
            ...facts,
          });
        if (!keepsTerminals && !restartTerminals) return officeError(`Nothing was installed. ${impact} Wait for work to finish, or pass restartTerminals: true to accept this.`, 'restarts_terminals');
        if (signal.aborted) return officeError('Request cancelled; nothing was installed.');
        return report(await updates.request({ action: 'install', version: state.version }), `${impact} ${RECONNECT}`, facts);
      } catch (err) {
        if (signal.aborted) return officeError('Request cancelled; nothing was installed.');
        return officeError(`${(err as Error).message} Call office_update without install to read the current state.`, 'update_failed');
      }
    },
  );
}
