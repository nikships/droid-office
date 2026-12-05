import { KITTY_CELL_PX_H, KITTY_CELL_PX_W, type KittyImageRecord, type KittyPlaceRequest } from '../../shared/kitty';
import type { CoalescedRect, DirectPlacement, DrawnKittyRect, KittyClickInput, KittyOverlayView, KittyShellState } from './types';

export const MAX_DIRECT_PLACEMENTS = 128;

/** Plain click expands only in a normal shell (normal screen buffer with no mouse reporting). */
export function isNormalKittyShell(state: KittyShellState): boolean {
  return state.bufferType === 'normal' && state.mouseTrackingMode === 'none';
}

export function isKittyModClick(e: Pick<KittyClickInput, 'button' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>): boolean {
  return e.button === 0 && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey;
}

export function isKittyPlainPress(e: Pick<KittyClickInput, 'button' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>, shell: KittyShellState): boolean {
  return e.button === 0 && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && isNormalKittyShell(shell);
}

export function shouldExpandKittyClick(input: KittyClickInput): boolean {
  if (isKittyModClick(input)) return input.movedPx < 6;
  if (!isKittyPlainPress(input, input.shell)) return false;
  return input.detail === 1 && input.movedPx < 5 && !input.hadSelection && !input.hasSelection;
}

/**
 * Hit-tests `(px, py)` in CSS pixels relative to the graphics layer.
 * Picks the topmost rect: highest `z`, breaking ties by later draw order.
 */
export function hitTestKittyRect(rects: readonly DrawnKittyRect[], px: number, py: number): DrawnKittyRect | undefined {
  let hit: DrawnKittyRect | undefined;
  for (const r of rects) {
    if (px >= r.dx && px < r.dx + r.dw && py >= r.dy && py < r.dy + r.dh) {
      if (!hit || r.z >= hit.z) hit = r;
    }
  }
  return hit;
}

/** Union bounding box (in CSS pixels) of all visible rects belonging to `(imageId, placementId)`. */
export function kittyPlacementBounds(rects: readonly DrawnKittyRect[], imageId: number, placementId: number): { x: number; y: number; width: number; height: number } | undefined {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rects) {
    if (r.imageId !== imageId || r.placementId !== placementId) continue;
    if (r.dx < minX) minX = r.dx;
    if (r.dy < minY) minY = r.dy;
    if (r.dx + r.dw > maxX) maxX = r.dx + r.dw;
    if (r.dy + r.dh > maxY) maxY = r.dy + r.dh;
  }
  if (!Number.isFinite(minX)) return undefined;
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function placeDirectKitty(view: KittyOverlayView, directPlacements: DirectPlacement[], clearPlacements: (match?: (p: DirectPlacement) => boolean) => void, img: KittyImageRecord, req: KittyPlaceRequest): string | undefined {
  if (req.unicode) return undefined;
  const cols = Math.max(1, req.cols ?? (img.width > 0 ? Math.ceil(img.width / KITTY_CELL_PX_W) : 10));
  const rows = Math.max(1, req.rows ?? (img.height > 0 ? Math.ceil(img.height / KITTY_CELL_PX_H) : 5));
  // Per Kitty spec, explicit non-zero `p=` replaces an existing placement with the same `(i, p)`.
  if (req.placementId > 0) {
    clearPlacements((p) => p.imageId === req.imageId && p.placementId === req.placementId);
  }
  const startCol = view.cursorColumn();
  const marker = view.anchorRow();
  if (!marker && !view.moveWithoutAnchor) return undefined;
  if (marker)
    directPlacements.push({
      imageId: req.imageId,
      placementId: req.placementId,
      marker,
      col: startCol,
      cols,
      rows,
      z: req.z,
    });
  while (directPlacements.length > MAX_DIRECT_PLACEMENTS) {
    directPlacements.shift()?.marker.dispose();
  }
  if (!req.noCursorMove) {
    const down = rows > 1 ? '\n'.repeat(rows - 1) : '';
    const targetCol = Math.min(view.cols, startCol + cols + 1);
    return `${down}\x1b[${targetCol}G`;
  }
  return undefined;
}

export function collectViewportRects(view: KittyOverlayView, directPlacements: DirectPlacement[], extra: number): { rects: CoalescedRect[]; mutated: boolean } {
  const top = view.viewportTop();
  const rects: CoalescedRect[] = [];
  const active = new Map<string, CoalescedRect>();
  let mutated = false;

  for (let y = -extra; y < view.rows + extra; y++) {
    const line = top + y;
    const { mutated: lineMut, map } = line >= 0 ? view.placeholders(line) : { mutated: false, map: undefined };
    if (lineMut) mutated = true;
    const nextActive = new Map<string, CoalescedRect>();
    if (map) {
      let rowSpan: CoalescedRect | null = null;
      const rowSpans: CoalescedRect[] = [];
      for (let x = 0; x < view.cols; x++) {
        const ph = map.get(x);
        if (ph) {
          if (rowSpan && rowSpan.imageId === ph.imageId && rowSpan.placementId === ph.placementId && rowSpan.srcRow === ph.row && rowSpan.x + rowSpan.cols === x && rowSpan.srcCol + rowSpan.cols === ph.col) {
            rowSpan.cols++;
          } else {
            rowSpan = {
              imageId: ph.imageId,
              placementId: ph.placementId,
              x,
              y,
              cols: 1,
              rows: 1,
              srcCol: ph.col,
              srcRow: ph.row,
              z: 0,
            };
            rowSpans.push(rowSpan);
          }
        } else {
          rowSpan = null;
        }
      }
      for (const s of rowSpans) {
        const key = `${s.imageId}:${s.placementId}:${s.x}:${s.cols}:${s.srcCol}`;
        const above = active.get(key);
        if (above && above.y + above.rows === y && above.srcRow + above.rows === s.srcRow) {
          above.rows++;
          nextActive.set(key, above);
        } else {
          rects.push(s);
          nextActive.set(key, s);
        }
      }
    }
    active.clear();
    for (const [k, v] of nextActive) active.set(k, v);
  }

  // Add visible direct (`U !== 1`) placements.
  if (directPlacements.length && view.shellState().bufferType === 'normal') {
    for (let i = directPlacements.length - 1; i >= 0; i--) {
      const p = directPlacements[i];
      if (p.marker.isDisposed || p.marker.line < 0) {
        p.marker.dispose();
        directPlacements.splice(i, 1);
        continue;
      }
      const yRel = p.marker.line - top;
      if (yRel + p.rows <= -extra || yRel >= view.rows + extra) continue;
      const visY0 = Math.max(-extra, yRel);
      const visY1 = Math.min(view.rows + extra, yRel + p.rows);
      rects.push({
        imageId: p.imageId,
        placementId: p.placementId,
        x: p.col,
        y: visY0,
        cols: p.cols,
        rows: visY1 - visY0,
        srcCol: 0,
        srcRow: visY0 - yRel,
        z: p.z,
      });
    }
  }

  return { rects, mutated };
}
