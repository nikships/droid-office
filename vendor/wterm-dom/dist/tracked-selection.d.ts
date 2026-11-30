import type { TerminalCore, TerminalPosition } from "@wterm/core";
import { type SelectedRow } from "./selection.js";
export declare const MAX_TRACKED_SELECTION_ROWS = 1000;
export declare class TrackedSelection {
    private terminal;
    private current;
    private painted;
    constructor(terminal: HTMLElement);
    private matches;
    capture(core: TerminalCore, rows: Iterable<SelectedRow>): void;
    beforeMutation(core: TerminalCore, rows: Iterable<SelectedRow>): void;
    beforeRender(core: TerminalCore, rows: Iterable<SelectedRow>): {
        start: TerminalPosition;
        end: TerminalPosition;
    } | null;
    afterRender(rows: Iterable<SelectedRow>, positions: {
        start: TerminalPosition;
        end: TerminalPosition;
    } | null): void;
    private snapshot;
    private clear;
    dispose(): void;
}
//# sourceMappingURL=tracked-selection.d.ts.map