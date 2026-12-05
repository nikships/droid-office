import type { DecodedPlaceholder } from '../../shared/kitty';

export interface KittyRowAnchor {
  readonly line: number;
  readonly isDisposed: boolean;
  dispose(): void;
}

export interface KittyShellState {
  mouseTrackingMode: string;
  bufferType: string;
}

export interface KittyOverlayView {
  /** Intercept image-button gestures before the native mouse reporter. */
  capturePointer?: boolean;
  moveWithoutAnchor?: boolean;
  readonly cols: number;
  readonly rows: number;
  cursorColumn(): number;
  anchorRow(): KittyRowAnchor | undefined;
  viewportTop(): number;
  placeholders(line: number): { mutated: boolean; map?: Map<number, DecodedPlaceholder> };
  cellGeometry(screen: HTMLElement): { cssW: number; cssH: number; cellW: number; cellH: number } | null;
  extraRows(): number;
  refresh(): void;
  shellState(): KittyShellState;
  focus(): void;
  hasSelection(): boolean;
  hasPlaceholder(): boolean;
}

export interface DecodedEntry {
  sig: string;
  root: ImageBitmap | null;
  frames: ImageBitmap[];
  frameIdx: number;
  timer?: ReturnType<typeof setTimeout>;
}

export interface DirectPlacement {
  imageId: number;
  placementId: number;
  marker: KittyRowAnchor;
  col: number;
  cols: number;
  rows: number;
  z: number;
}

export interface CoalescedRect {
  imageId: number;
  placementId: number;
  x: number;
  y: number;
  cols: number;
  rows: number;
  srcCol: number;
  srcRow: number;
  z: number;
}

export interface DrawnKittyRect {
  imageId: number;
  placementId: number;
  dx: number;
  dy: number;
  dw: number;
  dh: number;
  z: number;
}

export interface KittyClickInput {
  button: number;
  detail: number;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  movedPx: number;
  hadSelection: boolean;
  hasSelection: boolean;
  shell: KittyShellState;
}

export interface ExpandedKittyImage {
  imageId: number;
  blob: Blob;
  width: number;
  height: number;
}

export interface KittyTerminalOptions {
  onExpandImage?: (img: ExpandedKittyImage) => void;
}
