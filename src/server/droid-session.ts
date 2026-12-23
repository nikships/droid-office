import { Engine, SessionIndex } from './rust-engine.js';
import { homedir } from 'node:os';
import path from 'node:path';
import type { AgentEffort } from '../shared/protocol.js';
const catalog = new Engine('catalog');
export const DROID_SESSIONS_DIR = path.join(homedir(), '.factory', 'sessions');
export const SESSION_ID = /^[a-zA-Z0-9-]{1,160}$/;
const MAX_BYTES = 1024 * 1024;
export type DroidSessionModel = { model: string; effort?: AgentEffort };
export function sessionModel(text: string): DroidSessionModel | undefined {
  if (text.length > MAX_BYTES) return undefined;
  return catalog.call<DroidSessionModel | null>('sessionModel', JSON.parse(text)) ?? undefined;
}
export class DroidSessionReader {
  private readonly index: SessionIndex;
  constructor(root: string = DROID_SESSIONS_DIR) {
    this.index = new SessionIndex({ root });
  }
  async read(sessionId: string, cwd: string, transcript?: string): Promise<DroidSessionModel | undefined> {
    return (await this.index.query<DroidSessionModel | null>('model', { sessionId, cwd, transcript })) ?? undefined;
  }
}
