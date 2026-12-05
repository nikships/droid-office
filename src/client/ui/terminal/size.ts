import type { WTermAdapter } from '../../term-engine/wterm';

export interface TerminalSizerOptions {
  term: WTermAdapter;
  readOnly?: boolean;
  /** When true, only adopts shared size on geometry mismatch if the grid actually differs. */
  ignoreSameGridGeometry?: boolean;
  canSend: () => boolean;
  sendResize: (cols: number, rows: number) => void;
}

export interface TerminalSizer {
  markBoxChanged(): void;
  setAdoptShared(next: boolean): void;
  needsClaimOnInput(): boolean;
  sendSize(claim: boolean, dimensions: () => WTermAdapter['observedDimensions']): void;
  onGeometry(cols: number, rows: number): void;
  onSnapshot(cols: number, rows: number, shared: boolean | undefined, keepExistingWhenUndefined: boolean): void;
}

/**
 * Coordinates PTY grid sizing between this terminal view and the server's shared PTY.
 * When another window already had the terminal open, this view adopts the shared size until
 * the user types or changes the pane box.
 */
export function createTerminalSizer(opts: TerminalSizerOptions): TerminalSizer {
  const { term, readOnly = false, ignoreSameGridGeometry = false } = opts;
  let lastSentSize = '';
  let ptyCols = 0;
  let ptyRows = 0;
  const pendingSizes: string[] = [];
  let boxChanged = false;
  let adoptSharedSize = false;

  return {
    markBoxChanged() {
      boxChanged = true;
    },
    setAdoptShared(next: boolean) {
      adoptSharedSize = next;
    },
    needsClaimOnInput: () => adoptSharedSize || boxChanged,
    sendSize(claim, dimensions) {
      if (readOnly) {
        dimensions(); // Apply a queued font, but retain the shared PTY grid.
        return;
      }
      if (!opts.canSend()) return;
      if (claim || boxChanged) adoptSharedSize = false;
      boxChanged = false;
      if (adoptSharedSize) {
        if (ptyCols !== term.cols || ptyRows !== term.rows) term.resize(ptyCols, ptyRows);
        return;
      }
      const size = dimensions();
      if (!size) return;
      // Match WorkerManager.resize's limits so the server can acknowledge the exact request.
      term.resize(Math.max(20, Math.min(400, size.cols)), Math.max(5, Math.min(200, size.rows)));
      const key = `${term.cols}x${term.rows}`;
      if ((pendingSizes.length || ptyCols !== term.cols || ptyRows !== term.rows) && key !== lastSentSize) {
        lastSentSize = key;
        pendingSizes.push(key);
        adoptSharedSize = false;
        opts.sendResize(term.cols, term.rows);
      }
    },
    onGeometry(cols, rows) {
      if (cols === ptyCols && rows === ptyRows) return;
      ptyCols = cols;
      ptyRows = rows;
      const key = `${cols}x${rows}`;
      const acknowledged = pendingSizes.indexOf(key);
      if (acknowledged >= 0) {
        pendingSizes.splice(0, acknowledged + 1);
      } else if (key !== lastSentSize && (!ignoreSameGridGeometry || cols !== term.cols || rows !== term.rows)) {
        adoptSharedSize = true;
        term.resize(cols, rows);
        lastSentSize = '';
        pendingSizes.length = 0;
      }
    },
    onSnapshot(cols, rows, shared, keepExistingWhenUndefined) {
      adoptSharedSize = keepExistingWhenUndefined ? (shared ?? adoptSharedSize) : shared === true;
      ptyCols = cols;
      ptyRows = rows;
      lastSentSize = '';
      pendingSizes.length = 0;
    },
  };
}
