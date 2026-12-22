const FACTORY_APP = 'https://app.factory.ai';
export const sessionWebUrl = (id: string) => `${FACTORY_APP}/sessions/${encodeURIComponent(id)}`;
const SESSION_IMAGE_TYPES: readonly string[] = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
export const NEW_SESSION_GRACE_MS = 3 * 60_000;
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const optStr = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
export type FactoryBlock =
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool_result'; toolUseId: string; text: string; isError: boolean; images?: number }
  | { type: 'image'; mediaType: string; data?: string }
  | { type: 'document'; name: string };
export type FactoryMessage = { id: string; role: 'user' | 'assistant' | 'tool' | string; createdAt: number; seq?: number; blocks: FactoryBlock[]; isError?: boolean; model?: string };
export const TEXT_MAX = 60_000;
export const RESULT_MAX = 16_000;
const INPUT_MAX = 4_000;
const IMAGE_MAX = 1_500_000;
const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}\n… (${s.length - max} more characters)` : s);
function inputOf(raw: unknown): Record<string, unknown> {
  const r = obj(raw);
  if (!r) return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r))
    if (typeof v === 'string') out[k] = cut(v, INPUT_MAX);
    else if (typeof v === 'number' || typeof v === 'boolean' || v === null) out[k] = v;
    else {
      const j = JSON.stringify(v) ?? '';
      out[k] = j.length > INPUT_MAX ? cut(j, INPUT_MAX) : v;
    }
  return out;
}
function resultText(content: unknown): { text: string; images: number } {
  if (typeof content === 'string') return { text: content, images: 0 };
  if (!Array.isArray(content)) return { text: '', images: 0 };
  let images = 0;
  const parts: string[] = [];
  for (const c of content) {
    const o = obj(c);
    if (o?.type === 'text' && typeof o.text === 'string') parts.push(o.text);
    else if (o?.type === 'image') images++;
  }
  return { text: parts.join('\n'), images };
}
function blockOf(raw: unknown): FactoryBlock | undefined {
  const b = obj(raw);
  if (!b) return undefined;
  switch (b.type) {
    case 'text':
      return typeof b.text === 'string' && b.text.trim() ? { type: 'text', text: cut(b.text, TEXT_MAX) } : undefined;
    case 'thinking':
      return typeof b.thinking === 'string' && b.thinking.trim() ? { type: 'thinking', text: cut(b.thinking, RESULT_MAX) } : undefined;
    case 'tool_use':
      return { type: 'tool_use', id: optStr(b.id) ?? '', name: optStr(b.name) ?? 'tool', input: inputOf(b.input) };
    case 'tool_result': {
      const { text, images } = resultText(b.content);
      return { type: 'tool_result', toolUseId: optStr(b.toolUseId) ?? '', text: cut(text, RESULT_MAX), isError: b.isError === true, ...(images ? { images } : {}) };
    }
    case 'image': {
      const src = obj(b.source) ?? {};
      const mediaType = optStr(src.mediaType) ?? 'image/png';
      const data = typeof src.data === 'string' && src.data.length <= IMAGE_MAX && SESSION_IMAGE_TYPES.includes(mediaType) ? src.data : undefined;
      return { type: 'image', mediaType, ...(data ? { data } : {}) };
    }
    case 'document': {
      const src = obj(b.source) ?? {};
      return { type: 'document', name: optStr(src.name) ?? optStr(src.path) ?? optStr(src.mediaType) ?? 'a file' };
    }
    default:
      return undefined;
  }
}
export function messageOf(raw: unknown): FactoryMessage | undefined {
  const r = obj(raw);
  const id = r && optStr(r.id);
  if (!r || !id) return undefined;
  const role = optStr(r.role) ?? 'assistant';
  if (role === 'system' || r.hiddenFromUserViews === true || r.visibility === 'llm_only' || r.isUserVisible === false) return undefined;
  const blocks = (Array.isArray(r.content) ? r.content : []).map(blockOf).filter((b): b is FactoryBlock => !!b);
  if (!blocks.length) return undefined;
  return { id, role, createdAt: num(r.createdAt), ...(typeof r.seq === 'number' ? { seq: r.seq } : {}), blocks, ...(r.isError === true ? { isError: true } : {}), ...(optStr(r.modelId) ? { model: optStr(r.modelId) } : {}) };
}
const order = (a: FactoryMessage, b: FactoryMessage) => (a.seq !== undefined && b.seq !== undefined ? a.seq - b.seq : a.createdAt - b.createdAt);
export function mergeMessages(a: readonly FactoryMessage[], b: readonly FactoryMessage[]): FactoryMessage[] {
  const byId = new Map<string, FactoryMessage>();
  for (const m of a) byId.set(m.id, m);
  for (const m of b) byId.set(m.id, m);
  return [...byId.values()].sort(order);
}
export function resultsByCall(messages: readonly FactoryMessage[]): Map<string, Extract<FactoryBlock, { type: 'tool_result' }>> {
  const out = new Map<string, Extract<FactoryBlock, { type: 'tool_result' }>>();
  for (const m of messages) for (const b of m.blocks) if (b.type === 'tool_result' && b.toolUseId) out.set(b.toolUseId, b);
  return out;
}
const TOOL_ARG: Record<string, string[]> = {
  Execute: ['command'],
  Read: ['file_path', 'path'],
  Edit: ['file_path', 'path'],
  MultiEdit: ['file_path', 'path'],
  Create: ['file_path', 'path'],
  ApplyPatch: ['input'],
  LS: ['directory_path', 'path'],
  Grep: ['pattern'],
  Glob: ['patterns', 'pattern'],
  FetchUrl: ['url'],
  WebSearch: ['query'],
  Task: ['description', 'prompt'],
  TodoWrite: [],
};
export function toolLine(name: string, input: Record<string, unknown>, max = 140): string {
  const keys = TOOL_ARG[name] ?? ['command', 'file_path', 'path', 'query', 'pattern', 'url', 'description', 'prompt'];
  let arg = '';
  for (const k of keys) {
    const v = input[k];
    if (typeof v === 'string' && v.trim()) arg = v;
    else if (Array.isArray(v) && v.length) arg = v.filter((x) => typeof x === 'string').join(' ');
    if (arg) break;
  }
  if (!arg && !(name in TOOL_ARG)) {
    const first = Object.values(input).find((v) => typeof v === 'string' && v.trim());
    if (typeof first === 'string') arg = first;
  }
  const one = arg.replace(/\s+/g, ' ').trim();
  if (!one) return name;
  const line = `${name}: ${one}`;
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}
