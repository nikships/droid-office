import type { ThreadTurnRow } from '../../../shared/thread-presentation';
import { turnLabel } from '../../../shared/thread-presentation/turns';
import { turnDuration } from '../../../shared/thread-status';
import { h } from '../dom';
import { setAttr, setText } from '../retained';
import { chevron } from './chevron';
export type TurnView = { element: HTMLElement; update: (turn: ThreadTurnRow, open: boolean, skew: number, ticking: boolean) => void; dispose: () => void };
/** The line under a prompt: how long its turn has worked, and the one disclosure for everything the turn did. */
export function createTurnView(id: string, onToggle: () => void): TurnView {
  const text = h('span');
  const clock = h('span.wt-turn-clock');
  const label = h('span.wt-turn-label', {}, text, clock);
  const failed = h('span.wt-turn-failed');
  const arrow = chevron();
  const button = h('button.wt-turn-head', { type: 'button', onclick: onToggle }, label, arrow, failed);
  const element = h('article.wt-entry.wt-turn-row', { 'data-entry': id }, button);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let since = 0;
  /** What the clock has reached. The record of the turn can fall a moment short of it, and a clock never goes back. */
  let reached = 0;
  const stop = () => void (clearTimeout(timer), (timer = undefined));
  // Woken just after each whole second, so no second is skipped or shown twice as long.
  const tick = () => {
    const ms = Math.max(0, Date.now() - since);
    void (setText(clock, turnDuration((reached = Math.max(reached, ms)))), (timer = document.hidden ? undefined : setTimeout(tick, 1000 - (ms % 1000) + 10)));
  };
  return {
    element,
    update(turn, open, skew, ticking) {
      const timed = turn.current && turn.startedAt !== undefined;
      const name = turn.durationMs !== undefined && turn.durationMs < reached ? (turnLabel({ ...turn, durationMs: reached }) ?? turn.label) : turn.label;
      void (setText(text, timed ? `${name} for ` : name), (clock.hidden = !timed));
      void (label.classList.toggle('is-failed', turn.outcome === 'failed'), setText(failed, `${turn.failed} failed`), (failed.hidden = !turn.failed));
      const foldable = turn.steps > 0;
      void ((button.disabled = !foldable), arrow.classList.toggle('is-blank', !foldable), button.classList.toggle('is-open', open));
      void (setAttr(button, 'aria-expanded', foldable ? String(open) : null), setAttr(button, 'aria-label', foldable ? `${open ? 'Collapse' : 'Expand'} ${turn.current ? 'the running turn' : name}` : null));
      stop();
      if (!timed) return;
      since = (turn.startedAt ?? 0) + skew;
      if (ticking) tick();
      else setText(clock, turnDuration((reached = Math.max(reached, Date.now() - since))));
    },
    dispose: stop,
  };
}
