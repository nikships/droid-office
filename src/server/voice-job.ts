import { native } from './rust-engine.js';
type Bindings = { VoiceJob: new (action: string, payload: string, receive: (value: string) => void) => { cancel(): void } };
export async function voiceJob<T>(action: 'rewrite' | 'synth', payload: unknown, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const cancel = () => job.cancel();
    const job = new (native<Bindings>().VoiceJob)(action, JSON.stringify(payload), (raw) => {
      signal.removeEventListener('abort', cancel);
      if (signal.aborted) return reject(signal.reason);
      const reply = JSON.parse(raw) as { error: string } | { result: T };
      if ('error' in reply) reject(new Error(reply.error));
      else resolve(reply.result);
    });
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
  });
}
