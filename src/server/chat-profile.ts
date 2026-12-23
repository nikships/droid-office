import type { ChatOwnerProfile } from '../shared/floor-chat.js';
import { Engine } from './rust-engine.js';
const profiles = new Engine('dispatch');
export function parseChatProfile(body: unknown): ChatOwnerProfile | undefined {
  return profiles.call<ChatOwnerProfile | null>('profile', body) ?? undefined;
}
export class ChatProfile {
  private readonly service: Engine;
  constructor(dataDir: string) {
    this.service = new Engine('dispatch', { dataDir, profile: true });
  }
  get(): ChatOwnerProfile {
    return this.service.call('get');
  }
  set(profile: ChatOwnerProfile) {
    this.service.call('saveProfile', profile);
  }
}
