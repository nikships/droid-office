import type { CellData, UnderlineStyle } from '@wterm/core';

/** Public URL served by Vite (`src/client/public/terminal/ghostty-vt.wasm` -> `dist/public/terminal/ghostty-vt.wasm`). */
export const OFFICE_GHOSTTY_WASM_URL = '/terminal/ghostty-vt.wasm';

/** Pinned upstream `libghostty-vt` version for the vendored WASM asset. */
export const OFFICE_GHOSTTY_VERSION = '1.0.2';

/** Sentinel palette index for default foreground/background or 24-bit RGB truecolor. */
export const DEFAULT_COLOR = 256;

export const FLAG_BOLD = 0x01;
export const FLAG_DIM = 0x02;
export const FLAG_ITALIC = 0x04;
export const FLAG_UNDERLINE = 0x08;
export const FLAG_BLINK = 0x10;
export const FLAG_REVERSE = 0x20;
export const FLAG_INVISIBLE = 0x40;
export const FLAG_STRIKETHROUGH = 0x80;
/** SGR 53 overline bit (above `@wterm/dom`'s `0x01..0x80` mask, safe for both renderer and server). */
export const FLAG_OVERLINE = 0x100;

export interface OfficeCellData extends CellData {
  /** SGR 53 overline attribute (also mirrored in `flags & FLAG_OVERLINE`). */
  overline?: boolean;
  /** Raw 0..255 palette index when underline color was set via indexed palette (e.g. SGR 58;5;N). */
  underlineColorIndex?: number;
}

export const BLANK_CELL: OfficeCellData = Object.freeze({
  char: 32,
  fg: DEFAULT_COLOR,
  bg: DEFAULT_COLOR,
  flags: 0,
  width: 1,
});

// -- Frozen libghostty-vt 1.0.2 wasm32 C ABI constants --

export const RESULT_SUCCESS = 0;
export const RESULT_OUT_OF_SPACE = -3;
export const RESULT_NO_VALUE = -4;

export const SCREEN_PRIMARY = 0;
export const SCREEN_ALTERNATE = 1;

export const POINT_ACTIVE = 0;
export const POINT_SCREEN = 2;
export const POINT_HISTORY = 3;

export const TERM_OPT_WRITE_PTY = 2;
export const TERM_OPT_BELL = 3;
export const TERM_OPT_TITLE_CHANGED = 6;
export const TERM_OPT_SIZE = 7;
export const TERM_OPT_COLOR_SCHEME = 8;
export const TERM_OPT_COLOR_FOREGROUND = 12;
export const TERM_OPT_COLOR_BACKGROUND = 13;
export const TERM_OPT_COLOR_CURSOR = 14;
export const TERM_OPT_COLOR_PALETTE = 15;
export const TERM_OPT_PWD_CHANGED = 26;
export const TERM_OPT_CLIPBOARD_WRITE = 27;
export const TERM_OPT_SCROLLBACK_MAX_BYTES = 28;
export const TERM_OPT_SCROLLBACK_MAX_LINES = 29;
export const TERM_OPT_CONTINUATION_MAX_BYTES = 32;
export const TERM_OPT_MODE = 35;
export const TERM_OPT_RENDER_HOLD = 42;
export const TERM_OPT_SEMANTIC_PROMPT = 43;
export const TERM_OPT_RESET = 44;

export const TERM_DATA_COLS = 1;
export const TERM_DATA_ROWS = 2;
export const TERM_DATA_ACTIVE_SCREEN = 6;
export const TERM_DATA_KITTY_KEYBOARD_FLAGS = 8;
export const TERM_DATA_TITLE = 12;
export const TERM_DATA_PWD = 13;
export const TERM_DATA_SCROLLBACK_ROWS = 15;
export const TERM_DATA_COLOR_FOREGROUND = 18;
export const TERM_DATA_COLOR_BACKGROUND = 19;
export const TERM_DATA_COLOR_CURSOR = 20;
export const TERM_DATA_COLOR_PALETTE = 21;
export const TERM_DATA_COLOR_FOREGROUND_DEFAULT = 22;
export const TERM_DATA_COLOR_BACKGROUND_DEFAULT = 23;
export const TERM_DATA_COLOR_CURSOR_DEFAULT = 24;
export const TERM_DATA_COLOR_PALETTE_DEFAULT = 25;
export const TERM_DATA_MODE = 37;

