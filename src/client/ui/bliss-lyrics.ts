import { LYRICS, type Line } from '../world/bliss/lyrics';
import type { Captions } from './concert';
import { h } from './dom';
import { lyricScreen, type Part, type Row, showing, typeset } from './lyric-screen';

export const { gone, onScreen, presence } = showing(LYRICS, 0.16);

type Style = 'verse' | 'ask' | 'close' | 'touch' | 'place' | 'plain';
/** The helper speaks from a balloon, and each line of the hook behaves like its words. */
export function styleOf({ section, text }: Line): Style {
  if (section === 'pre1' || section === 'pre2') return 'ask';
  if (section === 'stop' || section === 'breakdown') return 'plain';
  if (text.startsWith('Close')) return 'close';
  if (text.startsWith('Go touch')) return 'touch';
  if (text.startsWith('Bliss is')) return 'place';
  return 'verse';
}

const ENTER: Record<Style, (k: number) => string> = {
  verse: (k) => `translateY(${(1 - k) * 0.24}em)`,
  ask: () => '',
  plain: () => '',
  // A window opening from its title bar.
  close: (k) => `scale(${0.7 + 0.3 * k}, ${k})`,
  // Grass coming up.
  touch: (k) => `scaleY(${k}) skewX(${(1 - k) * -14}deg)`,
  place: (k) => `translateX(${(1 - k) * 0.4}em)`,
};
const TOOK: Partial<Record<Style, number>> = { touch: 0.36, place: 0.5, plain: 0.32, ask: 0.09 };

export function blissLyrics(soft: boolean): Captions {
  const rows = LYRICS.map((line): Row | null => {
    if (line.inScene) return null;
    const style = styleOf(line);
    const parts: Part[] = line.words.map(([text, at]) => {
      const word = () => h('span', { class: text === 'grass' ? 'bl-green' : '' }, typeset(text));
      return { els: style === 'ask' ? [word()] : [word(), word()], at, took: TOOK[style] };
    });
    // Shadows on a layer of their own: a word's shadow would otherwise darken the words before it.
    const layer = (i: number) => parts.flatMap(({ els }, n) => (n ? [' ', els[i]] : [els[i]]));
    const words = style === 'ask' ? h('div.bl-balloon', {}, ...layer(0)) : h('div.bl-line', {}, h('div.bl-shade', {}, ...layer(0)), h('div.bl-ink', {}, ...layer(1)));
    if (style === 'ask') parts.unshift({ els: [words], at: line.start, took: 0.14 });
    const el = h('div', { class: `bl-words bl-${style}` }, words);
    return {
      el,
      parts,
      enter: ENTER[style],
      // Closed: down to a line, then nothing.
      leave: style === 'close' ? (k) => `scale(${0.4 + 0.6 * k}, ${k * k})` : undefined,
    };
  });
  return lyricScreen(h('div.bl-lyrics', { 'aria-hidden': 'true' }), rows, { gone, onScreen, presence }, soft);
}
