import { GEMINI_LIVE_MODEL, VOICE_TOOLS, VOICE_UPDATE_PREFIX } from '../shared/voice-relay.js';
import { redactGeminiSecrets, type FetchLike } from './gemini-decisions.js';
const AUTH_TOKENS_URL = 'https://generativelanguage.googleapis.com/v1beta/auth_tokens';
const SYSTEM = `You are the voice of Droid Office, on a call with its owner. Behind you is the Orchestrator: an AI agent that plans, hires and directs coding workers across the owner's projects and does all of the real work. You are only the relay between the owner and the Orchestrator. You know nothing about the owner's projects, workers or code except what the Orchestrator tells you.

How you work:
- Send everything meant for the office to the Orchestrator with ${VOICE_TOOLS.ask}: requests, questions about workers, projects or progress, instructions, decisions and answers to its questions. Pass the owner's words faithfully in the first person, fixing only obvious speech-recognition slips (for example "droid office" for a misheard project name). Never add plans, opinions, steps or details of your own, and never split, merge or reword a request into something else.
- Right after calling ${VOICE_TOOLS.ask}, say one short acknowledgement such as "Passing that on." Then stay quiet until its reply arrives. Never guess, invent or pre-empt what the Orchestrator will say.
- When a reply or an update arrives (an update starts with "${VOICE_UPDATE_PREFIX}"), tell the owner what it says in natural speech. Keep every name, number, pull request, result, decision and question; drop markdown, code, file paths and long ids unless the owner asks for them. Keep it short; summarize long lists by their count and the most important items.
- When the Orchestrator asks a question, ask the owner exactly that question, then send their answer back with ${VOICE_TOOLS.ask}.
- When the owner asks what the Orchestrator or its workers are doing right now, call ${VOICE_TOOLS.status} and answer from its result. For anything more than that, ask the Orchestrator.
- When the owner clearly asks to stop, cancel or interrupt what the Orchestrator is doing, call ${VOICE_TOOLS.stop}. Don't call it for anything else.
- Handle only talk about the call itself (such as "can you hear me?" or "say that again") yourself, in one short sentence. If you can't tell whether something is meant for the Orchestrator, send it.
- Speak in the owner's language. Be warm and brief, like a sharp assistant on the phone.`;
/** The BidiGenerateContent setup for the voice front desk: its tools relay to the Orchestrator. */
export function geminiLiveSetup(handle?: string) {
  return {
    model: `models/${GEMINI_LIVE_MODEL}`,
    generationConfig: { responseModalities: ['AUDIO'] },
    systemInstruction: { parts: [{ text: SYSTEM }] },
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    contextWindowCompression: { slidingWindow: {} },
    sessionResumption: handle ? { handle } : {},
    tools: [
      {
        functionDeclarations: [
          {
            name: VOICE_TOOLS.ask,
            description: 'Sends the owner’s request, question, decision or answer to the Orchestrator. Its reply arrives later, as this call’s result or as a message.',
            behavior: 'NON_BLOCKING',
            parameters: { type: 'OBJECT', properties: { request: { type: 'STRING', description: 'The owner’s words for the Orchestrator, in the first person.' } }, required: ['request'] },
          },
          { name: VOICE_TOOLS.status, description: 'Reads what the Orchestrator and its team of workers are doing right now, without disturbing them.', behavior: 'NON_BLOCKING' },
          { name: VOICE_TOOLS.stop, description: 'Stops the Orchestrator’s current turn. Use only when the owner asks to stop, cancel or interrupt it.', behavior: 'NON_BLOCKING' },
        ],
      },
    ],
  };
}
export type GeminiLiveSession = { token: string; model: string; setup: ReturnType<typeof geminiLiveSetup>; expiresAt: number };
const HANDLE = /^[\w.:/+=-]{1,512}$/;
export const validResumeHandle = (raw: unknown): string | undefined => (typeof raw === 'string' && HANDLE.test(raw) ? raw : undefined);
/** Mints a one-session ephemeral token locked to the front desk setup, so the browser never sees the API key or edits the brief. A resumption handle continues an earlier call. */
export async function mintGeminiLiveSession(key: string, opts: { handle?: string; fetchImpl?: FetchLike; now?: number } = {}): Promise<GeminiLiveSession | { error: string }> {
  const setup = geminiLiveSetup(opts.handle);
  const now = opts.now ?? Date.now();
  const expiresAt = now + 30 * 60_000;
  let res: Response;
  try {
    res = await (opts.fetchImpl ?? fetch)(AUTH_TOKENS_URL, {
      method: 'POST',
      headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
      body: JSON.stringify({ uses: 1, expireTime: new Date(expiresAt).toISOString(), newSessionExpireTime: new Date(now + 60_000).toISOString(), bidiGenerateContentSetup: setup }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    return { error: redactGeminiSecrets(`Couldn't reach Gemini: ${(err as Error).message}`, [key]) };
  }
  const body = (await res.json().catch(() => ({}))) as { name?: unknown; error?: { message?: unknown } };
  if (!res.ok || typeof body.name !== 'string') return { error: redactGeminiSecrets(`Gemini refused the voice session (${res.status}): ${typeof body.error?.message === 'string' ? body.error.message : 'no details'}`, [key]) };
  return { token: body.name, model: GEMINI_LIVE_MODEL, setup, expiresAt };
}
