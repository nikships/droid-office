// Authenticated office events over the app's private Unix socket. The Rust
// listener owns WebSocket negotiation, masking, fragmentation and ping replies.
import { EventEmitter } from 'node:events';
import type { Duplex } from 'node:stream';
import type { RawData, WebSocket, WebSocketServer } from 'ws';
import type { IncomingMessage } from 'node:http';
import { isGateway, requestFacts } from '../lan.js';

import { native } from '../rust-engine.js';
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
type Channel = {
  readonly closing: boolean;
  readonly code: number;
  readonly reason: Buffer;
  handshake(): Buffer;
  receive(chunk: Buffer): Buffer[];
  send(text: string): Buffer | null;
  ping(): Buffer;
  close(code: number | undefined, reason: string): Buffer | null;
};
type Bindings = { EventChannel: new (limit: number) => Channel };
export class DesktopStream extends EventEmitter<Events> implements SessionSocket {
  readyState: WebSocket['readyState'] = 1;
  private readonly channel: Channel;
  constructor(
    private readonly socket: Duplex,
    limit: number,
  ) {
    super();
    const channel = (this.channel = new (native<Bindings>().EventChannel)(limit));
    socket.on('data', (chunk: Buffer) => {
      if (this.readyState !== 1) return;
      for (const frame of channel.receive(chunk)) {
        if (this.readyState !== 1) break;
        if (frame[0] === 10) this.emit('pong', frame.subarray(1));
        else this.emit('message', frame.subarray(1), frame[0] === 2);
      }
      if (channel.closing && this.readyState === 1) {
        if (channel.code === 1006) return this.terminate();
        this.readyState = 2;
        socket.end();
      }
    });
    socket.on('end', () => socket.end());
    socket.on('close', () => {
      this.readyState = 3;
      this.emit('close', channel.code, channel.reason);
    });
    socket.write(channel.handshake());
  }
  get bufferedAmount() {
    return this.socket.writableLength;
  }
  send(text: string) {
    if (this.readyState !== 1) return;
    const frame = this.channel.send(text);
    if (frame) this.socket.write(frame);
    else this.terminate();
  }
  ping() {
    if (this.readyState === 1) this.socket.write(this.channel.ping());
  }
  close(code?: number, reason = '') {
    if (this.readyState !== 1) return;
    const frame = this.channel.close(code, reason);
    if (!frame) return this.terminate();
    this.readyState = 2;
    this.socket.end(frame);
  }
  terminate() {
    this.readyState = 2;
    this.socket.destroy();
  }
}

// Authenticated sessions use the framing negotiated on their actual listener.
// Socket provenance is never inferred from client-supplied upgrade headers.
export function acceptSession(req: IncomingMessage, socket: Duplex, head: Buffer, server: WebSocketServer, accept: (stream: SessionSocket) => void, voice = false) {
  if (!isGateway(req) && !requestFacts(req).desktop) return server.handleUpgrade(req, socket, head, accept);
  if (head.length) return void socket.destroy();
  accept(new DesktopStream(socket, voice ? 256 * 1024 : 2 * 1024 * 1024));
}
