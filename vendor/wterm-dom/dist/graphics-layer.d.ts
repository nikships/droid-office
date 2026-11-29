import type { TerminalCore } from "@wterm/core";
interface GraphicsViewport {
    scrollTop: number;
    clientHeight: number;
    rowHeight: number;
    charWidth: number;
    overscanRows: number;
    scrollbackCount: number;
}
export interface GraphicsLayerOptions {
    /** Maximum rendered image width in CSS pixels. */
    maxImageWidth?: number;
    /** Maximum rendered image height in CSS pixels. */
    maxImageHeight?: number;
}
/** Browser-owned canvas overlay for cores that expose normalized terminal images. */
export declare class GraphicsLayer {
    private container;
    private layer;
    private flowSpacer;
    private canvases;
    private scratch;
    private canvasAllocations;
    private canvasBytes;
    private cache;
    private generation;
    private maxImageWidth;
    private maxImageHeight;
    private flowRows;
    constructor(container: HTMLElement, options?: GraphicsLayerOptions);
    setup(): void;
    reconcile(core: TerminalCore, viewport: GraphicsViewport): void;
    destroy(): void;
    private createCanvas;
    private clearCanvases;
    private removeCanvas;
    /**
     * An implicit Kitty placement has zero cell rows in its metadata. The
     * terminal core still advances the shell cursor independently, so an
     * absolute canvas alone would let the next prompt paint underneath it.
     * Move the placement's row below the image while keeping the image itself
     * anchored at the row where Kitty placed it. Transforms preserve the
     * terminal screen's existing scroll geometry while changing the visual
     * flow of rows after the image.
     */
    private reconcileFlowReservations;
    private clearFlowReservations;
    private validImage;
    private visiblePlacements;
    private validPlacement;
    private position;
    private paint;
    /** One reusable canvas for scaling and cropping; images paint one at a time. */
    private scratchCanvas;
    private destinationSize;
    private visiblePixelArea;
    private resizeCanvas;
}
export {};
//# sourceMappingURL=graphics-layer.d.ts.map