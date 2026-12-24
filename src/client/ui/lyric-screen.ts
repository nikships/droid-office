import type { Line } from '../world/concert/score';
import type { Captions } from './concert';

const LINGER = 0.75;
const LEAVE = 0.18;
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/** When each line of a song is on the screen. */
export function showing(lyrics: readonly Line[], leave = LEAVE) {
  /** When a line has left: a breath after its last word, and always before the next begins. */
  const gone = (index: number) => Math.min(lyrics[index].end + LINGER, (lyrics[index + 1]?.start ?? Infinity) - 0.01);
  return {
    gone,
    onScreen: (time: number) => lyrics.findLastIndex((line, i) => time >= line.start && time < gone(i)),
    presence: (index: number, time: number) => clamp01((gone(index) - time) / leave),
  };
}

/** One word, or anything else that arrives by itself, `took` seconds after it is due. */
export type Part = { els: HTMLElement[]; at: number; took?: number; shown?: number };
export type Row = {
  el: HTMLElement;
  parts: Part[];
  /** How a part comes in: `k` runs from 0 to 1. Its opacity follows by itself. */
  enter(k: number, part: Part): string;
  /** How the line goes: `k` runs from 1 to 0. Its opacity follows by itself. */
  leave?(k: number): string;
};

/** Lines are laid out in advance, so a word that arrives never moves the ones already there. */
export function lyricScreen(el: HTMLElement, rows: readonly (Row | null)[], { onScreen, presence }: ReturnType<typeof showing>, soft: boolean): Captions {
  let current = -1;
  let there = -1;
  return {
    el,
    update(time) {
      const index = onScreen(time);
      if (index !== current) {
        rows[current]?.el.remove();
        const next = rows[index];
        if (next) el.append(next.el);
        current = index;
        there = -1;
      }
      const row = rows[index];
      if (!row) return;
      const left = presence(index, time);
      if (left !== there) {
        there = left;
        row.el.style.opacity = String(left);
        if (row.leave && !soft) row.el.style.transform = left === 1 ? '' : row.leave(left);
      }
      for (const part of row.parts) {
        const k = 1 - (1 - clamp01((time - part.at) / (part.took ?? 0.2))) ** 3;
        if (k === part.shown) continue;
        part.shown = k;
        for (const word of part.els) {
          word.style.opacity = String(k);
          if (!soft) word.style.transform = k === 1 ? '' : row.enter(k, part);
        }
      }
    },
  };
}

export const typeset = (text: string) => text.replaceAll("'", '’');
