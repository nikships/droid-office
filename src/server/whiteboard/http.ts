import { CARD_SANDBOX } from '../../shared/whiteboard-bridge.js';
import { cardFormat, type CardContent } from '../../shared/whiteboard.js';
import { Engine } from '../rust-engine.js';
import { SDK_SCRIPT, SDK_VERSION } from '../whiteboard-sdk.js';
import { MARKDOWN_READER } from '../whiteboard-sdk/markdown-reader.js';
const cards = new Engine('whiteboard', { sandbox: CARD_SANDBOX, sdk: SDK_SCRIPT, version: SDK_VERSION, reader: MARKDOWN_READER });
export { CARD_SANDBOX };
export const CARD_ROUTE = '/whiteboard/c/';
export const CARD_HEADERS: Readonly<Record<string, string>> = cards.call('http.headers');
export type CardResponse = { status: number; headers: Record<string, string>; body: Buffer };
export type CardRequest = { method?: string; ifNoneMatch?: string; range?: string; ifRange?: string };
export const encodePath = (p: string): string => cards.call('http.encode', p);
export function injectSdk(html: string, script?: string): string {
  return cards.callBytes('inject', { script }, Buffer.from(html)).bytes.toString('utf8');
}
export function byteRange(header: string | undefined, size: number): [number, number] | 'unsatisfiable' | undefined {
  return cards.call<[number, number] | 'unsatisfiable' | null>('http.range', { header, size }) ?? undefined;
}
type Plan = { hash: string; head: boolean; compose: boolean; markdown: boolean; range: string | null; headers: Record<string, string> };
type ResponseMeta = Omit<CardResponse, 'body'> & { body?: string; start?: number; length?: number };
type BlobSource = (hash: string) => Buffer | undefined;
function describe(content: CardContent | undefined, rel: string, opts: CardRequest) {
  const name = rel || content?.entry;
  const file = name && content && Object.hasOwn(content.files, name) ? content.files[name] : undefined;
  const page = !!content && name === content.entry;
  return cards.call<Plan | ResponseMeta>('http.plan', { content: !!content, file, page, markdown: page && cardFormat({ kind: 'html', content }) === 'markdown', opts });
}
function response(plan: Plan, size?: number): ResponseMeta {
  return cards.call('http.response', { plan, size });
}
function finish(meta: ResponseMeta, body?: Buffer): CardResponse {
  return { status: meta.status, headers: meta.headers, body: body ?? Buffer.from(meta.body ?? '') };
}
function whole(plan: Plan, blob: BlobSource) {
  const raw = blob(plan.hash);
  const bytes = raw && plan.compose ? cards.callBytes('inject', { markdown: plan.markdown }, raw).bytes : raw;
  const result = response(plan, bytes?.length);
  return finish(result, bytes && result.length ? bytes.subarray(result.start, (result.start ?? 0) + result.length) : undefined);
}
export function cardResponse(content: CardContent | undefined, rel: string, blob: BlobSource, opts: CardRequest = {}): CardResponse {
  const plan = describe(content, rel, opts);
  return 'status' in plan ? finish(plan) : whole(plan, blob);
}
export async function respondCard(
  content: CardContent | undefined,
  rel: string,
  blob: BlobSource,
  opts: CardRequest = {},
  readRange?: (hash: string, start: number, length: number) => Promise<Buffer | undefined>,
  fileSize?: (hash: string) => Promise<number | undefined>,
): Promise<CardResponse> {
  const plan = describe(content, rel, opts);
  if ('status' in plan) return finish(plan);
  if (!readRange || !fileSize || plan.compose || !plan.range) return whole(plan, blob);
  const result = response(plan, await fileSize(plan.hash));
  if (result.status === 200) return whole(plan, blob);
  if (!result.length) return finish(result);
  const part = await readRange(plan.hash, result.start!, result.length);
  return part?.length === result.length ? finish(result, part) : finish(response(plan));
}
