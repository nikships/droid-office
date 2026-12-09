import type { TerminalCore } from "@wterm/core";
export interface SearchOptions {
    /** Defaults to false. Uses locale-independent, per-code-point lowercase. */
    caseSensitive?: boolean;
}
export interface SearchState {
    query: string;
    caseSensitive: boolean;
    /** Number of matches found so far, up to 10,000. */
    count: number;
    /** Zero-based match index, or -1 when there are no matches. */
    activeIndex: number;
    searching: boolean;
    /** More than 10,000 matches exist; narrow the query to see more. */
    limited: boolean;
}
interface Position {
    row: number;
    col: number;
    endCol: number;
}
/** Internal coordinates, relative to the oldest currently retained row. */
export interface SearchMatch {
    start: Position;
    end: Position;
}
/** Streams cells without materializing history or an arbitrarily long line. */
export declare function scanSearch(core: TerminalCore, query: string, caseSensitive: boolean): Generator<SearchMatch | null>;
/** Owns cancellation and small scan slices; WTerm resumes only after painting. */
export declare class SearchController {
    private changed;
    matches: SearchMatch[];
    private state;
    private timer;
    private channel;
    private scan;
    /** A fresh scan is queued for the current query. */
    private pending;
    /** Direction of the latest navigation, used to resolve a lost active match. */
    private direction;
    /** Bumped whenever the buffer a scan reads may have changed under it. */
    private generation;
    /** Scrollback lines dropped before the retained row that `matches` starts at. */
    private discarded;
    /** The host holds scanning, as while a synchronized frame is unpainted. */
    private held;
    private revealFirst;
    constructor(changed: (reveal: boolean) => void);
    snapshot(): SearchState;
    search(query: string, options: SearchOptions): void;
    /**
     * Content changed under the same query. Keep the last published matches and
     * active match navigable while a new scan replaces them atomically.
     */
    refresh(core?: TerminalCore): void;
    /**
     * Streaming output can evict scrollback while a replacement scan is still
     * pending. Move the retained matches onto the current row numbering in one
     * step, dropping the ones that scrolled out of history, so highlights and
     * navigation never target unrelated rows until the replacement scan publishes.
     */
    private translate;
    /**
     * Stop scanning without dropping the published matches, as while the host
     * holds output: unpainted content must not publish new results.
     */
    pause(): void;
    /** Drop the current query's results; a later scan starts from scratch. */
    invalidate(): void;
    resume(core: TerminalCore): void;
    /**
     * Keep the active match by absolute identity, so an evicted scrollback line
     * cannot slide the selection onto its neighbour, or pick the nearest survivor
     * in the last navigation direction.
     */
    private resolveActive;
    private schedule;
    private clearTask;
    navigate(direction: 1 | -1): boolean;
    cancel(): void;
}
export {};
//# sourceMappingURL=search.d.ts.map