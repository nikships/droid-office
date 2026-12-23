import { Engine } from './rust-engine.js';
export type TermDims = { cols: number; rows: number };
export class PhoneSizes {
  private readonly service = new Engine('dispatch');
  resized(workerId: string, before: TermDims, after: TermDims) {
    this.service.call('resize', { workerId, before, after });
  }
  restores(current: (workerId: string) => TermDims | undefined): { workerId: string; size: TermDims }[] {
    const workers = this.service.call<string[]>('sized');
    return this.service.call('restores', Object.fromEntries(workers.map((id) => [id, current(id)])));
  }
}
