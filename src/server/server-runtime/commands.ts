// A single typed boundary for the browser, mobile and owner-tool adapters.
// Pass only observed facts and protocol data, never a worker or socket handle.
import type { ClientMsg, WorktreeCleanup } from '../../shared/protocol.js';
import { Engine } from '../rust-engine.js';

const dispatch = new Engine('dispatch');
type TerminalCommand = { workerId: string; stream: boolean; data: string; error?: string; stopped: string; resize: boolean; rows: number; cols: number; cleanup?: WorktreeCleanup };
type ThreadCommand = { workerId: string; request: string; before?: number; have?: string; child?: string; on: boolean; error?: string };
type PromptCommand = { images: string[]; text: string; urgent: boolean; queue: boolean; issue?: number; error?: string; checkBlocking: boolean };
type FloorCommand = { floor: string; before: string | null; dir: string; request: string; error?: string };
type ChangeCommand = { workerId: string; repo?: string; path?: string; message: string; title: string; body: string };
export const commands = {
  terminal(message: ClientMsg, attached: boolean, guest = false) {
    return dispatch.call<TerminalCommand>('command.terminal', { message, attached, guest });
  },
  thread(message: ClientMsg) {
    return dispatch.call<ThreadCommand>('command.thread', message);
  },
  prompt(message: { prompt: string; images?: string[]; queue?: boolean }, status?: string, orchestrator = false) {
    return dispatch.call<PromptCommand>('command.prompt', { message, status, orchestrator });
  },
  rewind(message: ClientMsg) {
    return dispatch.call<{ workerId: string; entryId: string; restore: 'conversation' | 'files' | { files: string[] } }>('command.rewind', message);
  },
  setting(message: ClientMsg) {
    return dispatch.call<{ value: string; setting: 'model' | 'effort'; effort?: string; error?: string }>('command.setting', message);
  },
  floor(message: ClientMsg, observed?: { present: boolean; addedAt?: number; hiring?: boolean | number }) {
    return dispatch.call<FloorCommand>('command.floor', { message, ...observed });
  },
  change(message: ClientMsg) {
    return dispatch.call<ChangeCommand>('command.changes', message);
  },
  images(input: unknown) {
    return dispatch.call<string[]>('command.images', input);
  },
};
