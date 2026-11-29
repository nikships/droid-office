/** A live terminal checkpoint uses the exact Ghostty build shipped on both ends. */
export const TERMINAL_CHECKPOINT_FORMAT = 'ghostty-v1';

export type TerminalSnapshotPayload =
  | {
      format: typeof TERMINAL_CHECKPOINT_FORMAT;
      /** Base64 of the binary checkpoint, not terminal output to replay. */
      data: string;
      /** Office-owned graphics state, separate from the terminal core. */
      graphics?: string;
    }
  | {
      /** VT text is for static banners and saved history, not live attaches. */
      format?: 'text';
      data: string;
      graphics?: never;
    };

export type TerminalSnapshot = TerminalSnapshotPayload & { cols: number; rows: number; shared?: boolean };
