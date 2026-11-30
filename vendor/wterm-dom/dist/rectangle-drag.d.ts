import type { TerminalPosition } from "@wterm/core";
/** Own only an Alt+left drag accepted by the terminal's painted-grid checks. */
export declare class RectangleDrag {
    private element;
    private callbacks;
    private anchor;
    private suppressClick;
    private owned;
    private lastEvent;
    private frame;
    constructor(element: HTMLElement, callbacks: {
        start(event: MouseEvent): TerminalPosition | null;
        position(event: MouseEvent): TerminalPosition | null;
        select(start: TerminalPosition, end: TerminalPosition): boolean;
        clear(): void;
    });
    private down;
    private update;
    private move;
    private scheduleScroll;
    private up;
    private click;
    private key;
    cancel: () => void;
    private blur;
    private focus;
    destroy(): void;
}
//# sourceMappingURL=rectangle-drag.d.ts.map