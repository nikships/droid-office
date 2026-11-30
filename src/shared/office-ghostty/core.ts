import type {
  CursorShape,
  CursorState,
  MouseEncoding,
  ShellIntegrationState,
  TerminalColorOverrides,
  TerminalCore,
  TerminalGraphicsState,
  TerminalImageData,
  TerminalPosition,
  TerminalResourceState,
  TerminalRowMetadata,
  TerminalThemeColors,
  ThemeColorsOptions,
  TrackedTerminalPosition,
  UnhandledSequence,
} from '@wterm/core';
import {
  assertAbi,
  BLANK_CELL,
  buildCellData,
  CELL_CONTENT_CODEPOINT_GRAPHEME,
  COLOR_SCHEME_DARK,
  COLOR_SCHEME_LIGHT,
  createCallbackThunk,
  CURSOR_STYLE_BAR,
  CURSOR_STYLE_UNDERLINE,
  DEC_MODE_BRACKETED_PASTE,
  DEC_MODE_CURSOR_KEYS,
  DEC_MODE_FOCUS_EVENT,
  DEC_MODE_MOUSE_ANY,
  DEC_MODE_MOUSE_BUTTON,
  DEC_MODE_MOUSE_NORMAL,
  DEC_MODE_MOUSE_SGR,
  DEC_MODE_MOUSE_SGR_PIXELS,
  DEC_MODE_MOUSE_URXVT,
  DEC_MODE_MOUSE_UTF8,
  DEC_MODE_REPORT_COLOR_SCHEME,
  DEC_MODE_SYNC_OUTPUT,
  type DecodedStyle,
  decodeRawCell,
  decodeStyle,
  type GhosttyWasmExports,
  isDarkRgb,
  KEY_ACTION_PRESS,
  KEY_ENC_OPT_KITTY_FLAGS,
  KEY_ESCAPE,
  KEY_MOD_ALT,
  type OfficeCellData,
  packRgb,
  POINT_ACTIVE,
  POINT_HISTORY,
  POINT_SCREEN,
  RENDER_CELLS_DATA_GRAPHEMES_BUF,
  RENDER_CELLS_DATA_STYLE,
  RENDER_DATA_CURSOR,
  RENDER_DATA_ROW_ITERATOR,
  RENDER_ROW_DATA_CELLS,
  RENDER_ROW_DATA_CELLS_RAW,
  RENDER_ROW_DATA_DIRTY,
  RENDER_ROW_DATA_ID,
  RENDER_ROW_DATA_RAW,
  RESULT_NO_VALUE,
  RESULT_OUT_OF_SPACE,
  RESULT_SUCCESS,
  ROW_DATA_SEMANTIC_PROMPT,
  ROW_DATA_WRAP,
  ROW_DATA_WRAP_CONTINUATION,
  ROW_SEMANTIC_NONE,
  ROW_SEMANTIC_PROMPT,
  ROW_SEMANTIC_PROMPT_CONTINUATION,
  SCREEN_ALTERNATE,
  SCREEN_PRIMARY,
  SEMANTIC_PROMPT_COMMAND_END,
  SEMANTIC_PROMPT_INPUT_START,
  SEMANTIC_PROMPT_OUTPUT_START,
  SEMANTIC_PROMPT_START,
  SNAPSHOT_DEC_OPT_MAX_CONTINUATION_BYTES,
  SNAPSHOT_DEC_OPT_RETAIN_CONTINUATION,
  TERM_DATA_ACTIVE_SCREEN,
  TERM_DATA_COLOR_BACKGROUND,
  TERM_DATA_COLOR_BACKGROUND_DEFAULT,
  TERM_DATA_COLOR_CURSOR,
  TERM_DATA_COLOR_CURSOR_DEFAULT,
  TERM_DATA_COLOR_FOREGROUND,
  TERM_DATA_COLOR_FOREGROUND_DEFAULT,
  TERM_DATA_COLOR_PALETTE,
  TERM_DATA_COLOR_PALETTE_DEFAULT,
  TERM_DATA_COLS,
  TERM_DATA_KITTY_KEYBOARD_FLAGS,
  TERM_DATA_MODE,
  TERM_DATA_PWD,
  TERM_DATA_ROWS,
  TERM_DATA_SCROLLBACK_ROWS,
  TERM_DATA_TITLE,
  TERM_OPT_BELL,
  TERM_OPT_CLIPBOARD_WRITE,
  TERM_OPT_COLOR_BACKGROUND,
  TERM_OPT_COLOR_CURSOR,
  TERM_OPT_COLOR_FOREGROUND,
  TERM_OPT_COLOR_PALETTE,
  TERM_OPT_COLOR_SCHEME,
  TERM_OPT_CONTINUATION_MAX_BYTES,
  TERM_OPT_MODE,
  TERM_OPT_PWD_CHANGED,
  TERM_OPT_RENDER_HOLD,
  TERM_OPT_RESET,
  TERM_OPT_SCROLLBACK_MAX_BYTES,
  TERM_OPT_SCROLLBACK_MAX_LINES,
  TERM_OPT_SEMANTIC_PROMPT,
  TERM_OPT_SIZE,
  TERM_OPT_TITLE_CHANGED,
  TERM_OPT_WRITE_PTY,
} from './abi.js';

export type OfficeGhosttyScreen = 'active' | 'normal' | 'alternate';

export interface RestoreExpectedSize {
  cols: number;
  rows: number;
}

export interface OfficeGhosttyOptions {
  /** Retained physical scrollback rows (default 1000). Ghostty prunes whole pages at this target. */
  scrollbackLines?: number;
  /** Maximum pending escape-sequence continuation bytes retained for checkpoints (default 1 MiB). */
  maxContinuationBytes?: number;
  /** Default cell pixel width reported to CSI 14t/16t/mode 2048 queries (default 8). */
  cellWidthPx?: number;
  /** Default cell pixel height reported to CSI 14t/16t/mode 2048 queries (default 16). */
  cellHeightPx?: number;
}

const DEFAULT_SCROLLBACK_LINES = 1000;
const DEFAULT_MAX_CONTINUATION_BYTES = 1024 * 1024;
const DEFAULT_CELL_WIDTH_PX = 8;
const DEFAULT_CELL_HEIGHT_PX = 16;
const DEFAULT_BG_RGB = 0x1e1e1e;
const MAX_TRACKED_POSITIONS = 64;
const MAX_U32 = 0xffffffff;
const SCRATCH_BYTES = 2048;

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder('utf-8', { ignoreBOM: true });
const fatalUtf8Decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const CLIPBOARD_LOCATION_STANDARD = 0;
const MAX_CLIPBOARD_BYTES = 65536;

// Cancels any unfinished escape/OSC/DCS/APC/CSI/UTF-8 state and switches active screen to primary
// without altering primary screen cells, cursor, or scrollback.
const CANCEL_AND_SHOW_PRIMARY = utf8Encoder.encode('\x18\x1b\\\x18\x1b[?47l');

/**
 * Ghostty wasm32 allocates 64 KiB standard pages (~46,000 / cols rows per page)
 * and prunes whole pages at once. Keeping at least one full page of physical
 * headroom above the logical `scrollbackLines` cap guarantees pruning never
 * underfills the visible logical history window.
 */
function pageHeadroom(cols: number): number {
  return Math.min(8192, Math.ceil(50000 / Math.max(1, cols)) + 128);
}

function assertScrollbackLines(lines: number): void {
  if (!Number.isInteger(lines) || lines < 0 || lines > MAX_U32) {
    throw new RangeError(`Invalid scrollback line count: ${lines}`);
  }
}

function assertThemeColors(colors: TerminalThemeColors): void {
  if (colors.palette.length !== 16) {
    throw new RangeError('Theme colors must be 24-bit RGB values with exactly 16 palette entries');
  }
  const values = [colors.foreground, colors.background, colors.cursor, ...colors.palette];
  for (const value of values) {
    if (!Number.isInteger(value) || value < 0 || value > 0xffffff) {
      throw new RangeError('Theme colors must be 24-bit RGB values with exactly 16 palette entries');
    }
  }
}

function decodeCodepoints(codepoints: Uint32Array): string {
  // Chunked `String.fromCodePoint` avoids argument stack limits on long clusters.
  if (codepoints.length <= 64) return String.fromCodePoint(...codepoints);
  let out = '';
  for (let i = 0; i < codepoints.length; i += 64) {
    out += String.fromCodePoint(...codepoints.subarray(i, Math.min(codepoints.length, i + 64)));
  }
  return out;
}

interface CallbackSlots {
  writePty: number;
  bell: number;
  titleChanged: number;
  pwdChanged: number;
  clipboardWrite: number;
  semanticPrompt: number;
  renderHold: number;
  reset: number;
  colorScheme: number;
  size: number;
  all: number[];
}

interface TrackedSlot {
  /** Native `GhosttyTrackedGridRef` handle, or `0` once pruned while awaiting caller `dispose()`. */
  handle: number;
  /** Screen on which the position was tracked (`true` = alternate, `false` = primary). */
  altScreen: boolean;
  /** Permanently invalidated so evicted positions can never resurrect on later reflow or cap increases. */
  dead: boolean;
}

/**
 * Shared libghostty-vt 1.0.2 terminal core for Node (PTY host/server) and
 * browser/WebView clients. Implements `@wterm/core`'s `TerminalCore`, atomic
 * binary checkpoint/restore with exact parser continuation, and screen-aware
 * inactive normal-screen accessors.
 */
export class OfficeGhosttyCore implements TerminalCore {
  private readonly _exports: GhosttyWasmExports;
  private readonly _callbacks: CallbackSlots;
  private readonly _scratch: number;
  private readonly _renderState: number;
  private readonly _rowIter: number;
  private readonly _rowCells: number;
  private readonly _keyEncoder: number;
  private readonly _keyEvent: number;

  private _term = 0;
  private _cols = 0;
  private _rows = 0;
  private _scrollbackLines: number;
  private readonly _maxContinuationBytes: number;
  private readonly _cellWidthPx: number;
  private readonly _cellHeightPx: number;
  private _disposed = false;

  // Host theme defaults (never clobber OSC 10/11/12/4 application overrides).
  private _themeColors: TerminalThemeColors | null = null;
  private readonly _palette = new Uint32Array(256);
  private readonly _paletteOverridden = new Uint8Array(256);
  private _paletteStale = true;

  // Side-output queues / state.
  private _responses: string[] = [];
  private _bellCount = 0;
  private _titleDirty = false;
  private _pwdDirty = false;
  private _pendingClipboard: string | null = null;
  private _shellState: ShellIntegrationState = { phase: 'unknown', exitCode: null };
  private _shellDirty = false;
  private _syncGen = 0;
  private _suppressSyncGen = false;
  private _sawResetInWrite = false;

