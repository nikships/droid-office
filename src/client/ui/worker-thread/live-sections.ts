import { thinkingSeconds } from '../../../shared/thread-status';
import type { ActiveTeammate } from '../../team-thread';
import { h } from '../dom';
import { place, setText } from '../retained';
import { setDisclosureOpen } from '../thread-diff-view';
import type { LiveTool } from '../thread-live-view';
import { chevron } from './chevron';
import type { ThreadContext } from './types';
/** Teammates at work, by name, under the live line. */
export function mountTeamActivity(ctx: ThreadContext) {
  const element = h('section.wt-live-team', { 'aria-label': 'Team activity', hidden: true });
  const heading = h('div.wt-team-heading', {}, 'Team activity');
  const members = new Map<string, { element: HTMLElement; name: HTMLElement; activity: HTMLElement }>();
  let painted: ActiveTeammate[] | undefined;
  return {
    element,
    paint(shown: boolean) {
      element.hidden = !shown || !ctx.activeTeam.length;
      if (painted === ctx.activeTeam) return;
      painted = ctx.activeTeam;
      const rows = painted.map((mate) => {
        let row = members.get(mate.id);
        if (!row) {
          const [name, activity] = [h('span.wt-team-name'), h('span.wt-team-activity')];
          members.set(mate.id, (row = { element: h('div.wt-live-teammate', { 'data-worker': mate.id }, name, activity), name, activity }));
        }
        void (setText(row.name, mate.name), (row.name.title = mate.name), setText(row.activity, mate.activity), (row.activity.title = mate.activity));
        return row.element;
      });
      for (const id of members.keys()) if (!painted.some((mate) => mate.id === id)) members.delete(id);
      place(element, rows.length ? [heading, ...rows] : []);
    },
  };
}
type ToolView = { element: HTMLElement; update: (tool: LiveTool, skew: number) => void };
function createGuestTool(key: string, open: boolean): ToolView {
  const [name, time] = [h('span.wt-live-tool-name'), h('span.wt-live-time')];
  const [output, more, waiting] = [h('pre.wt-live-tool-output'), h('span.wt-live-tool-more'), h('span.wt-live-tool-more', {}, 'Waiting for output…')];
  const element = h('details.wt-reply.wt-pending-tool', { 'data-disclosure': key }, h('summary.wt-live-tool', {}, h('span.spinner', { 'aria-hidden': 'true' }), name, time, chevron()), output, more, waiting);
  setDisclosureOpen(element, open);
  return {
    element,
    update(tool, skew) {
      void (setText(name, tool.name), setText(time, thinkingSeconds(Date.now() - skew - tool.startedAt)), setText(output, tool.output ?? ''), setText(more, `... ${tool.more ?? 0} more`));
      void ((output.hidden = !tool.output), (more.hidden = !tool.more), (waiting.hidden = !!tool.output || !!tool.more));
    },
  };
}
/** A guest has no terminal to look at, so calls that a subagent is still running are listed for them. */
export function mountGuestTools(ctx: ThreadContext, userToggles: Map<string, boolean>) {
  const element = h('div.wt-live-tools', { hidden: true });
  const views = new Map<string, ToolView>();
  return {
    element,
    paint(synced: boolean) {
      if (!ctx.opts.sharedView) return;
      const live = ctx.liveView();
      const tools = synced && live?.status !== 'idle' ? (live?.tools.filter((tool) => !tool.id && tool.session) ?? []) : [];
      const seen = new Map<string, number>();
      const rows = tools.map((tool) => {
        const identity = JSON.stringify([tool.session, tool.name, tool.startedAt]);
        const nth = seen.get(identity) ?? 0;
        const key = `pending:${identity}:${nth}`;
        let view = views.get(key);
        if (!view) views.set(key, (view = createGuestTool(key, userToggles.get(key) ?? false)));
        void (seen.set(identity, nth + 1), view.update(tool, live?.skew ?? 0));
        return [key, view.element] as const;
      });
      const keep = new Set(rows.map(([key]) => key));
      for (const key of views.keys()) if (!keep.has(key)) views.delete(key);
      place(
        element,
        rows.map(([, el]) => el),
      );
      element.hidden = !rows.length;
    },
  };
}
