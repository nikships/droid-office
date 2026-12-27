export type ThreadImage = { id: string; type: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'; width?: number; height?: number };
export type ThreadEntry = {
  id: string;
  seq: number;
  role: 'user' | 'assistant' | 'system';
  kind: 'text' | 'tool' | 'thinking' | 'notice' | 'todo';
  text?: string;
  name?: string;
  input?: string;
  output?: string;
  error?: boolean;
  resultSeq?: number;
  images?: ThreadImage[];
  at?: number;
  doneAt?: number;
  tookMs?: number;
  child?: string;
  scriptId?: string;
  stepId?: string;
  stepText?: string;
  /** Whether a prompt joined the running turn, where the session file says so. */
  steer?: boolean;
};
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;
export function localImagePath(src: string): string | undefined {
  let s = src.trim();
  if (s.startsWith('<') && s.endsWith('>')) s = s.slice(1, -1).trim();
  const file = /^file:\/\/(?:localhost)?(?=\/)/i.exec(s);
  if (file) s = s.slice(file[0].length);
  else if (URL_SCHEME.test(s) || s.startsWith('//') || s.startsWith('#') || s.startsWith('?')) return undefined;
  if (/%[0-9a-f]{2}/i.test(s))
    try {
      s = decodeURIComponent(s);
    } catch {
      return undefined;
    }
  return s && !s.includes('\0') ? s : undefined;
}
export type LocalMedia = { path: string; kind: 'image' | 'video' };
export const MEDIA_FILE = /\.(?:(png|jpe?g|gif|webp|svg)|mp4|m4v|mov|webm|ogv)$/i;
/** The picture or video on the office's machine that a link or a tag names. */
export function localMedia(src: string): LocalMedia | undefined {
  const path = localImagePath(src);
  const file = path && MEDIA_FILE.exec(path);
  return file ? { path, kind: file[1] ? 'image' : 'video' } : undefined;
}
const MD_IMAGE = /!\[[^\]]*\]\(\s*(<[^<>\n]*>|(?:[^\s()]|\([^\s()]*\))+)/g;
const MEDIA_TAG = /<(?:img|video|source)\b[^>]*>/gi;
const MEDIA_ATTR = /\s(?:src|poster)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
/** The absolute paths of the pictures and videos a reply embeds from the machine it was written on. */
export function embeddedMedia(markdown: string): string[] {
  const sources = [...markdown.matchAll(MD_IMAGE)].map((m) => m[1]);
  for (const [tag] of markdown.matchAll(MEDIA_TAG)) for (const m of tag.matchAll(MEDIA_ATTR)) sources.push(m[1] ?? m[2] ?? m[3]);
  return [...new Set(sources.flatMap((s) => localMedia(s)?.path ?? []).filter((p) => p.startsWith('/')))];
}
const EMBED = /!\[[^\]]*\]\((?:[^()\n]|\([^()\n]*\))*\)|<video\b[\s\S]*?<\/video>|<(?:img|video|source)\b[^>]*>/gi;
/** `markdown` without the pictures and videos `embeddedMedia` lists. */
export const withoutMedia = (markdown: string): string => markdown.replace(EMBED, (embed) => (embeddedMedia(embed).length ? '' : embed));
