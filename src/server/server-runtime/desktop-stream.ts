// Authenticated office events over the app's private Unix socket. The Rust
// listener owns WebSocket negotiation, masking, fragmentation and ping replies.
import { EventEmitter } from 'node:events';
import type { Duplex } from 'node:stream';
import type { RawData, WebSocket, WebSocketServer } from 'ws';
import type { IncomingMessage } from 'node:http';
import { isGateway, requestFacts } from '../lan.js';

const TEXT = 1,
  BINARY = 2,
  CLOSE = 8,
  PING = 9,
  PONG = 10;
type Events = {
  message: [data: RawData, binary: boolean];
  pong: [data: Buffer];
  close: [code: number, reason: Buffer];
  error: [err: Error];
};
export type SessionSocket = {
  readonly readyState: WebSocket['readyState'];
  readonly bufferedAmount: number;
  send(text: string, options?: { compress?: boolean }): void;
  ping(): void;
  close(code?: number, reason?: string): void;
  terminate(): void;
  on(event: 'message', callback: (data: RawData, binary: boolean) => void): unknown;
  on(event: 'pong', callback: () => void): unknown;
  on(event: 'close', callback: (code: number, reason: Buffer) => void): unknown;
  on(event: 'error', callback: () => void): unknown;
};
export class DesktopStream extends EventEmitter<Events> implements SessionSocket {
  readyState: WebSocket['readyState'] = 1;
  private readonly header = Buffer.alloc(4);
  private frame?: Buffer;
  private offset = 0;
  private code = 1006;
  private reason: Buffer = Buffer.alloc(0);

  constructor(
    private readonly socket: Duplex,
    private readonly limit: number,
  ) {
    super();
    socket.on('data', (chunk: Buffer) => this.receive(chunk));
    socket.on('end', () => socket.end());
    socket.on('close', () => {
      this.readyState = 3;
      this.emit('close', this.code, this.reason);
    });
    socket.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: office-messages-v1\r\n\r\n');
  }
  get bufferedAmount() {
    return this.socket.writableLength;
  }
  private write(tag: number, data: Buffer = Buffer.alloc(0)) {
    if (this.readyState !== 1) return;
    const header = Buffer.allocUnsafe(5);
    header.writeUInt32BE(1 + data.length);
    header[4] = tag;
    this.socket.cork();
    this.socket.write(header);
    if (data.length) this.socket.write(data);
    this.socket.uncork();
  }
  send(text: string) {
    this.write(TEXT, Buffer.from(text));
  }
  ping() {
    this.write(PING);
  }
  close(code?: number, reason = '') {
    if (this.readyState !== 1) return;
    const body = Buffer.alloc(code === undefined ? 0 : 2 + Buffer.byteLength(reason));
    if (code !== undefined) {
      body.writeUInt16BE(code);
      body.write(reason, 2);
    }
    this.code = code ?? 1005;
    this.reason = body.subarray(2);
    this.write(CLOSE, body);
    this.readyState = 2;
    this.socket.end();
  }
  terminate() {
    this.readyState = 2;
    this.socket.destroy();
  }
  private receive(chunk: Buffer) {
    while (chunk.length && this.readyState === 1) {
      const target = this.frame ?? this.header;
      const copied = chunk.copy(target, this.offset);
      this.offset += copied;
      chunk = chunk.subarray(copied);
      if (this.offset < target.length) return;
      this.offset = 0;
      if (!this.frame) {
        const length = this.header.readUInt32BE();
        if (length < 1 || length > this.limit + 1) return this.terminate();
        this.frame = Buffer.allocUnsafe(length);
        continue;
      }
      this.frame = undefined;
      const tag = target[0],
        data = target.subarray(1);
      if (tag === TEXT || tag === BINARY) this.emit('message', data, tag === BINARY);
      else if (tag === PONG) this.emit('pong', data);
      else if (tag === CLOSE && (data.length === 0 || data.length >= 2)) {
        this.code = data.length ? data.readUInt16BE() : 1005;
        this.reason = data.subarray(2);
        this.readyState = 2;
        this.socket.end();
      } else return this.terminate();
    }
  }
}

// Authenticated sessions use the framing negotiated on their actual listener.
// Socket provenance is never inferred from client-supplied upgrade headers.
export function acceptSession(req: IncomingMessage, socket: Duplex, head: Buffer, server: WebSocketServer, accept: (stream: SessionSocket) => void, voice = false) {
  if (!isGateway(req) && !requestFacts(req).desktop) return server.handleUpgrade(req, socket, head, accept);
  if (head.length) return void socket.destroy();
  accept(new DesktopStream(socket, voice ? 256 * 1024 : 2 * 1024 * 1024));
}
