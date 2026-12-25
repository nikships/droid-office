/**
 * Something to write on for places that letter their own signs and screens. It keeps its size and forgets the ink:
 * nothing in Node looks at a picture.
 */
class Paper {
  width = 300;
  height = 150;
  readonly style = {};
  private readonly ink = new Proxy({ canvas: this } as Record<string, unknown>, {
    get: (ink, name: string) => {
      if (name in ink) return ink[name];
      if (name === 'measureText') return (text: string) => ({ width: text.length * 8, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2, actualBoundingBoxLeft: 0, actualBoundingBoxRight: text.length * 8 });
      if (name === 'getImageData' || name === 'createImageData') return (...at: number[]) => sheet(at.at(-2)!, at.at(-1)!);
      if (name.startsWith('create')) return () => ({ addColorStop: () => {}, setTransform: () => {} });
      return () => {};
    },
  });
  getContext() {
    return this.ink;
  }
  addEventListener() {}
}
const sheet = (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) });

/** Gives Node the few names a browser has for drawing on canvases and reading images. */
export function layPaper() {
  Object.assign(globalThis, {
    document: { createElement: () => new Paper(), fonts: { add: () => {}, load: async () => [] } },
    FontFace: class {
      load = async () => this;
    },
    Path2D: class {
      addPath() {}
    },
    createImageBitmap: async () => ({ width: 1024, height: 1024, close: () => {} }),
  });
}
