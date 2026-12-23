import type { Run } from '../shared/protocol.js';
import type { ServerTerminal } from './screen.js';
export type ScreenFrame = { cols: number; rows: number; lines: Record<number, Run[]>; full: boolean; cursor: [number, number] };
export function snapshotScreen(term: ServerTerminal, last: string[]): ScreenFrame | null {
  const frame = term.frame(last);
  if (!frame) return null;
  for (const [i, runs] of Object.entries(frame.lines)) last[Number(i)] = JSON.stringify(runs);
  last[frame.rows] = String(frame.cols);
  last.length = frame.rows + 1;
  return frame;
}
