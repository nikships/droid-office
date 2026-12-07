import { workingLabel, type ThreadLiveWorking } from '../../../shared/thread-live';
import { thinkingSeconds } from '../../../shared/thread-status';
import { h } from '../dom';
import { threadFileImageUrl } from '../file-preview';
import { setDisclosureOpen } from '../thread-diff-view';
import { threadMarkdown } from '../thread-markdown';
import { chevron } from './row-renderer';
import type { ThreadContext } from './types';

export interface LiveStreamController {
  element: HTMLElement;
  paint: () => void;
  hide: () => void;
}

/** Live thinking text and pending-tool stream rendered at the bottom of the transcript during an active turn. */
export function mountLiveStream(ctx: ThreadContext, userToggles: Map<string, boolean>): LiveStreamController {
  const streamNode = h('article.wt-stream', { 'data-entry': 'live:stream', hidden: true });

  const paint = () => {
    const liveView = ctx.liveView();
    const active = ctx.active();
    const connected = ctx.connected();
    const stream = liveView?.stream;
    const current = !!liveView && !ctx.history.historical && (liveView.after === undefined || liveView.after === ctx.history.entries.at(-1)?.id);
    const showStream = active && connected && current && liveView?.status !== 'idle' && !!stream;
    const pendingTools = active && connected && current ? (liveView?.tools.filter((tool) => !tool.id) ?? []) : [];
    const busyLive = active && connected && current && liveView.status !== 'idle' && liveView.working !== 'idle' && liveView.working !== 'waiting_for_tool_confirmation';
    const statusLabel = busyLive ? liveView.label || workingLabel(liveView.working as ThreadLiveWorking, liveView.tools[0]?.name) : undefined;
    const isRetry = Boolean(statusLabel && /retry|error|fail/i.test(statusLabel));
    const showStatus = Boolean(statusLabel) && (isRetry || !(showStream && stream?.kind === 'thinking'));
    const statusSince = liveView?.phaseSince ?? liveView?.turnStartedAt;
    streamNode.hidden = !showStream && !pendingTools.length && !showStatus;
    streamNode.className = streamNode.hidden ? 'wt-stream' : 'wt-entry assistant text wt-stream';
    if (streamNode.hidden) return;
    const shared = ctx.opts.sharedView;
    const prefs = ctx.viewPrefs();
    const thinkingHidden = prefs.thinking === 'hidden';
    // Folded work keeps the thought it's on to one line as well, until it's opened.
    const folded = prefs.work === 'fold';
    const occurrences = new Map<string, number>();
    const pendingKeys = shared
      ? pendingTools.map((tool) => {
          const identity = JSON.stringify([tool.session, tool.name, tool.startedAt]);
          const occurrence = occurrences.get(identity) ?? 0;
          occurrences.set(identity, occurrence + 1);
          return `pending:${identity}:${occurrence}`;
        })
      : [];
    const structureKey = JSON.stringify([
      showStream ? [stream?.kind, stream?.since, stream?.messageId] : undefined,
      shared ? pendingKeys : pendingTools.map((tool) => [tool.name, tool.output, tool.more]),
      showStatus ? [statusLabel, isRetry, statusSince] : undefined,
      thinkingHidden,
      folded,
    ]);
    const textKey = showStream && stream ? `${stream.kind}:${stream.text}` : '';
    const renderLiveMarkdown = (textVal: string, msgId: string) => {
      const author = ctx.worker();
      return threadMarkdown(textVal, {
        key: `live:${msgId}`,
        streaming: true,
        onOpenPath: ctx.onOpenPathFor(author),
        ...(ctx.canOpenFiles(author) ? { imageUrl: (path: string) => threadFileImageUrl({ floor: ctx.opts.floor ?? '', workerId: author.id, path }) } : {}),
      });
    };
    if (streamNode.dataset.liveStructure !== structureKey) {
      streamNode.dataset.liveStructure = structureKey;
      const existing = shared ? new Map([...streamNode.children].map((node) => [(node as HTMLElement).dataset.liveKey, node as HTMLElement])) : undefined;
      const children: HTMLElement[] = [];
      const keepLive = (key: string, build: () => HTMLElement) => {
        const reused = existing?.get(key);
        if (reused) existing?.delete(key);
        const node = reused ?? build();
        if (shared) node.dataset.liveKey = key;
        children.push(node);
      };
      if (showStream && stream) {
        if (stream.kind === 'text') {
          keepLive(`text:${stream.messageId ?? stream.since}`, () => h('div.wt-live-text', {}, renderLiveMarkdown(stream.text, stream.messageId ?? String(stream.since))));
        } else {
          const time = h('span.wt-live-time.wt-thought-duration', { 'data-since': stream.since }, `for ${thinkingSeconds(Date.now() - (liveView?.skew ?? 0) - stream.since)}`);
          keepLive(`thinking:${stream.since}:${thinkingHidden}:${folded}`, () =>
            h(
              'details.wt-thinking.wt-live-thinking',
              { open: !thinkingHidden && !folded && !ctx.opts.sharedView, class: thinkingHidden ? 'is-textless' : '' },
              h('summary', {}, h('span.wt-thought-label.wt-shimmer', {}, 'Thinking'), time, chevron()),
              thinkingHidden ? null : h('div.wt-thinking-text', {}, renderLiveMarkdown(stream.text, `thinking:${stream.since}`)),
            ),
          );
        }
      }
      for (const [i, tool] of pendingTools.entries()) {
        const line = [h('span.spinner', { 'aria-hidden': 'true' }), h('span.wt-live-tool-name', {}, tool.name), h('span.wt-live-time', { 'data-since': tool.startedAt }, thinkingSeconds(Date.now() - (liveView?.skew ?? 0) - tool.startedAt))];
        const output = tool.output ? h('pre.wt-live-tool-output', {}, tool.output) : null;
        const more = tool.more ? h('span.wt-live-tool-more', {}, `... ${tool.more} more`) : null;
        if (shared) {
          const key = pendingKeys[i];
          keepLive(key, () =>
            setDisclosureOpen(
              h(
                'details.wt-reply.wt-pending-tool',
                { 'data-disclosure': key },
                h('summary.wt-live-tool', {}, ...line, chevron()),
                h('pre.wt-live-tool-output'),
                h('span.wt-live-tool-more'),
                h('span.wt-live-tool-more.wt-pending-empty', {}, 'Waiting for output…'),
              ),
              userToggles.get(key) ?? false,
            ),
          );
        } else children.push(h('div.wt-live-tool', {}, ...line, output, more));
      }
      if (showStatus && statusLabel) {
        const timeEl = statusSince !== undefined ? h('span.wt-live-time', { 'data-since': statusSince }, thinkingSeconds(Date.now() - (liveView?.skew ?? 0) - statusSince)) : null;
        keepLive(`status:${statusLabel}:${isRetry}:${statusSince ?? ''}`, () =>
          h('div.wt-live-status', { role: 'status', class: isRetry ? 'is-retry' : '' }, h('span.wt-live-glyph', { 'aria-hidden': 'true' }, '✳'), h('span.wt-live-label.wt-shimmer', {}, statusLabel), timeEl),
        );
      }
      if (existing) {
        const focus = document.activeElement;
        for (const node of existing.values()) node.remove();
        let next = streamNode.firstElementChild;
        for (const child of children) {
          if (child === next) next = next.nextElementSibling;
          else streamNode.insertBefore(child, next);
        }
        if (focus instanceof HTMLElement && document.activeElement !== focus && streamNode.contains(focus)) focus.focus({ preventScroll: true });
      } else streamNode.replaceChildren(...children);
    }
    if (streamNode.dataset.liveText !== textKey && showStream && stream) {
      streamNode.dataset.liveText = textKey;
      if (stream.kind === 'text') {
        const textWrap = streamNode.querySelector<HTMLElement>('.wt-live-text');
        if (textWrap) textWrap.replaceChildren(renderLiveMarkdown(stream.text, stream.messageId ?? String(stream.since)));
      } else {
        const body = streamNode.querySelector<HTMLElement>('.wt-thinking-text');
        if (body) body.replaceChildren(renderLiveMarkdown(stream.text, `thinking:${stream.since}`));
      }
    }
    if (shared) {
      streamNode.querySelectorAll('.wt-pending-tool').forEach((node, i) => {
        const tool = pendingTools[i];
        const output = node.querySelector<HTMLElement>('.wt-live-tool-output')!;
        const more = node.querySelector<HTMLElement>('.wt-live-tool-more')!;
        const waiting = node.querySelector<HTMLElement>('.wt-pending-empty')!;
        const text = tool.output ?? '';
        const tail = tool.more ? `... ${tool.more} more` : '';
        if (output.textContent !== text) output.textContent = text;
        if (more.textContent !== tail) more.textContent = tail;
        output.hidden = !text;
        more.hidden = !tail;
        waiting.hidden = Boolean(text || tail);
      });
    }
    for (const el of streamNode.querySelectorAll<HTMLElement>('.wt-live-time[data-since]')) {
      const since = Number(el.dataset.since);
      const elapsed = thinkingSeconds(Date.now() - (liveView?.skew ?? 0) - since);
      const text = el.classList.contains('wt-thought-duration') ? `for ${elapsed}` : elapsed;
      if (el.textContent !== text) el.textContent = text;
    }
  };

  return {
    element: streamNode,
    paint,
    hide: () => {
      streamNode.hidden = true;
    },
  };
}