  // Viewport render cache & monotonic row identities.
  private _viewportStale = true;
  private _forceFullDirty = false;
  private _cursor: CursorState = { row: 0, col: 0, visible: true, shape: 'block', blinking: false };
  private _rowIds: number[] = [];
  private _rowDirty: boolean[] = [];
  private _rowMeta: (TerminalRowMetadata | null)[] = [];
  private _viewportCells: (OfficeCellData[] | null)[] = [];
  private _rowIdMap = new Map<string, number>();
  private _rowCellsById = new Map<number, OfficeCellData[]>();
  private _nextRowId = 1;

  // Scrollback row cache (offset 0 = newest history row).
  private _scrollbackCacheOffset = -1;
  private _scrollbackCacheCells: OfficeCellData[] | null = null;

  // Scrollback discard tracking via a primary-screen TrackedGridRef + logical window.
  private _scrollbackAnchor = 0;
  private _scrollbackAnchorY = 0;
  private _physDiscarded = 0;
  private _discardedBias = 0;
  private _logicalDiscarded = 0;

  // Active TrackedTerminalPosition slots (invalidated on reset/screen-switch/restore/init/dispose).
  private _positionOwner: object = {};
  private _trackedSlots = new Set<TrackedSlot>();

  // Lazily-materialized read-only primary-screen clone when on alternate screen.
  private _primaryClone = 0;
  private _primaryCloneRows = 0;
  private _primaryCloneCols = 0;
  private _primaryCloneScrollback = 0;
  private _primaryCloneRowCacheKey = '';
  private _primaryCloneRowCache: OfficeCellData[] | null = null;

  private _updateListener: (() => void) | null = null;

  constructor(module: WebAssembly.Module, opts: OfficeGhosttyOptions = {}) {
    if (opts.scrollbackLines !== undefined) assertScrollbackLines(opts.scrollbackLines);
    this._scrollbackLines = opts.scrollbackLines ?? DEFAULT_SCROLLBACK_LINES;
    this._maxContinuationBytes = opts.maxContinuationBytes ?? DEFAULT_MAX_CONTINUATION_BYTES;
    this._cellWidthPx = opts.cellWidthPx ?? DEFAULT_CELL_WIDTH_PX;
    this._cellHeightPx = opts.cellHeightPx ?? DEFAULT_CELL_HEIGHT_PX;

    const instance = new WebAssembly.Instance(module);
    const exports = instance.exports as GhosttyWasmExports;
    assertAbi(exports);
    this._exports = exports;

    this._scratch = this._alloc(SCRATCH_BYTES);
    this._renderState = this._newHandle((out) => exports.ghostty_render_state_new(0, out), 'render_state_new');
    this._rowIter = this._newHandle((out) => exports.ghostty_render_state_row_iterator_new(0, out), 'row_iterator_new');
    this._rowCells = this._newHandle((out) => exports.ghostty_render_state_row_cells_new(0, out), 'row_cells_new');
    this._keyEncoder = this._newHandle((out) => exports.ghostty_key_encoder_new(0, out), 'key_encoder_new');
    this._keyEvent = this._newHandle((out) => exports.ghostty_key_event_new(0, out), 'key_event_new');
    exports.ghostty_key_event_set_action(this._keyEvent, KEY_ACTION_PRESS);
    exports.ghostty_key_event_set_key(this._keyEvent, KEY_ESCAPE);
    exports.ghostty_key_event_set_mods(this._keyEvent, KEY_MOD_ALT);

    this._callbacks = this._installCallbacks();
  }

  // -- Lifecycle --

  init(cols: number, rows: number): void {
    if (this._disposed) return;
    const clampedCols = Math.max(1, Math.min(0xffff, Math.trunc(cols)));
    const clampedRows = Math.max(1, Math.min(0xffff, Math.trunc(rows)));
    const newTerm = this._newHandle((out) => this._exports.ghostty_terminal_new(0, out, clampedCols, clampedRows), 'terminal_new');
    this._swapTerminal(newTerm, {
      applyScrollbackLimit: true,
      reapplyThemeDefaults: true,
      resetDiscarded: true,
    });
  }

  resize(cols: number, rows: number): void {
    if (this._disposed || this._term === 0) return;
    const targetCols = Math.max(1, Math.min(0xffff, Math.trunc(cols)));
    const targetRows = Math.max(1, Math.min(0xffff, Math.trunc(rows)));
    // Same-grid resize is a strict no-op: preserves pending wrap, continuation,
    // synchronized output, and avoids spurious mode 2048 size reports.
    if (targetCols === this._cols && targetRows === this._rows) return;
    const prevCols = this._cols;
    const prevRows = this._rows;
    const wasSyncOutput = this.getMode(DEC_MODE_SYNC_OUTPUT);
    const rc = this._exports.ghostty_terminal_resize(this._term, targetCols, targetRows, this._cellWidthPx, this._cellHeightPx);
    if (rc !== RESULT_SUCCESS) throw new Error(`OfficeGhosttyCore: resize failed (${rc})`);
    if (wasSyncOutput && !this.getMode(DEC_MODE_SYNC_OUTPUT)) {
      // Upstream `ghostty_terminal_resize` clears DEC mode 2026 on geometry change.
      // Restore it directly via `GHOSTTY_TERMINAL_OPT_MODE` without injecting VT
      // bytes into an unfinished parser state or incrementing `_syncGen`.
      this._suppressSyncGen = true;
      try {
        this._setMode(DEC_MODE_SYNC_OUTPUT, true);
      } finally {
        this._suppressSyncGen = false;
      }
    }
    this._cols = this._readU16Data(this._term, TERM_DATA_COLS);
    this._rows = this._readU16Data(this._term, TERM_DATA_ROWS);
    this._applyScrollbackLimit(this._term, this._scrollbackLines, this._cols);
    this._forceFullDirty = true;
    this._rowCellsById.clear();
    // A rows-only shrink pushes viewport lines into scrollback without reflow,
    // which genuinely evicts oldest logical lines at the scrollback cap.
    if (this._cols === prevCols && this._rows < prevRows) {
      this._updateScrollbackDiscardedAfterWrite();
    } else {
      // Column reflow changes physical history row count without discarding lines;
      // keep the logical discarded counter continuous across the resize.
      this._reanchorWithoutDiscarding();
    }
    this._pruneTrackedPositions(false);
    this._invalidateCaches();
  }

  dispose(): void {
    if (this._disposed) return;
    this._disposed = true;
    this._freePrimaryClone();
    this._releaseTrackedHandles();
    this._freeScrollbackAnchor();
    if (this._term !== 0) {
      this._exports.ghostty_terminal_free(this._term);
      this._term = 0;
    }
    this._exports.ghostty_key_event_free(this._keyEvent);
    this._exports.ghostty_key_encoder_free(this._keyEncoder);
    this._exports.ghostty_render_state_row_cells_free(this._rowCells);
    this._exports.ghostty_render_state_row_iterator_free(this._rowIter);
    this._exports.ghostty_render_state_free(this._renderState);
    this._exports.ghostty_wasm_free(this._scratch, SCRATCH_BYTES);
    const table = this._exports.__indirect_function_table;
    for (const slot of this._callbacks.all) table.set(slot, null);
    this._cols = 0;
    this._rows = 0;
    this._rowIdMap.clear();
    this._rowCellsById.clear();
    this._responses = [];
  }

  // -- Atomic Binary Checkpoint & Restore --

  /**
   * Serializes the full terminal state (both primary and alternate screens,
   * scrollback history, cursor, pending wrap, modes, Kitty keyboard stacks,
   * OSC color overrides, title, PWD, and unfinished parser continuation) into
   * a binary `libghostty-vt` snapshot.
   */
  checkpoint(): Uint8Array {
    if (this._disposed || this._term === 0) {
      throw new Error('OfficeGhosttyCore: cannot checkpoint an uninitialized or disposed core');
    }
    const outBuf = this._scratch;
    const outLen = this._scratch + 4;
    const rc = this._exports.ghostty_snapshot_encode_alloc(this._term, 0, outBuf, outLen);
    if (rc !== RESULT_SUCCESS) throw new Error(`OfficeGhosttyCore: snapshot encode failed (${rc})`);
    const view = this._view();
    const ptr = view.getUint32(outBuf, true);
    const len = view.getUint32(outLen, true);
    try {
      return new Uint8Array(this._exports.memory.buffer, ptr, len).slice();
    } finally {
      this._exports.ghostty_free(0, ptr, len);
    }
  }

