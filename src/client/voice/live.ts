import { withToken } from '../token';
import { LiveCall as SharedLiveCall, LiveCallError, type LiveEvents as SharedLiveEvents, type LiveTransport } from '../../shared/live-call';
import { base64ToPcm, pcmToBase64 } from './audio';
const ENDPOINT = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';
type Session = { token: string; model: string; setup: Record<string, unknown>; expiresAt: number };
export { LiveCallError };
export type LiveEvents = Omit<SharedLiveEvents, 'audio'> & { audio(pcm: Int16Array): void };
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
/** The browser reaches Gemini with a one-use token the office mints, locked to the front desk setup. */
const browser: LiveTransport = {
  async connect(handle) {
    const session = await mint(handle);
    return { url: `${ENDPOINT}?access_token=${encodeURIComponent(session.token)}`, setup: session.setup };
  },
  open(target, on) {
    const ws = new WebSocket(target.url);
    ws.onopen = () => on.opened();
    ws.onerror = () => on.failed();
    ws.onclose = (e) => on.closed(e.code, e.reason);
    ws.onmessage = async (e) => on.text(typeof e.data === 'string' ? e.data : await (e.data as Blob).text());
    return {
      get open() {
        return ws.readyState === WebSocket.OPEN;
      },
      send: (data) => ws.send(data),
      close: (code, reason) => {
        ws.onopen = ws.onerror = ws.onclose = ws.onmessage = null;
        ws.close(code, reason);
      },
    };
  },
};
/** One Gemini Live call from the browser, on the shared transport logic in `src/shared/live-call.ts`. */
export class LiveCall extends SharedLiveCall {
  constructor(on: LiveEvents) {
    super({ ...on, audio: (data) => on.audio(base64ToPcm(data)) }, browser);
  }
  sendAudio(pcm: Int16Array) {
    this.sendAudioData(pcmToBase64(pcm));
  }
}
