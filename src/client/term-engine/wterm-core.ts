import { WTerm } from '@wterm/dom';
import { OfficeGhosttyCore } from '../../shared/office-ghostty/index';
import { wtermAppearance } from './wterm-appearance';
import type { WTermAdapter, WTermFeature } from './wterm';

/** Mobile packages the same binary under its offline WebView's asset origin. */
declare const __OFFICE_GHOSTTY_WASM_URL__: string;
const wasmPath = typeof __OFFICE_GHOSTTY_WASM_URL__ === 'string' ? __OFFICE_GHOSTTY_WASM_URL__ : '/terminal/ghostty-vt.wasm';
let wasmModule: Promise<WebAssembly.Module> | undefined;

function compileWasm() {
  return (wasmModule ??= fetch(wasmPath)
    .then((response) => {
      if (!response.ok) throw new Error(`Ghostty WASM request failed (${response.status})`);
      return typeof WebAssembly.compileStreaming === 'function' && response.headers.get('content-type')?.startsWith('application/wasm')
        ? WebAssembly.compileStreaming(response)
        : response.arrayBuffer().then((bytes) => WebAssembly.compile(bytes));
    })
    .catch((error: unknown) => {
      wasmModule = undefined; // Explicit Retry can retry failed fetches or compilation.
      throw error;
    }));
}

/** Warm the compiled binary, not a terminal instance. */
export async function warmWterm() {
  await compileWasm();
}

export async function loadWterm(adapter: WTermAdapter, element: HTMLElement, onData: (data: string) => void, features: readonly WTermFeature[], onPaint: (discarded: number) => void) {
  const core = new OfficeGhosttyCore(await compileWasm(), { scrollbackLines: adapter.options.scrollback });
  try {
    const mirror = wtermAppearance(core);
    // The adapter forwards actual focus transitions without wterm treating them as follow-to-tail input.
    mirror.focusEvents = () => false;
    // The renderer clears dirty rows when it consumes them. Until then the
    // DOM scroll position is relative to the previous history origin.
    mirror.clearDirty = () => {
      onPaint(core.getScrollbackDiscardedCount());
      core.clearDirty();
    };
    // Suppress replies, not the VT input: one OSC can query and change the palette.
    // Drain even when wterm asks outside its synchronous write or theme call.
    mirror.getResponse = () => {
      while (core.getResponse() !== null) {
        /* The PTY host already answered. */
      }
      return null;
    };
    const native = new WTerm(element, {
      core: mirror,
      cols: 80,
      rows: 24,
      autoResize: false,
      cursorBlink: adapter.options.cursorBlink,
      renderer: adapter.options.renderer,
      onData,
      onBinary: (bytes) => {
        // Our PTY transport encodes strings as UTF-8. A high-bit byte would be
        // expanded to two bytes and the trailing byte interpreted as fresh input.
        if (bytes.every((byte) => byte < 0x80)) onData(String.fromCharCode(...bytes));
      },
    });
    return {
      native,
      core,
      attachFeatures: () => {
        for (const attach of features) attach(adapter);
      },
    };
  } catch (error) {
    core.dispose();
    throw error;
  }
}
