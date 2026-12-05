import { KITTY_CELL_PX_H, KITTY_CELL_PX_W, type KittyGraphicsStore } from '../../shared/kitty';
import type { KittyDecodeCache } from './decode';
import type { CoalescedRect, DrawnKittyRect } from './types';

export interface PaintKittyLayersParams {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  underlay: HTMLCanvasElement | undefined;
  geom: { cssW: number; cssH: number; cellW: number; cellH: number };
  extra: number;
  visibleRects: readonly CoalescedRect[];
  graphics: KittyGraphicsStore;
  decodeCache: KittyDecodeCache;
}

export function paintKittyLayers(params: PaintKittyLayersParams): DrawnKittyRect[] {
  const { canvas, ctx, underlay, geom, extra, visibleRects, graphics, decodeCache } = params;
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  // The canvas reaches a row past each edge; drawing stays in screen coordinates.
  const pad = extra * geom.cellH;
  const cssH = geom.cssH + 2 * pad;
  const devW = Math.max(1, Math.round(geom.cssW * dpr));
  const devH = Math.max(1, Math.round(cssH * dpr));
  if (canvas.width !== devW || canvas.height !== devH) {
    canvas.width = devW;
    canvas.height = devH;
    canvas.style.width = `${geom.cssW}px`;
    canvas.style.height = `${cssH}px`;
  }
  canvas.style.top = `${-pad}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, pad * dpr);
  ctx.clearRect(0, -pad, geom.cssW, cssH);
  // A DOM terminal can sandwich its text between two layers. Canvas terminals
  // keep the original single canvas and draw order.
  let behind: CanvasRenderingContext2D | null = null;
  if (underlay && (underlay.width || visibleRects.some((r) => r.z < 0))) {
    if (underlay.width !== devW || underlay.height !== devH) {
      underlay.width = devW;
      underlay.height = devH;
      underlay.style.width = `${geom.cssW}px`;
      underlay.style.height = `${cssH}px`;
    }
    behind = underlay.getContext('2d');
    behind?.setTransform(dpr, 0, 0, dpr, 0, pad * dpr);
    behind?.clearRect(0, -pad, geom.cssW, cssH);
  }
  const drawnRects: DrawnKittyRect[] = [];
  if (!visibleRects.length) return drawnRects;

  // Max observed dimensions for virtual placements that omitted `c`/`r` on `a=T`.
  const observed = new Map<number, { cols: number; rows: number }>();
  for (const r of visibleRects) {
    const mc = r.srcCol + r.cols;
    const mr = r.srcRow + r.rows;
    const prev = observed.get(r.imageId);
    if (!prev) observed.set(r.imageId, { cols: mc, rows: mr });
    else {
      if (mc > prev.cols) prev.cols = mc;
      if (mr > prev.rows) prev.rows = mr;
    }
  }

  const ordered = visibleRects.some((r) => r.z !== 0) ? [...visibleRects].sort((a, b) => a.z - b.z) : visibleRects;
  for (const r of ordered) {
    const rec = graphics.get(r.imageId);
    if (!rec) continue;
    const entry = decodeCache.get(r.imageId);
    if (!entry) {
      decodeCache.decodeRecord(rec);
      continue;
    }
    const bmp = entry.frameIdx === 0 || !entry.frames.length ? entry.root : (entry.frames[entry.frameIdx - 1] ?? entry.root);
    if (!bmp || !entry.root) continue;

    const obs = observed.get(r.imageId);
    const totalCols = Math.max(obs?.cols ?? r.cols, rec.cols ?? Math.ceil(bmp.width / KITTY_CELL_PX_W));
    const totalRows = Math.max(obs?.rows ?? r.rows, rec.rows ?? Math.ceil(bmp.height / KITTY_CELL_PX_H));

    const sx = (r.srcCol / totalCols) * bmp.width;
    const sy = (r.srcRow / totalRows) * bmp.height;
    const sw = (r.cols / totalCols) * bmp.width;
    const sh = (r.rows / totalRows) * bmp.height;
    const dx = r.x * geom.cellW;
    const dy = r.y * geom.cellH;
    const dw = r.cols * geom.cellW;
    const dh = r.rows * geom.cellH;
    if (sw > 0 && sh > 0 && dw > 0 && dh > 0) {
      (r.z < 0 && behind ? behind : ctx).drawImage(bmp, sx, sy, sw, sh, dx, dy, dw, dh);
      drawnRects.push({ imageId: r.imageId, placementId: r.placementId, dx, dy, dw, dh, z: r.z });
    }
  }
  return drawnRects;
}
