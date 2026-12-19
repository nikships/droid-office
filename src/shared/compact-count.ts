/** A count as short text: `850`, `1.5k`, `20k`, `200k`, `1.2M`, `2.5B`. One decimal below 100 of a unit, whole units above. */
export function compactCount(n: number): string {
  const a = Math.abs(n);
  const cut = (v: number, unit: string) => `${Math.abs(v) >= 99.95 ? Math.round(v) : Number(v.toFixed(1))}${unit}`;
  return a >= 999_500_000 ? cut(n / 1e9, 'B') : a >= 999_500 ? cut(n / 1e6, 'M') : a >= 999.5 ? cut(n / 1e3, 'k') : String(Math.round(n));
}
