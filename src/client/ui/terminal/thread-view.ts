import type { WorkerInfo } from '../../../shared/protocol';
import { isDaemonRuntime, isHandingOff, isLocalAgentWorker } from '../../daemon-rpc';
import type { Net } from '../../net';
import { store } from '../../state';
import { guestTokenOn } from '../../token';
import { h } from '../dom';
import { icon } from '../icons';
import { mountWorkerThread, type WorkerThread } from '../worker-thread';
import { openRuntimeHandoffModal } from '../worker-thread/handoff-modal';
import { openTeammate, THREAD_VIEW_KEY, threadDrafts } from './state';

export interface DeskThreadController {
  viewSwitch: HTMLElement | null;
  nativeSwitch: HTMLElement | null;
  threadHost: HTMLElement | null;
  isThreadView(): boolean;
  setThreadView(next: 'thread' | 'raw', focus?: boolean): void;
  mount(opts: { net: Net; workerId: string; info: WorkerInfo; host: HTMLElement; onEnterThread: () => void; onEnterRaw: (focus: boolean) => void; onAfterSwitch: () => void }): void;
  update(w: WorkerInfo, up: boolean): void;
  refreshQuestion(w: WorkerInfo): void;
  dispose(): void;
}

export function createDeskThreadController(canThread: boolean): DeskThreadController {
  let thread: WorkerThread | undefined;
  let threadView: boolean | undefined;
  let netRef: Net | undefined;
  let currentWorker: WorkerInfo | undefined;
  let switchFn = (_next: 'thread' | 'raw', _focus = true) => {};

  const requestRaw = () => {
    if (netRef && currentWorker && isDaemonRuntime(currentWorker)) {
      openRuntimeHandoffModal({
        net: netRef,
        worker: currentWorker,
        to: 'pty',
        onSuccess: () => switchFn('raw', true),
      });
      return;
    }
    switchFn('raw');
  };

  const requestNative = () => {
    if (!netRef || !currentWorker || !isLocalAgentWorker(currentWorker)) return;
    openRuntimeHandoffModal({
      net: netRef,
      worker: currentWorker,
      to: 'daemon',
      onSuccess: () => switchFn('thread', false),
    });
  };

  const threadButton = canThread ? h('button.btn.sm', { type: 'button', onclick: () => switchFn('thread') }, 'Thread') : null;
  const rawButton = canThread ? h('button.btn.sm', { type: 'button', onclick: () => requestRaw() }, 'Raw TTY') : null;
  const viewSwitch = canThread ? h('span.seg.term-view', { role: 'group', 'aria-label': 'Worker view' }, threadButton, rawButton) : null;
  const nativeSwitch = canThread
    ? h('button.btn.sm.wt-switch-native', { type: 'button', hidden: true, title: 'Switch to Native Daemon Thread', onclick: () => requestNative() }, icon('sparkles', 12), h('span', {}, 'Switch to Native'))
    : null;
  const threadHost = canThread ? h('div.term-thread-host', { hidden: true }) : null;

  const syncRuntimeButtons = (w: WorkerInfo, up: boolean) => {
    const handingOff = isHandingOff(w);
    if (threadButton) threadButton.disabled = handingOff;
    if (rawButton) rawButton.disabled = handingOff || guestTokenOn();
    if (nativeSwitch) {
      const showNative = !guestTokenOn() && w.runtime === 'pty' && isLocalAgentWorker(w);
      nativeSwitch.hidden = !showNative;
      nativeSwitch.disabled = !up || handingOff;
    }
  };

  return {
    viewSwitch,
    nativeSwitch,
    threadHost,
    isThreadView: () => !!threadView,
    setThreadView: (next, focus = true) => switchFn(next, focus),
    mount({ net, workerId, info, host, onEnterThread, onEnterRaw, onAfterSwitch }) {
      if (!canThread || !threadHost) return;
      netRef = net;
      currentWorker = info;
      const question = h('section.dash-question', { 'aria-label': 'Question requiring input', hidden: true });
      thread = mountWorkerThread(net, {
        worker: info,
        question,
        queueKey: `droid-office.desk-queue:${workerId}`,
        draft: threadDrafts.get(workerId) ?? '',
        onDraft: (text) => (text ? threadDrafts.set(workerId, text) : threadDrafts.delete(workerId)),
        send: async (msg) => {
          const result = await net.request(msg);
          return result.ok ? undefined : (result.error ?? 'The office refused that.');
        },
        screen: () => {
          const s = store.screens.get(workerId);
          return s && Array.from({ length: s.rows }, (_, i) => (s.lines[i] ?? []).map((run) => run[0]).join(''));
        },
        raw: () => requestRaw(),
        openWorker: (id) => openTeammate(id),
        team: () => [...store.workers.values()],
        floor: store.floor ?? undefined,
      });
      threadHost.append(thread.element);
      thread.dropZone(threadHost);
      // Daemon workers open directly in Thread View (no PTY until handed off); guests also have no terminal stream.
      const daemonFirst = isDaemonRuntime(info) || isHandingOff(info);
      const fallback = daemonFirst || guestTokenOn() ? 'thread' : 'raw';
      let saved = fallback;
      if (!daemonFirst) {
        try {
          saved = localStorage.getItem(`${THREAD_VIEW_KEY}${workerId}`) ?? fallback;
        } catch {}
      }
      switchFn = (next, focus = true) => {
        if (!thread || !threadHost || threadView === (next === 'thread')) return;
        threadView = next === 'thread';
        threadHost.hidden = !threadView;
        host.hidden = threadView;
        threadButton?.classList.toggle('on', threadView);
        rawButton?.classList.toggle('on', !threadView);
        threadButton?.setAttribute('aria-pressed', String(threadView));
        rawButton?.setAttribute('aria-pressed', String(!threadView));
        try {
          localStorage.setItem(`${THREAD_VIEW_KEY}${workerId}`, next);
        } catch {}
        if (threadView) {
          onEnterThread();
          thread.activate(true);
        } else {
          thread.activate(false);
          onEnterRaw(focus);
        }
        onAfterSwitch();
      };
      syncRuntimeButtons(info, net.up);
      switchFn(saved === 'raw' || saved === 'thread' ? saved : fallback, false);
    },
    update(w, up) {
      currentWorker = w;
      syncRuntimeButtons(w, up);
      if ((isDaemonRuntime(w) || isHandingOff(w)) && threadView === false) {
        switchFn('thread', false);
      }
      thread?.update(w, up);
    },
    refreshQuestion(w) {
      if (!thread) return;
      const question = thread.element.querySelector<HTMLElement>('.dash-question');
      if (!question) return;
      // Daemon workers render interactive prompts natively via inline PromptCard.
      if (isDaemonRuntime(w) || isHandingOff(w)) {
        question.hidden = true;
        question.replaceChildren();
        return;
      }
      const asking = w.status === 'needs_input';
      question.hidden = !asking;
      if (asking && !question.childElementCount) {
        question.replaceChildren(
          h(
            'div.dash-question-card.quiet',
            { role: 'status' },
            h('span.dash-question-icon', {}, '●'),
            h('p', {}, `${w.name} is waiting for an answer. Answer its question in Raw TTY.`),
            h('button.btn.sm', { type: 'button', onclick: () => requestRaw() }, 'Open Raw TTY'),
          ),
        );
      } else if (!asking) question.replaceChildren();
    },
    dispose() {
      thread?.dispose();
    },
  };
}
