/** "12s": whole seconds, at least 1, as Factory's thinking block counts them. */
export function thinkingSeconds(ms: number): string {
  return `${Math.max(1, Math.floor(ms / 1000))}s`;
}

/** "Thought for 25s", or "Thought" when the time isn't known. */
export function thoughtLabel(ms: number | undefined): string {
  return ms !== undefined && Number.isFinite(ms) && ms >= 0 ? `Thought for ${thinkingSeconds(ms)}` : 'Thought';
}

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 86_400_000],
  ['month', 30 * 86_400_000],
  ['week', 7 * 86_400_000],
  ['day', 86_400_000],
  ['hour', 3_600_000],
  ['minute', 60_000],
];
let narrow: Intl.RelativeTimeFormat | undefined;

/** "22h ago", "5m ago", "now": Factory's narrow relative time under a message, at minute resolution. */
export function relativeTime(at: number, now: number): string {
  narrow ??= new Intl.RelativeTimeFormat('en', { style: 'narrow', numeric: 'always' });
  const delta = at - now;
  for (const [unit, size] of UNITS) if (Math.abs(delta) >= size) return narrow.format(Math.trunc(delta / size), unit);
  return 'now';
}
