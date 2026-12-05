import type { ServerMsg } from '../../../shared/protocol';
import { isAsleep, isBusy } from '../../../shared/status';
import type { ThreadRow } from '../../../shared/thread-presentation';
import type { ThreadEntry } from '../../../shared/worker-thread';
import type { Net } from '../../net';
import { TeamThread, TeamThreadPaint, teamThreadVisible } from '../../team-thread';
import { detailedThreadRows } from '../../thread-history';
import { h, STATUS_LABEL } from '../dom';
import { icon } from '../icons';
import { hasDelegateCard, rowContent, type ThreadContext, type ThreadRenderOptions } from './types';

export interface TeamRollupDeps {
  net: Net;
  ctx: ThreadContext;
  scroll: HTMLElement;
  isElementConnected: () => boolean;
  renderRow: (row: ThreadRow, loaded: ReadonlyMap<string, ThreadEntry>, asking: boolean, renderOpts?: ThreadRenderOptions) => HTMLElement;
  updateClamps: (within?: HTMLElement) => void;
}

export interface TeamRollupController {
  element: HTMLDetailsElement;
  sync(): void;
  read(): void;
  paint(force?: boolean): void;
  receive(msg: Extract<ServerMsg, { t: 'thread.snapshot' }>, now: number): boolean;
  resetWatches(): void;
  clear(): void;
  clearToggles(): void;
  dispose(): void;
}

