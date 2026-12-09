import type { TerminalCore } from "@wterm/core";
/** Copy cell text in small batches without mounting retained history. */
export declare function scanText(core: TerminalCore, limit?: number, startRow?: number, endRow?: number, maxHistoryCols?: number): Generator<void, string>;
/**
 * Read retained history rows between two mounted rows. Rows wider than the
 * grid are clipped to the mounted width, so the text matches what the mounted
 * rows show. Returns null for a range outside retained history or one that
 * exceeds the remaining text budget.
 */
export declare function readHistoryText(core: TerminalCore, start: number, end: number, limit: number): {
    text: string;
    continuesPrevious: boolean | undefined;
    wrapsToNext: boolean | undefined;
} | null;
/** One cancellable capture, resumed only after WTerm paints its current state. */
export declare class TextCapture {
    private request;
    private timer;
    read(signal?: AbortSignal): Promise<string>;
    resume(core: TerminalCore): void;
    cancel(error?: unknown): void;
    private release;
}
//# sourceMappingURL=text-capture.d.ts.map