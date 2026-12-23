import { statSync } from 'node:fs';
import { Engine } from './rust-engine.js';
import path from 'node:path';
import { MAX_HTML_BYTES, type IMAGE_CARD_MIMES, type PICTURE_MIMES, type VIDEO_MIMES, isContentPath, type CardContent, type FileRef } from '../shared/whiteboard.js';
import type { DesignTheme } from '../shared/whiteboard-design.js';
import { extractMarkdownTitle, markdownReferences, renderImageArtifact, renderMarkdownArtifact, renderVideoArtifact, type ArtifactAction } from '../shared/whiteboard-markdown.js';
const engine = new Engine('whiteboard');
export const fileRef = (bytes: Buffer, mime: string): FileRef => engine.callBytes<FileRef>('fileRef', { mime }, bytes).meta;
export class LoadError extends Error {}
export type Loaded = { content: CardContent; blobs: Map<string, Buffer>; root: string; files: string[]; watch?: string[] };
const KB = 1024;
const MB = 1024 * KB;
function bytes(n: number): string {
  return n >= MB ? `${Math.round((n / MB) * 10) / 10} MB` : n >= KB ? `${Math.round((n / KB) * 10) / 10} KB` : `${n} bytes`;
}
export function htmlReferences(input: string): string[] {
  return engine.call('html', { input });
}
export function cssReferences(input: string): string[] {
  return engine.call('css', { input });
}
function checkedFile(file: string, limit: number): Buffer {
  try {
    return engine.callBytes('read', { file, limit, what: 'file' }).bytes;
  } catch (e) {
    throw new LoadError(`${file} is ${(e as Error).message}`);
  }
}
// Rust walks and checks the tree. Move each unique payload out exactly once,
// without base64 or a second 100 MiB video buffer.
function collect(kind: 'page' | 'folder' | 'markdown', root: string, entry: string, extras: { dir?: string; refs?: readonly string[] } = {}): Loaded {
  try {
    const result = engine.call<Omit<Loaded, 'blobs'>>(kind, { root, entry, ...extras });
    const blobs = new Map<string, Buffer>();
    for (const { hash } of Object.values(result.content.files)) if (!blobs.has(hash)) blobs.set(hash, engine.callBytes('blob', { hash }).bytes);
    return { ...result, blobs };
  } catch (e) {
    throw new LoadError((e as Error).message);
  }
}
function checkPage(file: string): void {
  let st: ReturnType<typeof statSync>;
  try {
    st = statSync(file);
  } catch {
    throw new LoadError(`${file} doesn't exist`);
  }
  if (!st.isFile()) throw new LoadError(`${file} is not a file`);
  if (st.size > MAX_HTML_BYTES) throw new LoadError(`${file} is ${bytes(st.size)}; the limit for a card's HTML is ${bytes(MAX_HTML_BYTES)}`);
}
export function loadPage(file: string): Loaded {
  const abs = path.resolve(file);
  checkPage(abs);
  const root = path.dirname(abs);
  const entry = path.basename(abs);
  if (!isContentPath(entry)) throw new LoadError(`${entry} can't be a card's page name`);
  return collect('page', root, entry);
}
export function loadPackage(dir: string, entry = 'index.html'): Loaded {
  const root = path.resolve(dir);
  let st: ReturnType<typeof statSync>;
  try {
    st = statSync(root);
  } catch {
    throw new LoadError(`${dir} doesn't exist`);
  }
  if (!st.isDirectory()) throw new LoadError(`${dir} is not a folder; push a single page with --file`);
  const entryPath = entry.split(/[\\/]/).join('/');
  if (!isContentPath(entryPath)) throw new LoadError(`--entry ${entry} must be a path inside the folder`);
  checkPage(path.join(root, entryPath));
  return collect('folder', root, entryPath, { dir });
}
export function pictureMime(b: Buffer): (typeof PICTURE_MIMES)[number] | undefined {
  return engine.callBytes<(typeof PICTURE_MIMES)[number] | null>('picture', null, b).meta ?? undefined;
}
type Dimensions = { w: number; h: number };
type Media = Pick<Loaded, 'root' | 'files' | 'watch'> & { ref: FileRef; name: string; size?: Dimensions; posterName?: string; posterRef?: FileRef };
function media(action: 'loadPicture' | 'loadImage' | 'loadVideo', file: string, poster?: string) {
  try {
    const info = engine.call<Media>(action, { file, abs: path.resolve(file), poster: poster || undefined, posterAbs: poster ? path.resolve(poster) : undefined });
    const body = engine.callBytes('blob', { hash: 'body' }).bytes;
    const posterBytes = info.posterRef ? engine.callBytes('blob', { hash: 'poster' }).bytes : undefined;
    return { ...info, body, posterBytes };
  } catch (e) {
    throw new LoadError((e as Error).message);
  }
}
export function imageSize(b: Buffer): Dimensions | undefined {
  return engine.callBytes<Dimensions | null>('dimensions', null, b).meta ?? undefined;
}
export function loadPicture(file: string): { ref: FileRef; bytes: Buffer; size?: { w: number; h: number } } {
  const { ref, body, size } = media('loadPicture', file);
  return { ref, bytes: body, size };
}
export function loadImageCard(file: string, title: string, opts: { caption?: string; theme?: DesignTheme } = {}): Loaded {
  const { body: imgBytes, ref: imgRef, size, name, root, files } = media('loadImage', file);
  const mime = imgRef.mime as (typeof IMAGE_CARD_MIMES)[number];
  const html = Buffer.from(renderImageArtifact({ title, imageSrc: name, imageMime: mime, width: size?.w, height: size?.h, sizeBytes: imgBytes.length, caption: opts.caption, theme: opts.theme }), 'utf8');
  const page = fileRef(html, 'text/html; charset=utf-8');
  const blobs = new Map([
    [page.hash, html],
    [imgRef.hash, imgBytes],
  ]);
  return { content: { entry: 'index.html', format: 'image', files: { 'index.html': page, [name]: imgRef } }, blobs, root, files };
}
export function loadVideoCard(file: string, title: string, opts: { poster?: string; caption?: string; theme?: DesignTheme } = {}): Loaded {
  const { body: vidBytes, ref: vidRef, name: videoName, posterName, posterRef, posterBytes, root, files: read, watch } = media('loadVideo', file, opts.poster);
  const mime = vidRef.mime as (typeof VIDEO_MIMES)[number];
  const html = Buffer.from(renderVideoArtifact({ title, videoSrc: videoName, videoMime: mime, posterSrc: posterName, caption: opts.caption, sizeBytes: vidBytes.length, theme: opts.theme }), 'utf8');
  const page = fileRef(html, 'text/html; charset=utf-8');
  const files: Record<string, FileRef> = { 'index.html': page, [videoName]: vidRef };
  const blobs = new Map<string, Buffer>([
    [page.hash, html],
    [vidRef.hash, vidBytes],
  ]);
  if (posterName && posterRef && posterBytes) void ((files[posterName] = posterRef), blobs.set(posterRef.hash, posterBytes));
  return { content: { entry: 'index.html', format: 'video', files }, blobs, root, files: read, ...(watch ? { watch } : {}) };
}
export function loadMarkdownText(markdown: string, title: string, opts: { theme?: DesignTheme; actions?: readonly ArtifactAction[] } = {}): Loaded {
  const mdBody = Buffer.from(markdown, 'utf8');
  if (mdBody.length > MAX_HTML_BYTES) throw new LoadError(`The Markdown is ${bytes(mdBody.length)}; the limit is ${bytes(MAX_HTML_BYTES)}`);
  if (!markdown.trim()) throw new LoadError('The Markdown is empty');
  const html = Buffer.from(renderMarkdownArtifact(markdown, { title, theme: opts.theme, actions: opts.actions }), 'utf8');
  if (html.length > MAX_HTML_BYTES) throw new LoadError(`The rendered Markdown HTML is ${bytes(html.length)}; the limit is ${bytes(MAX_HTML_BYTES)}`);
  const page = fileRef(html, 'text/html; charset=utf-8');
  const mdRef = fileRef(mdBody, 'text/markdown; charset=utf-8');
  return {
    content: { entry: 'index.html', format: 'markdown', files: { 'index.html': page, 'document.md': mdRef } },
    blobs: new Map([
      [page.hash, html],
      [mdRef.hash, mdBody],
    ]),
    root: '',
    files: [],
  };
}
export function loadMarkdownFile(file: string, title?: string, opts: { theme?: DesignTheme; actions?: readonly ArtifactAction[] } = {}): Loaded {
  const abs = path.resolve(file);
  checkPage(abs);
  const root = path.dirname(abs);
  const mdBytes = checkedFile(abs, MAX_HTML_BYTES);
  const markdown = mdBytes.toString('utf8');
  if (!markdown.trim()) throw new LoadError(`${file} is empty`);
  const resolvedTitle = title?.trim() || extractMarkdownTitle(markdown) || path.basename(abs, path.extname(abs));
  const result = collect('markdown', root, 'index.html', { refs: markdownReferences(markdown) });
  const html = Buffer.from(renderMarkdownArtifact(markdown, { title: resolvedTitle, theme: opts.theme, actions: opts.actions }), 'utf8');
  if (html.length > MAX_HTML_BYTES) throw new LoadError(`The rendered Markdown HTML is ${bytes(html.length)}; the limit is ${bytes(MAX_HTML_BYTES)}`);
  const page = fileRef(html, 'text/html; charset=utf-8');
  const mdRef = fileRef(mdBytes, 'text/markdown; charset=utf-8');
  result.content.format = 'markdown';
  result.content.files['index.html'] = page;
  result.content.files['document.md'] = mdRef;
  result.blobs.set(page.hash, html);
  result.blobs.set(mdRef.hash, mdBytes);
  result.files.unshift(abs);
  return result;
}
export type LinkedFileKind = 'markdown' | 'video' | 'image' | 'html';
export function linkedFileKind(file: string): LinkedFileKind | undefined {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.md' || ext === '.markdown') return 'markdown';
  if (ext === '.mp4' || ext === '.m4v' || ext === '.webm' || ext === '.mov' || ext === '.ogg' || ext === '.ogv') return 'video';
  return ext === '.png' || ext === '.jpg' || ext === '.jpeg' || ext === '.webp' || ext === '.gif' || ext === '.svg' ? 'image' : ext === '.html' || ext === '.htm' ? 'html' : undefined;
}
export type LinkedFileOptions = { caption?: string; poster?: string; theme?: DesignTheme };
export function loadLinkedFile(file: string, title: string, opts: LinkedFileOptions = {}): Loaded {
  switch (linkedFileKind(file)) {
    case 'markdown':
      return loadMarkdownFile(file, title);
    case 'video':
      return loadVideoCard(file, title, opts);
    case 'image':
      return loadImageCard(file, title, { caption: opts.caption, theme: opts.theme });
    case 'html':
      return loadPage(file);
    default:
      throw new LoadError(`${path.basename(file)} isn't a file a card can follow: use .md, .markdown, .html, .htm, an image (.png, .jpg, .jpeg, .webp, .gif, .svg), a video (.mp4, .m4v, .webm, .mov, .ogg, .ogv) or a folder`);
  }
}
export function pageFromText(html: string): Loaded {
  const body = Buffer.from(html, 'utf8');
  if (body.length > MAX_HTML_BYTES) throw new LoadError(`The HTML is ${bytes(body.length)}; the limit for a card's HTML is ${bytes(MAX_HTML_BYTES)}`);
  if (!html.trim()) throw new LoadError('The HTML is empty');
  const ref = fileRef(body, 'text/html; charset=utf-8');
  return { content: { entry: 'index.html', format: 'html', files: { 'index.html': ref } }, blobs: new Map([[ref.hash, body]]), root: '', files: [] };
}
