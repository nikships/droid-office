import { Engine } from '../rust-engine.js';
import path from 'node:path';
import type { Card, LinkRender } from '../../shared/whiteboard.js';
import { stripFrontmatter } from '../../shared/whiteboard/markdown-parser.js';
export type ExportPlan = { files: { rel: string; hash: string }[]; target: string; dir: boolean; entry?: string; render?: LinkRender; notes: string[] };
const checkout = new Engine('store');
export function exportPlan(card: Card, readText: (hash: string) => string | undefined): ExportPlan | string {
  const plan = checkout.call<ExportPlan | string>('files.export', { kind: card.kind, id: card.id, content: card.content, link: card.link });
  if (typeof plan !== 'string' && card.content?.format === 'markdown') {
    const files = card.content.files;
    plan.notes = markdownHints(readText(files['index.html']?.hash ?? '') ?? '', readText(files['document.md'].hash) ?? '');
  }
  return plan;
}
function markdownHints(page: string, markdown: string): string[] {
  const notes: string[] = [];
  const card = /<div class="md-actions" data-wb-id="actions-card">([\s\S]*?)<\/div>\s*<\/div>/.exec(page)?.[1];
  if (card) {
    const actions = [...card.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].flatMap((m) => {
      const attr = (name: string) => decode(new RegExp(`\\b${name}="([^"]*)"`).exec(m[1])?.[1] ?? '');
      const action = attr('data-wb-action');
      if (!action) return [];
      const ping = attr('data-wb-ping');
      const label = decode(m[2].replace(/<[^>]*>/g, ''))
        .replace(/\s*→$/, '')
        .trim();
      return [{ action, label, ...(ping ? { ping } : {}) }];
    });
    if (actions.length) notes.push(`Not exported: the card's buttons, which only its generated page held. Add this to document.md to restore them:\n\`\`\`wb-actions\n${JSON.stringify(actions, null, 2)}\n\`\`\``);
  }
  if (/<html\b[^>]*\bdata-theme="light"/.test(page) && stripFrontmatter(markdown).meta.theme !== 'light')
    notes.push('Not exported: the light theme, which only its generated page held. Add this frontmatter to the top of document.md to restore it:\n---\ntheme: light\n---');
  return notes;
}
function decode(s: string): string {
  return s.replace(/&(amp|quot|#39|lt|gt);/g, (_all, e: string) => ({ amp: '&', quot: '"', '#39': "'", lt: '<', gt: '>' })[e] ?? '');
}
export function exportName(taken: (name: string) => boolean, cardId: string): string {
  const base = checkout.call<string>('files.exportName', cardId);
  if (!taken(base)) return base;
  for (let n = 2; ; n++) if (!taken(`${base}-${n}`)) return `${base}-${n}`;
}
export function isInside(file: string, folder: string): boolean {
  const rel = path.relative(path.resolve(folder), path.resolve(file));
  return !rel || (!rel.startsWith('..') && !path.isAbsolute(rel));
}
