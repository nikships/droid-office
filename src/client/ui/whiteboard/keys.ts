import type { Board } from '../../../shared/whiteboard';
import { claimEscape, escapeClaimed, modalOpen, type Modal } from '../dom';
import type { createBoardCard } from './card';
import type { createBoardGrid } from './grid';
import type { createBoardUploads } from './upload';

interface KeyOptions {
  el: HTMLElement;
  inline: boolean;
  readOnly: boolean;
  viewOnly: boolean;
  getModal(): Modal;
  board(): Board | null;
  cardId(): string | null;
  go(id: string | null): void;
  keepFocus(fn: () => void): void;
  grid: ReturnType<typeof createBoardGrid>;
  detail: ReturnType<typeof createBoardCard>;
  uploads: ReturnType<typeof createBoardUploads>;
}

export function bindBoardKeys({ el, inline, readOnly, viewOnly, getModal, board, cardId, go, keepFocus, grid, detail, uploads }: KeyOptions) {
  // Keys: M switches Use and Mark up; H pans; F is full screen; + - 0 1 zoom; [ / ] switch cards; / focuses grid search.
  const onKey = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // Only while this window is on top; focus may have fallen back to the page body (after a rename, say).
    if (inline ? !el.isConnected || modalOpen() : getModal().backdrop.nextElementSibling) return;
    const t = e.target as HTMLElement | null;
    if (inline && e.key === 'Escape' && t && el.contains(t)) {
      let claimed = false;
      keepFocus(() => {
        claimed = escapeClaimed(el);
      });
      if (claimed) {
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }
    // A pane only views: Esc is its one key, and every other one is left to the page.
    if (inline) return;
    if (t?.closest('input, textarea, select, [contenteditable]')) return;
    if (t && t !== document.body && !el.contains(t)) return;
    const k = e.key;
    const surface = detail.surface;
    if (!surface) {
      if (k === '/' && !grid.selecting && board()?.cards.length) {
        e.preventDefault();
        e.stopPropagation();
        grid.focusSearch();
      }
      return;
    }
    const s = surface;
    if (k === 'm' || k === 'M') {
      if (!readOnly) s.setMode(s.mode === 'use' ? 'markup' : 'use');
    } else if (k === 'h' || k === 'H') s.setPan(!s.pan);
    else if ((k === 'f' || k === 'F') && !e.repeat) void s.toggleFullscreen();
    else if (k === '+' || k === '=') s.zoomBy(1);
    else if (k === '-' || k === '_') s.zoomBy(-1);
    else if (k === '0') s.fit();
    else if (k === '1') s.actual();
    else if (k === '[' || k === ']') {
      const b = board();
      const card = cardId();
      const nav = b && card ? grid.currentNeighbors(b, card) : undefined;
      const target = k === '[' ? nav?.prev : nav?.next;
      if (target) go(target);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  window.addEventListener('keydown', onKey, true);
  // A picture pasted on an open card becomes a picture mark; files pasted on the grid create artifact cards.
  const onPaste = (e: ClipboardEvent) => {
    if (viewOnly) return;
    if (!el.isConnected || getModal().backdrop.nextElementSibling) return;
    uploads.paste(e, detail.surface, grid.selecting);
  };
  window.addEventListener('paste', onPaste);
  const unclaimEsc = claimEscape(el, () => {
    const card = cardId();
    if (card && inline) {
      go(null);
      return true;
    }
    if (card) return detail.panel?.cancelEditing() ?? false;
    if (grid.selecting) {
      grid.stopSelecting();
      return true;
    }
    return grid.clearSearch();
  });
  return () => {
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('paste', onPaste);
    unclaimEsc();
  };
}
