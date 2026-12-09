import type { WTermAdapter } from './wterm';
import type { SearchOptions, SearchState, WTerm } from '@wterm/dom';

/** Before either Find UI takes the viewport, release the other one's highlights and scroll ownership. */
export const searchStarting = 'office-terminal-search-starting';

const externalControls = new WeakSet<WTermAdapter>();
/** Native shells provide their own controls and own WTerm.onSearchChange. Call before open(). */
export function useNativeSearchControls(adapter: WTermAdapter) {
  externalControls.add(adapter);
}
export function hasNativeSearchControls(adapter: WTermAdapter) {
  return externalControls.has(adapter);
}

/** Shared controller for keyboard and touch hosts. It never sends input, moves focus or mounts UI. */
export function createWtermSearch(adapter: WTermAdapter, native: WTerm, signal: AbortSignal, callbacks: { onChange?(state: SearchState): void; onClose?(): void } = {}) {
  const el = native.element;
  let opened = false;
  let awaitingMatch = false;
  let revealed = false;
  let restore: (() => void) | undefined;
  let lastSent: SearchState | undefined;
  // While output rescans, wterm keeps the published matches navigable and then
  // resolves the active match by position, so a step never waits for the scan.
  const navigate = (direction: 1 | -1) => {
    if (!opened) return false;
    const moved = direction === 1 ? native.findNext() : native.findPrevious();
    adapter.cancelReaderRestore(moved);
    return moved;
  };
  const close = (restorePosition: boolean) => {
    if (!opened) return;
    opened = false;
    lastSent = undefined;
    awaitingMatch = false;
    native.clearSearch();
    if (restorePosition && revealed && restore) {
      adapter.cancelReaderRestore();
      restore();
    }
    restore = undefined;
    callbacks.onClose?.();
  };
  const release = () => close(false);
  el.addEventListener(searchStarting, release, { signal });
  const reset = adapter.onReset(release);
  // A live RIS is handled by the parser, not by adapter.reset(). Observe it
  // before the adapter forwards it, including when ESC and c arrive separately.
  const ris = adapter.parser.registerEscHandler({ final: 'c' }, () => {
    lastSent = undefined;
    restore = undefined;
    return false;
  });
  native.onSearchChange = (state) => {
    // Search can finish in a later paint. An empty or unsuccessful query
    // never took the viewport away from a stationary reader.
    if (awaitingMatch && state.count) {
      awaitingMatch = false;
      revealed = true;
      adapter.cancelReaderRestore();
    }
    if (
      !lastSent ||
      state.query !== lastSent.query ||
      state.caseSensitive !== lastSent.caseSensitive ||
      state.count !== lastSent.count ||
      state.activeIndex !== lastSent.activeIndex ||
      state.searching !== lastSent.searching ||
      state.limited !== lastSent.limited
    ) {
      lastSent = state;
      callbacks.onChange?.(state);
    }
  };
  signal.addEventListener(
    'abort',
    () => {
      opened = false;
      restore = undefined;
      reset.dispose();
      ris.dispose();
      native.onSearchChange = null;
    },
    { once: true },
  );
  return {
    open() {
      if (opened || signal.aborted) return;
      el.dispatchEvent(new Event(searchStarting));
      const pinned = adapter.isAtTail();
      restore = pinned ? () => adapter.scrollToBottom() : adapter.saveReader({ explicit: true });
      opened = true;
      revealed = false;
    },
    setQuery(query: string, options?: SearchOptions) {
      if (!opened) return;
      lastSent = undefined; // Explicit host requests need a reply, even for the same text.
      adapter.cancelReaderRestore(false);
      awaitingMatch = !!query;
      native.search(query, options);
    },
    next: () => navigate(1),
    previous: () => navigate(-1),
    close: () => close(true),
    getState: () => native.getSearchState(),
  };
}
