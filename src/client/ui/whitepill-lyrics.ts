import { LYRICS, type Line } from '../world/whitepill/lyrics';
import { timeOfBar } from '../world/whitepill/score';
import type { Captions } from './concert';
import { h } from './dom';
import { lyricScreen, type Part, type Row, showing, typeset } from './lyric-screen';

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

export const { gone, onScreen, presence } = showing(LYRICS);

/** At full screen a single word of the hook can need five blurs over a million pixels each. Paint the soft
 * layer once per word, in ems, while the stage is built. The type itself stays sharp at any size. */
async function hookShadows(shadows: Map<string, HTMLImageElement[]>) {
  const face = getComputedStyle(document.documentElement).getPropertyValue('--font-title');
  const em = 80;
  const margin = 3 * em;
  const canvas = h('canvas');
  const ctx = canvas.getContext('2d')!;
  const font = `700 ${em}px ${face}`;
  for (const [text, images] of shadows) {
    ctx.font = font;
    ctx.letterSpacing = `${-0.01 * em}px`;
    const { width, fontBoundingBoxAscent, fontBoundingBoxDescent } = ctx.measureText(text);
    canvas.width = Math.ceil(width) + 2 * margin;
    canvas.height = Math.round(0.98 * em) + 2 * margin;
    ctx.font = font;
    ctx.letterSpacing = `${-0.01 * em}px`;
    const baseline = (canvas.height + fontBoundingBoxAscent - fontBoundingBoxDescent) / 2;
    ctx.shadowColor = '#1d1029';
    // Put the ink just off the canvas, leaving only its shadow.
    ctx.shadowOffsetX = canvas.width;
    for (const blur of [0.3, 0.8, 0.8, 1.8, 1.8]) {
      ctx.shadowBlur = blur * em;
      ctx.shadowOffsetY = blur === 1.8 ? 0.05 * em : 0;
      ctx.fillText(text, margin - canvas.width, baseline);
    }
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
    if (!blob) throw new Error('Could not paint the words');
    const url = URL.createObjectURL(blob);
    try {
      for (const image of images) image.src = url;
      await Promise.all(images.map((image) => image.decode()));
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

export async function whitepillLyrics(soft: boolean): Promise<Captions> {
  const shadows = new Map<string, HTMLImageElement[]>();
  const shadow = (word: string) => {
    const text = word.toUpperCase();
    const image = h('img', { alt: '' });
    if (!shadows.has(text)) shadows.set(text, []);
    shadows.get(text)!.push(image);
    return image;
  };
  const rows = LYRICS.map((line): Row | null => {
    if (line.inScene) return null;
    const hook = HOOKS.has(line.section);
    const set = (text: string) => typeset(hook ? text.replace(/,$/, '') : text);
    const parts: Part[] = line.words.map(([word, at]) => {
      const text = set(word);
      return { els: [h('span', {}, text, hook && shadow(text)), h('span', {}, text)], at };
    });
    // Shadows on a layer of their own: a word's shadow would otherwise darken the words before it.
    const layer = (some: Part[], i: number) => some.flatMap(({ els }, n) => (n ? [' ', els[i]] : [els[i]]));
    const block = (name: string, some: Part[]) => h('div', { class: name }, h('div.wp-shade', {}, ...layer(some, 0)), h('div.wp-ink', {}, ...layer(some, 1)));
    const hushed = line.section === 'chorus2' && line.start < timeOfBar(77);
    const split = LEFT[line.words[0][0].replace(/,$/, '')] ?? line.words.length;
    const words = hook ? [block('wp-half', parts.slice(0, split)), block('wp-half', parts.slice(split))] : [block('wp-verse', parts)];
    const el = h('div', { class: `wp-words wp-${hook ? 'hook' : line.section}${hushed ? ' hushed' : ''}${line.text.startsWith('Red pill') ? ' choice' : ''}` }, ...words);
    const note = noteFor(line);
    if (note) {
      const data = h('div.wp-data', {}, note.text);
      el.append(data);
      parts.push({ els: [data], at: note.at + 0.25 });
    }
    return { el, parts, enter: (k) => (hook ? `scale(${1 + (1 - k) * 0.28})` : `translateY(${(1 - k) * 0.22}em)`) };
  });
  await hookShadows(shadows);
  return lyricScreen(h('div.wp-lyrics', { 'aria-hidden': 'true' }), rows, { gone, onScreen, presence }, soft);
}