export const RENDER_DATA_DIRTY = 3;
export const RENDER_DATA_ROW_ITERATOR = 4;
export const RENDER_DATA_CURSOR = 18;

export const RENDER_DIRTY_FALSE = 0;

export const RENDER_ROW_DATA_DIRTY = 1;
export const RENDER_ROW_DATA_RAW = 2;
export const RENDER_ROW_DATA_CELLS = 3;
export const RENDER_ROW_DATA_CELLS_RAW = 5;
export const RENDER_ROW_DATA_ID = 7;

export const RENDER_CELLS_DATA_STYLE = 2;
export const RENDER_CELLS_DATA_GRAPHEMES_LEN = 3;
export const RENDER_CELLS_DATA_GRAPHEMES_BUF = 4;

export const ROW_DATA_WRAP = 1;
export const ROW_DATA_WRAP_CONTINUATION = 2;
export const ROW_DATA_SEMANTIC_PROMPT = 6;

export const ROW_SEMANTIC_NONE = 0;
export const ROW_SEMANTIC_PROMPT = 1;
export const ROW_SEMANTIC_PROMPT_CONTINUATION = 2;

export const SNAPSHOT_DEC_OPT_MAX_CONTINUATION_BYTES = 1;
export const SNAPSHOT_DEC_OPT_RETAIN_CONTINUATION = 2;

export const CURSOR_STYLE_BAR = 0;
export const CURSOR_STYLE_BLOCK = 1;
export const CURSOR_STYLE_UNDERLINE = 2;

export const SEMANTIC_PROMPT_START = 1;
export const SEMANTIC_PROMPT_INPUT_START = 2;
export const SEMANTIC_PROMPT_OUTPUT_START = 3;
export const SEMANTIC_PROMPT_COMMAND_END = 4;

export const COLOR_SCHEME_LIGHT = 0;
export const COLOR_SCHEME_DARK = 1;

export const KEY_ACTION_PRESS = 1;
export const KEY_ESCAPE = 120;
export const KEY_MOD_ALT = 1 << 2;
export const KEY_ENC_OPT_KITTY_FLAGS = 6;

export const CELL_CONTENT_CODEPOINT = 0;
export const CELL_CONTENT_CODEPOINT_GRAPHEME = 1;
export const CELL_CONTENT_BG_PALETTE = 2;
export const CELL_CONTENT_BG_RGB = 3;

export const CELL_WIDE_NARROW = 0;
export const CELL_WIDE_WIDE = 1;
export const CELL_WIDE_SPACER_TAIL = 2;
export const CELL_WIDE_SPACER_HEAD = 3;

export const STYLE_COLOR_NONE = 0;
export const STYLE_COLOR_PALETTE = 1;
export const STYLE_COLOR_RGB = 2;

export const DEC_MODE_CURSOR_KEYS = 1;
export const DEC_MODE_MOUSE_NORMAL = 1000;
export const DEC_MODE_MOUSE_BUTTON = 1002;
export const DEC_MODE_MOUSE_ANY = 1003;
export const DEC_MODE_FOCUS_EVENT = 1004;
export const DEC_MODE_MOUSE_UTF8 = 1005;
export const DEC_MODE_MOUSE_SGR = 1006;
export const DEC_MODE_MOUSE_URXVT = 1015;
export const DEC_MODE_MOUSE_SGR_PIXELS = 1016;
export const DEC_MODE_BRACKETED_PASTE = 2004;
export const DEC_MODE_SYNC_OUTPUT = 2026;
export const DEC_MODE_REPORT_COLOR_SCHEME = 2031;

const UNDERLINE_STYLES: readonly (UnderlineStyle | undefined)[] = [undefined, 'single', 'double', 'curly', 'dotted', 'dashed'];

