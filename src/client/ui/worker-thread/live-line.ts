import type { ThreadLivePhase } from '../../../shared/thread-live';
import { h } from '../dom';
import { reducedMotion, setText } from '../retained';
const FADE_MS = 80;
const SHIMMER_MS = 2000;
/** One line of text that changes in place: words added to the end just appear, anything else fades out before the new words fade in, and so do words where none stood. */
function swapText(host: HTMLElement, cls: string) {
  let shown: HTMLElement | undefined;
  let text = '';
  let leaving: Animation | undefined;
  return (next: string, cut = false) => {
    if (next === text) return;
    const grows = !!shown && !!text && next.startsWith(text);
    text = next;
    // Words nobody has seen yet make way without a fade of their own.
    if (shown && next && (grows || leaving)) return setText(shown, next);
    if (leaving) return void (shown?.remove(), (shown = undefined));
    const old = shown;
    shown = next ? h('span', { class: cls }, next) : undefined;
    // Every label joins the same sweep of light, so a new one doesn't restart it.
    if (shown) void ((shown.style.animationDelay = `${-(performance.now() % SHIMMER_MS)}ms`), host.append(shown));
    const comesIn = () => shown?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS, delay: FADE_MS, easing: 'ease-in', fill: 'backwards' });
    if (reducedMotion()) return old?.remove();
    if (!old) return void comesIn();
    if (cut) return void (old.remove(), comesIn());
    void (old.classList.add('is-leaving'), old.setAttribute('aria-hidden', 'true'));
    // A call that ended before its words came in never shows them.
    leaving = old.animate([{ opacity: getComputedStyle(old).opacity }, { opacity: 0 }], { duration: FADE_MS, easing: 'ease-out', fill: 'forwards' });
    leaving.onfinish = () => void ((leaving = undefined), old.remove());
    comesIn();
  };
}
/** `quiet`: only the glyph shows, because the reply on screen says the rest, until there is something else to say. `cut`: a row comes in where the line stood, so its old words go without a fade. */
export type LiveLineState = { phase?: ThreadLivePhase; quiet?: boolean; cut?: boolean; detail?: string; context?: string };
/** The turn row above already says that it works. */
export const saysNothing = (phase: ThreadLivePhase) => phase.kind === 'working' && phase.label === 'Working';
export type LiveLine = { element: HTMLElement; update: (state: LiveLineState) => void; end: () => void };
/** What the worker is doing right now. The line stays in the page for good: at the end of a turn it only fades. */
export function createLiveLine(): LiveLine {
  const labels = h('span.wt-live-label');
  const details = h('span.wt-live-detail');
  const context = h('span.wt-live-context');
  const line = h('div.wt-live-line', { 'aria-hidden': 'true' }, h('span.wt-live-glyph', {}, '✳'), labels, details, context);
  const said = h('span.wt-sr-only', { role: 'status', 'aria-live': 'polite' });
  const element = h('div.wt-live', { 'data-state': 'off' }, line, said);
  const label = swapText(labels, 'wt-live-text wt-shimmer');
  const detail = swapText(details, 'wt-live-text');
  /** A screen reader hears once per turn that the worker works, not each time nothing more is known. */
  let told = false;
  return {
    element,
    /** Ends the fade at once, for a line nobody sees. */
    end: () => void (element.dataset.state === 'off' && line.getAnimations().forEach((fade) => void fade.finish())),
    update({ phase, quiet, cut, detail: thought, context: usage }) {
      element.dataset.state = !phase ? 'off' : phase.kind === 'blocked' ? 'blocked' : 'on';
      // The turn is over: what it was doing is no longer true, so only the spark fades.
      if (!phase) return void (label(''), detail(''), setText(said, ''), (told = false));
      element.classList.toggle('is-retry', phase.kind === 'operation' && /retry|error|fail/i.test(phase.label));
      element.classList.toggle('is-quiet', !!quiet);
      const wordless = saysNothing(phase);
      void (label(quiet || wordless ? '' : phase.label, cut), detail(quiet ? '' : (thought ?? ''), cut));
      if (!wordless || !told) setText(said, phase.label);
      else if (said.textContent !== phase.label) setText(said, '');
      told = true;
      void (setText(context, usage ?? ''), (context.hidden = !usage));
    },
  };
}
