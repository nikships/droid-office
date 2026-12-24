import { seeded } from '../../concert/crowd/seating';

/** Metres. The lawn is a disc round the origin; beyond the kerb is paving, then the towers. */
export const KERB = 82;
export const BAY = 3.4;
export const STOREY = 3.6;
const BLOCK = 40;
const REACH = 560;

const smooth = (a: number, b: number, x: number) => {
  const k = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
};
/** The lawn is not quite flat. */
export function lawnAt(x: number, z: number): number {
  const away = Math.hypot(x, z);
  if (away >= KERB) return 0;
  return (1 - smooth(KERB - 26, KERB - 2, away)) * (0.75 * Math.sin(x * 0.061 + 0.7) * Math.cos(z * 0.052) + 0.35 * Math.sin(x * 0.13 - z * 0.09) + 0.9);
}

export type Tier = { x: number; z: number; w: number; d: number; from: number; to: number };
export type Tower = {
  id: number;
  tiers: readonly Tier[];
  /** 0 stone piers, 1 long slabs, 2 glass. */
  style: 0 | 1 | 2;
  storeys: number;
  /** Beats into the act at which its first and last storeys go dark. */
  from: number;
  to: number;
  /** Near enough to the park to be modelled in relief. */
  near: boolean;
  hero: boolean;
};

/** Beats into the act. The first window goes on "windows". */
export const FIRST_OUT = 3;
const LAST_OUT = 8;

export function towers(): Tower[] {
  const random = seeded(2001);
  const out: Tower[] = [];
  const cells = Math.ceil(REACH / BLOCK);
  for (let j = -cells; j <= cells; j++)
    for (let i = -cells; i <= cells; i++) {
      const dice = Array.from({ length: 9 }, random);
      const hero = i === -1 && j === -4;
      const x = i * BLOCK + (hero ? 0 : (dice[0] - 0.5) * 5);
      const z = j * BLOCK + (hero ? 0 : (dice[1] - 0.5) * 5);
      const away = Math.hypot(x, z);
      // An avenue runs north from the park, for the giant and the galaxy to stand in.
      if (away > REACH || away < KERB + 24 || (i === 0 && j < 0) || (i === -1 && j === -3)) continue;
      const w = Math.round((19 + dice[2] * 9) / BAY) * BAY;
      const d = Math.round((19 + dice[3] * 9) / BAY) * BAY;
      // The front row round the park is low, so the sky comes down to the trees.
      const front = smooth(110, 200, away);
      // To the north they step down towards the avenue, so the skyline opens like a book.
      const valley = z > 0 ? 1 : 0.5 + 0.62 * smooth(30, 190, Math.abs(x));
      const tall = hero ? 47 : Math.round(8 + 6 * dice[5] + front * (4 + 26 * dice[4] ** 1.5 + 24 * Math.exp(-(((away - 230) / 80) ** 2)) * dice[5]) * valley);
      const style = hero ? 0 : (Math.floor(dice[6] * 2.99) as 0 | 1 | 2);
      const tiers: Tier[] = [];
      let from = 0;
      const steps = tall < 20 ? 1 : style === 2 ? 1 + Math.round(dice[7]) : 2 + Math.round(dice[7]);
      for (let s = 0; s < steps; s++) {
        const to = s === steps - 1 ? tall : Math.round(tall * (steps === 2 ? 0.72 : [0.55, 0.82][s]));
        tiers.push({ x, z, w: Math.max(BAY * 3, w - s * 2 * BAY), d: Math.max(BAY * 3, d - s * 2 * BAY), from: from * STOREY, to: to * STOREY });
        from = to;
      }
      // Dark spreads outward from the hero, a tower at a time, always starting on a beat.
      const apart = Math.hypot(x + BLOCK, z + 4 * BLOCK);
      const start = hero ? FIRST_OUT + 0.5 : Math.min(LAST_OUT - 1.5, FIRST_OUT + 1 + Math.floor((apart / 330) * 2.6 + dice[8] * 1.7));
      out.push({ id: out.length, tiers, style, storeys: tall, from: start, to: hero ? 6.5 : Math.min(LAST_OUT, start + 1 + Math.floor(dice[5] * 2)), near: away < 235, hero });
    }
  return out;
}
/** The window it all starts from: on the hero's face towards the park. */
export const HERO = { bay: 4, storey: 20 };
