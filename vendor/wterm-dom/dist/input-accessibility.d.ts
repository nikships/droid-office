/** Keep host-provided names and tab order on the element receiving input. */
export declare class InputAccessibility {
    private host;
    private input;
    private observer;
    private tabIndex;
    private defaultRole;
    private destroyed;
    private hint;
    constructor(host: HTMLElement, input: HTMLTextAreaElement);
    private sync;
    destroy(): void;
}
//# sourceMappingURL=input-accessibility.d.ts.map