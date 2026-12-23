import { randomUUID } from 'node:crypto';
import { CHAT_MESSAGES_MAX, CHAT_ROOM_BYTES, CHAT_ROOM_FILES, CHAT_TEXT_MAX, type ChatAttachment, type ChatOwnerProfile, type ChatPerson } from '../shared/floor-chat.js';
import type { ClientMsg, ServerMsg } from '../shared/protocol.js';
import { dropName, pictureType } from './drops.js';
import type { Client, SendTo } from './server-runtime/client.js';
import { Engine } from './rust-engine.js';
export const chatPerson = (c: Client): ChatPerson => (c.guest ? { id: c.guest.linkId, name: c.guest.label } : { id: 'owner', name: c.peer.name });
type ChatFile = { meta: ChatAttachment; bytes: Buffer; type: string };
type Presence = Extract<ServerMsg, { t: 'chat.presence' }>;
type Post = { error: string } | { drop: string[]; presence: Presence | null; event: Extract<ServerMsg, { t: 'chat.message' }> };
export class FloorChat {
  private readonly members = new Map<Client, { send: SendTo; typing?: NodeJS.Timeout }>();
  private readonly buffers = new Map<string, ChatFile>();
  private readonly state: Engine;
  constructor(
    private floor: string,
    private ownerProfile: () => ChatOwnerProfile = () => ({ name: 'Owner' }),
  ) {
    this.state = new Engine('floor', { service: 'chat', floor, text: CHAT_TEXT_MAX, bytes: CHAT_ROOM_BYTES, files: CHAT_ROOM_FILES, messages: CHAT_MESSAGES_MAX });
  }
  join(c: Client, send: SendTo) {
    const profile = this.ownerProfile();
    const { snapshot, presence } = this.state.call<{ snapshot: Extract<ServerMsg, { t: 'chat.snapshot' }>; presence: Presence }>('join', { client: c.id, guest: c.guest ? chatPerson(c) : undefined, owner: profile.name });
    clearTimeout(this.members.get(c)?.typing);
    this.members.set(c, { send });
    send(c, snapshot);
    send(c, { t: 'chat.owner', floor: this.floor, profile });
    this.tell(presence);
  }
  ownerChanged() {
    const profile = this.ownerProfile();
    this.tell({ t: 'chat.owner', floor: this.floor, profile });
    this.tell(this.state.call('presence', { owner: profile.name }));
  }
  leave(c: Client) {
    clearTimeout(this.members.get(c)?.typing);
    if (this.members.delete(c)) this.tell(this.state.call('leave', { client: c.id, owner: this.ownerProfile().name }));
  }
  private tell(msg: Extract<ServerMsg, { t: 'chat.owner' | 'chat.message' | 'chat.presence' }> | null) {
    if (msg) for (const [c, member] of this.members) member.send(c, msg);
  }
  typing(c: Client, on: boolean) {
    const member = this.members.get(c);
    if (!member) return;
    clearTimeout(member.typing);
    member.typing = on ? setTimeout(() => this.typing(c, false), 4000).unref() : undefined;
    this.tell(this.state.call('typing', { client: c.id, on, owner: this.ownerProfile().name }));
  }
  post(c: Client, msg: Extract<ClientMsg, { t: 'chat.send' }>): string | undefined {
    const result = this.state.call<Post>('post', { client: c.id, id: randomUUID(), at: Date.now(), text: msg.text, attachment: msg.attachment, owner: this.ownerProfile().name });
    if ('error' in result) return result.error;
    for (const id of result.drop) this.buffers.delete(id);
    clearTimeout(this.members.get(c)?.typing);
    this.tell(result.presence);
    this.tell(result.event);
  }
  async upload<T>(read: () => Promise<T>): Promise<T | undefined> {
    if (!this.state.call<boolean>('upload')) return;
    try {
      return await read();
    } finally {
      this.state.call('uploaded');
    }
  }
  stage(items: readonly { name: string; bytes: Buffer }[]) {
    const attachments = items.map(({ name, bytes }) => {
      const type = pictureType(bytes) ?? 'application/octet-stream';
      const meta = { id: randomUUID(), name: dropName(name, type), size: bytes.length, image: type.startsWith('image/') };
      this.buffers.set(meta.id, { meta, bytes, type });
      return meta;
    });
    for (const id of this.state.call<string[]>('stage', { files: attachments })) this.buffers.delete(id);
    return { id: attachments[0].id, attachments };
  }
  attachment(id: string) {
    if (this.state.call<boolean>('posted', id)) return this.buffers.get(id);
  }
}
