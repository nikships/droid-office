import type { ServerMsg } from '../../../shared/protocol';
export type InlineTerminal = { mount: HTMLElement; focus?: boolean; readOnly?: boolean; onFindChange?: (open: boolean) => void };
export type InlineTerminalHandle = { workerId: string; close(): void; focus(): void; toggleFind(): void; attach(): void };
const listeners = new Set<(msg: ServerMsg) => void>();
export const addTerminalListener = (fn: (msg: ServerMsg) => void): (() => void) => (listeners.add(fn), () => listeners.delete(fn));
export const routeTerminalMessage = (msg: ServerMsg) => void listeners.forEach((fn) => fn(msg));
