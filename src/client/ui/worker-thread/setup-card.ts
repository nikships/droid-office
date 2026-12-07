import type { Net } from '../../net';
import { h, toast } from '../dom';
import { icon } from '../icons';
import type { ThreadContext } from './types';

export interface SetupCardDeps {
  net: Net;
  ctx: ThreadContext;
}

export interface SetupCardController {
  element: HTMLElement;
  isShowing(): boolean;
  paint(): void;
}

/**
 * Worktree Setup Progress / Error Card (`live.setup`) for daemon-first workers.
 * Streams setup output lines while running, and shows a Retry Setup button (`worker.daemon.retry_setup`)
 * when setup fails.
 */
export function mountSetupCard(deps: SetupCardDeps): SetupCardController {
  const { net, ctx } = deps;
  const card = h('section.wt-setup-card', { 'aria-label': 'Worktree setup', hidden: true });
  let retrying = false;
  let lastKey = '';

  const retrySetup = async () => {
    if (retrying || ctx.readOnly) return;
    retrying = true;
    lastKey = '';
    paint();
    const res = await net.request({ t: 'worker.daemon.retry_setup', workerId: ctx.worker().id });
    retrying = false;
    if (!res.ok) toast(res.error ?? 'Could not retry worktree setup.', 'warn');
    lastKey = '';
    paint();
  };

  const paint = () => {
    const setup = ctx.liveView()?.setup;
    const show = Boolean(setup && (setup.running || setup.error));
    card.hidden = !show;
    if (!show || !setup) {
      if (lastKey) {
        lastKey = '';
        card.replaceChildren();
      }
      return;
    }

    const key = JSON.stringify([setup.running, setup.error ?? '', setup.lines.length, setup.lines.at(-1) ?? '', retrying, ctx.readOnly]);
    if (key === lastKey) return;
    lastKey = key;

    const failed = !setup.running && !!setup.error;
    card.classList.toggle('is-running', setup.running);
    card.classList.toggle('is-error', failed);

    const logEl = setup.lines.length ? h('pre.wt-setup-log', {}, setup.lines.join('\n')) : null;
    const retryBtn =
      failed && !ctx.readOnly
        ? h(
            'button.btn.accent.sm',
            { type: 'button', disabled: retrying, onclick: () => void retrySetup() },
            retrying ? h('span.spinner', { 'aria-hidden': 'true' }) : icon('refresh', 13),
            h('span', {}, retrying ? 'Retrying…' : 'Retry Setup'),
          )
        : null;

    card.replaceChildren(
      h(
        'div.wt-setup-head',
        {},
        setup.running ? h('span.spinner.wt-setup-spinner', { 'aria-hidden': 'true' }) : icon('alert', 14),
        h('div.wt-setup-titles', {}, h('strong', {}, setup.running ? 'Setting up worktree…' : 'Worktree setup failed'), setup.error ? h('p.wt-setup-error', {}, setup.error) : null),
        retryBtn,
      ),
      ...(logEl ? [logEl] : []),
    );

    if (logEl) {
      requestAnimationFrame(() => {
        logEl.scrollTop = logEl.scrollHeight;
      });
    }
  };

  return {
    element: card,
    isShowing: () => !card.hidden,
    paint,
  };
}
