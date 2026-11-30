import type { TerminalCore } from "@wterm/core";
/** A key press that did not come from a physical keyboard. */
export interface SyntheticKey {
    key: string;
    ctrlKey: boolean;
    altKey: boolean;
    shiftKey: boolean;
    metaKey: boolean;
}
export declare class InputHandler {
    private selectionActions?;
    private element;
    private textarea;
    private onData;
    private onBinary;
    private getBridge;
    private getCellSize;
    private prepareComposition;
    private readonly touchPrimary;
    private composing;
    private compositionWidth;
    private recentCompositionCommit;
    private suppressNextTouchDeleteInput;
    private mouseButtons;
    private lastMouseMotion;
    private focused;
    private accessibility;
    private suppressedKeyUps;
    private pressedModifiers;
    private deliveredKeys;
    private tabExitArmed;
    private _onKeyDown;
    private _onKeyUp;
    private _onPaste;
    private _onCompositionStart;
    private _onCompositionEnd;
    private _onInput;
    private _onFocus;
    private _onBlur;
    private _onMouseDown;
    private _onHoverMove;
    private _onMouseMove;
    private _onMouseUp;
    private _onMouseLeave;
    private _onWheel;
    constructor(element: HTMLElement, onData: (data: string, preserveScroll?: boolean) => void, getBridge: () => TerminalCore | null, getCellSize?: () => {
        charWidth: number;
        rowHeight: number;
    } | null, prepareComposition?: () => void, onBinary?: (data: Uint8Array) => void, selectionActions?: {
        selectAll: () => void;
        hasSelection: () => boolean;
        clearSelection: () => void;
    } | undefined);
    focus(): void;
    syncInputPosition(): void;
    destroy(): void;
    private handleKeyDown;
    private handleKeyUp;
    private handlePaste;
    /** Encode a key press with the rules a physical keydown would use. */
    encodeKey(key: SyntheticKey): string | null;
    /** Send text the way a clipboard paste would. */
    sendPaste(text: string): void;
    private handleCompositionStart;
    private handleCompositionEnd;
    private hideComposition;
    private positionTextarea;
    private sizeComposition;
    private resetInputValue;
    private sendTouchDelete;
    private handleInput;
    private handleMouse;
    private stopMouseCapture;
    private keyToSequence;
}
//# sourceMappingURL=input.d.ts.map