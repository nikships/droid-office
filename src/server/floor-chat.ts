import { randomUUID } from 'node:crypto';
import { CHAT_FILE_BYTES, CHAT_MESSAGES_MAX, CHAT_TEXT_MAX, type ChatAttachment, type ChatMessage, type ChatOwnerProfile, type ChatPerson } from '../shared/floor-chat.js';
import type { ClientMsg, ServerMsg } from '../shared/protocol.js';
import { dropName, pictureType } from './drops.js';
import type { Client, SendTo } from './server-runtime/client.js';

export const chatPerson = (c: Client): ChatPerson => (c.guest ? { id: c.guest.linkId, name: c.guest.label } : { id: 'owner', name: c.peer.name });

/** One open floor's bounded, memory-only room. It has no reference to workers, PTYs or storage. */
export class FloorChat {
  private members = new Map<Client, { send: SendTo; typing?: NodeJS.Timeout }>();
  private messages: ChatMessage[] = [];
  private files = new Map<string, { meta: ChatAttachment; bytes: Buffer; type: string; posted: boolean }>();

  constructor(
    private floor: string,
    private ownerProfile: () => ChatOwnerProfile = () => ({ name: 'Owner' }),
  ) {}

  private person(c: Client): ChatPerson {
    return c.guest ? chatPerson(c) : { id: 'owner', name: this.ownerProfile().name };
  }

  join(c: Client, send: SendTo) {
    this.members.set(c, { send });
    send(c, { t: 'chat.snapshot', floor: this.floor, you: this.person(c), messages: this.messages });
    send(c, { t: 'chat.owner', floor: this.floor, profile: this.ownerProfile() });
    this.presence();
  }

  ownerChanged() {
    this.tell({ t: 'chat.owner', floor: this.floor, profile: this.ownerProfile() });
    this.presence();
  }

  leave(c: Client) {
    clearTimeout(this.members.get(c)?.typing);
    if (this.members.delete(c)) this.presence();
  }

  private tell(msg: Extract<ServerMsg, { t: 'chat.owner' | 'chat.message' | 'chat.presence' }>) {
    for (const [c, member] of this.members) member.send(c, msg);
  }

  private presence() {
    const roster = new Map<string, ChatPerson & { typing: boolean }>();
    for (const [c, member] of this.members) {
      const p = this.person(c);
      roster.set(p.id, { ...p, typing: !!member.typing || !!roster.get(p.id)?.typing });
    }
    this.tell({ t: 'chat.presence', floor: this.floor, members: [...roster.values()] });
  }

  typing(c: Client, on: boolean) {
    const member = this.members.get(c);
    if (!member) return;
    const was = !!member.typing;
    clearTimeout(member.typing);
    member.typing = on ? setTimeout(() => this.typing(c, false), 4000).unref() : undefined;
    if (on !== was) this.presence();
  }

  post(c: Client, msg: Extract<ClientMsg, { t: 'chat.send' }>): string | undefined {
    if (!this.members.has(c)) return 'Join this floor before chatting.';
    if (typeof msg.text !== 'string' || msg.text.length > CHAT_TEXT_MAX) return `Use at most ${CHAT_TEXT_MAX} characters.`;
    const text = msg.text.trim();
    const file = msg.attachment && this.files.get(msg.attachment);
    if (msg.attachment !== undefined && (!file || file.posted)) return 'That attachment is no longer available. Attach it again.';
    if (!text && !file) return 'Write a message or attach a file.';
    if (file) file.posted = true;
    const message: ChatMessage = { id: randomUUID(), at: Date.now(), from: this.person(c), text, ...(file ? { attachment: file.meta } : {}) };
    this.messages.push(message);
    if (this.messages.length > CHAT_MESSAGES_MAX) {
      const old = this.messages.shift()?.attachment;
      if (old) this.files.delete(old.id);
    }
    this.typing(c, false);
    this.tell({ t: 'chat.message', floor: this.floor, message });
  }

  /** Unsent uploads count against the same byte and item budgets as attachments in messages. */
  stage(name: string, bytes: Buffer): ChatAttachment {
    let total = bytes.length;
    for (const file of this.files.values()) total += file.bytes.length;
    for (const [id, file] of this.files) {
      if (total <= 3 * CHAT_FILE_BYTES && this.files.size < CHAT_MESSAGES_MAX) break;
      total -= file.bytes.length;
      this.files.delete(id);
    }
    const type = pictureType(bytes) ?? 'application/octet-stream';
    const meta = { id: randomUUID(), name: dropName(name, type), size: bytes.length, image: type.startsWith('image/') };
    this.files.set(meta.id, { meta, bytes, type, posted: false });
    return meta;
  }

  attachment(id: string) {
    const f = this.files.get(id);
    return f?.posted ? f : undefined;
  }
}
