/**
 * Lets new rows appear under the transcript line by line. A line of text is either not there yet or there as a
 * whole: it fades in once the line under it has made room.
 */
export type Span = { top: number; bottom: number };
type Band = { from: number; to: number; age: number };
const FADE_MS = 100;
/** Accents, descenders and the frame around inline code reach a little past the line's own box. */
const INK_PX = 2;
const TALLEST_PX = 60;
const SKIP = '.wt-msg-actions, .wt-sr-only, .wt-who, [data-ahead], [hidden]';
/** The lowest place at or above `limit` that does not run through a line of text. */
export function openEdge(limit: number, lines: readonly Span[]): number {
  let edge = limit;
  for (const line of [...lines].sort((a, b) => b.bottom - a.bottom)) if (line.top < edge && line.bottom > edge) edge = line.top;
  return edge;
}
/**
 * Where the edge belongs once the text around it has moved. The space under a last line counts as shown, so the
 * next line can start above the edge: a line mostly below it has not been seen yet, any other one has.
 */
export function movedEdge(edge: number, lines: readonly Span[]): number {
  const across = lines.filter(({ top, bottom }) => top < edge && bottom > edge);
  if (!across.length) return edge;
  const top = Math.min(...across.map((line) => line.top));
  const bottom = Math.max(...across.map((line) => line.bottom));
  return edge - top < (bottom - top) / 2 ? top : bottom;
}
/** What shows of a row that starts at `top`: all of it down to the first band, each band at its own strength, nothing after. */
export function maskFor(top: number, bands: readonly { from: number; to: number; alpha: number }[], edge: number): string {
  const at = (y: number) => `${Math.round((y - top) * 100) / 100}px`;
  const stops = [`#000 ${at(bands[0]?.from ?? edge)}`];
  for (const { from, to, alpha } of bands) stops.push(`rgb(0 0 0 / ${alpha.toFixed(3)}) ${at(from)} ${at(to)}`);
  return `linear-gradient(${[...stops, `transparent ${at(edge)}`].join(', ')})`;
}
/** Lines of text in `list` that reach below `from`, measured from its top. */
function linesBelow(list: HTMLElement, from: number): Span[] {
  const origin = list.getBoundingClientRect().top;
  const found: Span[] = [];
  const range = document.createRange();
  for (let row = list.lastElementChild; row; row = row.previousElementSibling) {
    if (!(row instanceof HTMLElement) || !row.offsetHeight) continue;
    if (row.getBoundingClientRect().bottom - origin <= from) break;
    const texts = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    while (texts.lastChild());
    for (let text: Node | null = texts.currentNode; text; text = texts.previousNode()) {
      if (!(text instanceof Text) || !text.data.trim() || text.parentElement?.closest(SKIP)) continue;
      range.selectNodeContents(text);
      let lowest = -Infinity;
      for (const { top, bottom, width } of range.getClientRects()) {
        lowest = Math.max(lowest, bottom - origin);
        if (width && bottom - origin > from) found.push({ top: top - origin - INK_PX, bottom: bottom - origin + INK_PX });
      }
      if (lowest > -Infinity && lowest < from - TALLEST_PX) break;
    }
  }
  return found;
}
export class LineReveal {
  /** Everything above this shows, or is fading in. */
  private edge = 0;
  private bands: Band[] = [];
  private masked = new Set<HTMLElement>();
  constructor(private readonly list: HTMLElement) {}
  /** Rows above the edge grew, and took everything under them along. */
  shift(by: number): void {
    this.edge += by;
    for (const band of this.bands) void ((band.from += by), (band.to += by));
  }
  /** Shows everything down to `height`, without a fade. */
  open(height: number): void {
    void ((this.edge = height), (this.bands = []), this.unmask());
  }
  /** Room for the rows ends at `limit` of their `height`. True while something is still fading in. */
  update(height: number, limit: number, ms: number): boolean {
    for (const band of this.bands) band.age += ms;
    this.bands = this.bands.filter(({ age }) => age < FADE_MS);
    if (this.edge > height) this.open(height);
    const lines = this.edge < height ? linesBelow(this.list, this.edge) : [];
    const from = movedEdge(this.edge, lines);
    if (from < this.edge) this.bands = this.bands.filter((band) => band.from < from).map((band) => ({ ...band, to: Math.min(band.to, from) }));
    this.edge = from;
    const edge = limit >= height ? height : Math.max(from, openEdge(limit, lines));
    if (edge - this.edge > 0.5) this.bands.push({ from: this.edge, to: edge, age: 0 });
    this.edge = edge;
    if (edge >= height && !this.bands.length) return this.unmask(), false;
    this.mask(edge >= height ? height + TALLEST_PX : edge);
    return this.bands.length > 0;
  }
  private mask(edge: number): void {
    const bands = this.bands.map(({ from, to, age }) => ({ from, to: to >= this.edge ? edge : to, alpha: age / FADE_MS }));
    const from = bands[0]?.from ?? edge;
    const origin = this.list.getBoundingClientRect().top;
    const now = new Set<HTMLElement>();
    for (let row = this.list.lastElementChild; row; row = row.previousElementSibling) {
      if (!(row instanceof HTMLElement) || !row.offsetHeight) continue;
      const { top, bottom } = row.getBoundingClientRect();
      if (bottom - origin <= from) break;
      void ((row.style.maskImage = maskFor(top - origin, bands, edge)), now.add(row));
    }
    for (const row of this.masked) if (!now.has(row)) row.style.maskImage = '';
    this.masked = now;
  }
  private unmask(): void {
    for (const row of this.masked) row.style.maskImage = '';
    this.masked.clear();
  }
}
