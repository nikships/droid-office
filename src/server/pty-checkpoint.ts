// Narrow adapter for the shared JS/WASM terminal engine. The Rust PTY host
// alone owns the worker processes, master descriptors, sockets and credentials.
import { createInterface } from 'node:readline';
import { applyOperation } from './pty-codec.js';
for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  process.stdout.write(`${applyOperation(line)}\n`);
}
