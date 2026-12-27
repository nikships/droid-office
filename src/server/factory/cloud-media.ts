import { createHash } from 'node:crypto';
import { existsSync, rmSync, statSync } from 'node:fs';
import { mkdir, rename, rmdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

export function removeMedia(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    // left on disk: sending the worker home still has to finish
  }
}

/** How long a reply's failed read waits before that reply asks again. An image request asks again at once. */
const RETRY_MS = 30_000;
/** A read of one file, for replies up to `since`. */
type Read = { since: number; done: Promise<unknown>; ended?: { at: number; ok: boolean } };

/** The office's copies of the pictures and videos cloud workers' replies embed, which outlast their computers' sleep. */
export class CloudMediaStore {
  private reads = new Map<string, Read>();

  /** The copy of `filePath` in `dir`, read anew when there's none or a reply newer than it embeds the path. `kept` is false once the copies were removed. */
  async keep(dir: string, filePath: string, read: () => Promise<Buffer | undefined>, kept: () => boolean, since = 0): Promise<string | undefined> {
    const file = path.join(dir, createHash('sha256').update(filePath).digest('hex'));
    const last = this.reads.get(file);
    if (this.wanted(file, last, since)) {
      // Behind the one under way, which may have started before this reply wrote the file.
      const next: Read = { since: Math.max(since, last?.since ?? 0), done: Promise.resolve() };
      next.done = (last?.done ?? next.done).then(async () => (next.ended = { ok: await this.write(file, read, kept), at: Date.now() }));
      this.reads.set(file, next);
    }
    await this.reads.get(file)?.done;
    return existsSync(file) ? file : undefined;
  }

  private wanted(file: string, last: Read | undefined, since: number): boolean {
    if (!last) return !existsSync(file) || statSync(file).mtimeMs < since;
    if (since > last.since) return true;
    // A failed read is tried again, even when an earlier reply's copy is still there to show.
    return last.ended?.ok === false && (!since || Date.now() - last.ended.at >= RETRY_MS);
  }

  private async write(file: string, read: () => Promise<Buffer | undefined>, kept: () => boolean): Promise<boolean> {
    try {
      const body = await read();
      if (!body) return false;
      await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
      // Sent home or closed while this was under way. Only the empty folder mkdir put back goes: a closing office keeps its copies.
      if (!kept()) {
        await rmdir(path.dirname(file)).catch(() => {});
        return false;
      }
      await writeFile(`${file}.tmp`, body, { mode: 0o600 });
      await rename(`${file}.tmp`, file);
      return true;
    } catch {
      // unreadable there or no room here: the Thread says the preview is unavailable
      return false;
    }
  }
}
