import { resolveObjectURL } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { Worker } from 'node:worker_threads';
import * as THREE from 'three';

const PUBLIC = new URL('../../src/client/public/', import.meta.url);

/** three's Draco decoder is written for a browser worker. This gives its source the three names it expects. */
const BROWSER = `
const { parentPort } = require('node:worker_threads');
globalThis.self = globalThis;
globalThis.location = { href: 'file:///draco.cjs' };
let heard;
Object.defineProperty(globalThis, 'onmessage', { get: () => heard, set: (fn) => { heard = fn; } });
parentPort.on('message', (data) => heard?.({ data }));
globalThis.postMessage = (data, transfer) => parentPort.postMessage(data, transfer);
`;
class ModelWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  private waiting = 0;
  private readonly real: Promise<Worker>;
  constructor(url: string) {
    this.real = resolveObjectURL(url)!
      .text()
      .then((source) => {
        const worker = new Worker(BROWSER + source, { eval: true });
        worker.unref();
        worker.on('message', (data) => {
          if (--this.waiting === 0) worker.unref();
          this.onmessage?.({ data });
        });
        return worker;
      });
  }
  /** Idle, it must not keep the process alive; decoding, it must. */
  postMessage(data: { type: string }, transfer: ArrayBuffer[] = []) {
    void this.real.then((worker) => {
      if (data.type === 'decode' && this.waiting++ === 0) worker.ref();
      worker.postMessage(data, transfer);
    });
  }
  terminate() {
    void this.real.then((worker) => worker.terminate());
  }
}

/** Load the client's own models from `public/` in Node. Call before importing anything that loads one. */
export function loadModelsFromDisk() {
  // Vite turns a file imported with ?url into its address. Node gets one with the file in it.
  registerHooks({
    resolve(specifier, context, next) {
      if (!specifier.endsWith('?url')) return next(specifier, context);
      const file = new URL(specifier.slice(0, -4), context.parentURL).href;
      const source = `import { readFileSync } from 'node:fs'; export default 'data:application/octet-stream;base64,' + readFileSync(new URL(${JSON.stringify(file)})).toString('base64');`;
      return { url: `data:text/javascript,${encodeURIComponent(source)}`, format: 'module', shortCircuit: true };
    },
  });
  const read = (url: string) => readFileSync(new URL(`.${url}`, PUBLIC));
  THREE.DefaultLoadingManager.setURLModifier((url) => (url.startsWith('/') ? `data:application/octet-stream;base64,${read(url).toString('base64')}` : url));
  // The office's own props are fetched by address before three sees them.
  const { fetch } = globalThis;
  globalThis.fetch = async (input, init) => (typeof input === 'string' && input.startsWith('/') ? new Response(new Uint8Array(read(input))) : fetch(input, init));
  Object.assign(globalThis, {
    self: globalThis,
    Worker: ModelWorker,
    ProgressEvent: class {
      constructor(
        readonly type: string,
        init: object,
      ) {
        Object.assign(this, init);
      }
    },
  });
}
