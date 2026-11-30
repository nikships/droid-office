import type { TerminalCore } from "@wterm/core";
/** Copy cell text in small batches without mounting retained history. */
export declare function scanText(core: TerminalCore, limit?: number, startRow?: number): Generator<void, string>;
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