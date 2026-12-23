import { voiceJob } from './voice-job.js';
import { marked } from 'marked';
import type { VoiceProfile } from '../shared/voice-settings.js';
import type { NarrationMessage } from './voice-transcript.js';
import { Engine } from './rust-engine.js';

const engine = new Engine('voice');
const sentenceSegmenter = new Intl.Segmenter('en', { granularity: 'sentence' });

export function caption(speech: string): string {
  return engine.call('rewrite.caption', speech);
}

// Reuse the dashboard's Markdown lexer and ICU sentence segmentation.
// Rust decides which tokens are safe to speak without a rewrite provider.
export function speechFallback(markdown: string): string[] {
  const lines = engine.call<string[]>('rewrite.fallback', marked.lexer(markdown));
  return lines.flatMap((line) => [...sentenceSegmenter.segment(line)].map(({ segment }) => segment.trim())).filter((s) => /[\p{L}\p{N}]/u.test(s));
}

export type VoiceRewrite = (message: NarrationMessage, profile: VoiceProfile, model: string, signal: AbortSignal) => Promise<string[]>;
export type VoiceRewriteEndpoint = { url?: string; key?: string; model?: string; effort?: 'minimal' };
type Request = { url: string; headers: Record<string, string>; body: string };

export function voiceRewriter(endpoint: (model: string) => VoiceRewriteEndpoint, fetcher?: typeof fetch): VoiceRewrite {
  return async ({ text, request }, profile, model, cancelled) => {
    try {
      const input = { endpoint: endpoint(model), text, request, profile, model };
      if (!fetcher) return (await voiceJob<string[] | null>('rewrite', input, cancelled)) ?? speechFallback(text);
      const plan = engine.call<Request | null>('rewrite.request', input);
      if (!plan) return speechFallback(text);
      const response = await fetcher(plan.url, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.any([cancelled, AbortSignal.timeout(12_000)]),
        headers: plan.headers,
        body: plan.body,
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error('Rewrite provider refused the request');
      }
      const reply = (await response.json()) as { choices?: { message?: { content?: unknown } }[] };
      return engine.call<string[]>('rewrite.sentences', reply.choices?.[0]?.message?.content);
    } catch {
      cancelled.throwIfAborted();
      return speechFallback(text);
    }
  };
}
