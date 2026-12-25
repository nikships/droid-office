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

/** Thrown at a rehearsal by something that is not made yet, with the work it takes. */
class Unready {
  constructor(readonly work: Generator<void, unknown>) {}
}
let patient = false;
/**
 * Something slow that a place only finds out it needs while it is drawn. Whoever draws it gets it at once, except a
 * rehearsal: that has it made between the office's frames and draws again, so `work` has to keep what it made, and end
 * without a pause once it has.
 */
export function soon<T>(work: Generator<void, T>): T {
  if (!patient) return atOnce(work);
  const { done, value } = work.next();
  if (done) return value;
  throw new Unready(work);
}
/** Things one drawing may wait for. One that asks for more is asking for something new each time, and would never be done. */
const PATIENCE = 40;
/** Runs something that draws, again after each thing it had to wait for. */
export async function patiently(run: () => void): Promise<void> {
  for (let waited = 0; ; waited++) {
    try {
      patient = waited < PATIENCE;
      return run();
    } catch (error) {
      if (!(error instanceof Unready)) throw error;
      patient = false;
      await inTurns(error.work);
    } finally {
      patient = false;
    }
  }
}
