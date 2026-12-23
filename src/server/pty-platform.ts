import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
let compiledWasm: WebAssembly.Module | undefined;
function resolveGhosttyWasmPath(): string {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [path.resolve(dir, '../../public/terminal/ghostty-vt.wasm'), path.resolve(dir, '../client/public/terminal/ghostty-vt.wasm')];
  for (const candidate of candidates) if (existsSync(candidate)) return candidate;
  throw new Error(`ghostty-vt.wasm not found (checked ${candidates.join(', ')})`);
}
export const loadGhosttyModule = (): WebAssembly.Module => (compiledWasm ??= new WebAssembly.Module(readFileSync(resolveGhosttyWasmPath())));
export const encodeBytes = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
export const decodeBytes = (data: string) => new Uint8Array(Buffer.from(data, 'base64'));
