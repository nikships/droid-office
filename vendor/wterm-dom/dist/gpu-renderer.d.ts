import type { TerminalCore } from "@wterm/core";
export interface GpuMetrics {
    charWidth: number;
    rowHeight: number;
    fontFamily: string;
    fontSize: number;
}
export interface GpuPalette {
    fg: number;
    bg: number;
    cursor: number;
    ansi: number[];
}
export type GpuCursor = {
    row: number;
    col: number;
    shape: string;
    visible: boolean;
    focused: boolean;
};
/**
 * One terminal's cells on the shared context. Each frame is one instanced
 * draw, handed to this terminal's canvas as an ImageBitmap without a copy.
 */
export declare class GpuGrid {
    readonly canvas: HTMLCanvasElement;
    private output;
    private ctx;
    private vao;
    private instances;
    private atlas;
    private atlasGeneration;
    private data;
    private cols;
    private rows;
    private dpr;
    private metrics;
    private palette;
    private cursor;
    static create(): GpuGrid | null;
    private constructor();
    get contextLost(): boolean;
    /** Sizes the canvas and picks the atlas; true when every row must be rebuilt. */
    configure(cols: number, rows: number, metrics: GpuMetrics, palette: GpuPalette): boolean;
    private rgb;
    /** Rewrites one row's instances from the core. */
    updateRow(core: TerminalCore, row: number): void;
    /** The atlas was cleared for space since these rows were written. */
    get atlasStale(): boolean;
    /** Accepts the current atlas after rebuilding every row against it. */
    acknowledgeAtlas(): void;
    /** Whether a grid of this size fits the shared render target. */
    static fits(cols: number, rows: number, charWidth: number, rowHeight: number): boolean;
    setCursor(cursor: GpuCursor | null): void;
    draw(): void;
    destroy(): void;
}
//# sourceMappingURL=gpu-renderer.d.ts.map