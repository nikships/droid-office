import { readDroidPending } from '../../../shared/droid-queue';
import type { ClientMsg } from '../../../shared/protocol';
import { ThreadQueue } from '../../../shared/thread-queue';
import { h } from '../dom';
import { icon } from '../icons';
import { localQueues, type ThreadContext } from './types';

export interface QueuePanelDeps {
  ctx: ThreadContext;
  screen: (() => readonly string[] | undefined) | undefined;
  onEditMessage: (text: string) => void;
  updateControls: () => void;
}

export interface QueuePanelController {
  element: HTMLElement;
  busy: () => boolean;
  sequence: () => number;
  recordSent: (text: string, hasImage: boolean, after: number) => void;
  paint: () => void;
}

/** Pending steering and queued messages displayed above the composer box. */
export function mountQueuePanel(deps: QueuePanelDeps): QueuePanelController {
  const { ctx, screen } = deps;
  let queueKey = '';
  let queueActionBusy = false;

  let savedQueue: unknown;
  try {
    savedQueue = JSON.parse(sessionStorage.getItem(ctx.opts.queueKey) ?? 'null');
  } catch {}
  const queued = localQueues.get(ctx.opts.queueKey) ?? new ThreadQueue(savedQueue);
  const queuedBox = h('div.wt-queued', { hidden: true });

  const queueAction = async (action: 'promote' | 'delete' | 'clear', item?: { index: number; group: 'steering' | 'queued'; text?: string }) => {
    if (queueActionBusy || !ctx.connected() || ctx.cloud) return '';
    queueActionBusy = true;
    deps.updateControls();
    let why: string | undefined;
    try {
      const worker = ctx.worker();
      const msg = {
        t: 'worker.queue',
        id: worker.id,
        workerId: worker.id,
        action,
        ...(item ? { index: item.index, group: item.group, ...(item.text ? { text: item.text } : {}) } : {}),
      } as unknown as ClientMsg;
      why = await ctx.opts.send(msg);
      if (!why && action === 'clear') queued.clear();
    } finally {
      queueActionBusy = false;
    }
    ctx.setTold(why ?? '');
    queueKey = '';
    deps.updateControls();
    return why;
  };
  const clearQueue = () => void queueAction('clear');

  // Droid's steering and queued lists are the truth; our receipts fill in text the narrow TUI cut short.
  const paint = () => {
    queued.sync(ctx.worker().sessionId, ctx.history.entries);
    const rows = screen?.();
    const pending = rows ? readDroidPending(rows) : undefined;
    const steering = (pending?.items.filter((row) => row.group === 'steering') ?? []).map((row, i) => ({
      message: { key: `steer:${i}:${row.text}`, text: row.text, hasImage: false, preview: row.cut || row.more > 0, more: row.more },
      group: 'steering' as const,
      index: i + 1,
    }));
    const shownQueued = queued.shown(pending ? pending.items.filter((row) => row.group === 'queued') : undefined).map((message, i) => ({
      message,
      group: 'queued' as const,
      index: i + 1,
    }));
    if (queued.pending.length) localQueues.set(ctx.opts.queueKey, queued);
    else localQueues.delete(ctx.opts.queueKey);
    try {
      if (queued.pending.length) sessionStorage.setItem(ctx.opts.queueKey, JSON.stringify(queued));
      else sessionStorage.removeItem(ctx.opts.queueKey);
    } catch {}
    const items = [...steering, ...shownQueued];
    const canClear = ctx.connected() && !ctx.cloud && items.length > 0;
    const key = JSON.stringify([items, canClear, queueActionBusy]);
    if (key === queueKey) return;
    queueKey = key;
    queuedBox.hidden = !items.length;
    const section = (group: 'steering' | 'queued', title: string, clear: boolean) => {
      const rowsInGroup = items.filter((item) => item.group === group);
      if (!rowsInGroup.length) return null;
      return h(
        'section.wt-queue-group',
        { 'aria-label': title },
        h('div.wt-queue-heading', {}, h('span', {}, title), clear && canClear ? h('button.wt-queue-clear', { type: 'button', title: 'Clear all pending messages', disabled: queueActionBusy, onclick: clearQueue }, 'Clear all') : null),
        ...rowsInGroup.map(({ message, index }) => {
          const more = message.more > 0 ? `${message.more} more line${message.more === 1 ? '' : 's'}` : message.preview ? 'Shortened' : message.hasImage && message.text ? 'Image attached' : '';
          const target = { index, group, ...(message.preview ? {} : { text: message.text }) };
          const action = (label: string, glyph: 'arrowUp' | 'x' | 'file', onclick: () => void) => h('button.wt-queue-action', { type: 'button', 'aria-label': label, title: label, disabled: queueActionBusy, onclick }, icon(glyph, 12));
          const actions = ctx.cloud
            ? null
            : h(
                'div.wt-queue-actions',
                {},
                group === 'queued' ? action('Send now', 'arrowUp', () => void queueAction('promote', target)) : null,
                !message.preview
                  ? action('Edit message', 'file', () => {
                      void queueAction('delete', target).then((why) => {
                        if (why) return;
                        deps.onEditMessage(message.text);
                      });
                    })
                  : null,
                action('Remove from queue', 'x', () => void queueAction('delete', target)),
              );
          return h('div.wt-entry.user.wt-queued-message', { 'data-queued': message.key }, h('div.wt-queue-line', {}, h('div.wt-user-text', {}, message.text || 'Image attached'), actions), more ? h('div.wt-queued-more', {}, more) : null);
        }),
      );
    };
    queuedBox.replaceChildren(
      ...[
        section('steering', 'Steering messages', true),
        section('queued', 'Queued messages', !items.some((item) => item.group === 'steering')),
        h('div.wt-queued-foot', {}, h('span', {}, `${items.length} message${items.length === 1 ? '' : 's'} queued`)),
      ].filter((node): node is HTMLElement => !!node),
    );
  };

  return {
    element: queuedBox,
    busy: () => queueActionBusy,
    sequence: () => queued.sequence,
    recordSent: (text, hasImage, after) => queued.sent(text, hasImage, after),
    paint,
  };
}
