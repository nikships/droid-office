import type { TerminalFind } from '../../term-engine/types';
import type { ServerMsg } from '../../../shared/protocol';
import { hintToast, type Modal } from '../dom';

export interface CurrentTerminal {
  workerId: string;
  modal: Modal;
  find(f: TerminalFind): void;
  streams(): boolean;
}

/** Where a headerless inline terminal goes, and what Ctrl+] does there. */
export interface InlineTerminal {
  mount: HTMLElement;
  /** Ctrl+] in the terminal: leave it. Without one, Ctrl+] goes to the program. */
  onLeave?: () => void;
  /** Take the keyboard once it has loaded. Defaults to true; a pane opened beside others leaves focus where it is. */
  focus?: boolean;
  /** The containing pane already provides navigation between team members. */
  hideTeam?: boolean;
  /** Watch only: no keystrokes, pastes, drops, focus reports or resizes reach the worker's terminal; it follows the terminal's own size. */
  readOnly?: boolean;
  /** The containing pane provides its own Find button, so omit the floating in-pane Find launcher. */
  externalFind?: boolean;
  /** Notifies the containing pane when the terminal's Find bar opens or closes. */
  onFindChange?: (open: boolean) => void;
}

/**
 * An inline terminal. Any number can be open at once, one per worker, and none of them is the
 * terminal window that `openTerminalFor` and `closeTerminal` speak of.
 */
export interface InlineTerminalHandle {
  workerId: string;
  close(): void;
  focus(): void;
  /** Opens or closes the terminal's Find bar. */
  toggleFind(): void;
  /** Asks the office for a fresh snapshot, after a reconnect. */
  attach(): void;
}

let current: CurrentTerminal | null = null;

export const threadDrafts = new Map<string, string>();
// Versioned: earlier builds saved Thread for every worker just by opening it, so those records say nothing about what the owner chose.
export const THREAD_VIEW_KEY = 'droid-office.desk-thread-view.v2:';

/** Opens a teammate's terminal from the team strip (main wires it up, to resume or fix it first). */
let openTeammateFn: (workerId: string) => void = () => {};

export function onOpenTeammate(fn: (workerId: string) => void) {
  openTeammateFn = fn;
}

export function openTeammate(workerId: string) {
  openTeammateFn(workerId);
}

/** Whether we've said, this page load, that Esc now goes to the terminal and how to leave instead. */
let escHinted = false;

/**
 * TUIs use Esc to back out of their own menus, so while you're typing in the terminal it goes
 * to the program. Shift+Esc (or Ctrl+], or Esc once focus is off the terminal) leaves.
 */
export function terminalEscCloses(host: HTMLElement): (e: KeyboardEvent) => boolean {
  return (e) => {
    if (e.shiftKey || !host.contains(document.activeElement)) return true;
    if (!escHinted) {
      escHinted = true;
      hintToast('Esc went to the terminal. Shift+Esc or Ctrl+] leaves it');
    }
    return false;
  };
}

const listeners = new Set<(msg: ServerMsg) => void>();

export function addTerminalListener(fn: (msg: ServerMsg) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Main feeds every server message through here so open terminals can pick theirs. */
export function routeTerminalMessage(msg: ServerMsg) {
  listeners.forEach((fn) => fn(msg));
}

export function getCurrentTerminal(): CurrentTerminal | null {
  return current;
}

export function setCurrentTerminal(next: CurrentTerminal) {
  current = next;
}

export function clearCurrentTerminal(modal: Modal) {
  if (current?.modal === modal) current = null;
}

/** The worker whose terminal window is open, if any. */
export function openTerminalFor(): string | null {
  return current?.workerId ?? null;
}

/** Whether the open desk window is showing Raw TTY rather than Thread view. */
export function openTerminalStreams(): boolean {
  return current?.streams() ?? false;
}

/** The terminal is the front window, not covered by another dialog. */
export function terminalOnTop(): boolean {
  const backdrop = current?.modal.backdrop;
  return !!backdrop && backdrop.parentElement?.lastElementChild === backdrop;
}

/** Closes the open terminal window, if there is one. Inline terminals have their own handles. */
export function closeTerminal() {
  current?.modal.close();
}
