import { terminalTail } from '../../src/server/history.js';
import { ServerTerminal } from '../../src/server/screen.js';
import type { TerminalCheckpoint } from '../../src/shared/terminal-snapshot.js';

/** Serialize real host scrollback text rather than approximating text replay in browser tests. */
export async function hostSnapshot(data: string): Promise<string> {
  const term = new ServerTerminal({ cols: 24, rows: 8 });
  try {
    term.write(data);
    return terminalTail(term, 1000);
  } finally {
    term.dispose();
  }
}

/** Capture a real host binary Ghostty checkpoint for live-attach browser tests. */
export function hostCheckpoint(data: string, cols = 24, rows = 8): TerminalCheckpoint {
  const term = new ServerTerminal({ cols, rows });
  try {
    term.write(data);
    return term.checkpoint();
  } finally {
    term.dispose();
  }
}
