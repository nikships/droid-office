/** Retained DOM: elements stay in the document and change in place, so scroll, focus, selection and running animations survive. */
export const ENTER_MS = 160;
const FOLD_MS = 240;
const FOLD_MAX_MS = 480;
const FOLD_EASE = 'cubic-bezier(0.35, 0, 0.45, 1)';
/** Half a page takes the usual time; a taller fold takes longer instead of rushing past. */
const FOLD_PX_PER_MS = 1;
export const reducedMotion = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
export type Slot = { key: string; build: () => Node | null };
type Movable = Element & { moveBefore?: (node: Node, before: Node | null) => void };
/** Puts exactly `wanted` in `parent`, in order, touching only what is missing or out of place. */
export function place(parent: Element, wanted: readonly Element[]): void {
  const keep = new Set(wanted);
  for (const child of [...parent.children]) if (!keep.has(child)) child.remove();
  let at = parent.firstElementChild;
  for (const el of wanted) {
    if (el === at) {
      at = at.nextElementSibling;
      continue;
    }
    // moveBefore keeps focus, scroll and animations of an element that changes place.
    const { moveBefore } = parent as Movable;
    if (moveBefore && el.isConnected && parent.isConnected) moveBefore.call(parent, el, at);
    else parent.insertBefore(el, at);
  }
}
export function setText(el: Element, text: string): void {
  const node = el.firstChild;
  if (node instanceof Text && !node.nextSibling) {
    if (node.data !== text) node.data = text;
  } else if (el.textContent !== text || el.childElementCount) el.textContent = text;
}
export function setAttr(el: Element, name: string, value: string | null): void {
  if (value === null) el.removeAttribute(name);
  else if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}
const slots = new WeakMap<Element, string>();
export function fillSlot(host: HTMLElement, slot: Slot | null | undefined): void {
  host.hidden = !slot;
  if (!slot || slots.get(host) === slot.key) return;
  slots.set(host, slot.key);
  const node = slot.build();
  host.replaceChildren(...(node ? [node] : []));
}
export function enter(el: HTMLElement): void {
  if (!reducedMotion()) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ENTER_MS, easing: 'ease-out' });
}
const targets = new WeakMap<HTMLElement, boolean>();
const folding = new Map<HTMLElement, Animation>();
/** Whether an element shows, or is on its way to. */
export const isShown = (el: HTMLElement): boolean => targets.get(el) ?? !el.hidden;
/** How the page looks once every fold that is moving has finished. */
export function afterFolds<T>(measure: () => T): T {
  const moving = [...folding.values()].map((animation) => ({ animation, at: animation.currentTime }));
  for (const { animation } of moving) animation.currentTime = animation.effect?.getComputedTiming().endTime ?? 0;
  const result = measure();
  for (const { animation, at } of moving) animation.currentTime = at ?? 0;
  return result;
}
/** Runs every fold that `change` starts as one motion, timed by how far it moves `host`'s end. Returns its length. */
export function foldTogether(host: HTMLElement, change: () => void): number {
  const before = new Set(folding.values());
  change();
  const started = [...folding.values()].filter((animation) => !before.has(animation));
  if (!started.length) return 0;
  const travel = Math.abs(host.offsetHeight - afterFolds(() => host.offsetHeight));
  const duration = Math.min(FOLD_MAX_MS, Math.max(FOLD_MS, travel / FOLD_PX_PER_MS));
  for (const animation of started) animation.effect?.updateTiming({ duration });
  return duration;
}
/** The fold that started last, for what has to move in step with it. */
export const newestFold = (): Animation | undefined => [...folding.values()].at(-1);
/** Shows or hides an element; with `motion` its box opens or closes over one fixed time. */
export function setShown(el: HTMLElement, shown: boolean, motion = false, done?: () => void): void {
  if (targets.get(el) === shown || (!targets.has(el) && el.hidden === !shown)) return void targets.set(el, shown);
  targets.set(el, shown);
  const running = folding.get(el);
  const from = running ? el.getBoundingClientRect().height : shown ? 0 : el.offsetHeight;
  void (running?.cancel(), folding.delete(el));
  if (!motion || reducedMotion() || !el.isConnected) return void ((el.hidden = !shown), (el.style.overflow = ''), done?.());
  el.hidden = false;
  const style = getComputedStyle(el);
  const open = {
    borderTopWidth: style.borderTopWidth,
    borderBottomWidth: style.borderBottomWidth,
    height: `${el.offsetHeight}px`,
    marginTop: style.marginTop,
    marginBottom: style.marginBottom,
    paddingTop: style.paddingTop,
    paddingBottom: style.paddingBottom,
    opacity: 1,
  };
  const shut = { borderTopWidth: '0px', borderBottomWidth: '0px', height: '0px', marginTop: '0px', marginBottom: '0px', paddingTop: '0px', paddingBottom: '0px', opacity: 0 };
  const start = running ? { ...(shown ? shut : open), height: `${from}px` } : shown ? shut : open;
  el.style.overflow = 'clip';
  const animation = el.animate([start, shown ? open : shut], { duration: FOLD_MS, easing: FOLD_EASE, fill: 'both' });
  folding.set(el, animation);
  animation.onfinish = () => {
    void (folding.delete(el), (el.hidden = !shown), (el.style.overflow = ''), animation.cancel(), done?.());
  };
}
