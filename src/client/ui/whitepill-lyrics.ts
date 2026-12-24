import { LYRICS, type Line } from '../world/whitepill/lyrics';
import { timeOfBar } from '../world/whitepill/score';
import type { Captions } from './concert';
import { h } from './dom';

/** Data under five lines, arriving on a word of the line. */
const NOTES: Record<string, [word: string, note: string]> = {
  'By twenty-thirty, fifteen-hour weeks': ['fifteen-hour', 'KEYNES 1930 · 15 H/WK BY 2030'],
  'Proteins folded': ['folded', 'PDB 1UBQ · UBIQUITIN · 76 RESIDUES'],
  'Old Enigma codes': ['Enigma', 'ENIGMA I · ROTOR I · EKMFLGDQVZNTOWYHXUSPAIBRCJ'],
  'Forty-two': ['Forty-two', 'DEEP THOUGHT · 7.5 MILLION YEARS'],
  'Two-fourteen': ['Two-fourteen', 'T2 · 29.08.1997 · 02:14'],
};
export const noteFor = (line: Line) => {
  const found = Object.entries(NOTES).find(([start]) => line.text.startsWith(start))?.[1];
  const word = found && line.words.find(([text]) => text.startsWith(found[0]));
  return found && word ? { text: found[1], at: word[1] } : null;
};

/** How many words of a hook line stand left of the headliner; the rest stand right. */
const LEFT: Record<string, number> = { Skynet: 3, Wake: 3, Universal: 1, The: 2, Red: 2, "I'm": 2, Smarter: 3 };
const HOOKS = new Set(['chorus1', 'chorus2', 'finale']);

const LINGER = 0.75;
const LEAVE = 0.18;
const ARRIVE = 0.2;
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/** When a line has left the screen: a breath after its last word, and always before the next begins. */
export const gone = (index: number) => Math.min(LYRICS[index].end + LINGER, (LYRICS[index + 1]?.start ?? Infinity) - 0.01);
export const onScreen = (time: number) => LYRICS.findLastIndex((line, i) => time >= line.start && time < gone(i));
export const presence = (index: number, time: number) => clamp01((gone(index) - time) / LEAVE);
export const arrival = (start: number, time: number) => {
  const k = clamp01((time - start) / ARRIVE);
  return 1 - (1 - k) ** 3;
};

type Part = { els: HTMLElement[]; at: number; shown: number };

export function lyricScreen(soft: boolean): Captions {
  const el = h('div.wp-lyrics', { 'aria-hidden': 'true' });
  // Laid out in advance so a word that arrives never moves the ones already there.
  const lines = LYRICS.map((line) => {
    if (line.inScene) return null;
    const hook = HOOKS.has(line.section);
    const set = (text: string) => (hook ? text.replace(/,$/, '') : text).replaceAll("'", '’');
    const parts: Part[] = line.words.map(([text, at]) => ({ els: [h('span', {}, set(text)), h('span', {}, set(text))], at, shown: -1 }));
    const layer = (some: Part[], i: number) => some.flatMap(({ els }, n) => (n ? [' ', els[i]] : [els[i]]));
    // Shadows on a layer of their own: a word's shadow would otherwise darken the words before it.
    const block = (name: string, some: Part[]) => h('div', { class: name }, h('div.wp-shade', {}, ...layer(some, 0)), h('div.wp-ink', {}, ...layer(some, 1)));
    const hushed = line.section === 'chorus2' && line.start < timeOfBar(77);
    const split = LEFT[line.words[0][0].replace(/,$/, '')] ?? line.words.length;
    const words = hook ? [block('wp-half', parts.slice(0, split)), block('wp-half', parts.slice(split))] : [block('wp-verse', parts)];
    const row = h('div', { class: `wp-words wp-${hook ? 'hook' : line.section}${hushed ? ' hushed' : ''}${line.text.startsWith('Red pill') ? ' choice' : ''}` }, ...words);
    const note = noteFor(line);
    if (note) {
      const data = h('div.wp-data', {}, note.text);
      row.append(data);
      parts.push({ els: [data], at: note.at + 0.25, shown: -1 });
    }
    return { row, parts, hook, shown: -1 };
  });
  let current = -1;
  return {
    el,
    update(time) {
      const index = onScreen(time);
      if (index !== current) {
        lines[current]?.row.remove();
        const next = lines[index];
        if (next) el.append(next.row);
        current = index;
      }
      const line = lines[index];
      if (!line) return;
      const there = presence(index, time);
      if (there !== line.shown) {
        line.shown = there;
        line.row.style.opacity = String(there);
      }
      for (const part of line.parts) {
        const k = arrival(part.at, time);
        if (k === part.shown) continue;
        part.shown = k;
        const move = k === 1 ? '' : line.hook ? `scale(${1 + (1 - k) * 0.28})` : `translateY(${(1 - k) * 0.22}em)`;
        for (const word of part.els) {
          word.style.opacity = String(k);
          if (!soft) word.style.transform = move;
        }
      }
    },
  };
}
