import { KittyGraphicsStore } from '../shared/kitty';
import { createKittyDecodeCache, decodeScreenBitmap } from './term-kitty-overlay/decode';
import { collectViewportRects, hitTestKittyRect, isKittyModClick, isKittyPlainPress, isNormalKittyShell, kittyPlacementBounds, placeDirectKitty, shouldExpandKittyClick } from './term-kitty-overlay/geometry';
import { createKittyInteraction } from './term-kitty-overlay/interaction';
import { paintKittyLayers } from './term-kitty-overlay/render';
import type { DirectPlacement, DrawnKittyRect, ExpandedKittyImage, KittyClickInput, KittyOverlayView, KittyRowAnchor, KittyShellState, KittyTerminalOptions } from './term-kitty-overlay/types';

export type { DrawnKittyRect, ExpandedKittyImage, KittyClickInput, KittyOverlayView, KittyRowAnchor, KittyShellState, KittyTerminalOptions };
export { decodeScreenBitmap, hitTestKittyRect, isKittyModClick, isKittyPlainPress, isNormalKittyShell, kittyPlacementBounds, shouldExpandKittyClick };

export function createKittyOverlay(view: KittyOverlayView, opts: KittyTerminalOptions) {
  const graphics = new KittyGraphicsStore();
  const directPlacements: DirectPlacement[] = [];

  let canvas: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;
  let underlay: HTMLCanvasElement | undefined;
  let screenEl: HTMLElement | null = null;
  /** The screen's clipping box: past the screen's edges it is what the pointer is over in a part-shown row. */
  let pointerEl: HTMLElement | null = null;
  let drawnRects: DrawnKittyRect[] = [];
  let rafId = 0;
  let disposed = false;

  const paintNow = () => {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
    paintOverlay();
  };

  const schedulePaint = () => {
    if (disposed || !canvas || rafId) return;
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      paintOverlay();
    });
  };

  const decodeCache = createKittyDecodeCache({
    graphics,
    isDisposed: () => disposed,
    onFrame: schedulePaint,
  });

  const interaction = createKittyInteraction({
    view,
    opts,
    graphics,
    decodeCache,
    getScreenEl: () => screenEl,
    getPointerEl: () => pointerEl,
    getCanvas: () => canvas,
    getDrawnRects: () => drawnRects,
    isDisposed: () => disposed,
  });

  const clearPlacements = (match?: (p: DirectPlacement) => boolean) => {
    for (let i = directPlacements.length - 1; i >= 0; i--) {
      if (!match || match(directPlacements[i])) {
        directPlacements[i].marker.dispose();
        directPlacements.splice(i, 1);
      }
    }
  };

  const paintOverlay = () => {
    if (disposed || !canvas || !ctx || !screenEl) return;
    if (!view.hasPlaceholder() && graphics.size === 0 && directPlacements.length === 0 && drawnRects.length === 0) {
      if (canvas.width !== 0 || canvas.height !== 0) {
        canvas.width = 0;
        canvas.height = 0;
      }
      if (underlay?.width) underlay.width = underlay.height = 0;
      return;
    }
    const geom = view.cellGeometry(screenEl);
    if (!geom) return;
    const extra = view.extraRows();
    const { rects, mutated } = collectViewportRects(view, directPlacements, extra);
    if (mutated) view.refresh();
    decodeCache.prune();
    const visibleRects = graphics.size > 0 ? rects : [];
    drawnRects = paintKittyLayers({
      canvas,
      ctx,
      underlay,
      geom,
      extra,
      visibleRects,
      graphics,
      decodeCache,
    });
    interaction.syncHoverAfterPaint();
  };

  const handleApcBody = (body: string): string | undefined => {
    const { effect } = graphics.processApc(body);
    let cursorMove: string | undefined;
    if (effect.type === 'image') {
      decodeCache.decodeRecord(effect.image);
      if (effect.display) cursorMove = placeDirectKitty(view, directPlacements, clearPlacements, effect.image, effect.display);
      schedulePaint();
    } else if (effect.type === 'place') {
      decodeCache.decodeRecord(effect.image);
      cursorMove = placeDirectKitty(view, directPlacements, clearPlacements, effect.image, effect.display);
      schedulePaint();
    } else if (effect.type === 'animate') {
      decodeCache.decodeRecord(effect.image);
      schedulePaint();
    } else if (effect.type === 'delete') {
      if (effect.selector.toLowerCase() === 'a') {
        clearPlacements();
        if (effect.free) decodeCache.clear();
      } else if (effect.imageId !== undefined) {
        clearPlacements((p) => p.imageId === effect.imageId && (!effect.placementId || p.placementId === effect.placementId));
      }
      decodeCache.prune();
      schedulePaint();
    }
    return cursorMove;
  };

  const mount = (screen: HTMLElement, pointer: HTMLElement, backgroundLayer?: HTMLCanvasElement) => {
    interaction.unmount();

    screenEl = screen;
    pointerEl = pointer;
    underlay = backgroundLayer;

    canvas?.remove();
    const c = document.createElement('canvas');
    c.className = 'term-kitty-layer';
    c.setAttribute('aria-hidden', 'true');
    screenEl.appendChild(c);
    canvas = c;
    ctx = c.getContext('2d');

    interaction.mount(screenEl, pointerEl);
    schedulePaint();
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;

    interaction.dispose();
    clearPlacements();
    decodeCache.clear();
    drawnRects = [];
    canvas?.remove();
    canvas = null;
    ctx = null;
    screenEl = null;
    pointerEl = null;
  };

  return {
    graphics,
    mount,
    handleApcBody,
    dispose,
    paintNow,
    schedulePaint,
    clearPlacements,
    clearDecoded: decodeCache.clear,
    restorePlacement: (placement: Omit<DirectPlacement, 'marker'>, marker: KittyRowAnchor) => {
      directPlacements.push({ ...placement, marker });
    },
    expandAtClient: interaction.expandAtClient,
    needsPaint: () => view.hasPlaceholder() || graphics.size > 0 || directPlacements.length > 0 || drawnRects.length > 0,
  };
}
