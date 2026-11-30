import type { TerminalCore } from "@wterm/core";
import type { RectangleSelection } from "./rectangle-selection.js";
/** A complete, immutable selection; no partial text is exposed while scanning. */
export declare class HistorySelection {
    private element;
    private text;
    private scan;
    private timer;
    private resolve;
    private status;
    private rectangle;
    private decorated;
    constructor(element: HTMLElement);
    get pending(): boolean;
    get active(): boolean;
    /** Height the sticky status line adds to the terminal's scroll height. */
    get statusHeight(): number;
    getText(): string | null;
    select(): Promise<boolean>;
    selectRectangle(rectangle: RectangleSelection): void;
    paintRectangle(rows: Iterable<{
        row: number;
        element: HTMLElement;
    }>, charWidth: number): void;
    private clearDecorations;
    private claim;
    /** WTerm calls this only once its current frame has painted. */
    resume(core: TerminalCore): void;
    clear(message?: string): void;
    invalidate(): void;
    private onPointerDown;
    private onFocus;
    private onSelectionChange;
    destroy(): void;
}
//# sourceMappingURL=history-selection.d.ts.map