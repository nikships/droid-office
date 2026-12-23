// Socket and callback adapter for the native stateless MCP transport. No
// client-supplied header, bearer secret or argument is used as a ticket.
import { Engine } from '../rust-engine.js';

type Reply = { status: number; headers?: Record<string, string>; body?: string; cancel?: number };
export type ToolParams = { name: string; arguments?: Record<string, unknown>; _meta?: { tool_use_id?: unknown } };
type Exchange = Reply & { ticket: number; stream: boolean; method: 'tools/call' | 'tools/list'; params: ToolParams };
type Progress = (value: number, message?: string) => void;
type Invocation = {
  scope: readonly (string | undefined)[];
  instructions: string;
  list: () => object;
  call: (params: ToolParams, signal: AbortSignal, progress: Progress) => Promise<object>;
};
const protocol = new Engine('mcp');
const limit = protocol.call<number>('wire.limit');
const encoder = new TextEncoder();

export function invalidHost(request: Request, expected?: string): Response | undefined {
  const result = protocol.call<Reply | null>('wire.host', { host: request.headers.get('host'), origin: request.headers.get('origin'), expected });
  return result ? new Response(result.body, result) : undefined;
}
export async function readRequestBody(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return { text: '', tooLarge: false };
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let text = '';
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return { text: text + decoder.decode(), tooLarge: false };
      bytes += value.byteLength;
      if (bytes > limit) {
        void reader.cancel().catch(() => {});
        return { text: '', tooLarge: true };
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

export class McpTransport {
  private readonly active = new Map<number, AbortController>();
  constructor(private readonly registry: Engine) {}
  async fetch(request: Request, invocation?: Invocation): Promise<Response> {
    const { headers, method } = request;
    const raw = method === 'POST' ? await readRequestBody(request).catch(() => undefined) : undefined;
    const plan = this.registry.call<Reply | Exchange>('wire.open', {
      method,
      raw: raw?.text,
      tooLarge: raw?.tooLarge,
      scope: invocation?.scope,
      instructions: invocation?.instructions,
      contentType: headers.get('content-type'),
      accept: headers.get('accept'),
      version: headers.get('mcp-protocol-version'),
      rpcMethod: headers.get('mcp-method'),
      rpcName: headers.get('mcp-name'),
    });
    if (plan.cancel !== undefined) this.active.get(plan.cancel)?.abort();
    if (!('ticket' in plan)) return new Response(plan.body, plan);
    const { ticket } = plan;
    const controller = new AbortController();
    const signal = AbortSignal.any([request.signal, controller.signal]);
    this.active.set(ticket, controller);
    const run = async (progress: Progress) => {
      try {
        const result = signal.aborted || !invocation ? undefined : plan.method === 'tools/list' ? invocation.list() : await invocation.call(plan.params, signal, progress);
        return this.registry.call<string>('wire.finish', { ticket, result });
      } catch {
        return this.registry.call<string>('wire.finish', { ticket });
      } finally {
        this.active.delete(ticket);
        this.registry.call('wire.drop', { ticket });
      }
    };
    if (!plan.stream) return new Response(await run(() => {}), plan);
    const body = new ReadableStream<Uint8Array>({
      start: (output) => {
        const progress: Progress = (value, message) => {
          if (signal.aborted || !this.active.has(ticket)) return;
          const frame = this.registry.call<string | null>('wire.progress', { ticket, value, message });
          if (frame) output.enqueue(encoder.encode(frame));
        };
        void run(progress)
          .then((frame) => {
            if (request.signal.aborted || output.desiredSize === null) return;
            output.enqueue(encoder.encode(frame));
            output.close();
          })
          .catch((error) => output.error(error));
      },
      cancel: () => controller.abort(),
    });
    return new Response(body, plan);
  }
}
