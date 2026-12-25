/** Places and replays share a load, but a failed download must not poison the next ticket. */
export function sharedAsset<T>(load: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | undefined;
  return () =>
    (pending ??= load().catch((error) => {
      pending = undefined;
      throw error;
    }));
}
