import type { TerminalCore, TerminalPosition } from "@wterm/core";
export declare const MAX_SELECTION_ROWS = 1000;
export declare const MAX_SELECTION_TEXT: number;
export type SelectionUnit = "word" | "line";
/** Both edges include the complete cell at their coordinates. */
export interface SelectionRange {
    start: TerminalPosition;
    end: TerminalPosition;
}
/** Expand in retained-buffer coordinates without joining hard/unknown breaks. */
export declare function selectionRange(core: TerminalCore, position: TerminalPosition, unit: SelectionUnit): SelectionRange | null;
//# sourceMappingURL=selection-range.d.ts.map