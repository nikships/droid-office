import type { VtContinuation } from './vt-scanner.js';

/** A live terminal checkpoint uses the exact Ghostty build shipped on both ends. */
export const TERMINAL_CHECKPOINT_FORMAT = 'ghostty-v1';

export type TerminalSnapshotPayload =
  | {
      format: typeof TERMINAL_CHECKPOINT_FORMAT;
      /** Base64 of the binary checkpoint, not terminal output to replay. */
      data: string;
      /** Office-owned graphics state, separate from the terminal core. */
      graphics?: string;
      /** The host's stream scanner may be waiting for the rest of a VT sequence. */
      continuation?: VtContinuation;
    }
  | {
      /** VT text is for static banners and saved history, not live attaches. */
      format?: 'text';
      data: string;
      graphics?: never;
      continuation?: never;
    };

export type TerminalSnapshot = TerminalSnapshotPayload & { cols: number; rows: number; shared?: boolean };
export type TerminalCheckpoint = Extract<TerminalSnapshot, { format: typeof TERMINAL_CHECKPOINT_FORMAT }>;
