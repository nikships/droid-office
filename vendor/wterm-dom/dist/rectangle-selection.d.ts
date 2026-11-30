import type { TerminalCore, TerminalPosition } from "@wterm/core";
export interface RectangleSelection {
    text: string;
    rows: {
        row: number;
        left: number;
        right: number;
    }[];
}
/** Inclusive corners in physical rows; wide glyphs at either edge stay whole. */
export declare function rectangleSelection(core: TerminalCore, start: TerminalPosition, end: TerminalPosition): RectangleSelection | null;
//# sourceMappingURL=rectangle-selection.d.ts.map