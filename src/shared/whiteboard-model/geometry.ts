import { type Anchor, type Box, type Card, type CardKind, type CardView, type ElementAnchor, MAX_COORD, MAX_MARK_SIZE, MIN_MARK_SIZE, type Point, type Selection } from './model.js';
import { fail, isObject, text } from './validation.js';

function coord(v: unknown, what: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > MAX_COORD) fail(`${what} must be a number within ±${MAX_COORD}`);
  return v;
}

function size(v: unknown, what: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < MIN_MARK_SIZE || v > MAX_MARK_SIZE) fail(`${what} must be between ${MIN_MARK_SIZE} and ${MAX_MARK_SIZE}`);
  return v;
}

function point(v: unknown, what: string): Point {
  if (!isObject(v)) fail(`${what} must be a point { x, y }`);
  return { x: coord(v.x, `${what}.x`), y: coord(v.y, `${what}.y`) };
}

export function anchorOf(v: unknown, kind: CardKind): Anchor {
  if (!isObject(v)) fail('anchor must be an object');
  if (v.kind === 'point') return { kind: 'point', point: point(v.point, 'anchor.point') };
  if (v.kind !== 'element') fail('anchor.kind must be "point" or "element"');
  if (kind === 'canvas') fail('A canvas card anchors marks to points only');
  const a: ElementAnchor = { kind: 'element', offset: v.offset === undefined ? { x: 0, y: 0 } : point(v.offset, 'anchor.offset'), point: point(v.point, 'anchor.point') };
  if (v.wbId !== undefined) a.wbId = text(v.wbId, 'anchor.wbId', 200);
  if (v.selector !== undefined) a.selector = text(v.selector, 'anchor.selector', 2000);
  if (v.quote !== undefined) a.quote = text(v.quote, 'anchor.quote', 500);
  if (!a.wbId && !a.selector) fail('An element anchor needs a wbId or a selector');
  return a;
}

export function boxOf(v: unknown, base: Box): Box {
  if (!isObject(v)) fail('box must be an object { x, y, w, h }');
  if (v.x === undefined && v.y === undefined && v.w === undefined && v.h === undefined) fail('box must set at least one of x, y, w and h');
  return {
    x: v.x === undefined ? base.x : coord(v.x, 'box.x'),
    y: v.y === undefined ? base.y : coord(v.y, 'box.y'),
    w: v.w === undefined ? base.w : size(v.w, 'box.w'),
    h: v.h === undefined ? base.h : size(v.h, 'box.h'),
  };
}

export function viewOf(v: unknown): CardView {
  if (!isObject(v)) fail('view must be a region { x, y, w, h } or null');
  const side = (n: unknown, what: string) => {
    if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0 || n > MAX_COORD) fail(`${what} must be a positive number`);
    return n;
  };
  return { x: coord(v.x, 'view.x'), y: coord(v.y, 'view.y'), w: side(v.w, 'view.w'), h: side(v.h, 'view.h') };
}

export function selectionOf(sel: unknown, cards: readonly Card[]): Selection {
  if (isObject(sel) && sel.kind === 'grid') return { kind: 'grid' };
  if (isObject(sel) && sel.kind === 'card') {
    if (!cards.some((c) => c.id === sel.id)) fail(`There is no card "${String(sel.id)}" to show`);
    return { kind: 'card', id: sel.id };
  }
  fail('selection must be { kind: "grid" } or { kind: "card", id }');
}
