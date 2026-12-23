import './pty-utf8.mjs';
import { applyOperation } from '../src/server/pty-codec.ts';
import { loadGhosttyModule } from './pty-platform.mjs';

export function ready() {
  // Some hardened macOS versions expose no WebAssembly, or disable compilation.
  if (typeof WebAssembly === 'undefined') return false;
  try {
    // Probe an empty, valid WASM module. Errors in the actual asset must surface.
    void new WebAssembly.Module(Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0));
  } catch (error) {
    if (error instanceof WebAssembly.CompileError) return false;
    throw error;
  }
  loadGhosttyModule();
  return true;
}
export { applyOperation };
