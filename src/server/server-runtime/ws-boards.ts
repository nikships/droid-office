import { str, repoOf } from './validation.js';
import type { WsDomain } from './ws-types.js';

import type { Floor } from '../floor.js';
import type { ClientTransport, ToastAll, ToastFloor, FloorOf, WorkerFloor } from './runtime-types.js';
import type { JiraOffice } from '../jira.js';
import type { WorkerRouting } from './ws-worker-routing.js';
import type { createBoardCommands } from './board-commands.js';

interface BoardsDependencies {
  transport: Pick<ClientTransport, 'sendTo'>;
  routing: Pick<WorkerRouting, 'worker'>;
  floors: Map<string, Floor>;
  handleBoardCommand: ReturnType<typeof createBoardCommands>;
  jira: JiraOffice;
  toastAll: ToastAll;
  toastFloor: ToastFloor;
  floorOf: FloorOf;
  workerFloor: WorkerFloor;
}

export function createBoardsHandler({ transport: { sendTo }, routing: { worker }, floors, handleBoardCommand, jira, toastAll, toastFloor, floorOf, workerFloor }: BoardsDependencies) {
  /** Every floor's Jira tab starts over with the office's new connection (or none). */
  const jiraConnectionChanged = () => {
    for (const f of floors.values()) void f.jira.connectionChanged();
  };

  const handleBoards: WsDomain = (action, msg) => {
    const { c, who, here, done, refuse, defer, auditOutcome } = action;
    switch (msg.t) {
      case 'gh.refresh':
      case 'gh.merge':
      case 'gh.comment':
      case 'gh.close':
      case 'gh.labels':
      case 'pipelines.refresh':
      case 'pipelines.detail':
      case 'pipelines.rerun':
      case 'pipelines.cancel':
      case 'pipelines.run':
        handleBoardCommand(c, msg, here, auditOutcome());
        break;
      case 'jira.connect': {
        void jira.connect(str(msg.site, 300), str(msg.email, 254), str(msg.token, 2000), who).then((error) => {
          sendTo(c, { t: 'jira.setup', step: 'connect', ok: !error, error });
          if (error) return;
          console.log(`  ${who} connected the office to Jira at ${jira.connection()?.site}`);
          toastAll(`🎫 ${who} connected the office to Jira`);
          jiraConnectionChanged();
        });
        break;
      }
      case 'jira.disconnect': {
        if (!jira.connection()) break;
        jira.disconnect();
        console.log(`  ${who} disconnected the office from Jira`);
        toastAll(`${who} disconnected the office from Jira`);
        jiraConnectionChanged();
        break;
      }
      case 'jira.epic': {
        const floor = here();
        if (!floor) break;
        if (!str(msg.key, 40).trim()) {
          floor.jira.clearEpic();
          toastFloor(floor, `${who} took the Jira epic off this floor`);
          sendTo(c, { t: 'jira.setup', step: 'epic', ok: true });
          break;
        }
        void floor.jira.setEpic(str(msg.key, 40), who).then((r) => {
          if ('error' in r) return sendTo(c, { t: 'jira.setup', step: 'epic', error: r.error });
          sendTo(c, { t: 'jira.setup', step: 'epic', ok: true });
          toastFloor(floor, `🎫 ${who} put Jira epic ${r.epic.key} on this floor's issue board`);
        });
        break;
      }
      case 'jira.refresh':
        void floorOf(c)?.jira.refresh(true);
        break;
      case 'changes.watch': {
        const w = worker(msg.workerId);
        if (w) w.floor.changes.watch(w.wid, c.id, repoOf(msg.repo));
        break;
      }
      case 'changes.unwatch': {
        const wid = str(msg.workerId, 32);
        // Its worker may have gone home already; stop watching wherever it was.
        for (const f of floors.values()) f.changes.unwatch(wid, c.id, repoOf(msg.repo));
        break;
      }
      case 'changes.diff': {
        const workerId = str(msg.workerId, 32);
        const file = str(msg.path, 4096);
        const repo = repoOf(msg.repo);
        const floor = workerFloor(workerId);
        if (!floor) {
          sendTo(c, { t: 'changes.diff', workerId, repo, path: file, diff: '', truncated: false, error: 'No such worker' });
          break;
        }
        void floor.changes.diff(workerId, file, repo).then((r) => {
          if (typeof r === 'string') sendTo(c, { t: 'changes.diff', workerId, repo, path: file, diff: '', truncated: false, error: r });
          else sendTo(c, { t: 'changes.diff', workerId, repo, path: file, ...r });
        });
        break;
      }
      case 'changes.commit':
      case 'changes.discard':
      case 'changes.pr': {
        const w = worker(msg.workerId);
        if (!w) return done('No such worker');
        const changes = w.floor.changes;
        const repo = repoOf(msg.repo);
        defer();
        let change: Promise<string | undefined>;
        if (msg.t === 'changes.commit') change = changes.commit(w.wid, str(msg.message, 5000), who, repo);
        else if (msg.t === 'changes.discard') change = changes.discard(w.wid, typeof msg.path === 'string' ? str(msg.path, 4096) : undefined, who, repo);
        else change = changes.pullRequest(w.wid, str(msg.title, 300), str(msg.body, 20000), who, repo);
        void change.then(
          (err) => (err ? refuse(err) : done(undefined, w.wid)),
          (err: unknown) => refuse(err instanceof Error ? err.message : 'The office could not confirm the change.'),
        );
        break;
      }
    }
    action.unanswered();
  };
  return handleBoards;
}