  /**
   * Atomically replaces the terminal state from a binary checkpoint produced
   * by `checkpoint()`, without replaying VT bytes. Preserves exact parser
   * continuation, pending wrap, screens, history, modes, Kitty keyboard
   * stacks, and application OSC color overrides. Saved host theme defaults are
   * re-applied without clobbering restored application overrides. Assigns
   * fresh row identities and invalidates prior tracked positions.
   *
   * When `expected` is provided, verifies the decoded grid matches
   * `expected.cols` and `expected.rows` before swapping, freeing the decoded
   * handle and leaving the existing terminal untouched on mismatch.
   *
   * Throws on invalid, truncated, or mismatched checkpoints while leaving the
   * existing terminal untouched.
   */
  restore(bytes: Uint8Array, expected?: RestoreExpectedSize): void {
    if (this._disposed) throw new Error('OfficeGhosttyCore: cannot restore a disposed core');
    if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
      throw new Error('OfficeGhosttyCore: snapshot bytes must be a non-empty Uint8Array');
    }
    const newTerm = this._decodeSnapshot(bytes, true);
    if (expected !== undefined) {
      const decodedCols = this._readU16Data(newTerm, TERM_DATA_COLS);
      const decodedRows = this._readU16Data(newTerm, TERM_DATA_ROWS);
      if (decodedCols !== expected.cols || decodedRows !== expected.rows) {
        this._exports.ghostty_terminal_free(newTerm);
        throw new Error(`OfficeGhosttyCore: snapshot dimensions ${decodedCols}x${decodedRows} do not match expected ${expected.cols}x${expected.rows}`);
      }
    }
    this._swapTerminal(newTerm, {
      applyScrollbackLimit: false,
      reapplyThemeDefaults: true,
      resetDiscarded: true,
    });
  }

  // -- VT I/O --

  writeString(str: string, afterChunk?: () => void): void {
    if (this._disposed || this._term === 0) return;
    if (str.length > 0) {
      this._writeBytes(utf8Encoder.encode(str));
    }
    afterChunk?.();
  }

  writeRaw(data: Uint8Array, afterChunk?: () => void): void {
    if (this._disposed || this._term === 0) return;
    if (data.byteLength > 0) {
      this._writeBytes(data);
    }
    afterChunk?.();
  }

  // -- Active Screen Grid & Dirty State --

  getCell(row: number, col: number): OfficeCellData {
    if (this._disposed || this._term === 0) return BLANK_CELL;
    if (row < 0 || row >= this._rows || col < 0 || col >= this._cols) return BLANK_CELL;
    this._ensureViewport();
    return this._viewportCells[row]?.[col] ?? BLANK_CELL;
  }

  getRowMetadata(row: number): TerminalRowMetadata | null {
    if (this._disposed || this._term === 0 || !Number.isInteger(row) || row < 0 || row >= this._rows) {
      return null;
    }
    this._ensureViewport();
    const meta = this._rowMeta[row];
    return meta ? { ...meta } : null;
  }

  getRowId(row: number): number | null {
    if (this._disposed || this._term === 0 || !Number.isInteger(row) || row < 0 || row >= this._rows) {
      return null;
    }
    this._ensureViewport();
    return this._rowIds[row] ?? null;
  }

  isRowContentDirty(row: number): boolean {
    if (this._disposed || this._term === 0 || row < 0 || row >= this._rows) return false;
    this._ensureViewport();
    return this._rowDirty[row] ?? false;
  }

  isDirtyRow(row: number): boolean {
    return this.isRowContentDirty(row);
  }

  clearDirty(): void {
    if (this._disposed || this._term === 0) return;
    this._ensureViewport();
    this._exports.ghostty_render_state_clean(this._renderState);
    this._forceFullDirty = false;
    for (let r = 0; r < this._rowDirty.length; r++) this._rowDirty[r] = false;
  }

  getCols(): number {
    return this._cols;
  }

  getRows(): number {
    return this._rows;
  }

  getCursor(): CursorState {
    if (this._disposed || this._term === 0) {
      return { row: 0, col: 0, visible: false, shape: 'block', blinking: false };
    }
    this._ensureViewport();
    return { ...this._cursor };
  }

  // -- Theme Defaults & Color Overrides --

  setThemeColors(colors: TerminalThemeColors, options?: ThemeColorsOptions): void {
    assertThemeColors(colors);
    if (this._disposed) return;

    const prevDark = this._term !== 0 ? this._effectiveBgDark() : null;
    this._themeColors = { ...colors, palette: [...colors.palette] };
    if (this._term === 0) return;

    this._applyThemeDefaults(this._term, this._themeColors);
    this._paletteStale = true;
    this._rowCellsById.clear();
    this._forceFullDirty = true;
    this._invalidateCaches();

    if (!options?.quiet && prevDark !== null && this.getMode(DEC_MODE_REPORT_COLOR_SCHEME)) {
      const overrides = this.getColorOverrides();
      if (overrides.background === undefined) {
        const nextDark = isDarkRgb(colors.background);
        if (nextDark !== prevDark) {
          this._responses.push(`\x1b[?997;${nextDark ? 1 : 2}n`);
        }
      }
    }
  }

  getColorOverrides(): TerminalColorOverrides {
    const out: TerminalColorOverrides = {};
    if (this._disposed || this._term === 0) return out;
    const fg = this._readColorOverride(TERM_DATA_COLOR_FOREGROUND, TERM_DATA_COLOR_FOREGROUND_DEFAULT);
    if (fg !== undefined) out.foreground = fg;
    const bg = this._readColorOverride(TERM_DATA_COLOR_BACKGROUND, TERM_DATA_COLOR_BACKGROUND_DEFAULT);
    if (bg !== undefined) out.background = bg;
    const cursor = this._readColorOverride(TERM_DATA_COLOR_CURSOR, TERM_DATA_COLOR_CURSOR_DEFAULT);
    if (cursor !== undefined) out.cursor = cursor;
    return out;
  }

  // -- Modes --

  getMode(mode: number, ansi = false): boolean {
    if (this._disposed || this._term === 0) return false;
    const packed = (mode & 0x7fff) | (ansi ? 0x8000 : 0);
    const ptr = this._scratch;
    const view = this._view();
    view.setUint16(ptr, packed, true);
    view.setUint8(ptr + 2, 0);
    const rc = this._exports.ghostty_terminal_get(this._term, TERM_DATA_MODE, ptr);
    if (rc !== RESULT_SUCCESS) return false;
    return this._view().getUint8(ptr + 2) !== 0;
  }

  cursorKeysApp(): boolean {
    return this.getMode(DEC_MODE_CURSOR_KEYS);
  }

  bracketedPaste(): boolean {
    return this.getMode(DEC_MODE_BRACKETED_PASTE);
  }

  usingAltScreen(): boolean {
    if (this._disposed || this._term === 0) return false;
    return this._readI32Data(this._term, TERM_DATA_ACTIVE_SCREEN) === SCREEN_ALTERNATE;
  }

  mouseTracking(): 0 | 1000 | 1002 | 1003 {
    if (this._disposed || this._term === 0) return 0;
    if (this.getMode(DEC_MODE_MOUSE_ANY)) return 1003;
    if (this.getMode(DEC_MODE_MOUSE_BUTTON)) return 1002;
    if (this.getMode(DEC_MODE_MOUSE_NORMAL)) return 1000;
    return 0;
  }

  mouseSgr(): boolean {
    return this.getMode(DEC_MODE_MOUSE_SGR);
  }

  mouseEncoding(): MouseEncoding | null {
    if (this._disposed || this._term === 0) return null;
    if (this.getMode(DEC_MODE_MOUSE_SGR_PIXELS)) return 'sgr-pixels';
    if (this.getMode(DEC_MODE_MOUSE_SGR)) return 'sgr';
    if (this.getMode(DEC_MODE_MOUSE_URXVT)) return 'urxvt';
    if (this.getMode(DEC_MODE_MOUSE_UTF8)) return 'utf8';
    return 'x10';
  }

  focusEvents(): boolean {
    return this.getMode(DEC_MODE_FOCUS_EVENT);
  }

  synchronizedOutput(): boolean {
    return this.getMode(DEC_MODE_SYNC_OUTPUT);
  }

  synchronizedOutputGeneration(): number {
    if (this._disposed || this._term === 0) return 0;
    return this._syncGen;
  }

  kittyKeyboardFlags(): number {
    if (this._disposed || this._term === 0) return 0;
    const rc = this._exports.ghostty_terminal_get(this._term, TERM_DATA_KITTY_KEYBOARD_FLAGS, this._scratch);
    if (rc !== RESULT_SUCCESS) return 0;
    return this._view().getUint8(this._scratch);
  }

  modifyOtherKeys(): 0 | 2 {
    if (this._disposed || this._term === 0) return 0;
    // libghostty copies `terminal.flags.modify_other_keys_2` into the key encoder.
    // With Kitty keyboard flags forced to 0, Alt+Escape encodes as `\x1b[27;3;27~`
    // if and only if modifyOtherKeys level 2 is active (otherwise `\x1b\x1b`).
    const zeroPtr = this._scratch;
    const outPtr = this._scratch + 8;
    const writtenPtr = this._scratch + 40;
    this._view().setUint8(zeroPtr, 0);
    this._exports.ghostty_key_encoder_set_from_terminal(this._keyEncoder, this._term);
    this._exports.ghostty_key_encoder_set(this._keyEncoder, KEY_ENC_OPT_KITTY_FLAGS, zeroPtr);
    const rc = this._exports.ghostty_key_encoder_encode(this._keyEncoder, this._keyEvent, outPtr, 32, writtenPtr);
    if (rc !== RESULT_SUCCESS) return 0;
    const written = this._view().getUint32(writtenPtr, true);
    if (written < 5) return 0;
    const u8 = new Uint8Array(this._exports.memory.buffer, outPtr, written);
    // Check for `\x1b[27;` prefix.
    return u8[0] === 0x1b && u8[1] === 0x5b && u8[2] === 0x32 && u8[3] === 0x37 && u8[4] === 0x3b ? 2 : 0;
  }

  // -- Side Outputs & Replies --

  getTitle(): string | null {
    if (this._disposed || this._term === 0 || !this._titleDirty) return null;
    this._titleDirty = false;
    return this._readGhosttyString(this._term, TERM_DATA_TITLE);
  }

  getWorkingDirectory(): string | null {
    if (this._disposed || this._term === 0 || !this._pwdDirty) return null;
    this._pwdDirty = false;
    return this._readGhosttyString(this._term, TERM_DATA_PWD);
  }

  getBellCount(): number {
    if (this._disposed || this._term === 0) return 0;
    const count = this._bellCount;
    this._bellCount = 0;
    return count;
  }

  getClipboardWrite(): string | null {
    if (this._disposed || this._term === 0 || this._pendingClipboard === null) return null;
    const text = this._pendingClipboard;
    this._pendingClipboard = null;
    return text;
  }

  getShellIntegrationState(): ShellIntegrationState | null {
    if (this._disposed || this._term === 0 || !this._shellDirty) return null;
    this._shellDirty = false;
    return { ...this._shellState };
  }

  getResponse(): string | null {
    if (this._disposed || this._responses.length === 0) return null;
    return this._responses.shift() ?? null;
  }

  // -- Active Screen Scrollback --

  getScrollbackCount(): number {
    if (this._disposed || this._term === 0) return 0;
    return this._visibleScrollbackCount();
  }

  getScrollbackDiscardedCount(): number {
    if (this._disposed || this._term === 0) return 0;
    return this._logicalDiscarded;
  }

  setScrollbackLines(lines: number): void {
    assertScrollbackLines(lines);
    if (this._disposed) return;
    this._scrollbackLines = lines;
    if (this._term !== 0) {
      this._applyScrollbackLimit(this._term, lines, this._cols);
      this._updateScrollbackDiscardedAfterWrite();
      this._pruneTrackedPositions(false);
      this._invalidateCaches();
    }
  }

  getScrollbackCell(offset: number, col: number): OfficeCellData {
    if (this._disposed || this._term === 0) return BLANK_CELL;
    const row = this._ensureScrollbackRow(offset);
    if (!row || col < 0 || col >= row.length) return BLANK_CELL;
    return row[col];
  }

  getScrollbackLineLen(offset: number): number {
    if (this._disposed || this._term === 0) return 0;
    const row = this._ensureScrollbackRow(offset);
    return row ? row.length : 0;
  }

  getScrollbackRowMetadata(offset: number): TerminalRowMetadata | null {
    if (this._disposed || this._term === 0 || !Number.isInteger(offset) || offset < 0) return null;
    const physSb = this._physicalScrollbackCount();
    const visSb = Math.min(physSb, this._scrollbackLines);
    if (offset >= visSb) return null;
    return this._readRowMetaAt(this._term, POINT_HISTORY, physSb - 1 - offset);
  }

  // -- Position Tracking & Prompt Navigation --

  trackPosition(position: TerminalPosition): TrackedTerminalPosition | null {
    if (
      this._disposed ||
      this._term === 0 ||
      this._trackedSlots.size >= MAX_TRACKED_POSITIONS ||
      !Number.isInteger(position.row) ||
      position.row < 0 ||
      position.row > MAX_U32 ||
      !Number.isInteger(position.col) ||
      position.col < 0 ||
      position.col >= 0x10000
    ) {
      return null;
    }
    const physSb = this._physicalScrollbackCount();
    const visSb = Math.min(physSb, this._scrollbackLines);
    const hiddenPrefix = physSb - visSb;
    if (position.row >= visSb + this._rows) return null;

    const pointPtr = this._scratch;
    const outPtr = this._scratch + 32;
    this._writePoint(pointPtr, POINT_SCREEN, position.col, position.row + hiddenPrefix);
    const rc = this._exports.ghostty_terminal_grid_ref_track(this._term, pointPtr, outPtr);
    if (rc !== RESULT_SUCCESS) return null;
    const handle = this._view().getUint32(outPtr, true);
    if (handle === 0) return null;

    const owner = this._positionOwner;
    const slot: TrackedSlot = { handle, altScreen: this.usingAltScreen(), dead: false };
    this._trackedSlots.add(slot);
    let disposed = false;

    return {
      resolve: () => {
        if (disposed || this._disposed || owner !== this._positionOwner || slot.dead || slot.handle === 0) return null;
        if (this.usingAltScreen() !== slot.altScreen) {
          this._killTrackedSlot(slot);
          return null;
        }
        if (this._exports.ghostty_tracked_grid_ref_has_value(slot.handle) === 0) {
          this._killTrackedSlot(slot);
          return null;
        }
        const coordPtr = this._scratch;
        const pointRc = this._exports.ghostty_tracked_grid_ref_point(slot.handle, POINT_SCREEN, coordPtr);
        if (pointRc !== RESULT_SUCCESS) {
          this._killTrackedSlot(slot);
          return null;
        }
        const view = this._view();
        const col = view.getUint16(coordPtr, true);
        const physRow = view.getUint32(coordPtr + 4, true);
        const curPhysSb = this._physicalScrollbackCount();
        const curHidden = curPhysSb - Math.min(curPhysSb, this._scrollbackLines);
        const logicalRow = physRow - curHidden;
        if (logicalRow < 0) {
          this._killTrackedSlot(slot);
          return null;
        }
        return { row: logicalRow, col };
      },
      dispose: () => {
        if (disposed) return;
        disposed = true;
        if (owner === this._positionOwner && this._trackedSlots.delete(slot)) {
          this._killTrackedSlot(slot);
        }
      },
    };
  }

  findPrompt(row: number, direction: -1 | 1): number | null {
    if (this._disposed || this._term === 0 || !Number.isInteger(row) || row < 0 || (direction !== -1 && direction !== 1)) {
      return null;
    }
    const physSb = this._physicalScrollbackCount();
    const visSb = Math.min(physSb, this._scrollbackLines);
    const hiddenPrefix = physSb - visSb;
    const totalPhysRows = physSb + this._rows;
    if (visSb + this._rows === 0) return null;

    const physOrigin = row + hiddenPrefix;
    if (direction === 1) {
      for (let y = physOrigin + 1; y < totalPhysRows; y++) {
        if (this._readRowSemanticPromptAt(this._term, POINT_SCREEN, y) === ROW_SEMANTIC_PROMPT) {
          return y - hiddenPrefix;
        }
      }
      return null;
    }

    for (let y = Math.min(physOrigin - 1, totalPhysRows - 1); y >= hiddenPrefix; y--) {
      const promptKind = this._readRowSemanticPromptAt(this._term, POINT_SCREEN, y);
      if (promptKind === ROW_SEMANTIC_NONE) continue;
      // Walk up to the start of a prompt/continuation block within the visible window.
      let start = y;
      while (start > hiddenPrefix && this._readRowSemanticPromptAt(this._term, POINT_SCREEN, start) === ROW_SEMANTIC_PROMPT_CONTINUATION) {
        start--;
      }
      if (start < physOrigin) return start - hiddenPrefix;
      y = start;
    }
    return null;
  }

  // -- Screen-Aware Accessors (for Server Normal Screen Reads during Alt Screen) --

  getScreenScrollbackCount(screen: OfficeGhosttyScreen): number {
    if (this._disposed || this._term === 0) return 0;
    const alt = this.usingAltScreen();
    if (screen === 'active' || (screen === 'normal' && !alt) || (screen === 'alternate' && alt)) {
      return this.getScrollbackCount();
    }
    if (screen === 'alternate') return 0;
    const clone = this._ensurePrimaryClone();
    return clone ? Math.min(this._primaryCloneScrollback, this._scrollbackLines) : 0;
  }

  getScreenCell(screen: OfficeGhosttyScreen, row: number, col: number): OfficeCellData {
    if (this._disposed || this._term === 0) return BLANK_CELL;
    const alt = this.usingAltScreen();
    if (screen === 'active' || (screen === 'normal' && !alt) || (screen === 'alternate' && alt)) {
      return this.getCell(row, col);
    }
    if (screen === 'alternate') return BLANK_CELL;
    const clone = this._ensurePrimaryClone();
    if (!clone || row < 0 || row >= this._primaryCloneRows || col < 0 || col >= this._primaryCloneCols) {
      return BLANK_CELL;
    }
    const cells = this._readCloneRow(clone, `a:${row}`, POINT_ACTIVE, row, this._primaryCloneCols);
    return cells[col] ?? BLANK_CELL;
  }

  getScreenScrollbackCell(screen: OfficeGhosttyScreen, offset: number, col: number): OfficeCellData {
    if (this._disposed || this._term === 0) return BLANK_CELL;
    const alt = this.usingAltScreen();
    if (screen === 'active' || (screen === 'normal' && !alt) || (screen === 'alternate' && alt)) {
      return this.getScrollbackCell(offset, col);
    }
    if (screen === 'alternate') return BLANK_CELL;
    const clone = this._ensurePrimaryClone();
    const visSb = clone ? Math.min(this._primaryCloneScrollback, this._scrollbackLines) : 0;
    if (!clone || offset < 0 || offset >= visSb || col < 0 || col >= this._primaryCloneCols) {
      return BLANK_CELL;
    }
    const historyY = this._primaryCloneScrollback - 1 - offset;
    const cells = this._readCloneRow(clone, `h:${historyY}`, POINT_HISTORY, historyY, this._primaryCloneCols);
    return cells[col] ?? BLANK_CELL;
  }

  getScreenScrollbackLineLen(screen: OfficeGhosttyScreen, offset: number): number {
    if (this._disposed || this._term === 0) return 0;
    const alt = this.usingAltScreen();
    if (screen === 'active' || (screen === 'normal' && !alt) || (screen === 'alternate' && alt)) {
      return this.getScrollbackLineLen(offset);
    }
    if (screen === 'alternate') return 0;
    const clone = this._ensurePrimaryClone();
    const visSb = clone ? Math.min(this._primaryCloneScrollback, this._scrollbackLines) : 0;
    if (!clone || offset < 0 || offset >= visSb) return 0;
    return this._primaryCloneCols;
  }

  getScreenRowMetadata(screen: OfficeGhosttyScreen, row: number): TerminalRowMetadata | null {
    if (this._disposed || this._term === 0) return null;
    const alt = this.usingAltScreen();
    if (screen === 'active' || (screen === 'normal' && !alt) || (screen === 'alternate' && alt)) {
      return this.getRowMetadata(row);
    }
    if (screen === 'alternate') return null;
    const clone = this._ensurePrimaryClone();
    if (!clone || !Number.isInteger(row) || row < 0 || row >= this._primaryCloneRows) return null;
    return this._readRowMetaAt(clone, POINT_ACTIVE, row);
  }

  getScreenScrollbackRowMetadata(screen: OfficeGhosttyScreen, offset: number): TerminalRowMetadata | null {
    if (this._disposed || this._term === 0) return null;
    const alt = this.usingAltScreen();
    if (screen === 'active' || (screen === 'normal' && !alt) || (screen === 'alternate' && alt)) {
      return this.getScrollbackRowMetadata(offset);
    }
    if (screen === 'alternate') return null;
    const clone = this._ensurePrimaryClone();
    const visSb = clone ? Math.min(this._primaryCloneScrollback, this._scrollbackLines) : 0;
    if (!clone || !Number.isInteger(offset) || offset < 0 || offset >= visSb) return null;
    return this._readRowMetaAt(clone, POINT_HISTORY, this._primaryCloneScrollback - 1 - offset);
  }

  // -- Graphics & Misc TerminalCore Compatibility --

  getGraphicsState(): TerminalGraphicsState | null {
    // Office owns Kitty graphics via its sidecar and placeholder overlay.
    return null;
  }

  getGraphicsImage(_imageId: number, _version: number): TerminalImageData | null {
    return null;
  }

  getResourceState(): TerminalResourceState {
    return {};
  }

  getUnhandledSequences(): UnhandledSequence[] {
    return [];
  }

  setUpdateListener(listener: (() => void) | null): void {
    this._updateListener = listener;
  }

  // -- Internal Implementation --

  private _view(): DataView {
    return new DataView(this._exports.memory.buffer);
  }

  private _alloc(size: number): number {
    const ptr = this._exports.ghostty_wasm_alloc(size);
    if (ptr === 0) throw new Error(`OfficeGhosttyCore: WASM allocation failed (${size} bytes)`);
    return ptr;
  }

  private _newHandle(create: (outPtr: number) => number, label: string): number {
    const outPtr = this._alloc(4);
    try {
      this._view().setUint32(outPtr, 0, true);
      const rc = create(outPtr);
      if (rc !== RESULT_SUCCESS) throw new Error(`OfficeGhosttyCore: ${label} failed (${rc})`);
      const handle = this._view().getUint32(outPtr, true);
      if (handle === 0) throw new Error(`OfficeGhosttyCore: ${label} returned null handle`);
      return handle;
    } finally {
      this._exports.ghostty_wasm_free(outPtr, 4);
    }
  }

  private _installCallbacks(): CallbackSlots {
    const table = this._exports.__indirect_function_table;
    const all: number[] = [];
    const register = (arity: number, hasReturn: boolean, fn: (...args: number[]) => number | undefined): number => {
      const slot = table.grow(1);
      table.set(slot, createCallbackThunk(arity, hasReturn, fn));
      all.push(slot);
      return slot;
    };

    const writePty = register(4, false, (term, _ud, ptr, len) => {
      if (term !== this._term || this._disposed || len === 0) return;
      const bytes = new Uint8Array(this._exports.memory.buffer, ptr, len);
      this._responses.push(utf8Decoder.decode(bytes));
    });

    const bell = register(2, false, (term) => {
      if (term !== this._term || this._disposed) return;
      this._bellCount++;
    });

    const titleChanged = register(2, false, (term) => {
      if (term !== this._term || this._disposed) return;
      this._titleDirty = true;
    });

    const pwdChanged = register(2, false, (term) => {
      if (term !== this._term || this._disposed) return;
      this._pwdDirty = true;
    });

    const clipboardWrite = register(3, false, (term, _ud, reqPtr) => {
      if (term !== this._term || this._disposed || reqPtr === 0) return;
      const view = this._view();
      // Only honor standard clipboard ('c'); ignore primary/selection selectors.
      if (view.getInt32(reqPtr, true) !== CLIPBOARD_LOCATION_STANDARD) return;
      const contentsPtr = view.getUint32(reqPtr + 4, true);
      const contentsLen = view.getUint32(reqPtr + 8, true);
      if (contentsPtr === 0 || contentsLen === 0) {
        this._pendingClipboard = '';
        return;
      }
      let chosenDataPtr = 0;
      let chosenDataLen = 0;
      for (let i = 0; i < contentsLen; i++) {
        const entry = contentsPtr + i * 16;
        const mimePtr = view.getUint32(entry, true);
        const mimeLen = view.getUint32(entry + 4, true);
        const dataPtr = view.getUint32(entry + 8, true);
        const dataLen = view.getUint32(entry + 12, true);
        if (i === 0) {
          chosenDataPtr = dataPtr;
          chosenDataLen = dataLen;
        }
        if (mimePtr !== 0 && mimeLen > 0) {
          const mime = utf8Decoder.decode(new Uint8Array(this._exports.memory.buffer, mimePtr, mimeLen));
          if (mime === 'text/plain' || mime.startsWith('text/plain;')) {
            chosenDataPtr = dataPtr;
            chosenDataLen = dataLen;
            break;
          }
        }
      }
      if (chosenDataLen > MAX_CLIPBOARD_BYTES) return;
      if (chosenDataPtr === 0 || chosenDataLen === 0) {
        this._pendingClipboard = '';
        return;
      }
      try {
        this._pendingClipboard = fatalUtf8Decoder.decode(new Uint8Array(this._exports.memory.buffer, chosenDataPtr, chosenDataLen));
      } catch {
        // Reject invalid UTF-8 payloads rather than substituting replacement characters.
      }
    });

    const semanticPrompt = register(3, false, (term, _ud, evPtr) => {
      if (term !== this._term || this._disposed || evPtr === 0) return;
      const view = this._view();
      const kind = view.getInt32(evPtr, true);
      const hasExitCode = view.getUint8(evPtr + 8) !== 0;
      const exitCode = view.getInt32(evPtr + 12, true);
      if (kind === SEMANTIC_PROMPT_START) {
        this._shellState = { phase: 'prompt', exitCode: this._shellState.exitCode };
        this._shellDirty = true;
      } else if (kind === SEMANTIC_PROMPT_INPUT_START) {
        this._shellState = { phase: 'input', exitCode: this._shellState.exitCode };
        this._shellDirty = true;
      } else if (kind === SEMANTIC_PROMPT_OUTPUT_START) {
        this._shellState = { phase: 'running', exitCode: null };
        this._shellDirty = true;
      } else if (kind === SEMANTIC_PROMPT_COMMAND_END) {
        this._shellState = { phase: 'complete', exitCode: hasExitCode ? exitCode : null };
        this._shellDirty = true;
      }
    });

    const renderHold = register(3, false, (term, _ud, held) => {
      if (term !== this._term || this._disposed) return;
      if (held !== 0 && !this._suppressSyncGen) this._syncGen++;
    });

    const reset = register(2, false, (term) => {
      if (term !== this._term || this._disposed) return;
      this._sawResetInWrite = true;
      this._pwdDirty = true;
      this._shellState = { phase: 'unknown', exitCode: null };
      this._shellDirty = true;
    });

    const colorScheme = register(3, true, (term, _ud, outSchemePtr) => {
      if (term !== this._term || this._disposed || outSchemePtr === 0) return 0;
      const dark = this._effectiveBgDark() ?? true;
      this._view().setInt32(outSchemePtr, dark ? COLOR_SCHEME_DARK : COLOR_SCHEME_LIGHT, true);
      return 1;
    });

    const size = register(3, true, (term, _ud, outSizePtr) => {
      if (term !== this._term || this._disposed || outSizePtr === 0) return 0;
      const view = this._view();
      view.setUint16(outSizePtr, this._rows, true);
      view.setUint16(outSizePtr + 2, this._cols, true);
      view.setUint32(outSizePtr + 4, this._cellWidthPx, true);
      view.setUint32(outSizePtr + 8, this._cellHeightPx, true);
      return 1;
    });

    return {
      writePty,
      bell,
      titleChanged,
      pwdChanged,
      clipboardWrite,
      semanticPrompt,
      renderHold,
      reset,
      colorScheme,
      size,
      all,
    };
  }

  private _attachCallbacks(term: number): void {
    const set = this._exports.ghostty_terminal_set;
    set(term, TERM_OPT_WRITE_PTY, this._callbacks.writePty);
    set(term, TERM_OPT_BELL, this._callbacks.bell);
    set(term, TERM_OPT_TITLE_CHANGED, this._callbacks.titleChanged);
    set(term, TERM_OPT_PWD_CHANGED, this._callbacks.pwdChanged);
    set(term, TERM_OPT_CLIPBOARD_WRITE, this._callbacks.clipboardWrite);
    set(term, TERM_OPT_SEMANTIC_PROMPT, this._callbacks.semanticPrompt);
    set(term, TERM_OPT_RENDER_HOLD, this._callbacks.renderHold);
    set(term, TERM_OPT_RESET, this._callbacks.reset);
    set(term, TERM_OPT_COLOR_SCHEME, this._callbacks.colorScheme);
    set(term, TERM_OPT_SIZE, this._callbacks.size);
  }

  private _applyContinuationLimit(term: number): void {
    this._view().setUint32(this._scratch, this._maxContinuationBytes, true);
    this._exports.ghostty_terminal_set(term, TERM_OPT_CONTINUATION_MAX_BYTES, this._scratch);
  }

  private _applyScrollbackLimit(term: number, lines: number, cols: number): void {
    // Raise `scrollback_max_bytes` so `scrollback_max_lines` governs pruning rather
    // than libghostty-vt's 10 KB default byte cap, and add one full page of physical
    // headroom above `lines` so whole-page pruning never underfills the visible window.
    const physicalLimit = lines === 0 ? 0 : Math.min(MAX_U32, lines + pageHeadroom(cols));
    this._view().setUint32(this._scratch, MAX_U32, true);
    this._exports.ghostty_terminal_set(term, TERM_OPT_SCROLLBACK_MAX_BYTES, this._scratch);
    this._view().setUint32(this._scratch, physicalLimit, true);
    this._exports.ghostty_terminal_set(term, TERM_OPT_SCROLLBACK_MAX_LINES, this._scratch);
  }

  private _applyThemeDefaults(term: number, colors: TerminalThemeColors): void {
    const writeRgb = (opt: number, rgb: number) => {
      const u8 = new Uint8Array(this._exports.memory.buffer, this._scratch, 3);
      u8[0] = (rgb >>> 16) & 0xff;
      u8[1] = (rgb >>> 8) & 0xff;
      u8[2] = rgb & 0xff;
      this._exports.ghostty_terminal_set(term, opt, this._scratch);
    };
    writeRgb(TERM_OPT_COLOR_FOREGROUND, colors.foreground);
    writeRgb(TERM_OPT_COLOR_BACKGROUND, colors.background);
    writeRgb(TERM_OPT_COLOR_CURSOR, colors.cursor);

    // Update entries 0..15 of the default palette without touching OSC 4 overrides.
    const palPtr = this._scratch;
    if (this._exports.ghostty_terminal_get(term, TERM_DATA_COLOR_PALETTE_DEFAULT, palPtr) === RESULT_SUCCESS) {
      const u8 = new Uint8Array(this._exports.memory.buffer, palPtr, 256 * 3);
      for (let i = 0; i < 16; i++) {
        const rgb = colors.palette[i];
        u8[i * 3] = (rgb >>> 16) & 0xff;
        u8[i * 3 + 1] = (rgb >>> 8) & 0xff;
        u8[i * 3 + 2] = rgb & 0xff;
      }
      this._exports.ghostty_terminal_set(term, TERM_OPT_COLOR_PALETTE, palPtr);
    }
  }

  private _swapTerminal(newTerm: number, opts: { applyScrollbackLimit: boolean; reapplyThemeDefaults: boolean; resetDiscarded: boolean }): void {
    this._freePrimaryClone();
    this._releaseTrackedHandles();
    this._freeScrollbackAnchor();

    if (this._term !== 0) {
      this._exports.ghostty_terminal_free(this._term);
    }
    this._term = newTerm;

    this._cols = this._readU16Data(newTerm, TERM_DATA_COLS);
    this._rows = this._readU16Data(newTerm, TERM_DATA_ROWS);

    this._applyContinuationLimit(newTerm);
    this._applyScrollbackLimit(newTerm, this._scrollbackLines, this._cols);
    if (opts.reapplyThemeDefaults && this._themeColors) this._applyThemeDefaults(newTerm, this._themeColors);
    this._attachCallbacks(newTerm);

    this._responses = [];
    this._bellCount = 0;
    this._titleDirty = !opts.applyScrollbackLimit && this._readGhosttyString(newTerm, TERM_DATA_TITLE).length > 0;
    this._pwdDirty = !opts.applyScrollbackLimit && this._readGhosttyString(newTerm, TERM_DATA_PWD).length > 0;
    this._pendingClipboard = null;
    this._shellState = { phase: 'unknown', exitCode: null };
    this._shellDirty = false;
    this._syncGen = 0;
    if (opts.resetDiscarded) {
      const physSb = this.usingAltScreen() ? 0 : this._physicalScrollbackCount();
      const hiddenPrefix = physSb - Math.min(physSb, this._scrollbackLines);
      this._physDiscarded = 0;
      this._discardedBias = hiddenPrefix;
      this._logicalDiscarded = 0;
    }

    // Fresh row identities on init/restore (monotonic `_nextRowId` never resets).
    this._rowIdMap.clear();
    this._rowCellsById.clear();
    this._viewportCells = [];
    this._rowIds = [];
    this._rowDirty = [];
    this._rowMeta = [];
    this._forceFullDirty = true;
    this._paletteStale = true;

    this._pinScrollbackAnchor();
    this._invalidateCaches();
  }

  private _decodeSnapshot(bytes: Uint8Array, retainContinuation: boolean): number {
    const bufPtr = this._alloc(bytes.byteLength);
    let decoder = 0;
    try {
      new Uint8Array(this._exports.memory.buffer, bufPtr, bytes.byteLength).set(bytes);
      decoder = this._newHandle((out) => this._exports.ghostty_snapshot_decoder_new_buf(0, out, bufPtr, bytes.byteLength), 'snapshot_decoder_new_buf');
      this._view().setUint32(this._scratch, this._maxContinuationBytes, true);
      let rc = this._exports.ghostty_snapshot_decoder_set(decoder, SNAPSHOT_DEC_OPT_MAX_CONTINUATION_BYTES, this._scratch);
      if (rc !== RESULT_SUCCESS) throw new Error(`OfficeGhosttyCore: decoder max_continuation_bytes failed (${rc})`);

      this._view().setUint8(this._scratch, retainContinuation ? 1 : 0);
      rc = this._exports.ghostty_snapshot_decoder_set(decoder, SNAPSHOT_DEC_OPT_RETAIN_CONTINUATION, this._scratch);
      if (rc !== RESULT_SUCCESS) throw new Error(`OfficeGhosttyCore: decoder retain_continuation failed (${rc})`);

      return this._newHandle((out) => this._exports.ghostty_snapshot_decoder_decode(decoder, out), 'snapshot_decoder_decode');
    } finally {
      if (decoder !== 0) this._exports.ghostty_snapshot_decoder_free(decoder);
      this._exports.ghostty_wasm_free(bufPtr, bytes.byteLength);
    }
  }

  private _writeBytes(data: Uint8Array): void {
    // When a single write can emit more lines than our physical page headroom,
    // sub-chunk by newline count so `_scrollbackAnchor` is never pruned before
    // we measure its exact displacement.
    const maxNewlines = Math.max(128, Math.floor(pageHeadroom(this._cols) / 2));
    if (data.byteLength <= maxNewlines) {
      this._writeChunk(data);
    } else {
      let start = 0;
      let nlCount = 0;
      for (let i = 0; i < data.byteLength; i++) {
        if (data[i] === 0x0a) {
          nlCount++;
          if (nlCount >= maxNewlines) {
            this._writeChunk(data.subarray(start, i + 1));
            start = i + 1;
            nlCount = 0;
          }
        }
      }
      if (start < data.byteLength) this._writeChunk(data.subarray(start));
    }
    this._paletteStale = true;
    this._invalidateCaches();
    this._updateListener?.();
  }

  private _setMode(mode: number, value: boolean, ansi = false): void {
    const packed = (mode & 0x7fff) | (ansi ? 0x8000 : 0);
    const ptr = this._scratch;
    const view = this._view();
    view.setUint16(ptr, packed, true);
    view.setUint8(ptr + 2, value ? 1 : 0);
    this._exports.ghostty_terminal_set(this._term, TERM_OPT_MODE, ptr);
  }

  private _writeChunk(chunk: Uint8Array): void {
    const ptr = this._alloc(chunk.byteLength);
    this._sawResetInWrite = false;
    try {
      new Uint8Array(this._exports.memory.buffer, ptr, chunk.byteLength).set(chunk);
      this._exports.ghostty_terminal_vt_write(this._term, ptr, chunk.byteLength);
    } finally {
      this._exports.ghostty_wasm_free(ptr, chunk.byteLength);
    }
    const sawReset = this._sawResetInWrite;
    this._updateScrollbackDiscardedAfterWrite();
    this._pruneTrackedPositions(sawReset);
    this._sawResetInWrite = false;
  }

  private _invalidateCaches(): void {
    this._viewportStale = true;
    this._scrollbackCacheOffset = -1;
    this._scrollbackCacheCells = null;
    this._freePrimaryClone();
  }

  private _physicalScrollbackCount(): number {
    if (this._term === 0) return 0;
    return this._readU32Data(this._term, TERM_DATA_SCROLLBACK_ROWS);
  }

  private _visibleScrollbackCount(): number {
    return Math.min(this._physicalScrollbackCount(), this._scrollbackLines);
  }

  private _killTrackedSlot(slot: TrackedSlot): void {
    slot.dead = true;
    if (slot.handle !== 0) {
      this._exports.ghostty_tracked_grid_ref_free(slot.handle);
      slot.handle = 0;
    }
  }

  private _releaseTrackedHandles(): void {
    this._positionOwner = {};
    for (const slot of this._trackedSlots) {
      this._killTrackedSlot(slot);
    }
    this._trackedSlots.clear();
  }

  /**
   * Permanently invalidates tracked positions after `RIS`, cross-write screen
   * switches, or logical eviction past `scrollbackLines` so pruned handles
   * cannot resurrect across later widening reflows or `setScrollbackLines()`.
   */
  private _pruneTrackedPositions(afterReset: boolean): void {
    if (this._trackedSlots.size === 0) return;
    if (afterReset) {
      this._releaseTrackedHandles();
      return;
    }
    const curAlt = this.usingAltScreen();
    for (const slot of this._trackedSlots) {
      if (slot.altScreen !== curAlt) {
        this._releaseTrackedHandles();
        return;
      }
    }
    const physSb = this._physicalScrollbackCount();
    const curHidden = physSb - Math.min(physSb, this._scrollbackLines);
    const coordPtr = this._scratch;
    for (const slot of this._trackedSlots) {
      if (slot.dead || slot.handle === 0) continue;
      if (this._exports.ghostty_tracked_grid_ref_has_value(slot.handle) === 0) {
        this._killTrackedSlot(slot);
        continue;
      }
      if (curHidden > 0) {
        const pointRc = this._exports.ghostty_tracked_grid_ref_point(slot.handle, POINT_SCREEN, coordPtr);
        if (pointRc !== RESULT_SUCCESS || this._view().getUint32(coordPtr + 4, true) < curHidden) {
          this._killTrackedSlot(slot);
        }
      }
    }
  }

  private _freeScrollbackAnchor(): void {
    if (this._scrollbackAnchor !== 0) {
      this._exports.ghostty_tracked_grid_ref_free(this._scrollbackAnchor);
      this._scrollbackAnchor = 0;
    }
    this._scrollbackAnchorY = 0;
  }

  private _pinScrollbackAnchor(): void {
    if (this._term === 0 || this.usingAltScreen()) return;
    const sbRows = this._physicalScrollbackCount();
    const pointPtr = this._scratch;
    this._writePoint(pointPtr, POINT_ACTIVE, 0, 0);
    if (this._scrollbackAnchor === 0) {
      const outPtr = this._scratch + 32;
      if (this._exports.ghostty_terminal_grid_ref_track(this._term, pointPtr, outPtr) === RESULT_SUCCESS) {
        this._scrollbackAnchor = this._view().getUint32(outPtr, true);
        this._scrollbackAnchorY = sbRows;
      }
    } else if (this._exports.ghostty_tracked_grid_ref_set(this._scrollbackAnchor, this._term, pointPtr) === RESULT_SUCCESS) {
      this._scrollbackAnchorY = sbRows;
    } else {
      this._freeScrollbackAnchor();
    }
  }

  private _reanchorWithoutDiscarding(): void {
    if (this._term === 0 || this.usingAltScreen()) return;
    const physSb = this._physicalScrollbackCount();
    const hiddenPrefix = physSb - Math.min(physSb, this._scrollbackLines);
    this._discardedBias = this._physDiscarded + hiddenPrefix - this._logicalDiscarded;
    this._pinScrollbackAnchor();
  }

  private _updateScrollbackDiscardedAfterWrite(): void {
    if (this._term === 0) return;
    const physSb = this.usingAltScreen() ? 0 : this._physicalScrollbackCount();
    let clearedByEd3 = false;
    if (this._scrollbackAnchor !== 0) {
      if (this._exports.ghostty_tracked_grid_ref_has_value(this._scrollbackAnchor) !== 0) {
        const coordPtr = this._scratch;
        if (this._exports.ghostty_tracked_grid_ref_point(this._scrollbackAnchor, POINT_SCREEN, coordPtr) === RESULT_SUCCESS) {
          const newY = this._view().getUint32(coordPtr + 4, true);
          if (newY < this._scrollbackAnchorY) {
            // Only cap eviction (at/above logical limit) discards history; ED3 clears scrollback below cap.
            if (!this.usingAltScreen() && physSb < this._scrollbackLines) clearedByEd3 = true;
            else this._physDiscarded += this._scrollbackAnchorY - newY;
          }
        }
      } else if (!this._sawResetInWrite && this._scrollbackAnchorY > 0) {
        if (!this.usingAltScreen() && physSb < this._scrollbackLines) clearedByEd3 = true;
        else this._physDiscarded += this._scrollbackAnchorY;
      }
    }
    if (!this.usingAltScreen()) {
      const hiddenPrefix = physSb - Math.min(physSb, this._scrollbackLines);
      if (this._sawResetInWrite || clearedByEd3) {
        // RIS / ED3 clear scrollback rather than evicting lines past the cap; keep discarded monotonic.
        this._discardedBias = this._physDiscarded + hiddenPrefix - this._logicalDiscarded;
      } else {
        const nextLogical = this._physDiscarded + hiddenPrefix - this._discardedBias;
        if (nextLogical > this._logicalDiscarded) this._logicalDiscarded = nextLogical;
      }
      this._pinScrollbackAnchor();
    }
  }

  private _refreshPalette(): void {
    if (!this._paletteStale || this._term === 0) return;
    this._paletteStale = false;
    const curPtr = this._scratch;
    const defPtr = this._scratch + 768;
    const hasCur = this._exports.ghostty_terminal_get(this._term, TERM_DATA_COLOR_PALETTE, curPtr) === RESULT_SUCCESS;
    const hasDef = this._exports.ghostty_terminal_get(this._term, TERM_DATA_COLOR_PALETTE_DEFAULT, defPtr) === RESULT_SUCCESS;
    if (!hasCur) return;
    const u8 = new Uint8Array(this._exports.memory.buffer);
    let overrideChanged = false;
    for (let i = 0; i < 256; i++) {
      const cOff = curPtr + i * 3;
      const curRgb = packRgb(u8[cOff], u8[cOff + 1], u8[cOff + 2]);
      const dOff = defPtr + i * 3;
      const defRgb = hasDef ? packRgb(u8[dOff], u8[dOff + 1], u8[dOff + 2]) : curRgb;
      const overridden = curRgb !== defRgb ? 1 : 0;
      if (this._palette[i] !== curRgb || this._paletteOverridden[i] !== overridden) {
        this._palette[i] = curRgb;
        this._paletteOverridden[i] = overridden;
        overrideChanged = true;
      }
    }
    if (overrideChanged) {
      this._rowCellsById.clear();
    }
  }

  private _ensureViewport(): void {
    if (!this._viewportStale || this._term === 0) return;
    this._viewportStale = false;
    this._refreshPalette();

    const rc = this._exports.ghostty_render_state_update(this._renderState, this._term);
    if (rc !== RESULT_SUCCESS) throw new Error(`OfficeGhosttyCore: render_state_update failed (${rc})`);

    // Read cursor snapshot.
    const curPtr = this._scratch;
    this._view().setUint32(curPtr, 20, true);
    if (this._exports.ghostty_render_state_get(this._renderState, RENDER_DATA_CURSOR, curPtr) === RESULT_SUCCESS) {
      const view = this._view();
      const hasViewport = view.getUint8(curPtr + 4) !== 0;
      const col = hasViewport ? view.getUint16(curPtr + 6, true) : 0;
      const row = hasViewport ? view.getUint16(curPtr + 8, true) : 0;
      const visible = view.getUint8(curPtr + 11) !== 0 && hasViewport;
      const blinking = view.getUint8(curPtr + 12) !== 0;
      const styleVal = view.getInt32(curPtr + 16, true);
      const shape: CursorShape = styleVal === CURSOR_STYLE_UNDERLINE ? 'underline' : styleVal === CURSOR_STYLE_BAR ? 'bar' : 'block';
      this._cursor = { row, col, visible, shape, blinking };
    }

    // Iterate viewport rows.
    const iterOut = this._scratch;
    this._view().setUint32(iterOut, this._rowIter, true);
    this._exports.ghostty_render_state_get(this._renderState, RENDER_DATA_ROW_ITERATOR, iterOut);

    const nextIds: number[] = [];
    const nextDirty: boolean[] = [];
    const nextMeta: (TerminalRowMetadata | null)[] = [];
    const nextCells: (OfficeCellData[] | null)[] = [];
    const nextCache = new Map<number, OfficeCellData[]>();
    const activeIds = new Set<string>();

    let rowIdx = 0;
    while (this._exports.ghostty_render_state_row_iterator_next(this._rowIter) !== 0) {
      // 128-bit content-following row identity.
      const idPtr = this._scratch;
      this._exports.ghostty_render_state_row_get(this._rowIter, RENDER_ROW_DATA_ID, idPtr);
      const v = this._view();
      const idKey = `${v.getUint32(idPtr, true)}:${v.getUint32(idPtr + 4, true)}:${v.getUint32(idPtr + 8, true)}:${v.getUint32(idPtr + 12, true)}`;
      activeIds.add(idKey);
      let rowId = this._rowIdMap.get(idKey);
      if (rowId === undefined) {
        rowId = this._nextRowId++;
        this._rowIdMap.set(idKey, rowId);
      }

      // Row dirty flag.
      const dirtyPtr = this._scratch + 16;
      this._exports.ghostty_render_state_row_get(this._rowIter, RENDER_ROW_DATA_DIRTY, dirtyPtr);
      const dirty = this._forceFullDirty || this._view().getUint8(dirtyPtr) !== 0;

      // Row wrap metadata.
      const rawRowPtr = this._scratch + 24;
      this._exports.ghostty_render_state_row_get(this._rowIter, RENDER_ROW_DATA_RAW, rawRowPtr);
      const rawRow = this._view().getBigUint64(rawRowPtr, true);
      const meta = this._decodeRowMeta(rawRow);

      // Decode cells if dirty or not cached by rowId.
      let cells = dirty ? undefined : this._rowCellsById.get(rowId);
      if (!cells) {
        cells = this._decodeRenderRowCells(rowIdx);
      }
      nextCache.set(rowId, cells);
      nextIds.push(rowId);
      nextDirty.push(dirty);
      nextMeta.push(meta);
      nextCells.push(cells);
      rowIdx++;
    }

    // Keep `_rowIdMap` bounded to currently visible rows so scrolled-off rows do not accumulate.
    for (const key of this._rowIdMap.keys()) {
      if (!activeIds.has(key)) this._rowIdMap.delete(key);
    }
    this._rowIds = nextIds;
    this._rowDirty = nextDirty;
    this._rowMeta = nextMeta;
    this._viewportCells = nextCells;
    this._rowCellsById = nextCache;
  }

  private _decodeRenderRowCells(rowIdx: number): OfficeCellData[] {
    const viewPtr = this._scratch + 48;
    const rc = this._exports.ghostty_render_state_row_get(this._rowIter, RENDER_ROW_DATA_CELLS_RAW, viewPtr);
    if (rc !== RESULT_SUCCESS) return Array.from({ length: this._cols }, () => BLANK_CELL);
    const v = this._view();
    const cellsPtr = v.getUint32(viewPtr, true);
    const len = v.getUint32(viewPtr + 4, true);
    if (cellsPtr === 0 || len === 0) return Array.from({ length: this._cols }, () => BLANK_CELL);

    let cellsHandleBound = false;
    const ensureCellsHandle = () => {
      if (cellsHandleBound) return;
      const out = this._scratch + 64;
      this._view().setUint32(out, this._rowCells, true);
      this._exports.ghostty_render_state_row_get(this._rowIter, RENDER_ROW_DATA_CELLS, out);
      cellsHandleBound = true;
    };

    const styleCache = new Map<number, DecodedStyle>();
    const out: OfficeCellData[] = new Array(len);

    for (let col = 0; col < len; col++) {
      // Re-read view because grapheme/hyperlink queries may grow WASM memory.
      const raw = decodeRawCell(this._view(), cellsPtr + col * 8);

      let style: DecodedStyle | undefined;
      if (raw.styleId !== 0) {
        style = styleCache.get(raw.styleId);
        if (!style) {
          ensureCellsHandle();
          this._exports.ghostty_render_state_row_cells_select(this._rowCells, col);
          const stylePtr = this._scratch + 80;
          if (this._exports.ghostty_render_state_row_cells_get(this._rowCells, RENDER_CELLS_DATA_STYLE, stylePtr) === RESULT_SUCCESS) {
            style = decodeStyle(this._view(), stylePtr, this._palette, this._paletteOverridden);
            styleCache.set(raw.styleId, style);
          }
        }
      }

      let grapheme: string | undefined;
      if (raw.contentTag === CELL_CONTENT_CODEPOINT_GRAPHEME) {
        ensureCellsHandle();
        this._exports.ghostty_render_state_row_cells_select(this._rowCells, col);
        grapheme = this._readRenderCellGrapheme();
      }

      let linkUri: string | undefined;
      if (raw.hasHyperlink) {
        linkUri = this._readHyperlinkAt(this._term, POINT_ACTIVE, col, rowIdx);
      }

      out[col] = buildCellData(raw, style, grapheme, linkUri, this._palette, this._paletteOverridden);
    }
    return out;
  }

  private _readRenderCellGrapheme(): string | undefined {
    const structPtr = this._scratch + 112;
    const inlineBufPtr = this._scratch + 128;
    const inlineCap = 64; // 64 * 4 = 256 bytes inside scratch
    const view = this._view();
    view.setUint32(structPtr, inlineBufPtr, true);
    view.setUint32(structPtr + 4, inlineCap, true);
    view.setUint32(structPtr + 8, 0, true);
    const rc = this._exports.ghostty_render_state_row_cells_get(this._rowCells, RENDER_CELLS_DATA_GRAPHEMES_BUF, structPtr);
    const len = this._view().getUint32(structPtr + 8, true);
    if (len === 0) return undefined;
    if (rc === RESULT_SUCCESS) {
      return decodeCodepoints(new Uint32Array(this._exports.memory.buffer, inlineBufPtr, len));
    }
    if (rc === RESULT_OUT_OF_SPACE) {
      const dynPtr = this._alloc(len * 4);
      try {
        const v2 = this._view();
        v2.setUint32(structPtr, dynPtr, true);
        v2.setUint32(structPtr + 4, len, true);
        v2.setUint32(structPtr + 8, 0, true);
        if (this._exports.ghostty_render_state_row_cells_get(this._rowCells, RENDER_CELLS_DATA_GRAPHEMES_BUF, structPtr) === RESULT_SUCCESS) {
          const actual = this._view().getUint32(structPtr + 8, true);
          return decodeCodepoints(new Uint32Array(this._exports.memory.buffer, dynPtr, actual));
        }
      } finally {
        this._exports.ghostty_wasm_free(dynPtr, len * 4);
      }
    }
    return undefined;
  }

  private _ensureScrollbackRow(offset: number): OfficeCellData[] | null {
    if (!Number.isInteger(offset) || offset < 0) return null;
    if (this._scrollbackCacheOffset === offset && this._scrollbackCacheCells !== null) {
      return this._scrollbackCacheCells;
    }
    const physSb = this._physicalScrollbackCount();
    const visSb = Math.min(physSb, this._scrollbackLines);
    if (offset >= visSb) return null;
    this._refreshPalette();
    const cells = this._readGridRow(this._term, POINT_HISTORY, physSb - 1 - offset, this._cols);
    this._scrollbackCacheOffset = offset;
    this._scrollbackCacheCells = cells;
    return cells;
  }

  private _readGridRow(term: number, pointTag: number, y: number, cols: number): OfficeCellData[] {
    const pointPtr = this._scratch;
    const refPtr = this._scratch + 32;
    const cellPtr = this._scratch + 48;
    const stylePtr = this._scratch + 64;
    this._writePoint(pointPtr, pointTag, 0, y);
    if (this._exports.ghostty_terminal_grid_ref(term, pointPtr, refPtr) !== RESULT_SUCCESS) {
      return Array.from({ length: cols }, () => BLANK_CELL);
    }

    const styleCache = new Map<number, DecodedStyle>();
    const out: OfficeCellData[] = new Array(cols);

    for (let col = 0; col < cols; col++) {
      // Step `CGridRef.x` in place along the same page node & row.
      this._view().setUint16(refPtr + 4, col, true);
      if (this._exports.ghostty_grid_ref_cell(refPtr, cellPtr) !== RESULT_SUCCESS) {
        out[col] = BLANK_CELL;
        continue;
      }
      const raw = decodeRawCell(this._view(), cellPtr);

      let style: DecodedStyle | undefined;
      if (raw.styleId !== 0) {
        style = styleCache.get(raw.styleId);
        if (!style && this._exports.ghostty_grid_ref_style(refPtr, stylePtr) === RESULT_SUCCESS) {
          style = decodeStyle(this._view(), stylePtr, this._palette, this._paletteOverridden);
          styleCache.set(raw.styleId, style);
        }
      }

      let grapheme: string | undefined;
      if (raw.contentTag === CELL_CONTENT_CODEPOINT_GRAPHEME) {
        grapheme = this._readGridRefGrapheme(refPtr);
      }

      let linkUri: string | undefined;
      if (raw.hasHyperlink) {
        linkUri = this._readGridRefHyperlink(refPtr);
      }

      out[col] = buildCellData(raw, style, grapheme, linkUri, this._palette, this._paletteOverridden);
    }
    return out;
  }

  private _readGridRefGrapheme(refPtr: number): string | undefined {
    const inlineBuf = this._scratch + 128;
    const inlineCap = 64;
    const writtenPtr = this._scratch + 112;
    const rc = this._exports.ghostty_grid_ref_graphemes(refPtr, inlineBuf, inlineCap, writtenPtr);
    const len = this._view().getUint32(writtenPtr, true);
    if (len === 0) return undefined;
    if (rc === RESULT_SUCCESS) {
      return decodeCodepoints(new Uint32Array(this._exports.memory.buffer, inlineBuf, len));
    }
    if (rc === RESULT_OUT_OF_SPACE) {
      const dynPtr = this._alloc(len * 4);
      try {
        if (this._exports.ghostty_grid_ref_graphemes(refPtr, dynPtr, len, writtenPtr) === RESULT_SUCCESS) {
          const actual = this._view().getUint32(writtenPtr, true);
          return decodeCodepoints(new Uint32Array(this._exports.memory.buffer, dynPtr, actual));
        }
      } finally {
        this._exports.ghostty_wasm_free(dynPtr, len * 4);
      }
    }
    return undefined;
  }

  private _readGridRefHyperlink(refPtr: number): string | undefined {
    const inlineBuf = this._scratch + 512;
    const inlineCap = 512;
    const writtenPtr = this._scratch + 116;
    const rc = this._exports.ghostty_grid_ref_hyperlink_uri(refPtr, inlineBuf, inlineCap, writtenPtr);
    const len = this._view().getUint32(writtenPtr, true);
    if (len === 0) return undefined;
    if (rc === RESULT_SUCCESS) {
      return utf8Decoder.decode(new Uint8Array(this._exports.memory.buffer, inlineBuf, len));
    }
    if (rc === RESULT_OUT_OF_SPACE) {
      const dynPtr = this._alloc(len);
      try {
        if (this._exports.ghostty_grid_ref_hyperlink_uri(refPtr, dynPtr, len, writtenPtr) === RESULT_SUCCESS) {
          const actual = this._view().getUint32(writtenPtr, true);
          return utf8Decoder.decode(new Uint8Array(this._exports.memory.buffer, dynPtr, actual));
        }
      } finally {
        this._exports.ghostty_wasm_free(dynPtr, len);
      }
    }
    return undefined;
  }

  private _readHyperlinkAt(term: number, pointTag: number, col: number, y: number): string | undefined {
    const pointPtr = this._scratch + 1024;
    const refPtr = this._scratch + 1056;
    this._writePoint(pointPtr, pointTag, col, y);
    if (this._exports.ghostty_terminal_grid_ref(term, pointPtr, refPtr) !== RESULT_SUCCESS) return undefined;
    return this._readGridRefHyperlink(refPtr);
  }

  private _decodeRowMeta(rawRow: bigint): TerminalRowMetadata {
    const boolPtr = this._scratch + 36;
    this._exports.ghostty_row_get(rawRow, ROW_DATA_WRAP, boolPtr);
    const wrapsToNext = this._view().getUint8(boolPtr) !== 0;
    this._exports.ghostty_row_get(rawRow, ROW_DATA_WRAP_CONTINUATION, boolPtr);
    const continuesPrevious = this._view().getUint8(boolPtr) !== 0;
    return { wrapsToNext, continuesPrevious };
  }

  private _readRowMetaAt(term: number, pointTag: number, y: number): TerminalRowMetadata | null {
    const pointPtr = this._scratch;
    const refPtr = this._scratch + 32;
    const rowPtr = this._scratch + 48;
    this._writePoint(pointPtr, pointTag, 0, y);
    if (this._exports.ghostty_terminal_grid_ref(term, pointPtr, refPtr) !== RESULT_SUCCESS) return null;
    if (this._exports.ghostty_grid_ref_row(refPtr, rowPtr) !== RESULT_SUCCESS) return null;
    const rawRow = this._view().getBigUint64(rowPtr, true);
    return this._decodeRowMeta(rawRow);
  }

  private _readRowSemanticPromptAt(term: number, pointTag: number, y: number): number {
    const pointPtr = this._scratch;
    const refPtr = this._scratch + 32;
    const rowPtr = this._scratch + 48;
    const outPtr = this._scratch + 56;
    this._writePoint(pointPtr, pointTag, 0, y);
    if (this._exports.ghostty_terminal_grid_ref(term, pointPtr, refPtr) !== RESULT_SUCCESS) return ROW_SEMANTIC_NONE;
    if (this._exports.ghostty_grid_ref_row(refPtr, rowPtr) !== RESULT_SUCCESS) return ROW_SEMANTIC_NONE;
    const rawRow = this._view().getBigUint64(rowPtr, true);
    if (this._exports.ghostty_row_get(rawRow, ROW_DATA_SEMANTIC_PROMPT, outPtr) !== RESULT_SUCCESS) {
      return ROW_SEMANTIC_NONE;
    }
    return this._view().getInt32(outPtr, true);
  }

  // -- Inactive Primary Screen Lazy Clone --

  private _ensurePrimaryClone(): number {
    if (this._primaryClone !== 0) return this._primaryClone;
    if (this._term === 0 || !this.usingAltScreen()) return 0;
    const snap = this.checkpoint();
    const clone = this._decodeSnapshot(snap, false);
    const ptr = this._alloc(CANCEL_AND_SHOW_PRIMARY.byteLength);
    try {
      new Uint8Array(this._exports.memory.buffer, ptr, CANCEL_AND_SHOW_PRIMARY.byteLength).set(CANCEL_AND_SHOW_PRIMARY);
      this._exports.ghostty_terminal_vt_write(clone, ptr, CANCEL_AND_SHOW_PRIMARY.byteLength);
    } finally {
      this._exports.ghostty_wasm_free(ptr, CANCEL_AND_SHOW_PRIMARY.byteLength);
    }
    if (this._readI32Data(clone, TERM_DATA_ACTIVE_SCREEN) !== SCREEN_PRIMARY) {
      this._exports.ghostty_terminal_free(clone);
      return 0;
    }
    this._primaryClone = clone;
    this._primaryCloneCols = this._readU16Data(clone, TERM_DATA_COLS);
    this._primaryCloneRows = this._readU16Data(clone, TERM_DATA_ROWS);
    this._primaryCloneScrollback = this._readU32Data(clone, TERM_DATA_SCROLLBACK_ROWS);
    this._primaryCloneRowCacheKey = '';
    this._primaryCloneRowCache = null;
    return clone;
  }

  private _readCloneRow(clone: number, cacheKey: string, pointTag: number, y: number, cols: number): OfficeCellData[] {
    if (this._primaryCloneRowCacheKey === cacheKey && this._primaryCloneRowCache) {
      return this._primaryCloneRowCache;
    }
    this._refreshPalette();
    const cells = this._readGridRow(clone, pointTag, y, cols);
    this._primaryCloneRowCacheKey = cacheKey;
    this._primaryCloneRowCache = cells;
    return cells;
  }

  private _freePrimaryClone(): void {
    if (this._primaryClone !== 0) {
      this._exports.ghostty_terminal_free(this._primaryClone);
      this._primaryClone = 0;
    }
    this._primaryCloneCols = 0;
    this._primaryCloneRows = 0;
    this._primaryCloneScrollback = 0;
    this._primaryCloneRowCacheKey = '';
    this._primaryCloneRowCache = null;
  }

  // -- Low-level Data Readers --

  private _writePoint(ptr: number, tag: number, x: number, y: number): void {
    const view = this._view();
    view.setInt32(ptr, tag, true);
    view.setUint32(ptr + 4, 0, true);
    view.setUint16(ptr + 8, x, true);
    view.setUint16(ptr + 10, 0, true);
    view.setUint32(ptr + 12, y, true);
    view.setUint32(ptr + 16, 0, true);
    view.setUint32(ptr + 20, 0, true);
  }

  private _readU16Data(term: number, key: number): number {
    if (this._exports.ghostty_terminal_get(term, key, this._scratch) !== RESULT_SUCCESS) return 0;
    return this._view().getUint16(this._scratch, true);
  }

  private _readU32Data(term: number, key: number): number {
    if (this._exports.ghostty_terminal_get(term, key, this._scratch) !== RESULT_SUCCESS) return 0;
    return this._view().getUint32(this._scratch, true);
  }

  private _readI32Data(term: number, key: number): number {
    if (this._exports.ghostty_terminal_get(term, key, this._scratch) !== RESULT_SUCCESS) return 0;
    return this._view().getInt32(this._scratch, true);
  }

  private _readGhosttyString(term: number, key: number): string {
    if (this._exports.ghostty_terminal_get(term, key, this._scratch) !== RESULT_SUCCESS) return '';
    const view = this._view();
    const ptr = view.getUint32(this._scratch, true);
    const len = view.getUint32(this._scratch + 4, true);
    if (ptr === 0 || len === 0) return '';
    return utf8Decoder.decode(new Uint8Array(this._exports.memory.buffer, ptr, len));
  }

  private _readRgbData(term: number, key: number): number | undefined {
    const rc = this._exports.ghostty_terminal_get(term, key, this._scratch);
    if (rc === RESULT_NO_VALUE || rc !== RESULT_SUCCESS) return undefined;
    const u8 = new Uint8Array(this._exports.memory.buffer, this._scratch, 3);
    return packRgb(u8[0], u8[1], u8[2]);
  }

  private _readColorOverride(activeKey: number, defaultKey: number): number | undefined {
    const active = this._readRgbData(this._term, activeKey);
    if (active === undefined) return undefined;
    const def = this._readRgbData(this._term, defaultKey);
    if (def !== undefined && def === active) return undefined;
    return active;
  }

  private _effectiveBgDark(): boolean | null {
    if (this._term === 0) return null;
    const bg = this._readRgbData(this._term, TERM_DATA_COLOR_BACKGROUND) ?? this._themeColors?.background ?? DEFAULT_BG_RGB;
    return isDarkRgb(bg);
  }
}
