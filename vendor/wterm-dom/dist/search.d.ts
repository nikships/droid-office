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
    private pending;
    private revealFirst;
    constructor(changed: (reveal: boolean) => void);
    snapshot(): SearchState;
    search(query: string, options: SearchOptions): void;
    invalidate(): void;
    resume(core: TerminalCore): void;
    private schedule;
    private clearTask;
    navigate(direction: 1 | -1): boolean;
    cancel(): void;
}
export {};
//# sourceMappingURL=search.d.ts.map