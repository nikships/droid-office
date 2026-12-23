import type { ThreadImage } from '../shared/worker-thread.js';
import { DROP_NAME } from './drops.js';
import { Engine, execute } from './rust-engine.js';
const engine = new Engine('thread');
export const IMAGES_PER_ENTRY = 16;
export const DROP_IMAGE_ID = new RegExp(`^drop\\.(${DROP_NAME})$`);
export type ImageAddress = { offset: number; part: number; sub?: number; hash: string };
export function imageAddress(id: string): ImageAddress | undefined {
  return engine.call<ImageAddress | null>('address', { id }) ?? undefined;
}
function body(bytes: Uint8Array) {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}
export function isImage(bytes: Uint8Array, type: ThreadImage['type']): boolean {
  return engine.callBytes('picture', null, body(bytes)).meta === type;
}
type Size = { width: number; height: number };
export function imageSize(bytes: Uint8Array, type: ThreadImage['type']): Size | undefined {
  return engine.callBytes<Size | null>('size', { type }, body(bytes)).meta ?? undefined;
}
export async function promptPictures(text: string, drops: string | undefined): Promise<{ text: string; images: ThreadImage[] } | undefined> {
  return (await execute<{ text: string; images: ThreadImage[] } | null>('thread', {}, 'prompts', { text, drops })) ?? undefined;
}
export function imageRef(value: unknown, at: string): ThreadImage | undefined {
  return engine.call<ThreadImage | null>('reference', { value, at }) ?? undefined;
}
export function imageAt(record: unknown, address: ImageAddress): { type: ThreadImage['type']; body: Buffer } | undefined {
  const { meta, bytes } = engine.callBytes<ThreadImage['type'] | null>('imageAt', { row: record, address });
  return meta ? { type: meta, body: bytes } : undefined;
}
