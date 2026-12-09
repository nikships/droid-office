import type { TerminalCore, TerminalPosition } from "@wterm/core";
import { type SelectedRow } from "./selection.js";
export declare const MAX_TRACKED_SELECTION_ROWS = 1000;
export declare class TrackedSelection {
    private terminal;
    private current;
    private painted;
    /** Retained-buffer counts of the frame the mounted rows were painted from. */
    private frame;
    constructor(terminal: HTMLElement);
    /**
     * The core can fill rows between two mounted endpoints only while it still
     * describes the painted frame; its history rows are numbered from the newest
     * one, so any write since that frame would read the wrong rows.
     */
    private history;
    private matches;
    capture(core: TerminalCore, rows: Iterable<SelectedRow>): void;
    beforeMutation(core: TerminalCore, rows: Iterable<SelectedRow>): void;
    beforeRender(core: TerminalCore, rows: Iterable<SelectedRow>): {
        start: TerminalPosition;
        end: TerminalPosition;
    } | null;
    afterRender(core: TerminalCore, rows: Iterable<SelectedRow>, positions: {
        start: TerminalPosition;
        end: TerminalPosition;
    } | null): void;
    private snapshot;
    private clear;
    dispose(): void;
}
//# sourceMappingURL=tracked-selection.d.ts.map