import type { Page } from 'playwright-core';
import { BRIDGE_CHANNEL, parseFrameMsg } from '../../shared/whiteboard-bridge.js';
import { Engine } from '../rust-engine.js';
import { CANONICAL_WIDTH, STICKY_COLORS, type Card, type Point } from '../../shared/whiteboard.js';
import type { DrawnMark } from '../whiteboard.js';
import { CANVAS_MARGIN, FRAME_HEIGHT, MAX_CANVAS_WIDTH, PIN_SIZE, TIMEOUT, within, type CanvasPlan, type Capture, type Draw, type HarnessWindow } from './types.js';
export type Located = { id: string; point: Point | null; detached: boolean; element: boolean };
export function drawn(m: Draw, plan?: { x: number; y: number }): DrawnMark {
  const x = m.x + (plan?.x ?? 0);
  const y = m.y + (plan?.y ?? 0);
  return m.kind === 'thread' ? { id: m.id, kind: m.kind, x: x + m.w / 2, y: y + m.h / 2, detached: m.detached } : { id: m.id, kind: m.kind, x, y, w: m.w, h: m.h, detached: m.detached };
}
export async function locate(page: Page, card: Card, nonce: string): Promise<Omit<Located, 'element'>[] | undefined> {
  const anchors = [...card.threads, ...card.stickies, ...card.pictures].map((m) => ({ id: m.id, anchor: m.anchor }));
  if (!anchors.length) return [];
  const raw = await within(
    page.evaluate((a) => (globalThis as unknown as HarnessWindow).__wb.locate(a), anchors),
    4000,
  );
  if (raw === TIMEOUT || raw === null) return undefined;
  const msg = parseFrameMsg({ type: 'positions', req: 1, positions: raw, channel: BRIDGE_CHANNEL, nonce }, nonce);
  if (msg?.type !== 'positions') return undefined;
  return msg.positions;
}
const service = new Engine('whiteboard');
function layout<T>(card: Card, canvas: boolean, positions?: Omit<Located, 'element'>[]): T {
  const thread = card.threads.map(({ id, anchor, resolved, detached }) => ({ id, anchor, resolved, detached }));
  return service.call('render.layout', {
    canvas,
    positions,
    thread,
    picture: card.pictures,
    sticky: card.stickies,
    pin: PIN_SIZE,
    margin: CANVAS_MARGIN,
    width: CANONICAL_WIDTH,
    height: FRAME_HEIGHT,
    maxWidth: MAX_CANVAS_WIDTH,
    colors: STICKY_COLORS,
  });
}
export function drawsFor(card: Card, positions?: Omit<Located, 'element'>[]): { marks: Draw[]; verdicts: Capture['verdicts'] } {
  return layout(card, false, positions);
}
export function canvasPlan(card: Card): CanvasPlan {
  return layout(card, true);
}