export interface GhosttyWasmExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  __indirect_function_table: WebAssembly.Table;
  ghostty_type_json(): number;
  ghostty_wasm_alloc(size: number): number;
  ghostty_wasm_free(ptr: number, size: number): void;
  ghostty_free(alloc: number, ptr: number, size: number): void;
  ghostty_terminal_new(alloc: number, out: number, cols: number, rows: number): number;
  ghostty_terminal_free(term: number): void;
  ghostty_terminal_resize(term: number, cols: number, rows: number, cellW: number, cellH: number): number;
  ghostty_terminal_vt_write(term: number, ptr: number, len: number): void;
  ghostty_terminal_set(term: number, opt: number, value: number): number;
  ghostty_terminal_get(term: number, key: number, out: number): number;
  ghostty_terminal_grid_ref(term: number, pointPtr: number, outRefPtr: number): number;
  ghostty_terminal_grid_ref_track(term: number, pointPtr: number, outTrackedPtr: number): number;
  ghostty_tracked_grid_ref_free(ref: number): void;
  ghostty_tracked_grid_ref_has_value(ref: number): number;
  ghostty_tracked_grid_ref_point(ref: number, tag: number, outCoordPtr: number): number;
  ghostty_tracked_grid_ref_set(ref: number, term: number, pointPtr: number): number;
  ghostty_grid_ref_cell(refPtr: number, outCellPtr: number): number;
  ghostty_grid_ref_row(refPtr: number, outRowPtr: number): number;
  ghostty_grid_ref_style(refPtr: number, outStylePtr: number): number;
  ghostty_grid_ref_graphemes(refPtr: number, bufPtr: number, bufLen: number, outWrittenPtr: number): number;
  ghostty_grid_ref_hyperlink_uri(refPtr: number, bufPtr: number, bufLen: number, outWrittenPtr: number): number;
  ghostty_row_get(row: bigint, data: number, outPtr: number): number;
  ghostty_render_state_new(alloc: number, out: number): number;
  ghostty_render_state_free(state: number): void;
  ghostty_render_state_update(state: number, term: number): number;
  ghostty_render_state_clean(state: number): number;
  ghostty_render_state_get(state: number, key: number, outPtr: number): number;
  ghostty_render_state_row_iterator_new(alloc: number, out: number): number;
  ghostty_render_state_row_iterator_free(iter: number): void;
  ghostty_render_state_row_iterator_next(iter: number): number;
  ghostty_render_state_row_get(iter: number, key: number, outPtr: number): number;
  ghostty_render_state_row_cells_new(alloc: number, out: number): number;
  ghostty_render_state_row_cells_free(cells: number): void;
  ghostty_render_state_row_cells_select(cells: number, col: number): number;
  ghostty_render_state_row_cells_get(cells: number, key: number, outPtr: number): number;
  ghostty_snapshot_encode_alloc(term: number, alloc: number, outBufPtr: number, outLenPtr: number): number;
  ghostty_snapshot_decoder_new_buf(alloc: number, outDecPtr: number, bufPtr: number, bufLen: number): number;
  ghostty_snapshot_decoder_free(dec: number): void;
  ghostty_snapshot_decoder_set(dec: number, opt: number, valuePtr: number): number;
  ghostty_snapshot_decoder_decode(dec: number, outTermPtr: number): number;
  ghostty_key_encoder_new(alloc: number, out: number): number;
  ghostty_key_encoder_free(enc: number): void;
  ghostty_key_encoder_set(enc: number, opt: number, valuePtr: number): number;
  ghostty_key_encoder_set_from_terminal(enc: number, term: number): number;
  ghostty_key_encoder_encode(enc: number, ev: number, outPtr: number, outLen: number, outWrittenPtr: number): number;
  ghostty_key_event_new(alloc: number, out: number): number;
  ghostty_key_event_free(ev: number): void;
  ghostty_key_event_set_action(ev: number, action: number): void;
  ghostty_key_event_set_key(ev: number, key: number): void;
  ghostty_key_event_set_mods(ev: number, mods: number): void;
}

const utf8Decoder = new TextDecoder('utf-8', { ignoreBOM: true });

export function packRgb(r: number, g: number, b: number): number {
  return ((r & 0xff) << 16) | ((g & 0xff) << 8) | (b & 0xff);
}

/** Rec. 709 relative luminance check matching xterm/Ghostty dark-light split. */
export function isDarkRgb(rgb: number): boolean {
  const r = (rgb >>> 16) & 0xff;
  const g = (rgb >>> 8) & 0xff;
  const b = rgb & 0xff;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 128;
}

/**
 * Validates that the compiled WASM exports the expected wasm32 little-endian
 * libghostty-vt public C ABI via `ghostty_type_json()`.
 */
