import { splitImages } from '../../shared/drops.js';
import type { ClientMsg } from '../../shared/protocol.js';
import type { DroidSetting } from '../worker-settings.js';
import { str } from './validation.js';

import type { ClientTransport } from './runtime-types.js';
import type { DroidCatalogue } from '../droid-models.js';
import type { WorkerThreadReader } from '../worker-thread.js';
import type { ThreadWatchHub } from '../thread-watch.js';
import type { WsAction } from './ws-types.js';
import type { WorkerManager } from '../workers.js';

interface ThreadActionDependencies {
  sendTo: ClientTransport['sendTo'];
  workerThreads: WorkerThreadReader;
  threadWatches: ThreadWatchHub;
  droidModels: DroidCatalogue;
}

export function createThreadActions({ sendTo, workerThreads, threadWatches, droidModels }: ThreadActionDependencies) {
  return ({ c, requestId, done, stop, defer, refuse }: WsAction) => {
    const handleWorkerQueue = (target: { wid: string; workers: WorkerManager } | undefined, m: Extract<ClientMsg, { t: 'worker.queue' }>) => {
      if (!target) return done('No such worker');
      const action = m.action;
      if (action !== 'promote' && action !== 'delete' && action !== 'clear') return stop('Unknown queue action.');
      const rawIndex = typeof m.index === 'number' && Number.isSafeInteger(m.index) && m.index > 0 ? m.index : undefined;
      const text = str(m.text, 20000) || undefined;
      const group = m.group === 'steering' || m.group === 'queued' ? m.group : undefined;
      const items = target.workers.queueState(target.wid)?.items ?? [];
      let index: number | undefined;
      if (action !== 'clear') {
        const delivery = group === 'queued' ? 'after_turn' : group === 'steering' ? 'steering' : undefined;
        const pool = delivery ? items.filter((item) => item.source === 'droid' && item.delivery === delivery) : items;
        let selected = rawIndex !== undefined ? (delivery ? pool[rawIndex - 1] : items.find((item) => item.index === rawIndex)) : undefined;
        if (text) {
          const matchesText = (candidate: string) => candidate === text || splitImages(candidate)?.text === text;
          if (!selected && rawIndex === undefined) {
            const matches = pool.filter((item) => matchesText(item.text));
            if (matches.length === 1) selected = matches[0];
          }
          if (!selected || !matchesText(selected.text)) return stop('That queued message changed. Read the queue again.');
        }
        if (delivery && (!selected || selected.delivery !== delivery)) {
          return stop('That queued message changed groups. Read the queue again.');
        }
        index = selected?.index ?? (delivery ? undefined : rawIndex);
        if (index === undefined) return stop('Choose a queued message first.');
      }
      defer();
      void (async () => {
        const result = action === 'promote' ? await target.workers.promoteQueue(target.wid, { index }) : await target.workers.clearQueue(target.wid, action === 'delete' ? index : undefined);
        if (result.error) return refuse(result.error);
        done(undefined, target.wid);
      })();
    };
    const handleWorkerRewind = (target: { wid: string; name: string; workers: WorkerManager } | undefined, m: Extract<ClientMsg, { t: 'worker.rewind' }>) => {
      const entryId = str(m.entryId, 180);
      const files = Array.isArray(m.files)
        ? m.files
            .slice(0, 200)
            .map((file) => str(file, 1000))
            .filter(Boolean)
        : [];
      const restore = m.restore === 'files' ? 'files' : m.restore === 'choose' ? { files } : 'conversation';
      const reply = (ok: boolean, error?: string, text?: string, note?: string) => {
        const sessionId = target?.workers.threadSession(target.wid)?.sessionId;
        sendTo(c, { t: 'worker.rewound', workerId: target?.wid ?? str(m.workerId, 32), entryId, ok, ...(sessionId ? { sessionId } : {}), ...(text ? { text } : {}), ...(error ? { error } : {}), ...(note ? { note } : {}) });
      };
      if (!target || !entryId) {
        const error = 'No such worker or conversation entry.';
        reply(false, error);
        return stop(error);
      }
      const source = target.workers.threadSession(target.wid);
      if (!source) {
        const error = `${target.name} has no conversation to rewind.`;
        reply(false, error);
        return refuse(error);
      }
      defer();
      void (async () => {
        const point = await workerThreads.rewindPoint(source, entryId);
        if (!point) {
          const error = 'That user message is no longer in the active conversation.';
          reply(false, error);
          refuse(error);
          return;
        }
        threadWatches?.notifyWorker(target.wid);
        const result = await target.workers.rewind(target.wid, entryId, source.sessionId, point, restore);
        threadWatches?.notifyWorker(target.wid);
        if (!result.ok) {
          const error = `Failed to rewind conversation: ${result.error ?? 'Droid did not finish the rewind.'}`;
          reply(false, error);
          refuse(error);
          return;
        }
        reply(true, undefined, point.text, result.note);
        done(undefined, target.wid, result.note);
      })().catch((err: unknown) => {
        const error = `Failed to rewind conversation: ${err instanceof Error ? err.message : String(err)}`;
        reply(false, error);
        refuse(error);
      });
    };
    const handleWorkerSetting = (target: { wid: string; workers: WorkerManager } | undefined, m: Extract<ClientMsg, { t: 'worker.setting' }>) => {
      if (!target) return done('No such worker');
      const value = str(m.value, 120);
      const effort = str(m.effort, 40) || undefined;
      let want: DroidSetting | undefined;
      if (m.setting === 'effort' && /^[a-z]{2,16}$/.test(value)) want = { setting: 'effort', value };
      if (!want && (m.setting !== 'model' || !value)) return stop('Choose a reasoning effort or model.');
      defer();
      void (async () => {
        if (!want) {
          const catalogue = droidModels.peek() ?? (await droidModels.get().catch(() => undefined));
          const name = catalogue?.models.find((model) => model.id === value)?.displayName;
          if (!name) return refuse('That model is not one Droid offers here.');
          want = { setting: 'model', name, ...(effort ? { effort } : {}) };
        }
        const error = await target.workers.setting(target.wid, want);
        threadWatches?.notifyWorker(target.wid);
        if (error) return refuse(error);
        done(undefined, target.wid);
      })().catch((err: unknown) => refuse(err instanceof Error ? err.message : String(err)));
    };
    const handleWorkerSide = (target: { wid: string; workers: WorkerManager } | undefined) => {
      if (!target) return done('No such worker');
      const error = target.workers.closeSideChat(target.wid);
      if (error) return refuse(error);
      done(undefined, target.wid);
    };

    const handleWorkerHandoff = (target: { wid: string; workers: WorkerManager } | undefined, m: Extract<ClientMsg, { t: 'worker.handoff' }>) => {
      if (!target) return done('No such worker');
      const to = m.to === 'pty' || m.to === 'daemon' ? m.to : undefined;
      if (!to) return stop('Choose a valid runtime target ("pty" or "daemon").');
      defer();
      void target.workers.handOff(target.wid, to, { interrupt: m.interrupt === true }).then(
        (res) => {
          if (!res.ok) {
            if (res.code !== 'busy') refuse(res.error);
            else done(res.error, target.wid, undefined, res.code);
            return;
          }
          threadWatches?.notifyLive(target.wid, true);
          threadWatches?.notifyWorker(target.wid);
          done(undefined, target.wid);
        },
        (err: unknown) => refuse(err instanceof Error ? err.message : String(err)),
      );
    };

    const handleWorkerDaemon = (
      target: { wid: string; workers: WorkerManager } | undefined,
      m: Extract<
        ClientMsg,
        | { t: 'worker.daemon.settings' }
        | { t: 'worker.daemon.prompt_reply' }
        | { t: 'worker.daemon.queue' }
        | { t: 'worker.daemon.context' }
        | { t: 'worker.daemon.compact' }
        | { t: 'worker.daemon.rewind_info' }
        | { t: 'worker.daemon.rewind' }
        | { t: 'worker.daemon.mcp_list' }
        | { t: 'worker.daemon.mcp_toggle' }
        | { t: 'worker.daemon.mcp_tools' }
        | { t: 'worker.daemon.mcp_tool_toggle' }
        | { t: 'worker.daemon.mcp_auth' }
        | { t: 'worker.daemon.mcp_manage' }
        | { t: 'worker.daemon.skills_list' }
        | { t: 'worker.daemon.skill_toggle' }
        | { t: 'worker.daemon.commands_list' }
        | { t: 'worker.daemon.rename' }
        | { t: 'worker.daemon.kill_bg' }
        | { t: 'worker.daemon.retry_setup' }
      >,
    ) => {
      if (!target) return done('No such worker');
      const wid = target.wid;
      const req = requestId ? { requestId } : {};

      if (m.t === 'worker.daemon.retry_setup') {
        defer();
        void target.workers.daemonRetrySetup(wid).then(
          (res) => (res.ok ? done(undefined, wid) : refuse(res.error ?? 'Worktree setup failed')),
          (err: unknown) => refuse(err instanceof Error ? err.message : String(err)),
        );
        return;
      }

      const rejectDaemon = (error: string) => {
        if (m.t === 'worker.daemon.context') sendTo(c, { t: 'worker.daemon.context', workerId: wid, ...req, error });
        else if (m.t === 'worker.daemon.compact') sendTo(c, { t: 'worker.daemon.compacted', workerId: wid, ...req, ok: false, error });
        else if (m.t === 'worker.daemon.rewind_info') sendTo(c, { t: 'worker.daemon.rewind_info', workerId: wid, ...req, messageId: str(m.messageId, 180), error });
        else if (m.t === 'worker.daemon.rewind') sendTo(c, { t: 'worker.daemon.rewound', workerId: wid, ...req, messageId: str(m.messageId, 180), ok: false, error });
        else if (m.t === 'worker.daemon.mcp_list') sendTo(c, { t: 'worker.daemon.mcp_list', workerId: wid, ...req, servers: [], summary: { connected: 0, total: 0, needsAuth: 0, failing: 0 }, error });
        else if (m.t === 'worker.daemon.mcp_tools') sendTo(c, { t: 'worker.daemon.mcp_tools', workerId: wid, ...req, ...(m.serverName ? { serverName: str(m.serverName, 160) } : {}), tools: [], error });
        else if (m.t === 'worker.daemon.mcp_auth') sendTo(c, { t: 'worker.daemon.mcp_auth', workerId: wid, ...req, serverName: str(m.serverName, 160), outcome: 'failed', error });
        else if (m.t === 'worker.daemon.skills_list') sendTo(c, { t: 'worker.daemon.skills_list', workerId: wid, ...req, skills: [], error });
        else if (m.t === 'worker.daemon.commands_list') sendTo(c, { t: 'worker.daemon.commands_list', workerId: wid, ...req, commands: [], error });
        return refuse(error);
      };

      if (target.workers.handingOff(wid)) {
        return rejectDaemon('This worker is switching runtimes. Try again in a moment.');
      }

      const ds = target.workers.daemonSession(wid);
      if (!ds) {
        return rejectDaemon('This worker is not running on the native daemon runtime.');
      }

      defer();
      void (async () => {
        switch (m.t) {
          case 'worker.daemon.settings': {
            const modelId = typeof m.modelId === 'string' && m.modelId.trim() ? str(m.modelId.trim(), 160) : undefined;
            const reasoningEffort = typeof m.reasoningEffort === 'string' && /^[a-z]{2,16}$/.test(m.reasoningEffort) ? m.reasoningEffort : undefined;
            const interactionMode = m.interactionMode === 'auto' || m.interactionMode === 'spec' ? m.interactionMode : undefined;
            if (!modelId && !reasoningEffort && !interactionMode) return stop('Choose a model, reasoning effort, or mode to update.');
            await ds.updateSettings({ modelId, reasoningEffort, interactionMode });
            done(undefined, wid);
            return;
          }
          case 'worker.daemon.prompt_reply': {
            const promptRequestId = str(m.promptRequestId, 180);
            if (!promptRequestId) return stop('Missing prompt request id.');
            if (m.kind !== 'ask_user' && m.kind !== 'permission' && m.kind !== 'pick_options') return stop('Invalid prompt reply kind.');
            await ds.replyPrompt(promptRequestId, m.kind, m.payload);
            done(undefined, wid);
            return;
          }
          case 'worker.daemon.queue': {
            const queueRequestId = str(m.queueRequestId, 180);
            if (!queueRequestId) return stop('Missing queued message id.');
            if (m.action !== 'steer' && m.action !== 'queue' && m.action !== 'delete') return stop('Invalid queue action.');
            await ds.resolveQueue(queueRequestId, m.action);
            done(undefined, wid);
            return;
          }
          case 'worker.daemon.context': {
            try {
              const breakdown = await ds.getContextBreakdown();
              sendTo(c, { t: 'worker.daemon.context', workerId: wid, ...req, breakdown });
              done(undefined, wid);
            } catch (err) {
              const error = err instanceof Error ? err.message : String(err);
              sendTo(c, { t: 'worker.daemon.context', workerId: wid, ...req, error });
              refuse(error);
            }
            return;
          }
          case 'worker.daemon.compact': {
            const customInstructions = typeof m.customInstructions === 'string' && m.customInstructions.trim() ? str(m.customInstructions.trim(), 4000) : undefined;
            try {
              const res = await ds.compact(customInstructions);
              sendTo(c, {
                t: 'worker.daemon.compacted',
                workerId: wid,
                ...req,
                ok: true,
                ...(res.newSessionId ? { newSessionId: res.newSessionId } : {}),
                ...(res.removedCount !== undefined ? { removedCount: res.removedCount } : {}),
              });
              threadWatches?.notifyWorker(wid);
              done(undefined, wid);
            } catch (err) {
              const error = err instanceof Error ? err.message : String(err);
              sendTo(c, { t: 'worker.daemon.compacted', workerId: wid, ...req, ok: false, error });
              refuse(error);
            }
            return;
          }
          case 'worker.daemon.rewind_info': {
            const messageId = str(m.messageId, 180);
            if (!messageId) return stop('Missing message id.');
            try {
              const source = target.workers.threadSession(wid);
              const resolvedId = source ? await workerThreads.daemonRewindMessageId(source, messageId) : undefined;
              if (!resolvedId) {
                const error = 'That user message is no longer in the active conversation.';
                sendTo(c, { t: 'worker.daemon.rewind_info', workerId: wid, ...req, messageId, error });
                refuse(error);
                return;
              }
              const info = await ds.getRewindInfo(resolvedId);
              sendTo(c, { t: 'worker.daemon.rewind_info', workerId: wid, ...req, messageId, info });
              done(undefined, wid);
            } catch (err) {
              const error = err instanceof Error ? err.message : String(err);
              sendTo(c, { t: 'worker.daemon.rewind_info', workerId: wid, ...req, messageId, error });
              refuse(error);
            }
            return;
          }
          case 'worker.daemon.rewind': {
            const messageId = str(m.messageId, 180);
            if (!messageId) return stop('Missing message id.');
            const rawRestore = Array.isArray(m.filesToRestore) ? m.filesToRestore.slice(0, 200) : [];
            const rawDelete = Array.isArray(m.filesToDelete) ? m.filesToDelete.slice(0, 200) : [];
            const forkTitle = str(m.forkTitle, 200) || 'Rewound conversation';
            const runGated = typeof ds.withSessionGate === 'function' ? ds.withSessionGate.bind(ds) : <T>(fn: () => Promise<T>) => fn();
            try {
              await runGated(async () => {
                const pinnedSessionId = ds.sessionId;
                const checkPinned = (): string | undefined => {
                  if (target.workers.handingOff(wid) || target.workers.daemonSession(wid) !== ds || ds.sessionId !== pinnedSessionId) {
                    return 'The active conversation changed before rewind could run. Refresh and try again.';
                  }
                  return undefined;
                };
                const initialStale = checkPinned();
                if (initialStale) {
                  sendTo(c, { t: 'worker.daemon.rewound', workerId: wid, ...req, messageId, ok: false, error: initialStale });
                  refuse(initialStale);
                  return;
                }
                const source = target.workers.threadSession(wid);
                const resolvedId = source && source.sessionId === pinnedSessionId ? await workerThreads.daemonRewindMessageId(source, messageId) : undefined;
                const afterResolveStale = checkPinned();
                if (afterResolveStale) {
                  sendTo(c, { t: 'worker.daemon.rewound', workerId: wid, ...req, messageId, ok: false, error: afterResolveStale });
                  refuse(afterResolveStale);
                  return;
                }
                if (!resolvedId) {
                  const error = 'That user message is no longer in the active conversation.';
                  sendTo(c, { t: 'worker.daemon.rewound', workerId: wid, ...req, messageId, ok: false, error });
                  refuse(error);
                  return;
                }
                const rewindInfo = await ds.getRewindInfo(resolvedId);
                const afterInfoStale = checkPinned();
                if (afterInfoStale) {
                  sendTo(c, { t: 'worker.daemon.rewound', workerId: wid, ...req, messageId, ok: false, error: afterInfoStale });
                  refuse(afterInfoStale);
                  return;
                }
                const availableByPath = new Map(rewindInfo.availableFiles.map((f) => [f.filePath, f]));
                const createdSet = new Set(rewindInfo.createdFiles.map((f) => f.filePath));
                const seenRestore = new Set<string>();
                const filesToRestore = [];
                for (const item of rawRestore) {
                  const filePath = typeof item?.filePath === 'string' ? item.filePath : '';
                  const authoritative = filePath ? availableByPath.get(filePath) : undefined;
                  if (!authoritative) {
                    const error = 'One or more selected files are not valid rewind restore targets.';
                    sendTo(c, { t: 'worker.daemon.rewound', workerId: wid, ...req, messageId, ok: false, error });
                    refuse(error);
                    return;
                  }
                  if (!seenRestore.has(filePath)) {
                    seenRestore.add(filePath);
                    filesToRestore.push(authoritative);
                  }
                }
                const seenDelete = new Set<string>();
                const filesToDelete: { filePath: string }[] = [];
                for (const item of rawDelete) {
                  const filePath = typeof item?.filePath === 'string' ? item.filePath : '';
                  if (!filePath || !createdSet.has(filePath)) {
                    const error = 'One or more selected files are not valid rewind delete targets.';
                    sendTo(c, { t: 'worker.daemon.rewound', workerId: wid, ...req, messageId, ok: false, error });
                    refuse(error);
                    return;
                  }
                  if (!seenDelete.has(filePath)) {
                    seenDelete.add(filePath);
                    filesToDelete.push({ filePath });
                  }
                }
                const res = await ds.executeRewind({ messageId: resolvedId, filesToRestore, filesToDelete, forkTitle, expectedSessionId: pinnedSessionId });
                sendTo(c, {
                  t: 'worker.daemon.rewound',
                  workerId: wid,
                  ...req,
                  messageId,
                  ok: true,
                  ...(res.newSessionId ? { newSessionId: res.newSessionId } : {}),
                  ...(res.restoredCount !== undefined ? { restoredCount: res.restoredCount } : {}),
                  ...(res.deletedCount !== undefined ? { deletedCount: res.deletedCount } : {}),
                  ...(res.failedRestoreCount !== undefined ? { failedRestoreCount: res.failedRestoreCount } : {}),
                  ...(res.failedDeleteCount !== undefined ? { failedDeleteCount: res.failedDeleteCount } : {}),
                });
                threadWatches?.notifyWorker(wid);
                done(undefined, wid);
              });
            } catch (err) {
              const error = err instanceof Error ? err.message : String(err);
              sendTo(c, { t: 'worker.daemon.rewound', workerId: wid, ...req, messageId, ok: false, error });
              refuse(error);
            }
            return;
          }
          case 'worker.daemon.mcp_list': {
            try {
              const res = await ds.listMcpServers();
              sendTo(c, { t: 'worker.daemon.mcp_list', workerId: wid, ...req, servers: res.servers, summary: res.summary });
              done(undefined, wid);
            } catch (err) {
              const error = err instanceof Error ? err.message : String(err);
              sendTo(c, { t: 'worker.daemon.mcp_list', workerId: wid, ...req, servers: [], summary: { connected: 0, total: 0, needsAuth: 0, failing: 0 }, error });
              refuse(error);
            }
            return;
          }
          case 'worker.daemon.mcp_toggle': {
            const serverName = str(m.serverName, 160);
            if (!serverName || typeof m.enabled !== 'boolean') return stop('Provide serverName and enabled boolean.');
            await ds.toggleMcpServer(serverName, m.enabled);
            done(undefined, wid);
            return;
          }
          case 'worker.daemon.mcp_tools': {
            const serverName = typeof m.serverName === 'string' && m.serverName.trim() ? str(m.serverName.trim(), 160) : undefined;
            try {
              const tools = await ds.listMcpTools(serverName);
              sendTo(c, { t: 'worker.daemon.mcp_tools', workerId: wid, ...req, ...(serverName ? { serverName } : {}), tools });
              done(undefined, wid);
            } catch (err) {
              const error = err instanceof Error ? err.message : String(err);
              sendTo(c, { t: 'worker.daemon.mcp_tools', workerId: wid, ...req, ...(serverName ? { serverName } : {}), tools: [], error });
              refuse(error);
            }
            return;
          }
          case 'worker.daemon.mcp_tool_toggle': {
            const serverName = str(m.serverName, 160);
            const toolName = str(m.toolName, 200);
            if (!serverName || !toolName || typeof m.enabled !== 'boolean') return stop('Provide serverName, toolName, and enabled boolean.');
            await ds.toggleMcpTool(serverName, toolName, m.enabled);
            done(undefined, wid);
            return;
          }
          case 'worker.daemon.mcp_auth': {
            const serverName = str(m.serverName, 160);
            if (!serverName) return stop('Provide serverName.');
            if (m.action !== 'start' && m.action !== 'submit_code' && m.action !== 'cancel' && m.action !== 'clear') return stop('Invalid MCP auth action.');
            const code = typeof m.code === 'string' && m.code.trim() ? str(m.code.trim(), 2048) : undefined;
            try {
              const res = await ds.mcpAuth(serverName, m.action, code);
              sendTo(c, { t: 'worker.daemon.mcp_auth', workerId: wid, ...req, ...res, serverName });
              done(undefined, wid);
            } catch (err) {
              const error = err instanceof Error ? err.message : String(err);
              sendTo(c, { t: 'worker.daemon.mcp_auth', workerId: wid, ...req, serverName, outcome: 'failed', error });
              refuse(error);
            }
            return;
          }
          case 'worker.daemon.mcp_manage': {
            const serverName = str(m.serverName, 160);
            if (!serverName || (m.action !== 'add' && m.action !== 'remove')) return stop('Provide action ("add" or "remove") and serverName.');
            await ds.mcpManage(m.action, serverName, m.config);
            done(undefined, wid);
            return;
          }
          case 'worker.daemon.skills_list': {
            try {
              const res = await ds.listSkills();
              sendTo(c, {
                t: 'worker.daemon.skills_list',
                workerId: wid,
                ...req,
                skills: res.skills,
                ...(res.projectAvailable !== undefined ? { projectAvailable: res.projectAvailable } : {}),
              });
              done(undefined, wid);
            } catch (err) {
              const error = err instanceof Error ? err.message : String(err);
              sendTo(c, { t: 'worker.daemon.skills_list', workerId: wid, ...req, skills: [], error });
              refuse(error);
            }
            return;
          }
          case 'worker.daemon.skill_toggle': {
            const skillName = str(m.skillName, 160);
            if (!skillName || typeof m.disabled !== 'boolean') return stop('Provide skillName and disabled boolean.');
            await ds.toggleSkill(skillName, m.disabled);
            done(undefined, wid);
            return;
          }
          case 'worker.daemon.commands_list': {
            try {
              const commands = await ds.listCommands();
              sendTo(c, { t: 'worker.daemon.commands_list', workerId: wid, ...req, commands });
              done(undefined, wid);
            } catch (err) {
              const error = err instanceof Error ? err.message : String(err);
              sendTo(c, { t: 'worker.daemon.commands_list', workerId: wid, ...req, commands: [], error });
              refuse(error);
            }
            return;
          }
          case 'worker.daemon.rename': {
            const title = str(m.title, 200);
            if (!title) return stop('Provide a session title.');
            await ds.rename(title);
            done(undefined, wid);
            return;
          }
          case 'worker.daemon.kill_bg': {
            const processId = str(m.processId, 160);
            if (!processId) return stop('Provide a processId.');
            await ds.killBackgroundProcess(processId);
            done(undefined, wid);
            return;
          }
        }
      })().catch((err: unknown) => refuse(err instanceof Error ? err.message : String(err)));
    };

    return { handleWorkerQueue, handleWorkerRewind, handleWorkerSetting, handleWorkerSide, handleWorkerHandoff, handleWorkerDaemon };
  };
}
