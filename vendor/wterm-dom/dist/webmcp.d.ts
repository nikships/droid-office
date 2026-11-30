import type { ShellIntegrationState, TerminalCore } from "@wterm/core";
import type { SyntheticKey } from "./input.js";
/** How a terminal appears to in-page agents through WebMCP. */
export interface WebMCPOptions {
    /** Name agents use to address this terminal. Defaults to `terminal`, then `terminal-2`, and so on. */
    name?: string;
    /** What the terminal is for, returned by `list_terminals`. */
    description?: string;
    /** Expose only `list_terminals` and `read_terminal`; agents cannot send input. */
    readOnly?: boolean;
}
/** The parts of a terminal the WebMCP tools need. */
export interface WebMCPTerminal {
    readonly element: HTMLElement;
    /** Null once the terminal is destroyed. */
    core(): TerminalCore | null;
    title(): string | null;
    workingDirectory(): string | null;
    shellIntegration(): ShellIntegrationState | null;
    sendText(text: string): void;
    /** False when the key has no encoding in the terminal's current modes. */
    sendKey(key: SyntheticKey): boolean;
    onOutput(listener: () => void): () => void;
}
/** Register a terminal with the document's WebMCP provider. Returns an unregister function. */
export declare function registerWebMCPTerminal(terminal: WebMCPTerminal, options: WebMCPOptions): () => void;
/** Parse "Ctrl+C", "Shift+Tab", "F5" or a single character. */
export declare function parseKey(spec: string): SyntheticKey | null;
//# sourceMappingURL=webmcp.d.ts.map