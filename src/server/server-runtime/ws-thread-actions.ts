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
  return ({ c, done, stop, defer, refuse }: WsAction) => {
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

    return { handleWorkerQueue, handleWorkerRewind, handleWorkerSetting, handleWorkerSide };
  };
}
