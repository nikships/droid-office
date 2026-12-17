import { withToken } from '../token';
import type { VoiceToolCall, VoiceToolResponse } from '../../shared/voice-relay';
import { base64ToPcm, pcmToBase64 } from './audio';
const ENDPOINT = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';
type Session = { token: string; model: string; setup: Record<string, unknown>; expiresAt: number };
export type LiveEvents = {
  ready(resumed: boolean): void;
  audio(pcm: Int16Array): void;
  /** The owner's words as Gemini heard them, streamed. */
  heard(text: string): void;
  /** Gemini's spoken words, streamed. */
  said(text: string): void;
  /** Gemini finished or was cut off: close the current transcript lines. */
  turnEnded(interrupted: boolean): void;
  interrupted(): void;
  toolCall(calls: VoiceToolCall[]): void;
  toolCancelled(ids: string[]): void;
  /** The call dropped for good. */
  ended(error?: string): void;
  reconnecting(): void;
};
export class LiveCallError extends Error {
  constructor(
    message: string,
    readonly noKey = false,
  ) {
    super(message);
  }
}
async function mint(handle?: string): Promise<Session> {
  let res: Response;
  try {
    res = await fetch(withToken('/api/live/session'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(handle ? { handle } : {}), credentials: 'same-origin', cache: 'no-store' });
  } catch {
    throw new LiveCallError('Couldn’t reach the office to start the call.');
  }
  const body = (await res.json().catch(() => ({}))) as Partial<Session> & { error?: string; noKey?: boolean };
  if (!res.ok || !body.token || !body.setup) throw new LiveCallError(body.error ?? `The office couldn’t start a call (${res.status}).`, !!body.noKey);
  return body as Session;
}
/** One Gemini Live call. It reconnects by itself when Google drains the connection, keeping the conversation. */
export class LiveCall {
  private ws?: WebSocket;
  private handle?: string;
  private closed = false;
  private ready = false;
  private resumes = 0;
  constructor(private readonly on: LiveEvents) {}
  async start(): Promise<void> {
    await this.connect(false);
  }
  private async connect(resuming: boolean): Promise<void> {
    const session = await mint(resuming ? this.handle : undefined);
    if (this.closed) return;
    const ws = new WebSocket(`${ENDPOINT}?access_token=${encodeURIComponent(session.token)}`);
    this.ws = ws;
    this.ready = false;
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const fail = (why: string) => (settled ? undefined : ((settled = true), reject(new LiveCallError(why))));
      ws.onopen = () => ws.send(JSON.stringify({ setup: session.setup }));
      ws.onerror = () => fail('Couldn’t connect to Gemini.');
      ws.onclose = (e) => {
        if (!settled) return fail(e.reason ? `Gemini closed the call: ${e.reason}` : 'Gemini closed the call before it started.');
        if (this.ws === ws) this.dropped(e);
      };
      ws.onmessage = async (e) => {
        const raw = typeof e.data === 'string' ? e.data : await (e.data as Blob).text();
        let m: Record<string, any>;
        try {
          m = JSON.parse(raw);
        } catch {
          return;
        }
        if (this.ws !== ws) return;
        if (m.setupComplete) {
          void ((settled = true), (this.ready = true), resolve(), this.on.ready(resuming));
          return;
        }
        this.message(m, ws);
      };
    });
  }
  private message(m: Record<string, any>, ws: WebSocket) {
    if (m.sessionResumptionUpdate?.resumable !== false && typeof m.sessionResumptionUpdate?.newHandle === 'string') this.handle = m.sessionResumptionUpdate.newHandle;
    if (m.goAway) return void this.resume(ws);
    if (m.toolCall?.functionCalls?.length) this.on.toolCall(m.toolCall.functionCalls as VoiceToolCall[]);
    if (m.toolCallCancellation?.ids?.length) this.on.toolCancelled(m.toolCallCancellation.ids as string[]);
    const sc = m.serverContent;
    if (!sc) return;
    if (sc.interrupted) this.on.interrupted();
    for (const part of sc.modelTurn?.parts ?? []) if (part.inlineData?.data && String(part.inlineData.mimeType ?? '').startsWith('audio/')) this.on.audio(base64ToPcm(part.inlineData.data));
    if (sc.inputTranscription?.text) this.on.heard(sc.inputTranscription.text);
    if (sc.outputTranscription?.text) this.on.said(sc.outputTranscription.text);
    if (sc.turnComplete || sc.interrupted) this.on.turnEnded(!!sc.interrupted);
  }
  private dropped(e: CloseEvent) {
    if (this.closed) return;
    // 1000 after a GoAway is handled by resume(); anything else is a drop we try to recover once or twice.
    if (this.handle && this.resumes < 3) return void this.resume();
    this.end(e.code === 1008 ? 'The call timed out.' : e.reason ? `The call dropped: ${e.reason}` : 'The call dropped.');
  }
  private async resume(old?: WebSocket) {
    if (this.closed) return;
    this.resumes++;
    this.on.reconnecting();
    const prev = this.ws;
    this.ws = undefined;
    if (old ?? prev) (old ?? prev)!.onclose = null;
    try {
      (old ?? prev)?.close(1000);
    } catch {
      /* already closed */
    }
    try {
      await this.connect(true);
      this.resumes = 0;
    } catch (err) {
      this.end(err instanceof Error ? err.message : 'The call dropped.');
    }
  }
  sendAudio(pcm: Int16Array) {
    if (!this.ready || this.ws?.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ realtimeInput: { audio: { data: pcmToBase64(pcm), mimeType: 'audio/pcm;rate=16000' } } }));
  }
  sendText(text: string): boolean {
    if (!this.ready || this.ws?.readyState !== WebSocket.OPEN) return false;
    return this.ws.send(JSON.stringify({ realtimeInput: { text } })), true;
  }
  respond(responses: VoiceToolResponse[]): boolean {
    if (!this.ready || this.ws?.readyState !== WebSocket.OPEN) return false;
    return this.ws.send(JSON.stringify({ toolResponse: { functionResponses: responses } })), true;
  }
  /** Ends the call from our side. */
  close() {
    if (this.closed) return;
    this.closed = true;
    const ws = this.ws;
    this.ws = undefined;
    if (ws) {
      ws.onclose = null;
      try {
        ws.close(1000, 'Call ended');
      } catch {
        /* already closed */
      }
    }
  }
  private end(error?: string) {
    if (this.closed) return;
    this.close();
    this.on.ended(error);
  }
}
