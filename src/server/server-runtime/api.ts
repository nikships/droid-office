// The Rust service owns routing and response plans. Socket handles, streamed
// bytes, live provider calls and secrets stay with their original owners.
import type http from 'node:http';
import type { createDroidModelCatalogue } from '../droid-models.js';
import { Engine } from '../rust-engine.js';
import { send } from './http-utils.js';
export const api = new Engine('api');
export type Reply = { status: number; body: unknown; headers?: Record<string, string> };
export function respond(res: http.ServerResponse, reply: Reply): void {
  send(res, reply.status, reply.body, reply.headers);
}
export function answer(res: http.ServerResponse, action: string, payload?: unknown): void {
  respond(res, api.call<Reply>(action, payload));
}
export function headers(res: http.ServerResponse, action: string): void {
  for (const [key, value] of Object.entries(api.call<Record<string, string>>(action))) res.setHeader(key, value);
}
export async function serveModels(res: http.ServerResponse, load: ReturnType<typeof createDroidModelCatalogue>['get']) {
  try {
    const { models, defaultModel, defaultReasoningEffort } = await load();
    return send(res, 200, { models, defaultModel, defaultReasoningEffort });
  } catch {
    return answer(res, 'modelsUnavailable');
  }
}
