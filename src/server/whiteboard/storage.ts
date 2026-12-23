import { emptyBoard, type Board, type Op, type OpError } from '../../shared/whiteboard.js';
import { Engine, execute, executeBytes } from '../rust-engine.js';
export type ApplyOutcome = { kind: 'ack'; rev: number; duplicate?: true } | { kind: 'rejected'; reason: 'invalid'; error: OpError } | { kind: 'rejected'; reason: 'expired' };
export type CrashPoint = 'blobs' | 'temp' | 'rename';
export type ApplySource = 'window' | 'agent' | 'office';
export class Storage {
  private readonly state = new Engine('store');
  load(dir: string, now: number, opts: { epochMax?: number; epochTtlMs?: number }): Board {
    const { board, warnings } = this.state.call<{ board: Board | null; warnings: string[] }>('load', { dir, now, epochMax: opts.epochMax, epochTtlMs: opts.epochTtlMs });
    for (const warning of warnings) console.error(warning);
    return board ?? emptyBoard();
  }
  epoch(now: number): string {
    return this.state.call('epoch', now);
  }
  cap(id: string): string {
    return this.state.call('cap', id);
  }
  verify(epoch: string, seq: number): { issued: number } | ApplyOutcome {
    return this.state.call('verify', { epoch, seq });
  }
  read(hash: string): Buffer | undefined {
    const { meta, bytes } = this.state.callBytes<boolean>('read', hash);
    return meta ? bytes : undefined;
  }
  lease(hashes: string[], until?: number) {
    return { id: this.state.call<number>('lease', { hashes, until }), hashes };
  }
  release(id: number) {
    this.state.call('release', id);
  }
  checkout(folder: string, name: string, files: readonly { rel: string; hash: string }[]): string {
    return this.state.call('checkout', { folder, name, files });
  }
  publish() {
    this.state.call('publish');
  }
  discard() {
    this.state.call('discard');
  }
  collect(now: number) {
    this.state.call('collect', now);
  }
  check(ops: Op[], blobs: Map<string, Buffer>): OpError | undefined {
    const pending = Object.fromEntries([...blobs].map(([hash, bytes]) => [hash, bytes.length]));
    return this.state.call<OpError | null>('check', { ops, pending }) ?? undefined;
  }
  write(blobs: Map<string, Buffer>) {
    for (const [hash, bytes] of blobs) this.state.callBytes('write', hash, bytes);
    if (blobs.size) this.state.call('sync');
  }
  commit(board: Board, now: number, applied: { epoch: string; seq: number; issued: number; rev: number } | undefined, blobs: Map<string, Buffer>, crash?: (point: CrashPoint) => void) {
    this.write(blobs);
    crash?.('blobs');
    this.state.call('stage', { board, now, applied });
    crash?.('temp');
    this.state.call('commit');
    crash?.('rename');
  }
}
export async function statBlob(dir: string, hash: string): Promise<number | undefined> {
  return (await execute<number | null>('store', null, 'size', { dir, hash })) ?? undefined;
}
export async function readBlobRange(dir: string, hash: string, start: number, length: number): Promise<Buffer | undefined> {
  const { meta, bytes } = await executeBytes<boolean>('store', 'range', { dir, hash, start, length });
  return meta ? bytes : undefined;
}