export function assertAbi(exports: GhosttyWasmExports): void {
  const start = exports.ghostty_type_json();
  const mem = new Uint8Array(exports.memory.buffer);
  const end = mem.indexOf(0, start);
  if (end <= start) throw new Error('OfficeGhosttyCore: invalid ghostty_type_json()');
  const manifest = JSON.parse(utf8Decoder.decode(mem.subarray(start, end))) as {
    abi?: { pointer_size?: number; usize_size?: number; endian?: string };
  };
  if (manifest.abi?.pointer_size !== 4 || manifest.abi?.usize_size !== 4 || manifest.abi?.endian !== 'little') {
    throw new Error('OfficeGhosttyCore: expected wasm32 little-endian libghostty-vt ABI');
  }
}

/**
 * Builds a minimal WebAssembly forwarding thunk so a JS callback can be placed
 * into `__indirect_function_table` across Node and all browsers without
 * relying on the nonstandard `WebAssembly.Function` constructor.
 */
export function createCallbackThunk(paramCount: number, hasReturn: boolean, fn: (...args: number[]) => number | undefined): WebAssembly.ExportValue {
  const section = (id: number, bytes: number[]) => [id, bytes.length, ...bytes];
  const paramTypes = Array.from({ length: paramCount }, () => 0x7f);
  const returnTypes = hasReturn ? [1, 0x7f] : [0];
  const body = [0, ...Array.from({ length: paramCount }, (_, i) => [0x20, i]).flat(), 0x10, 0, 0x0b];
  const wasmBytes = new Uint8Array([
    0x00,
    0x61,
    0x73,
    0x6d,
    0x01,
    0x00,
    0x00,
    0x00,
    ...section(1, [1, 0x60, paramCount, ...paramTypes, ...returnTypes]),
    ...section(2, [1, 1, 0x65, 1, 0x66, 0, 0]),
    ...section(3, [1, 0]),
    ...section(7, [1, 1, 0x66, 0, 1]),
    ...section(10, [1, body.length, ...body]),
  ]);
  const instance = new WebAssembly.Instance(new WebAssembly.Module(wasmBytes), {
    e: { f: fn },
  });
  return instance.exports.f;
}

export interface DecodedStyle {
  fg: number;
  fgRgb: number | undefined;
  bg: number;
  bgRgb: number | undefined;
  flags: number;
  overline: boolean;
  underlineStyle: UnderlineStyle | undefined;
  underlineRgb: number | undefined;
  underlineColorIndex: number | undefined;
}

export function decodeStyle(view: DataView, offset: number, palette: Uint32Array, paletteOverridden: Uint8Array): DecodedStyle {
  const fgTag = view.getUint8(offset);
  let fg = DEFAULT_COLOR;
  let fgRgb: number | undefined;
  if (fgTag === STYLE_COLOR_PALETTE) {
    fg = view.getUint8(offset + 1);
    if (paletteOverridden[fg]) fgRgb = palette[fg];
  } else if (fgTag === STYLE_COLOR_RGB) {
    fgRgb = packRgb(view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3));
  }

  const bgTag = view.getUint8(offset + 4);
  let bg = DEFAULT_COLOR;
  let bgRgb: number | undefined;
  if (bgTag === STYLE_COLOR_PALETTE) {
    bg = view.getUint8(offset + 5);
    if (paletteOverridden[bg]) bgRgb = palette[bg];
  } else if (bgTag === STYLE_COLOR_RGB) {
    bgRgb = packRgb(view.getUint8(offset + 5), view.getUint8(offset + 6), view.getUint8(offset + 7));
  }

  const ulTag = view.getUint8(offset + 8);
  let underlineRgb: number | undefined;
  let underlineColorIndex: number | undefined;
  if (ulTag === STYLE_COLOR_PALETTE) {
    const idx = view.getUint8(offset + 9);
    underlineColorIndex = idx;
    underlineRgb = palette[idx];
  } else if (ulTag === STYLE_COLOR_RGB) {
    underlineRgb = packRgb(view.getUint8(offset + 9), view.getUint8(offset + 10), view.getUint8(offset + 11));
  }

  const rawFlags = view.getUint16(offset + 12, true);
  const ulCode = (rawFlags >>> 8) & 0x7;
  const overline = (rawFlags & 0x80) !== 0;
  const flags =
    (rawFlags & 0x01 ? FLAG_BOLD : 0) |
    (rawFlags & 0x04 ? FLAG_DIM : 0) |
    (rawFlags & 0x02 ? FLAG_ITALIC : 0) |
    (ulCode !== 0 ? FLAG_UNDERLINE : 0) |
    (rawFlags & 0x08 ? FLAG_BLINK : 0) |
    (rawFlags & 0x10 ? FLAG_REVERSE : 0) |
    (rawFlags & 0x20 ? FLAG_INVISIBLE : 0) |
    (rawFlags & 0x40 ? FLAG_STRIKETHROUGH : 0) |
    (overline ? FLAG_OVERLINE : 0);

  return {
    fg,
    fgRgb,
    bg,
    bgRgb,
    flags,
    overline,
    underlineStyle: UNDERLINE_STYLES[ulCode],
    underlineRgb,
    underlineColorIndex,
  };
}

