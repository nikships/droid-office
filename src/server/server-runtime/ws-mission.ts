import { WebSocket } from 'ws';
import { isAgentEffort } from '../../shared/protocol.js';
import { ORCHESTRATOR_ID, type OrchestratorSettings } from '../../shared/mission-control.js';
import { GUEST_ORCHESTRATOR_BLOCKED } from '../../shared/guest-policy.js';
import { str, num, imageIds } from './validation.js';

import type { ClientTransport, ToastAll, Warn, FloorOf } from './runtime-types.js';
import type { WorkerThreadReader } from '../worker-thread.js';
import type { ThreadWatchHub } from '../thread-watch.js';
import type { Orchestrator } from '../orchestrator.js';
import type { Answers } from '../answers.js';
import type { WsAction } from './ws-types.js';
import type { ClientMsg } from '../../shared/protocol.js';
import type { createThreadActions } from './ws-thread-actions.js';

interface MissionHandlerDependencies {
  transport: Pick<ClientTransport, 'sendTo'>;
  floorOf: FloorOf;
  orchestrator: Orchestrator;
  warn: Warn;
  answers: Answers;
  workerThreads: WorkerThreadReader;
  threadWatches: ThreadWatchHub;
  toastAll: ToastAll;
  threadActions: ReturnType<typeof createThreadActions>;
}