/** Collapsible Team activity rollup showing recent activity of a lead's subagents. */
export function mountTeamRollup(deps: TeamRollupDeps): TeamRollupController {
  const { net, ctx, scroll } = deps;
  const team = new TeamThread();
  const teamPaint = new TeamThreadPaint();
  const teamTitle = h('span', {}, 'Team activity');
  const teamBody = h('div.wt-team-body');
  const teamLimit = h('p.wt-team-note', { hidden: true });
  const teamSection = h('details.wt-team', { hidden: true }, h('summary', {}, teamTitle, h('span.wt-chevron', { 'aria-hidden': true }, icon('chevron', 14))), teamBody, teamLimit);

  const teamNodes = new Map<
    string,
    {
      sessionId?: string;
      element: HTMLDetailsElement;
      name: HTMLElement;
      status: HTMLElement;
      activity: HTMLElement;
      body: HTMLElement;
      note: HTMLElement;
      open: HTMLButtonElement;
      expanded: Set<string>;
      toggles: Map<string, boolean>;
      diffs: Set<string>;
      rows: Map<string, { key: string; node: HTMLElement }>;
    }
  >();

  teamBody.addEventListener(
    'toggle',
    (event) => {
      if (!(event.target instanceof HTMLDetailsElement)) return;
      const details = event.target;
      const expected = details.dataset.expectedOpen;
      if (expected !== undefined && String(details.open) === expected) return;
      details.dataset.expectedOpen = String(details.open);
      const key = details.dataset.disclosure;
      if (!key) return;
      for (const card of teamNodes.values()) {
        if (card.element.contains(details)) {
          card.toggles.set(key, details.open);
          break;
        }
      }
      deps.updateClamps(details);
    },
    true,
  );

  const paint = (force = false) => {
    const connected = ctx.connected();
    if (ctx.disposed() || !teamPaint.changed(team.revision, connected, teamSection.open, ctx.active() && !document.hidden && deps.isElementConnected(), force)) return;
    // The rollup is a sibling of the conversation. Only a size change can affect its viewport.
    const height = teamSection.offsetHeight;
    const top = scroll.scrollTop;
    const teamTop = teamBody.scrollTop;
    teamSection.hidden = team.total === 0;
    teamTitle.textContent = `Team activity · ${team.total}`;
    teamLimit.hidden = team.total <= team.members.size;
    teamLimit.textContent = `Showing ${team.members.size} of ${team.total} workers. Open other threads from the worker list.`;
    for (const [id, card] of teamNodes) {
      const member = team.members.get(id);
      if (!member || member.worker.sessionId !== card.sessionId) {
        const focused = card.element.contains(document.activeElement);
        card.element.remove();
        teamNodes.delete(id);
        if (focused) teamSection.querySelector('summary')?.focus({ preventScroll: true });
      }
    }
    const rosterKey = (ctx.opts.team?.() ?? []).map((w) => `${w.id}:${w.name}:${w.lead ?? ''}`).join(',');
    const viewKey = ctx.viewRowKey();
    for (const [id, member] of team.members) {
      const child = member.worker;
      let card = teamNodes.get(id);
      if (!card) {
        const name = h('span.wt-team-name');
        const status = h('span.pill');
        const activity = h('span.wt-team-latest');
        const body = h('div.wt-team-entries');
        const note = h('p.wt-team-note');
        const open = h('button.btn.sm', { type: 'button', onclick: () => ctx.opts.openWorker?.(id) }, 'Open thread');
        const memberEl = h(
          'details.wt-team-member',
          {},
          h('summary', {}, h('span.wt-team-who', {}, name, activity), status, h('span.wt-chevron', { 'aria-hidden': true }, icon('chevron', 14))),
          h('div.wt-team-content', {}, h('div.wt-team-actions', {}, open), body, note),
        );
        card = { sessionId: child.sessionId, element: memberEl, name, status, activity, body, note, open, expanded: new Set(), toggles: new Map(), diffs: new Set(), rows: new Map() };
        teamNodes.set(id, card);
        teamBody.append(memberEl);
      }
      card.name.textContent = child.name;
      card.name.title = child.name;
      card.status.className = `pill ${child.status}`;
      card.status.hidden = !connected;
      card.status.textContent = isAsleep(child.status) ? 'Asleep' : (STATUS_LABEL[child.status] ?? child.status);
      card.open.disabled = !connected || !ctx.opts.openWorker;
      const rows = (ctx.sharedLevel() === 'Detailed' ? detailedThreadRows(member.history.rows, member.history.entries, isBusy(child.status)) : member.history.rows).slice(-4);
      const loaded = new Map(member.history.entries.map((entry) => [entry.id, entry]));
      const last = rows.at(-1);
      const activity = child.activity || (last?.kind === 'activity' ? last.label : last?.kind === 'message' ? loaded.get(last.id)?.text : last?.text) || child.title || 'No recent activity';
      card.activity.textContent = activity.split('\n')[0].slice(0, 200);
      card.activity.title = card.activity.textContent;
      if (member.error) card.note.textContent = `Conversation unavailable: ${member.error}`;
      else if (child.lost) card.note.textContent = 'This worker’s checkout is unavailable.';
      else if (!child.sessionId) card.note.textContent = 'Waiting for a local session…';
      else if (!member.received) card.note.textContent = teamSection.open ? 'Reading the conversation…' : 'Expand Team activity to read recent messages and tools.';
      else card.note.textContent = rows.length ? 'Recent activity only. Open the worker thread for more messages and recorded patches.' : 'No conversation recorded yet.';
      const keep = new Set(rows.map((row) => row.id));
      const selection = document.getSelection();
      const pinned = new Set<string>();
      for (const [rowId, item] of card.rows) {
        if (!keep.has(rowId)) {
          if (item.node.contains(document.activeElement) || (selection?.isCollapsed === false && item.node.contains(selection.anchorNode))) {
            pinned.add(rowId);
            continue;
          }
          item.node.remove();
          card.rows.delete(rowId);
        }
      }
      const messageIds = new Set(member.history.entries.map((entry) => entry.id));
      for (const entryId of card.expanded) if (!messageIds.has(entryId)) card.expanded.delete(entryId);
      let at = card.body.firstElementChild;
      // At most one focused and one selected old row stay above the four newest rows.
      while (at && pinned.has(at.getAttribute('data-entry') ?? '')) at = at.nextElementSibling;
      for (const row of rows) {
        const isLastRow = row === last;
        const streamFlag = isLastRow && row.kind === 'message' && row.role === 'assistant' && isBusy(child.status);
        const key = JSON.stringify([row, child.status === 'needs_input', child.name, streamFlag, hasDelegateCard(row) ? rosterKey : '', rowContent(row, loaded), viewKey]);
        let had = card.rows.get(row.id);
        // Don't discard text while the owner is selecting a command or patch to copy.
        if (!had || (had.key !== key && (selection?.isCollapsed !== false || !had.node.contains(selection.anchorNode)))) {
          const focused = document.activeElement;
          const focus = focused instanceof HTMLElement && had?.node.contains(focused) ? focused : undefined;
          const disclosure = focus?.closest<HTMLDetailsElement>('details[data-disclosure]')?.dataset.disclosure;
          const control = focus?.matches('.wt-message-more') ? '.wt-message-more' : undefined;
          const node = deps.renderRow(row, loaded, child.status === 'needs_input', {
            author: child,
            expanded: card.expanded,
            toggles: card.toggles,
            diffs: card.diffs,
            isLastRow,
          });
          const positions = [...(had?.node.querySelectorAll<HTMLElement>('pre, .wt-horizontal-content') ?? [])].map((content) => [content.scrollTop, content.scrollLeft]);
          had?.node.replaceWith(node);
          if (focus && !focus.isConnected) {
            const target = control
              ? node.querySelector<HTMLElement>(control)
              : [...node.querySelectorAll<HTMLDetailsElement>('details[data-disclosure]')].find((details) => details.dataset.disclosure === disclosure)?.querySelector('summary');
            target?.focus({ preventScroll: true });
          }
          [...node.querySelectorAll<HTMLElement>('pre, .wt-horizontal-content')].forEach((content, index) => {
            content.scrollTop = positions[index]?.[0] ?? 0;
            content.scrollLeft = positions[index]?.[1] ?? 0;
          });
          had = { key, node };
          card.rows.set(row.id, had);
          if (at?.getAttribute('data-entry') === row.id) at = node;
        }
        if (had.node === at) at = at.nextElementSibling;
        else card.body.insertBefore(had.node, at);
      }
    }
    if (teamSection.open) deps.updateClamps(teamSection);
    if (teamBody.scrollTop !== teamTop) teamBody.scrollTop = teamTop;
    if (teamSection.offsetHeight !== height && scroll.scrollTop !== top) scroll.scrollTop = top;
  };

  const sync = () => {
    const worker = ctx.worker();
    team.sync(`${ctx.opts.queueKey}:${worker.id}:${worker.sessionId ?? ''}`, worker.id, ctx.opts.team?.() ?? []);
    team.enable(teamThreadVisible(ctx.active() && !ctx.disposed(), ctx.connected(), !document.hidden && deps.isElementConnected(), teamSection.open));
    if (ctx.connected()) team.syncWatches((msg) => net.send(msg));
    else team.resetWatches();
  };

  const read = () => {
    if (!ctx.opts.team || ctx.disposed()) return;
    sync();
    team.read(
      Date.now(),
      (msg) => net.send(msg),
      () => `team-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
    );
    paint();
  };

  const teamDisclosure = (event: Event) => {
    if (event.target === teamSection) read();
    else paint(true);
  };
  const teamFocus = () => queueMicrotask(() => paint(true));
  let teamSelected = false;
  const teamSelection = () => {
    const selection = document.getSelection();
    const selected = selection?.isCollapsed === false && teamSection.contains(selection.anchorNode);
    if (selected || teamSelected) paint(true);
    teamSelected = selected;
  };
  teamSection.addEventListener('toggle', teamDisclosure, true);
  teamSection.addEventListener('focusout', teamFocus);
  document.addEventListener('selectionchange', teamSelection);

  return {
    element: teamSection,
    sync,
    read,
    paint,
    receive: (msg, now) => team.receive(msg, now),
    resetWatches: () => team.resetWatches(),
    clear: () => {
      team.resetWatches();
      team.clear();
      team.enable(false);
    },
    clearToggles: () => {
      for (const card of teamNodes.values()) card.toggles.clear();
    },
    dispose: () => {
      teamSection.removeEventListener('toggle', teamDisclosure, true);
      teamSection.removeEventListener('focusout', teamFocus);
      document.removeEventListener('selectionchange', teamSelection);
      team.dispose(ctx.connected() ? (msg) => net.send(msg) : undefined);
      teamNodes.clear();
    },
  };
}
