/** How long the office may wait for a frame while a show is being built around it, in milliseconds. */
export const SLICE = 7;

let since = 0;

/**
 * Gives the office a frame if building has held the page for a slice, and costs nothing if it hasn't. Call it between
 * the rows of anything that takes longer.
 */
export async function breathe(signal?: AbortSignal): Promise<void> {
  if (performance.now() - since < SLICE) return;
  await new Promise((resolve) => setTimeout(resolve, 0));
  signal?.throwIfAborted();
  since = performance.now();
}

/** Runs work that yields between its rows, with the office's frames in between. */
export async function inTurns<T>(work: Generator<void, T>): Promise<T> {
  for (;;) {
    const { done, value } = work.next();
    if (done) return value;
    await breathe();
  }
}

/** The same work without stopping, for when somebody needs it now. */
export function atOnce<T>(work: Generator<void, T>): T {
  for (;;) {
    const { done, value } = work.next();
    if (done) return value;
  }
}
