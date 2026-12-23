import { native } from './rust-engine.js';
type Cursor = { read(action: string, payload: string): Promise<string> };
export class ThreadCursor {
  private readonly cursor: Cursor;
  constructor(init: unknown = {}) {
    this.cursor = new (native<{ ThreadReader: new (init: string) => Cursor }>().ThreadReader)(JSON.stringify(init));
  }
  async read<T>(action: string, payload: unknown): Promise<T> {
    return JSON.parse(await this.cursor.read(action, JSON.stringify(payload))) as T;
  }
}
