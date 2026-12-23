import { formatImageLines, type OfficeImageRef } from '../office-images.js';
import type { ReadOut } from '../whiteboard-agent.js';
import { toolPlan } from './native-tools.js';
export const printable = (value: unknown): string => toolPlan('format.printable', String(value));
type FormatOptions = { now: number; full: boolean; onlyChanged?: boolean; peek?: boolean; pngs?: Map<string, string>; images?: Map<string, OfficeImageRef[]> };
export function formatRead(out: ReadOut, { pngs, images, ...options }: FormatOptions): string {
  // Preserve the exact JSON spelling used by the SDK for user state. Never
  // copy rendered PNG bytes through the native string bridge.
  const cards = out.cards.map(({ id, state, png, content, ...rest }) => ({
    ...rest,
    id,
    stateJson: JSON.stringify(state),
    png: png?.ok ? undefined : png,
    shot: pngs?.get(id),
    labels: formatImageLines(images?.get(id), '  '),
    content: options.full || !content ? content : { ...content, html: undefined, markdown: undefined },
  }));
  return toolPlan('format.read', { ...out, ...options, cards });
}