export interface DecodedRawCell {
  contentTag: number;
  codepoint: number;
  bgPalette: number;
  bgRgb: number;
  styleId: number;
  wide: number;
  hasHyperlink: boolean;
}

/** Decodes an 8-byte packed `GhosttyCell` (little-endian wasm32) without BigInt allocations. */
export function decodeRawCell(view: DataView, offset: number): DecodedRawCell {
  const lo = view.getUint32(offset, true);
  const hi = view.getUint32(offset + 4, true);
  const contentTag = lo & 0x3;
  const payload = (lo >>> 2) & 0xffffff;
  const styleId = ((lo >>> 26) | ((hi & 0x3ff) << 6)) & 0xffff;
  const wide = (hi >>> 10) & 0x3;
  const hasHyperlink = ((hi >>> 13) & 1) !== 0;

  let codepoint = 0;
  let bgPalette = DEFAULT_COLOR;
  let bgRgb = 0;
  if (contentTag === CELL_CONTENT_CODEPOINT || contentTag === CELL_CONTENT_CODEPOINT_GRAPHEME) {
    codepoint = payload & 0x1fffff;
  } else if (contentTag === CELL_CONTENT_BG_PALETTE) {
    bgPalette = payload & 0xff;
  } else {
    bgRgb = packRgb(payload & 0xff, (payload >>> 8) & 0xff, (payload >>> 16) & 0xff);
  }
  return { contentTag, codepoint, bgPalette, bgRgb, styleId, wide, hasHyperlink };
}

export function buildCellData(raw: DecodedRawCell, style: DecodedStyle | undefined, grapheme: string | undefined, linkUri: string | undefined, palette: Uint32Array, paletteOverridden: Uint8Array): OfficeCellData {
  const width = raw.wide === CELL_WIDE_WIDE ? 2 : raw.wide === CELL_WIDE_SPACER_TAIL ? 0 : 1;
  const spacerHead = raw.wide === CELL_WIDE_SPACER_HEAD;

  // Fast path: plain empty cell with no style, background, grapheme, link, or wide attributes.
  if (raw.contentTag === CELL_CONTENT_CODEPOINT && raw.codepoint === 0 && !style && !linkUri && !spacerHead && width === 1) {
    return BLANK_CELL;
  }

  const fg = style ? style.fg : DEFAULT_COLOR;
  const fgRgb = style?.fgRgb;
  let bg = style ? style.bg : DEFAULT_COLOR;
  let bgRgb = style?.bgRgb;

  if (raw.contentTag === CELL_CONTENT_BG_PALETTE) {
    bg = raw.bgPalette;
    bgRgb = paletteOverridden[bg] ? palette[bg] : undefined;
  } else if (raw.contentTag === CELL_CONTENT_BG_RGB) {
    bg = DEFAULT_COLOR;
    bgRgb = raw.bgRgb;
  }

  const cell: OfficeCellData = {
    char: raw.codepoint || 32,
    fg,
    bg,
    flags: style ? style.flags : 0,
    width,
  };
  if (fgRgb !== undefined) cell.fgRgb = fgRgb;
  if (bgRgb !== undefined) cell.bgRgb = bgRgb;
  if (style?.overline) cell.overline = true;
  if (style?.underlineStyle !== undefined) cell.underlineStyle = style.underlineStyle;
  if (style?.underlineRgb !== undefined) cell.underlineRgb = style.underlineRgb;
  if (style?.underlineColorIndex !== undefined) cell.underlineColorIndex = style.underlineColorIndex;
  if (grapheme !== undefined) cell.chars = grapheme;
  if (spacerHead) cell.spacerHead = true;
  if (linkUri !== undefined) {
    cell.linkUri = linkUri;
    cell.linkKey = `u\0${linkUri}`;
  }
  return cell;
}
