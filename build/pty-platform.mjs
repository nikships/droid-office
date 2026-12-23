import wasm from '../src/client/public/terminal/ghostty-vt.wasm?url&inline';
import { decodeBase64 } from '../src/shared/kitty/image-payload.ts';

let compiled;
export const loadGhosttyModule = () => (compiled ??= new WebAssembly.Module(decodeBase64(wasm.slice(wasm.indexOf(',') + 1))));
export const decodeBytes = decodeBase64;
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export function encodeBytes(bytes) {
  if (bytes.toBase64) return bytes.toBase64();
  let text = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const bits = (bytes[i] << 16) | (bytes[i + 1] << 8) | (bytes[i + 2] ?? 0);
    text += alphabet[bits >>> 18] + alphabet[(bits >>> 12) & 63] + (i + 1 < bytes.length ? alphabet[(bits >>> 6) & 63] : '=') + (i + 2 < bytes.length ? alphabet[bits & 63] : '=');
  }
  return text;
}