export function createMissionHandler({ transport: { sendTo }, floorOf, orchestrator, warn, answers, workerThreads, threadWatches, toastAll, threadActions }: MissionHandlerDependencies) {
  return (action: WsAction, msg: ClientMsg, workerTarget = false) => {
    const { c, done, defer, unanswered, stop, who } = action;
    const promptOrchestrator = (m: { prompt: string; images?: string[]; queue?: boolean }) => {
      const images = imageIds(m.images);
      const at = floorOf(c);
      const blocked = c.guest ? orchestrator.blocked()?.why : undefined;
      const finish = (said: string | undefined) => {
        // What blocks it is the owner's setup (their sign-in, their model's subscription): a guest gets one fixed line.
        const err = blocked !== undefined && said === blocked ? GUEST_ORCHESTRATOR_BLOCKED : said;
        if (!err) orchestrator.workers.unstage(images);
        warn(c, err);
        done(err, ORCHESTRATOR_ID);
      };
      if (orchestrator.workers.daemonSession(ORCHESTRATOR_ID)) {
        defer();
        void orchestrator.promptAsync(str(m.prompt, 20000), images, m.queue === true, at && { name: at.def.name, dir: at.dir }).then(
          (said) => finish(said),
          (e: unknown) => finish(e instanceof Error ? e.message : 'The prompt could not be delivered.'),
        );
        return;
      }
      finish(orchestrator.prompt(str(m.prompt, 20000), images, m.queue === true, at && { name: at.def.name, dir: at.dir }));
    };
    const interruptOrchestrator = () => done(orchestrator.interrupt() ? undefined : 'The Orchestrator isn’t in the middle of a turn. Nothing was stopped.');
    if (workerTarget) {
      const orch = orchestrator.workers;
      const { handleWorkerQueue, handleWorkerRewind, handleWorkerSetting, handleWorkerSide, handleWorkerHandoff, handleWorkerDaemon } = threadActions(action);
      switch (msg.t) {
        case 'worker.attach': {
          // Guests have no terminal stream: they open the Orchestrator for its Thread.
          if (msg.stream === false || c.guest) {
            if (!orch.open(ORCHESTRATOR_ID, c.id, !c.guest)) return done('The Orchestrator has no terminal yet. Send it a prompt first.');
            c.attached.add(ORCHESTRATOR_ID);
            c.stale.delete(ORCHESTRATOR_ID);
            return done();
          }
          const snap = orch.attach(ORCHESTRATOR_ID, c.id, !c.guest);
          if (!snap) return done('The Orchestrator has no terminal yet. Send it a prompt first.');
          c.attached.add(ORCHESTRATOR_ID);
          sendTo(c, { t: 'term.snapshot', workerId: ORCHESTRATOR_ID, ...snap });
          return done();
        }
        case 'worker.detach':
          c.attached.delete(ORCHESTRATOR_ID);
          orch.detach(ORCHESTRATOR_ID, c.id);
          return done();
        case 'worker.prompt':
          return promptOrchestrator(msg);
        case 'worker.interrupt':
          return interruptOrchestrator();
        case 'worker.answer': {
          const hasChoice = typeof msg.choice === 'number';
          const hasChoices = Array.isArray(msg.choices);
          const hasText = typeof msg.text === 'string';
          if (msg.choices !== undefined && !hasChoices) return done('Send checkbox selections as numbered choices.');
          if (hasChoice ? hasChoices || hasText : !hasChoices && !hasText) return done('Send one choice, a checkbox selection, or a typed answer.');
          defer();
          void answers
            .answer(ORCHESTRATOR_ID, msg.menu, hasChoice ? { choice: msg.choice } : { ...(hasChoices ? { choices: msg.choices } : {}), ...(hasText ? { text: str(msg.text, 20000) } : {}) }, {
              worker: () => orch.get(ORCHESTRATOR_ID),
              lines: () => orch.screenLines(ORCHESTRATOR_ID),
              menu: () => orch.screenMenu(ORCHESTRATOR_ID),
              write: (data) => orch.write(ORCHESTRATOR_ID, data),
              live: () => c.ws.readyState === WebSocket.OPEN,
            })
            .then(
              (error) => done(error, ORCHESTRATOR_ID),
              () => done('The answer could not be verified. Check the terminal.'),
            );
          return;
        }
        case 'term.input':
          if (!c.attached.has(ORCHESTRATOR_ID)) return done('Open the Orchestrator first. Nothing was typed.');
          return done(orch.write(ORCHESTRATOR_ID, str(msg.data, 64 * 1024)) ? undefined : 'The Orchestrator is not running. Nothing was typed.');
        case 'term.resize': {
          const before = orch.targetSize(ORCHESTRATOR_ID);
          if (!c.attached.has(ORCHESTRATOR_ID) || !before) return unanswered();
          const size = { cols: before.cols, rows: before.rows };
          orch.resize(ORCHESTRATOR_ID, num(msg.cols), num(msg.rows));
          const after = orch.targetSize(ORCHESTRATOR_ID);
          if (after) c.phoneSizes?.resized(ORCHESTRATOR_ID, size, after);
          return unanswered();
        }
        case 'thread.read': {
          const request = str(msg.request, 128);
          const before = typeof msg.before === 'number' ? msg.before : undefined;
          const child = str(msg.child, 160) || undefined;
          const have = str(msg.have, 64) || undefined;
          const reply = { t: 'thread.snapshot' as const, workerId: ORCHESTRATOR_ID, request, ...(before !== undefined ? { before } : {}), ...(child ? { child } : {}) };
          const none = (error: string) => sendTo(c, { ...reply, entries: [], hasMore: false, error });
          const source = orch.threadSession(ORCHESTRATOR_ID);
          const busy = orch.threadBusy(ORCHESTRATOR_ID);
          if (msg.before !== undefined && (before === undefined || !Number.isSafeInteger(before) || before < 0)) none('Invalid conversation page.');
          else if (!source) none('The Orchestrator has no conversation yet.');
          else
            void (async () => {
              const selected = child ? await workerThreads.childSession(source, child) : source;
              if (!selected) return none('That subagent conversation does not belong to the Orchestrator.');
              const page = await workerThreads.read(selected, before, busy);
              if (orch.threadSession(ORCHESTRATOR_ID)?.sessionId !== source.sessionId) return none('The Orchestrator’s conversation changed. Read the thread again.');
              sendTo(c, threadWatches ? threadWatches.prepareReadReply(c.id, ORCHESTRATOR_ID, request, page, busy, { before, child, have }) : { ...reply, ...page });
            })();
          return unanswered();
        }
        case 'thread.watch':
          if (typeof msg.on !== 'boolean') return stop('Send {"on": true} or {"on": false}.');
          threadWatches?.watch(c.id, ORCHESTRATOR_ID, msg.on, str(msg.child, 160) || undefined, {
            have: str(msg.have, 64) || undefined,
          });
          return done(undefined, ORCHESTRATOR_ID);
        case 'worker.queue':
          return handleWorkerQueue(orch.get(ORCHESTRATOR_ID) ? { wid: ORCHESTRATOR_ID, workers: orch } : undefined, msg);
        case 'worker.rewind': {
          const info = orch.get(ORCHESTRATOR_ID);
          return handleWorkerRewind(info ? { wid: ORCHESTRATOR_ID, name: info.name, workers: orch } : undefined, msg);
        }
        case 'worker.setting':
          return handleWorkerSetting(orch.get(ORCHESTRATOR_ID) ? { wid: ORCHESTRATOR_ID, workers: orch } : undefined, msg);
        case 'worker.side':
          return handleWorkerSide(orch.get(ORCHESTRATOR_ID) ? { wid: ORCHESTRATOR_ID, workers: orch } : undefined);
        case 'worker.handoff':
          return handleWorkerHandoff(orch.get(ORCHESTRATOR_ID) ? { wid: ORCHESTRATOR_ID, workers: orch } : undefined, msg);
        case 'worker.daemon.settings':
        case 'worker.daemon.prompt_reply':
        case 'worker.daemon.queue':
        case 'worker.daemon.context':
        case 'worker.daemon.compact':
        case 'worker.daemon.rewind_info':
        case 'worker.daemon.rewind':
        case 'worker.daemon.mcp_list':
        case 'worker.daemon.mcp_toggle':
        case 'worker.daemon.mcp_tools':
        case 'worker.daemon.mcp_tool_toggle':
        case 'worker.daemon.mcp_auth':
        case 'worker.daemon.mcp_manage':
        case 'worker.daemon.skills_list':
        case 'worker.daemon.skill_toggle':
        case 'worker.daemon.commands_list':
        case 'worker.daemon.rename':
        case 'worker.daemon.kill_bg':
        case 'worker.daemon.retry_setup':
          return handleWorkerDaemon(orch.get(ORCHESTRATOR_ID) ? { wid: ORCHESTRATOR_ID, workers: orch } : undefined, msg);
        default:
          return done('The Orchestrator works from Mission Control: it has no desk, worktree or changes of its own.');
      }
    }
    switch (msg.t) {
      case 'orchestrator.prompt':
        return promptOrchestrator(msg);
      case 'orchestrator.interrupt':
        interruptOrchestrator();
        break;
      case 'orchestrator.reset':
        threadWatches?.unwatchWorker(ORCHESTRATOR_ID);
        orchestrator.reset();
        toastAll(`${who} started a new conversation with the Orchestrator`);
        done();
        break;
      case 'orchestrator.set': {
        const s = (msg.settings ?? {}) as Partial<OrchestratorSettings>;
        if (typeof s.on !== 'boolean') return stop('Send the Orchestrator’s settings: {"on": true}');
        const model = typeof s.model === 'string' && s.model.trim() ? str(s.model.trim(), 128) : undefined;
        const effort = isAgentEffort(s.effort) ? s.effort : undefined;
        const err = orchestrator.set({ on: s.on, ...(model ? { model } : {}), ...(effort ? { effort } : {}) });
        if (err) return stop(err);
        done();
        break;
      }
    }
    unanswered();
  };
}
