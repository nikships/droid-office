/** Hold duration before Meta shortcut hints fade in, so quick chords (⌘C, ⌘V, ⌘K) never flicker. */
export const META_HINT_DELAY_MS = 140;

export type MetaHintKeyEvent = Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'repeat' | 'isComposing'>;

export interface MetaHintTimer {
  set(fn: () => void, ms: number): number;
  clear(id: number): void;
}

const isMetaKey = (key: string) => key === 'Meta' || key === 'OS';

/**
 * Tracks a sustained Meta-key hold without interfering with any keyboard shortcut.
 * Quick chords cancel the pending hold timer; once visible, chained chords keep hints up until Meta releases.
 */
export class MetaHintController {
  private active = false;
  private timer: number | undefined;

  constructor(
    private readonly onChange: (active: boolean) => void,
    private readonly delayMs = META_HINT_DELAY_MS,
    private readonly timers: MetaHintTimer = {
      set: (fn, ms) => globalThis.setTimeout(fn, ms) as unknown as number,
      clear: (id) => globalThis.clearTimeout(id),
    },
  ) {}

  isActive(): boolean {
    return this.active;
  }

  onKeyDown(e: MetaHintKeyEvent): void {
    if (e.isComposing || !e.metaKey || e.ctrlKey || e.altKey) {
      this.hide();
      return;
    }
    if (isMetaKey(e.key)) {
      if (e.repeat || this.active || this.timer !== undefined) return;
      if (this.delayMs <= 0) {
        this.setActive(true);
        return;
      }
      this.timer = this.timers.set(() => {
        this.timer = undefined;
        this.setActive(true);
      }, this.delayMs);
      return;
    }
    // Shift may be added while holding Meta (e.g. ⇧⌘1–0, ⇧⌘W) without cancelling the hold.
    if (e.key === 'Shift') return;
    // Any chord pressed before the hold delay cancels the pending reveal so quick shortcuts never flash.
    this.cancelTimer();
  }

  onKeyUp(e: Pick<KeyboardEvent, 'key' | 'metaKey'>): void {
    if (isMetaKey(e.key) || !e.metaKey) this.hide();
  }

  onPointerDown(e: Pick<PointerEvent, 'metaKey'>): void {
    if (!e.metaKey) this.hide();
  }

  hide(): void {
    this.cancelTimer();
    this.setActive(false);
  }

  dispose(): void {
    this.hide();
  }

  private cancelTimer(): void {
    if (this.timer === undefined) return;
    this.timers.clear(this.timer);
    this.timer = undefined;
  }

  private setActive(next: boolean): void {
    if (this.active === next) return;
    this.active = next;
    this.onChange(next);
  }
}

/**
 * Wires capture-phase listeners on `window` and `document` so holding Meta toggles
 * `data-meta-hints` on the root element even while a terminal or editor has focus.
 */
export function mountMetaShortcutHints(opts: { target?: HTMLElement; delayMs?: number } = {}): () => void {
  const target = opts.target ?? document.documentElement;
  const controller = new MetaHintController((active) => {
    target.toggleAttribute('data-meta-hints', active);
  }, opts.delayMs);

  const onKeyDown = (e: KeyboardEvent) => controller.onKeyDown(e);
  const onKeyUp = (e: KeyboardEvent) => controller.onKeyUp(e);
  const onPointerDown = (e: PointerEvent) => controller.onPointerDown(e);
  const onBlur = () => controller.hide();
  const onVisibility = () => {
    if (document.hidden) controller.hide();
  };

  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);
  window.addEventListener('pointerdown', onPointerDown, true);
  window.addEventListener('blur', onBlur);
  document.addEventListener('visibilitychange', onVisibility);

  return () => {
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('keyup', onKeyUp, true);
    window.removeEventListener('pointerdown', onPointerDown, true);
    window.removeEventListener('blur', onBlur);
    document.removeEventListener('visibilitychange', onVisibility);
    controller.dispose();
  };
}
