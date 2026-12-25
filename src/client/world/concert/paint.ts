import type * as THREE from 'three';
import type { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { drained } from './rehearsal';

/** Leave the full viewport in place so every band samples the same UVs as the uncut picture. */
export function* bands(renderer: THREE.WebGLRenderer, quad: FullScreenQuad, target: THREE.WebGLRenderTarget, rows: number) {
  const { x, y, z: width, w: height } = target.viewport;
  target.scissorTest = true;
  for (let at = y; at < y + height; at += rows) {
    const before = renderer.getRenderTarget();
    const { autoClear } = renderer;
    target.scissor.set(x, at, width, Math.min(rows, y + height - at));
    try {
      renderer.autoClear = false;
      renderer.setRenderTarget(target);
      // Allocate all levels when binding the target, but filter only the finished atlas.
      target.texture.generateMipmaps = at + rows >= target.height;
      quad.render(renderer);
    } finally {
      target.texture.generateMipmaps = true;
      renderer.setRenderTarget(before);
      renderer.autoClear = autoClear;
    }
    yield;
  }
}

export async function paintInTurns<T>(renderer: THREE.WebGLRenderer, paint: (renderer: THREE.WebGLRenderer) => Generator<void, T>): Promise<T> {
  const work = paint(renderer);
  for (;;) {
    const { done, value } = work.next();
    if (done) return value;
    await drained(renderer.getContext() as WebGL2RenderingContext);
  }
}
