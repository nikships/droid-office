import type { DaemonQueuedItem } from '../../../shared/daemon';
import { type DroidPendingGroup, readDroidPending } from '../../../shared/droid-queue';
import type { ClientMsg } from '../../../shared/protocol';
import { type PendingPanelItem, ThreadQueue } from '../../../shared/thread-queue';
import { isDaemonRuntime } from '../../daemon-rpc';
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
  recordSent: (text: string, hasImage: boolean, after: number, group?: DroidPendingGroup) => void;
  paint: () => void;
}

/** Pending steering (Enter mid-turn) and queued (Ctrl+Enter after-turn) messages docked above the composer. */
export function mountQueuePanel(deps: QueuePanelDeps): QueuePanelController {
  const { ctx, screen } = deps;
  let queueKey = '';
  let queueActionBusy = false;
  const expanded = new Set<string>();

  let savedQueue: unknown;
  try {
    savedQueue = JSON.parse(sessionStorage.getItem(ctx.opts.queueKey) ?? 'null');
  } catch {}
  const queued = localQueues.get(ctx.opts.queueKey) ?? new ThreadQueue(savedQueue);
  const queuedBox = h('div.wt-queued', { hidden: true, role: 'region', 'aria-label': 'Pending messages' });

  const persistLocal = () => {
    if (queued.pending.length) localQueues.set(ctx.opts.queueKey, queued);
    else localQueues.delete(ctx.opts.queueKey);
    try {
      if (queued.pending.length) sessionStorage.setItem(ctx.opts.queueKey, JSON.stringify(queued));
      else sessionStorage.removeItem(ctx.opts.queueKey);
    } catch {}
  };

  const queueAction = async (action: 'promote' | 'delete' | 'clear', item?: { key: string; index: number; group: DroidPendingGroup; text?: string }) => {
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
      if (!why) {
        if (action === 'clear') {
          queued.clear();
          expanded.clear();
        } else if (action === 'delete' && item) {
          queued.removeKey(item.key);
        } else if (action === 'promote' && item) {
          queued.promoteKey(item.key);
        }
        persistLocal();
      }
    } finally {
      queueActionBusy = false;
    }
    ctx.setTold(why ?? '');
    queueKey = '';
    paint();
    deps.updateControls();
    return why;
  };
  const clearQueue = () => void queueAction('clear');

  const daemonQueueAction = async (queueRequestId: string, action: 'steer' | 'queue' | 'delete') => {
    if (queueActionBusy || !ctx.connected() || ctx.readOnly) return '';
    queueActionBusy = true;
    deps.updateControls();
    let why: string | undefined;
    try {
      why = await ctx.opts.send({ t: 'worker.daemon.queue', workerId: ctx.worker().id, queueRequestId, action });
    } finally {
      queueActionBusy = false;
    }
    ctx.setTold(why ?? '');
    queueKey = '';
    paint();
    deps.updateControls();
    return why;
  };

  const clearDaemonQueue = async (items: readonly DaemonQueuedItem[]) => {
    if (queueActionBusy || !ctx.connected() || ctx.readOnly || !items.length) return;
    queueActionBusy = true;
    deps.updateControls();
    let lastErr: string | undefined;
    try {
      const workerId = ctx.worker().id;
      for (const item of items) {
        const why = await ctx.opts.send({ t: 'worker.daemon.queue', workerId, queueRequestId: item.requestId, action: 'delete' });
        if (why) lastErr = why;
      }
      expanded.clear();
    } finally {
      queueActionBusy = false;
    }
    ctx.setTold(lastErr ?? '');
    queueKey = '';
    paint();
    deps.updateControls();
  };

  const paintDaemonQueue = () => {
    const dq = ctx.liveView()?.queue;
    const steering = dq?.steering ?? [];
    const queuedItems = dq?.queued ?? [];
    const total = steering.length + queuedItems.length;
    const hasBoth = steering.length > 0 && queuedItems.length > 0;
    const canEdit = ctx.connected() && !ctx.readOnly;
    const allItems = [...steering, ...queuedItems];
    const liveKeys = new Set(allItems.map((m) => m.requestId));
    for (const k of expanded) if (!liveKeys.has(k)) expanded.delete(k);

    const key = JSON.stringify(['daemon', steering, queuedItems, canEdit, queueActionBusy, [...expanded]]);
    if (key === queueKey) return;
    queueKey = key;
    queuedBox.hidden = total === 0;
    if (!total) {
      queuedBox.replaceChildren();
      return;
    }

    const clearButton = () => (canEdit ? h('button.wt-queue-clear', { type: 'button', title: 'Clear all pending messages', disabled: queueActionBusy, onclick: () => void clearDaemonQueue(allItems) }, 'Clear all') : null);

    const renderDaemonRow = (group: DroidPendingGroup, item: DaemonQueuedItem, idx: number) => {
      const isExpanded = expanded.has(item.requestId);
      const isExpandable = item.text.includes('\n') || item.text.length > 96;
      const moveBtn =
        group === 'queued'
          ? h(
              'button.wt-queue-action.wt-queue-promote',
              {
                type: 'button',
                'aria-label': 'Promote to steering',
                title: 'Promote to steering (send at next step)',
                disabled: queueActionBusy,
                onclick: () => void daemonQueueAction(item.requestId, 'steer'),
              },
              icon('arrowUp', 12),
              h('span.wt-queue-action-label', {}, 'Steer'),
            )
          : h(
              'button.wt-queue-action.wt-queue-demote',
              {
                type: 'button',
                'aria-label': 'Demote to queue',
                title: 'Move to after-turn queue',
                disabled: queueActionBusy,
                onclick: () => void daemonQueueAction(item.requestId, 'queue'),
              },
              icon('arrowDown', 12),
              h('span.wt-queue-action-label', {}, 'Queue'),
            );

      const actions = !canEdit
        ? null
        : h(
            'div.wt-queue-actions',
            {},
            moveBtn,
            h(
              'button.wt-queue-action',
              {
                type: 'button',
                'aria-label': 'Edit message',
                title: 'Edit message in composer',
                disabled: queueActionBusy,
                onclick: () => {
                  void daemonQueueAction(item.requestId, 'delete').then((why) => {
                    if (!why) deps.onEditMessage(item.text);
                  });
                },
              },
              icon('pencil', 12),
            ),
            h(
              'button.wt-queue-action.wt-queue-remove',
              {
                type: 'button',
                'aria-label': group === 'steering' ? 'Remove steering message' : 'Remove queued message',
                title: 'Delete pending message',
                disabled: queueActionBusy,
                onclick: () => void daemonQueueAction(item.requestId, 'delete'),
              },
              icon('x', 12),
            ),
          );

      const textEl = h(
        'div.wt-queue-text',
        {
          title: item.text,
          ...(isExpandable
            ? {
                role: 'button',
                tabindex: 0,
                'aria-expanded': String(isExpanded),
                onclick: () => {
                  if (expanded.has(item.requestId)) expanded.delete(item.requestId);
                  else expanded.add(item.requestId);
                  paint();
                },
                onkeydown: (e: Event) => {
                  if (e instanceof KeyboardEvent && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    if (expanded.has(item.requestId)) expanded.delete(item.requestId);
                    else expanded.add(item.requestId);
                    paint();
                  }
                },
              }
            : {}),
        },
        item.text,
      );

      const marker = group === 'steering' ? h('span.wt-queue-marker.is-steering', { 'aria-hidden': 'true' }) : h('span.wt-queue-marker.is-queued', { 'aria-hidden': 'true' }, String(idx + 1));

      return h(`div.wt-queued-message.is-${group}${isExpanded ? '.is-expanded' : ''}`, { 'data-queued': item.requestId, 'data-group': group }, marker, h('div.wt-queue-body', {}, textEl), actions);
    };

    const section = (group: DroidPendingGroup, rowsInGroup: readonly DaemonQueuedItem[], showClear: boolean) => {
      if (!rowsInGroup.length) return null;
      const isSteering = group === 'steering';
      return h(
        `section.wt-queue-group.is-${group}`,
        { 'aria-label': isSteering ? 'Steering messages' : 'Queued messages' },
        h(
          'div.wt-queue-heading',
          {},
          h('span.wt-queue-badge', {}, icon(isSteering ? 'bolt' : 'clock', 12), h('span.wt-queue-title', {}, isSteering ? 'Steering' : 'Queued'), h('span.wt-queue-count', {}, String(rowsInGroup.length))),
          h('span.wt-queue-timing', {}, isSteering ? 'Next step' : 'After turn'),
          showClear ? clearButton() : null,
        ),
        h('div.wt-queue-list', {}, ...rowsInGroup.map((item, i) => renderDaemonRow(group, item, i))),
      );
    };

    const summary = hasBoth ? `${steering.length} steering · ${queuedItems.length} queued` : '';
    queuedBox.replaceChildren(
      ...[section('steering', steering, !hasBoth), section('queued', queuedItems, !hasBoth), hasBoth ? h('div.wt-queued-foot', {}, h('span.wt-queue-summary', {}, summary), clearButton()) : null].filter(
        (node): node is HTMLElement => !!node,
      ),
    );
  };

  // Droid's steering and queued lists are the truth; our receipts fill in text the narrow TUI cut short.
  const paint = () => {
    if (isDaemonRuntime(ctx.worker())) {
      paintDaemonQueue();
      return;
    }
    queued.sync(ctx.worker().sessionId, ctx.history.entries);
    const rows = screen?.();
    const pending = rows ? readDroidPending(rows) : undefined;
    const panel = queued.panel(pending);
    persistLocal();

    const steeringTotal = panel.steering.length + panel.moreSteering;
    const queuedTotal = panel.queued.length + panel.moreQueued;
    const total = steeringTotal + queuedTotal;
    const hasBoth = steeringTotal > 0 && queuedTotal > 0;
    const canClear = ctx.connected() && !ctx.cloud && total > 0;

    const liveKeys = new Set([...panel.steering, ...panel.queued].map((m) => m.key));
    for (const k of expanded) if (!liveKeys.has(k)) expanded.delete(k);

    const key = JSON.stringify([panel, canClear, queueActionBusy, [...expanded]]);
    if (key === queueKey) return;
    queueKey = key;
    queuedBox.hidden = total === 0;
    if (!total) {
      queuedBox.replaceChildren();
      return;
    }

    const clearButton = () => (canClear ? h('button.wt-queue-clear', { type: 'button', title: 'Clear all pending messages', disabled: queueActionBusy, onclick: clearQueue }, 'Clear all') : null);

    const renderRow = (item: PendingPanelItem) => {
      const { group, index } = item;
      const isExpanded = expanded.has(item.key);
      const isExpandable = item.text.includes('\n') || item.text.length > 96;
      // Image-only rows (local empty-text receipts or terminal "Image 1: ..." previews) have no verifiable caption text.
      const imageOnly = (item.hasImage && !item.text) || (!item.key.startsWith('sent:') && /^Image 1: (?:\/|[A-Za-z]:[\\/]).+/.test(item.text));
      const target = { key: item.key, index, group, ...(!item.preview && item.text ? { text: item.text } : {}) };
      const meta: string[] = [];
      if (item.hasImage && item.text) meta.push('Image');
      if (item.more > 0) meta.push(`+${item.more} line${item.more === 1 ? '' : 's'}`);
      else if (item.preview) meta.push('Shortened');

      const iconBtn = (label: string, glyph: 'pencil' | 'x', cls: string, onclick: () => void) => h(`button.wt-queue-action${cls}`, { type: 'button', 'aria-label': label, title: label, disabled: queueActionBusy, onclick }, icon(glyph, 12));

      const promoteBtn =
        group === 'queued' && !imageOnly
          ? h(
              'button.wt-queue-action.wt-queue-promote',
              {
                type: 'button',
                'aria-label': 'Steer now',
                title: 'Promote to steering (send at next step)',
                disabled: queueActionBusy,
                onclick: () => void queueAction('promote', target),
              },
              icon('arrowUp', 12),
              h('span.wt-queue-action-label', {}, 'Steer'),
            )
          : null;

      const actions =
        ctx.cloud || imageOnly
          ? null
          : h(
              'div.wt-queue-actions',
              {},
              promoteBtn,
              !item.preview && !item.hasImage
                ? iconBtn('Edit message', 'pencil', '', () => {
                    void queueAction('delete', target).then((why) => {
                      if (why) return;
                      deps.onEditMessage(item.text);
                    });
                  })
                : null,
              iconBtn(group === 'steering' ? 'Remove steering message' : 'Remove queued message', 'x', '.wt-queue-remove', () => void queueAction('delete', target)),
            );

      const textEl = h(
        'div.wt-queue-text',
        {
          title: item.text || 'Image attached',
          ...(isExpandable
            ? {
                role: 'button',
                tabindex: 0,
                'aria-expanded': String(isExpanded),
                onclick: () => {
                  if (expanded.has(item.key)) expanded.delete(item.key);
                  else expanded.add(item.key);
                  paint();
                },
                onkeydown: (e: Event) => {
                  if (e instanceof KeyboardEvent && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    if (expanded.has(item.key)) expanded.delete(item.key);
                    else expanded.add(item.key);
                    paint();
                  }
                },
              }
            : {}),
        },
        item.text || 'Image attached',
      );

      const marker = group === 'steering' ? h('span.wt-queue-marker.is-steering', { 'aria-hidden': 'true' }) : h('span.wt-queue-marker.is-queued', { 'aria-hidden': 'true' }, String(index));

      return h(
        `div.wt-queued-message.is-${group}${isExpanded ? '.is-expanded' : ''}`,
        { 'data-queued': item.key, 'data-group': group },
        marker,
        h('div.wt-queue-body', {}, textEl, meta.length ? h('div.wt-queue-meta', {}, ...meta.map((tag) => h('span.wt-queue-tag', {}, tag))) : null),
        actions,
      );
    };

    const section = (group: DroidPendingGroup, rowsInGroup: PendingPanelItem[], moreCount: number, showClear: boolean) => {
      const groupTotal = rowsInGroup.length + moreCount;
      if (!groupTotal) return null;
      const isSteering = group === 'steering';
      const title = isSteering ? 'Steering' : 'Queued';
      const timing = isSteering ? 'Next step' : 'After turn';
      return h(
        `section.wt-queue-group.is-${group}`,
        { 'aria-label': isSteering ? 'Steering messages' : 'Queued messages' },
        h(
          'div.wt-queue-heading',
          {},
          h('span.wt-queue-badge', {}, icon(isSteering ? 'bolt' : 'clock', 12), h('span.wt-queue-title', {}, title), h('span.wt-queue-count', {}, String(groupTotal))),
          h('span.wt-queue-timing', {}, timing),
          showClear ? clearButton() : null,
        ),
        h('div.wt-queue-list', {}, ...rowsInGroup.map(renderRow)),
        moreCount > 0 ? h('div.wt-queued-more', {}, `+${moreCount} more ${group}`) : null,
      );
    };

    const summary = hasBoth ? `${steeringTotal} steering · ${queuedTotal} queued` : '';
    queuedBox.replaceChildren(
      ...[
        section('steering', panel.steering, panel.moreSteering, !hasBoth),
        section('queued', panel.queued, panel.moreQueued, !hasBoth),
        hasBoth ? h('div.wt-queued-foot', {}, h('span.wt-queue-summary', {}, summary), clearButton()) : null,
      ].filter((node): node is HTMLElement => !!node),
    );
  };

  return {
    element: queuedBox,
    busy: () => queueActionBusy,
    sequence: () => queued.sequence,
    recordSent: (text, hasImage, after, group = 'queued') => {
      queued.sent(text, hasImage, after, Date.now(), group);
      persistLocal();
    },
    paint,
  };
}
