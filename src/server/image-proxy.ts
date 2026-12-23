import { Engine } from './rust-engine.js';
type Failure = { status: number; error: string };
type ImageResult = { type: string; body: Buffer } | Failure;
type Plan = { url: string; host: string; headers: Record<string, string>; timeout: number; limit: number };
type ResponseInfo = Failure | { type: string };
export class ImageProxy {
  private readonly state = new Engine('images');
  private readonly inflight = new Map<string, Promise<ImageResult>>();
  get(raw: string): Promise<ImageResult> {
    const { meta, bytes } = this.state.callBytes<Plan | ResponseInfo>('lookup', { url: raw, now: Date.now() });
    if ('error' in meta) return Promise.resolve(meta);
    if ('type' in meta) return Promise.resolve({ ...meta, body: bytes });
    const pending = this.inflight.get(meta.url);
    if (pending) return pending;
    const request = this.fetch(meta).finally(() => this.inflight.delete(meta.url));
    this.inflight.set(meta.url, request);
    return request;
  }
  private async fetch({ url, host, headers, timeout, limit }: Plan): Promise<ImageResult> {
    let res: Response;
    try {
      res = await fetch(url, { redirect: 'follow', credentials: 'omit', signal: AbortSignal.timeout(timeout), headers });
    } catch (err) {
      const e = err as Error & { cause?: { code?: string } };
      return e.name === 'TimeoutError' ? { status: 504, error: `${host} took too long to answer` } : { status: 502, error: `Couldn't reach ${host}${e.cause?.code ? ` (${e.cause.code})` : ''}` };
    }
    const info = this.state.call<ResponseInfo>('headers', { host, status: res.status, statusText: res.statusText, type: res.headers.get('content-type'), length: Number(res.headers.get('content-length')) });
    if ('error' in info) {
      void res.body?.cancel().catch(() => {});
      return info;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    try {
      const reader = res.body!.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > limit) {
          await reader.cancel().catch(() => {});
          return this.state.callBytes<Failure>('finish', { tooLarge: true }).meta;
        }
        chunks.push(Buffer.from(value));
      }
    } catch {
      return { status: 502, error: `${host} stopped sending the image halfway` };
    }
    const body = Buffer.concat(chunks, size);
    const { meta } = this.state.callBytes<ResponseInfo>('finish', { url, type: info.type, now: Date.now() }, body);
    return 'error' in meta ? meta : { ...meta, body };
  }
}
