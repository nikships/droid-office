import type { MarkedExtension } from 'marked';
/**
 * HTML that means something in a message. Any other tag is most likely a placeholder such as `<tool>` or a type such
 * as `Array<string>`; the sanitizer would drop it without a trace, so it is written out as text instead.
 */
const MARKUP = new Set(
  `a abbr article aside audio b bdi bdo big blockquote br caption center cite code col colgroup dd del details dfn div dl dt em figcaption figure font footer h1 h2 h3 h4 h5 h6
  header hr i ins kbd li main mark nav nobr ol p picture pre q rp rt ruby s samp section small span strike strong sub summary sup table tbody td tfoot th thead tr tt u ul var video wbr`.split(/\s+/),
);
/** Nothing to see without attributes, but likely names for a placeholder: `cp <source> <target>`. */
const WITH_ATTRIBUTES = new Set(['img', 'input', 'source', 'track']);
const DRAWING = new Set(['svg', 'math']);
const TAG = /<(\/?)([A-Za-z][\w:-]*)((?:\s+[A-Za-z:_][\w.:-]*(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*\/?>/;
const FIRST = new RegExp(`^${TAG.source}`);
const EVERY = new RegExp(`<!--[\\s\\S]*?-->|${TAG.source}`, 'g');
const escaped = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Tells markup from placeholders, tag by tag: the parts of a drawing only count inside one. */
class Tags {
  private drawing = '';
  markup(close: string, tag: string, attributes: string): boolean {
    const name = tag.toLowerCase();
    if (this.drawing) {
      if (close && name === this.drawing) this.drawing = '';
      return true;
    }
    if (DRAWING.has(name) && attributes && !close) return (this.drawing = name), true;
    return MARKUP.has(name) || (WITH_ATTRIBUTES.has(name) && !!attributes && !close);
  }
}
function writeOut(html: string): string {
  const tags = new Tags();
  return html.replace(EVERY, (whole: string, close?: string, name?: string, attributes?: string) => (name === undefined || tags.markup(close ?? '', name, attributes ?? '') ? whole : escaped(whole)));
}
const inline = new WeakMap<object, Tags>();
/** Shows tags that are not HTML as they were written. What is HTML still goes to the sanitizer. */
export const placeholderTags: MarkedExtension = {
  tokenizer: {
    html(src) {
      const tag = FIRST.exec(src.trimStart());
      return tag && !new Tags().markup(tag[1], tag[2], tag[3]) ? undefined : false;
    },
    tag(src) {
      const tag = FIRST.exec(src);
      if (!tag) return false;
      let tags = inline.get(this.lexer);
      if (!tags) inline.set(this.lexer, (tags = new Tags()));
      if (tags.markup(tag[1], tag[2], tag[3])) return false;
      const { inLink, inRawBlock } = this.lexer.state;
      return { type: 'html', raw: tag[0], text: escaped(tag[0]), block: false, inLink, inRawBlock };
    },
  },
  renderer: { html: ({ text, block }) => (block ? writeOut(text) : text) },
};
