import { linearPriority } from '../../shared/linear.js';
import { str, repoOf } from './validation.js';
import type { WsDomain } from './ws-types.js';
import { MODEL_MAX } from './ws-validation.js';

import type { Floor } from '../floor.js';
import type { ClientTransport, ToastAll, ToastFloor, FloorOf, WorkerFloor } from './runtime-types.js';
import type { JiraOffice } from '../jira.js';
import type { LinearOffice } from '../linear.js';
import type { WorkerRouting } from './ws-worker-routing.js';
import type { createBoardCommands } from './board-commands.js';

interface BoardsDependencies {
  linearConnectionChanged: () => void;
  transport: Pick<ClientTransport, 'sendTo'>;
  routing: Pick<WorkerRouting, 'worker'>;
  floors: Map<string, Floor>;
  handleBoardCommand: ReturnType<typeof createBoardCommands>;
  jira: JiraOffice;
  toastAll: ToastAll;
  toastFloor: ToastFloor;
  floorOf: FloorOf;
  linear: LinearOffice;
  workerFloor: WorkerFloor;
}

export function createBoardsHandler({ transport: { sendTo }, routing: { worker }, floors, handleBoardCommand, jira, toastAll, toastFloor, floorOf, linear, workerFloor, linearConnectionChanged }: BoardsDependencies) {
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
      case 'linear.connect': {
        void linear.connect(str(msg.key, 300), who).then((error) => {
          sendTo(c, { t: 'linear.setup', step: 'connect', ok: !error, error });
          if (error) return;
          console.log(`  ${who} connected the office to Linear (${linear.connection()?.workspace})`);
          toastAll(`◆ ${who} connected the office to Linear: ${linear.connection()?.workspace}`);
          linearConnectionChanged();
        });
        break;
      }
      case 'linear.disconnect': {
        if (!linear.connection()) break;
        linear.disconnect();
        console.log(`  ${who} disconnected the office from Linear`);
        toastAll(`${who} disconnected the office from Linear`);
        linearConnectionChanged();
        break;
      }
      case 'linear.team': {
        const floor = here();
        if (!floor) break;
        const team = str(msg.team, 100).trim();
        const error = floor.linear.setTeam(team, str(msg.project, 100).trim() || undefined, who);
        sendTo(c, { t: 'linear.setup', step: 'team', ok: !error, error });
        if (error) break;
        const setup = floor.linear.setup;
        toastFloor(floor, setup ? `◆ ${who} put Linear team ${setup.team.name}${setup.project ? ` (${setup.project.name})` : ''} on this floor` : `${who} took Linear off this floor`);
        break;
      }
      case 'linear.autopilot': {
        const floor = here();
        if (!floor) break;
        const was = floor.linear.autopilot.on;
        const change = {
          ...(typeof msg.on === 'boolean' ? { on: msg.on } : {}),
          ...(Array.isArray(msg.pickup) ? { pickup: msg.pickup.slice(0, 8) } : {}),
          ...(typeof msg.max === 'number' ? { max: msg.max } : {}),
          ...(typeof msg.existing === 'boolean' ? { existing: msg.existing } : {}),
          ...(msg.model !== undefined ? { model: str(msg.model, MODEL_MAX) } : {}),
        };
        const error = floor.linear.setAutopilot(change, who);
        sendTo(c, { t: 'linear.setup', step: 'autopilot', ok: !error, error });
        if (!error && was !== floor.linear.autopilot.on)
          toastFloor(floor, floor.linear.autopilot.on ? `🛰️ ${who} turned on Linear autopilot: new ${floor.linear.setup?.team.key} tickets get a worker of their own` : `${who} turned off Linear autopilot`);
        break;
      }
      case 'linear.create': {
        const floor = here();
        if (!floor) break;
        const priority = linearPriority(msg.priority);
        void floor.linear
          .create({ title: str(msg.title, 250), description: str(msg.description, 20_000), ...(priority !== undefined ? { priority } : {}), state: msg.state === 'backlog' ? 'backlog' : 'unstarted' })
          .then((t) => {
            sendTo(c, { t: 'linear.setup', step: 'create', ok: true, identifier: t.identifier });
            console.log(`  ${who} wrote ${t.identifier} in Linear: ${t.title}`);
          })
          .catch((err) => sendTo(c, { t: 'linear.setup', step: 'create', ok: false, error: (err as Error).message }));
        break;
      }
      case 'linear.refresh': {
        void linear.refreshTeams(true);
        void floorOf(c)?.linear.refresh(true);
        break;
      }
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
