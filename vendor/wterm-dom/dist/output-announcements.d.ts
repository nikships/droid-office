import type { TerminalCore } from "@wterm/core";
/** Bounded, opt-in summaries of changes to painted terminal text. */
export declare class OutputAnnouncements {
    private host;
    private getCore;
    private ready;
    private live;
    private timer;
    private previous;
    private lines;
    private characters;
    private paused;
    constructor(host: HTMLElement, getCore: () => TerminalCore | null, ready: () => boolean);
    setEnabled(enabled: boolean): void;
    private active;
    /** Discard pending speech and baseline existing text after a user action. */
    reset: () => void;
    input(): void;
    /** A resize changes coordinates, not terminal output. */
    invalidate(): void;
    /** Called after painting. No cell reads or timers while disabled/unfocused. */
    rendered(): void;
    private snapshot;
    private announce;
    private publish;
    private limit;
    destroy(): void;
}
//# sourceMappingURL=output-announcements.d.ts.map