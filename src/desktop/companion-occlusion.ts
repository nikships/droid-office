/**
 * Pure occlusion state machine and page-visibility bridge for the Mac companion window (`companion.ts`).
 *
 * On macOS, Electron's ordinary `BrowserWindow` updates `document.hidden` on `hide()` / `minimize()`,
 * but not when the window is covered by another app or sitting in an inactive full-screen Space.
 * `OcclusionWatcher` in `native/presenter` watches `NSWindowDidChangeOcclusionStateNotification`,
 * and this module keeps the page's `document.hidden` / `document.visibilityState` in sync so every
 * existing `visibilitychange` listener (WebGL backdrop, CSS animations, VisiblePaint, terminal
 * rendering and PTY streams) stops producing frames while nobody can see the window.
 *
 * Kept free of `electron` imports so tests can drive every transition directly under Node.
 */

export const OCCLUSION_RECHECK_MS = 1000;

/**
 * Page-world script that combines Chromium's own `document.hidden` with macOS window occlusion.
 * Idempotent across repeated calls on the same document; dispatches `visibilitychange` only when
 * the combined visibility actually flips.
 */
export function companionVisibilityScript(occluded: boolean): string {
  const flag = occluded ? 'true' : 'false';
  return `(() => {
    const key = Symbol.for('droid-office.companion-visibility');
    const w = window;
    let state = w[key];
    if (!state) {
      const hiddenDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden');
      const visDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState');
      const nativeHidden = (doc) => Boolean(hiddenDesc?.get?.call(doc));
      const nativeVis = (doc) => (visDesc?.get ? visDesc.get.call(doc) : 'visible');
      state = { occluded: false, nativeHidden: () => nativeHidden(document) };
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        enumerable: true,
        get() { return state.occluded || nativeHidden(this); },
      });
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        enumerable: true,
        get() { return state.occluded || nativeHidden(this) ? 'hidden' : nativeVis(this); },
      });
      Object.defineProperty(w, key, { value: state, enumerable: false });
    }
    const was = state.occluded || state.nativeHidden();
    state.occluded = ${flag};
    const now = state.occluded || state.nativeHidden();
    if (was !== now) document.dispatchEvent(new Event('visibilitychange'));
  })()`;
}

export interface CompanionOcclusionEffects {
  /** Applies the effective occluded state (`true` = pause page work, `false` = resume). */
  apply(occluded: boolean): void;
  /** Reads the current native `NSWindowOcclusionStateVisible` bit; used while occluded so a missed notification never strands a visible window. */
  readVisible?: () => boolean;
  /** Runs `fn` every `ms`; returns a disposer. */
  repeat?: (fn: () => void, ms: number) => () => void;
}

export class CompanionOcclusion {
  private occluded = false;
  private minimized = false;
  private hidden = false;
  private effective = false;
  private disposed = false;
  private stopRecheck: (() => void) | undefined;

  constructor(private readonly effects: CompanionOcclusionEffects) {}

  /** True when the window cannot be seen (occluded, on another Space, minimized, or hidden). */
  isOccluded(): boolean {
    return this.effective;
  }

  /** Native `NSWindowOcclusionStateVisible` update (`visible = false` when covered or on another Space). */
  setVisible(visible: boolean): void {
    if (this.disposed) return;
    this.occluded = !visible;
    this.sync();
  }

  setMinimized(minimized: boolean): void {
    if (this.disposed) return;
    this.minimized = minimized;
    this.sync();
  }

  setHidden(hidden: boolean): void {
    if (this.disposed) return;
    this.hidden = hidden;
    this.sync();
  }

  /** Re-applies the occluded state to a freshly loaded document (only needed when currently occluded). */
  reapply(): void {
    if (this.disposed || !this.effective) return;
    this.effects.apply(true);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearRecheck();
  }

  private sync(): void {
    const next = this.occluded || this.minimized || this.hidden;
    this.syncRecheck();
    if (next === this.effective) return;
    this.effective = next;
    this.effects.apply(next);
  }

  private syncRecheck(): void {
    const want = this.occluded && !this.minimized && !this.hidden && Boolean(this.effects.readVisible) && Boolean(this.effects.repeat);
    if (!want) {
      this.clearRecheck();
      return;
    }
    if (this.stopRecheck) return;
    this.stopRecheck = this.effects.repeat!(() => {
      if (this.disposed) {
        this.clearRecheck();
        return;
      }
      if (this.effects.readVisible?.()) this.setVisible(true);
    }, OCCLUSION_RECHECK_MS);
  }

  private clearRecheck(): void {
    this.stopRecheck?.();
    this.stopRecheck = undefined;
  }
}
