// Early Sonoma WebKit supports timeout() but lacks AbortSignal.any().
export function requestSignal(parent: AbortSignal, milliseconds: number): AbortSignal {
  if (parent.aborted) return parent;
  const timeout = AbortSignal.timeout(milliseconds);
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([parent, timeout]);
  const controller = new AbortController();
  // Abort removes both listeners, including the one on a long-lived dialog.
  for (const source of [parent, timeout]) source.addEventListener('abort', () => controller.abort(source.reason), { signal: controller.signal });
  return controller.signal;
}
