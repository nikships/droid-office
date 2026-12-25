import type { ConcertId } from '../../ui/concert';

/** Where each song holds back: from when, until when, and by how many decibels against a full part of it. */
const QUIET: Record<ConcertId, readonly (readonly [from: number, to: number, less: number])[]> = {
  bliss: [
    [0, 8, 7],
    [8, 15, 4],
    [30, 37, 5],
    [66.9, 70, 6],
    [89, 96, 4.5],
    [111, 125.5, 5.5],
    [141, 144, 5],
    [170, 178, 6.5],
    [178, Infinity, 12],
  ],
  whitepill: [
    [0, 12, 4],
    [28.5, 30.5, 3],
    [62, 72, 4],
    [95.5, 100, 4.5],
    [127, 131.2, 4],
    [180, 188, 2],
    [212, 217, 2.5],
    [231, Infinity, 3],
  ],
};

/** How far the song has come down at this second of it, in decibels. */
export const quiet = (show: ConcertId, time: number) => QUIET[show].find(([from, to]) => time >= from && time < to)?.[2] ?? 0;
