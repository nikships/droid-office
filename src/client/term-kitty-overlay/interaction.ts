import type { KittyGraphicsStore } from '../../shared/kitty';
import { icon } from '../ui/icons';
import { encodeKittyImageBlob, type KittyDecodeCache } from './decode';
import { hitTestKittyRect, isKittyModClick, isKittyPlainPress, isNormalKittyShell, kittyPlacementBounds, shouldExpandKittyClick } from './geometry';
import type { DrawnKittyRect, KittyOverlayView, KittyTerminalOptions } from './types';

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

export interface KittyInteractionDeps {
  view: KittyOverlayView;
  opts: KittyTerminalOptions;
  graphics: KittyGraphicsStore;
  decodeCache: KittyDecodeCache;
  getScreenEl: () => HTMLElement | null;
  getPointerEl: () => HTMLElement | null;
  getCanvas: () => HTMLCanvasElement | null;
  getDrawnRects: () => readonly DrawnKittyRect[];
  isDisposed: () => boolean;
}

export function createKittyInteraction(deps: KittyInteractionDeps) {
  const { view, opts, graphics, decodeCache } = deps;
  const { extraRows, shellState } = view;

  let expandBtn: HTMLButtonElement | null = null;
  let cleanupScreenListeners: (() => void) | null = null;
  let hoveredHit: { imageId: number; placementId: number } | null = null;
  let pointerClient: { x: number; y: number } | null = null;
  let overExpandBtn = false;
  let modHeld = false;
  let expanding = false;

  const cellGeometry = () => {
    const screenEl = deps.getScreenEl();
    return screenEl && view.cellGeometry(screenEl);
  };

  const updateCursor = () => {
    const screenEl = deps.getScreenEl();
    if (!screenEl) return;
    const clickable = !!opts.onExpandImage && !!hoveredHit && !overExpandBtn && (isNormalKittyShell(shellState()) || modHeld);
    screenEl.classList.toggle('term-kitty-clickable', clickable);
    deps.getPointerEl()?.classList.toggle('term-kitty-clickable', clickable);
  };

  const hideHover = () => {
    hoveredHit = null;
    if (expandBtn) expandBtn.hidden = true;
    updateCursor();
  };

  const positionExpandButton = (imageId: number, placementId: number): boolean => {
    if (!expandBtn || !opts.onExpandImage) return false;
    const geom = cellGeometry();
    const bounds = geom ? kittyPlacementBounds(deps.getDrawnRects(), imageId, placementId) : undefined;
    if (!geom || !bounds || !graphics.get(imageId) || !decodeCache.get(imageId)?.root) {
      hideHover();
      return false;
    }
    const size = 26;
    const inset = 6;
    const left = Math.max(2, Math.min(geom.cssW - size - 2, bounds.x + bounds.width - size - inset));
    const top = Math.max(2, Math.min(geom.cssH - size - 2, bounds.y + inset));
    expandBtn.style.left = `${Math.round(left)}px`;
    expandBtn.style.top = `${Math.round(top)}px`;
    expandBtn.title = isNormalKittyShell(shellState()) ? 'Expand image (Click)' : IS_MAC ? 'Expand image (⌘+Click)' : 'Expand image (Ctrl+Click)';
    expandBtn.hidden = false;
    updateCursor();
    return true;
  };

  const hitAtClient = (clientX: number, clientY: number): DrawnKittyRect | undefined => {
    const screenEl = deps.getScreenEl();
    const canvas = deps.getCanvas();
    const drawnRects = deps.getDrawnRects();
    if (!screenEl || !canvas || !drawnRects.length) return undefined;
    const r = screenEl.getBoundingClientRect();
    // Part of the row above or below the screen shows inside the clipping box while it sits between rows.
    const pointerEl = deps.getPointerEl();
    const box = extraRows() && pointerEl ? pointerEl.getBoundingClientRect() : r;
    if (clientX < r.left || clientX >= r.right || clientY < box.top || clientY >= box.bottom) return undefined;
    // Canvas CSS sizes retain fractional cells; clientWidth/offsetHeight round them.
    // Map the painted surface back to its local pixels (including fractional scroll padding).
    const surface = canvas.getBoundingClientRect();
    if (!surface.width || !surface.height) return undefined;
    const px = ((clientX - surface.left) * parseFloat(canvas.style.width)) / surface.width;
    const py = ((clientY - surface.top) * parseFloat(canvas.style.height)) / surface.height + parseFloat(canvas.style.top);
    const hit = hitTestKittyRect(drawnRects, px, py);
    if (!hit || !graphics.get(hit.imageId) || !decodeCache.get(hit.imageId)?.root) return undefined;
    return hit;
  };

  const syncHoverAt = (clientX: number, clientY: number) => {
    if (!opts.onExpandImage) return;
    const hit = hitAtClient(clientX, clientY);
    if (!hit) {
      hideHover();
      return;
    }
    hoveredHit = { imageId: hit.imageId, placementId: hit.placementId };
    positionExpandButton(hit.imageId, hit.placementId);
  };

  const syncHoverAfterPaint = () => {
    if (!opts.onExpandImage || !deps.getDrawnRects().length) {
      hideHover();
      return;
    }
    if (overExpandBtn && hoveredHit) {
      positionExpandButton(hoveredHit.imageId, hoveredHit.placementId);
    } else if (pointerClient) {
      syncHoverAt(pointerClient.x, pointerClient.y);
    } else if (hoveredHit) {
      hideHover();
    }
  };

  const expandImage = async (imageId: number): Promise<void> => {
    if (!opts.onExpandImage || expanding || deps.isDisposed()) return;
    const rec = graphics.get(imageId);
    const root = decodeCache.get(imageId)?.root;
    if (!rec || !root) return;
    expanding = true;
    try {
      const blob = await encodeKittyImageBlob(rec, root);
      if (!blob || deps.isDisposed() || graphics.get(imageId) !== rec) return;
      opts.onExpandImage({ imageId, blob, width: root.width, height: root.height });
    } catch {
      // Ignore corrupt payloads gracefully.
    } finally {
      expanding = false;
    }
  };

  const unmount = () => {
    cleanupScreenListeners?.();
    cleanupScreenListeners = null;
    expandBtn?.remove();
    expandBtn = null;
  };

  const mount = (screenEl: HTMLElement, pointerEl: HTMLElement) => {
    unmount();
    if (!opts.onExpandImage) return;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'term-kitty-expand';
    btn.hidden = true;
    btn.setAttribute('aria-label', 'Expand image');
    btn.appendChild(icon('maximize', 13));
    btn.addEventListener('mouseenter', () => {
      overExpandBtn = true;
      updateCursor();
    });
    btn.addEventListener('mouseleave', () => {
      overExpandBtn = false;
      updateCursor();
    });
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    btn.addEventListener('mouseup', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (hoveredHit) void expandImage(hoveredHit.imageId);
    });
    screenEl.appendChild(btn);
    expandBtn = btn;

    let pendingPress: { imageId: number; x: number; y: number; mod: boolean; hadSelection: boolean } | null = null;
    let swallowNextClick = false;
    const targetEl = pointerEl ?? screenEl;
    const onScrollbar = (e: Event) => !!(e.target as Element | null)?.closest?.('.scrollbar');

    const onMouseMove = (e: MouseEvent) => {
      modHeld = e.metaKey || e.ctrlKey;
      pointerClient = { x: e.clientX, y: e.clientY };
      if (btn.contains(e.target as Node)) return;
      if (onScrollbar(e)) return hideHover();
      syncHoverAt(e.clientX, e.clientY);
    };
    const onMouseLeave = () => {
      pointerClient = null;
      overExpandBtn = false;
      hideHover();
    };
    const onMouseDown = (e: MouseEvent) => {
      if (view.capturePointer && btn.contains(e.target as Node)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (btn.contains(e.target as Node) || onScrollbar(e)) return;
      swallowNextClick = false;
      modHeld = e.metaKey || e.ctrlKey;
      const hit = hitAtClient(e.clientX, e.clientY);
      if (!hit) {
        pendingPress = null;
        return;
      }
      if (isKittyModClick(e)) {
        pendingPress = { imageId: hit.imageId, x: e.clientX, y: e.clientY, mod: true, hadSelection: false };
        e.preventDefault();
        e.stopPropagation();
        view.focus();
      } else if (isKittyPlainPress(e, shellState())) {
        pendingPress = { imageId: hit.imageId, x: e.clientX, y: e.clientY, mod: false, hadSelection: view.hasSelection() };
      } else {
        pendingPress = null;
      }
    };
    const onMouseUp = (e: MouseEvent) => {
      if (view.capturePointer && btn.contains(e.target as Node)) {
        pendingPress = null;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (!pendingPress) return;
      const press = pendingPress;
      pendingPress = null;
      const movedPx = Math.hypot(e.clientX - press.x, e.clientY - press.y);
      const sameHit = hitAtClient(e.clientX, e.clientY)?.imageId === press.imageId;
      if (press.mod) {
        e.preventDefault();
        e.stopPropagation();
        swallowNextClick = true;
      }
      if (
        sameHit &&
        shouldExpandKittyClick({
          button: e.button,
          detail: e.detail || 1,
          metaKey: press.mod || e.metaKey,
          ctrlKey: press.mod || e.ctrlKey,
          altKey: e.altKey,
          shiftKey: e.shiftKey,
          movedPx,
          hadSelection: press.hadSelection,
          hasSelection: view.hasSelection(),
          shell: shellState(),
        })
      ) {
        swallowNextClick = true;
        void expandImage(press.imageId);
      }
    };
    const onClick = (e: MouseEvent) => {
      if (view.capturePointer && btn.contains(e.target as Node)) {
        e.preventDefault();
        e.stopPropagation();
        if (hoveredHit) void expandImage(hoveredHit.imageId);
        return;
      }
      if (!swallowNextClick || btn.contains(e.target as Node)) return;
      swallowNextClick = false;
      e.preventDefault();
      e.stopPropagation();
    };
    const onModKey = (e: KeyboardEvent) => {
      const next = e.metaKey || e.ctrlKey;
      if (next === modHeld) return;
      modHeld = next;
      updateCursor();
    };
    const onWindowBlur = () => {
      if (!modHeld) return;
      modHeld = false;
      updateCursor();
    };

    targetEl.addEventListener('mousemove', onMouseMove, view.capturePointer);
    targetEl.addEventListener('mouseleave', onMouseLeave);
    targetEl.addEventListener('mousedown', onMouseDown, true);
    targetEl.addEventListener('click', onClick, true);
    window.addEventListener('mouseup', onMouseUp, true);
    window.addEventListener('keydown', onModKey, true);
    window.addEventListener('keyup', onModKey, true);
    window.addEventListener('blur', onWindowBlur);
    cleanupScreenListeners = () => {
      targetEl.removeEventListener('mousemove', onMouseMove, view.capturePointer);
      targetEl.removeEventListener('mouseleave', onMouseLeave);
      targetEl.removeEventListener('mousedown', onMouseDown, true);
      targetEl.removeEventListener('click', onClick, true);
      window.removeEventListener('mouseup', onMouseUp, true);
      window.removeEventListener('keydown', onModKey, true);
      window.removeEventListener('keyup', onModKey, true);
      window.removeEventListener('blur', onWindowBlur);
    };
  };

  // Native touch callers already classified this gesture as a tap, not a selection,
  // drag or pinch. Desktop mouse events continue through their existing policies.
  const expandAtClient = (clientX: number, clientY: number): boolean => {
    const pointerEl = deps.getPointerEl();
    if (!opts.onExpandImage || expanding || !pointerEl) return false;
    const clip = pointerEl.getBoundingClientRect();
    if (clientX < clip.left || clientX >= clip.right || clientY < clip.top || clientY >= clip.bottom) return false;
    const hit = hitAtClient(clientX, clientY);
    if (!hit) return false;
    void expandImage(hit.imageId);
    return true;
  };

  const dispose = () => {
    unmount();
    hoveredHit = null;
    pointerClient = null;
    deps.getScreenEl()?.classList.remove('term-kitty-clickable');
    deps.getPointerEl()?.classList.remove('term-kitty-clickable');
  };

  return { mount, unmount, syncHoverAfterPaint, expandAtClient, dispose };
}
