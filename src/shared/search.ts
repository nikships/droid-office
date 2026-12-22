import { stripKittyPlaceholders } from './kitty.js';
export const SEARCH_MAX = 200;
export const searchKey = (text: string): string => text.replace(/\s+/g, ' ').trim().toLowerCase();
export type BufferLike = { readonly length: number; getLine(y: number): { readonly isWrapped: boolean; translateToString(trimRight?: boolean): string } | undefined };
export function logicalLines(buf: BufferLike): { row: number; text: string }[] {
  const out: { row: number; text: string }[] = [];
  for (let y = 0; y < buf.length; y++) {
    const line = buf.getLine(y);
    if (!line) continue;
    const wrapsOn = buf.getLine(y + 1)?.isWrapped === true;
    const text = stripKittyPlaceholders(line.translateToString(!wrapsOn));
    const last = out[out.length - 1];
    if (line.isWrapped && last) last.text += text;
    else out.push({ row: y, text });
  }
  return out;
}
