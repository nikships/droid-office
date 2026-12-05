export type KittyImageFormat = 24 | 32 | 100;

export interface KittyAnimationFrame {
  format: KittyImageFormat;
  compression?: 'z';
  width: number;
  height: number;
  delayMs: number;
  data: string;
}

export interface KittyImageRecord {
  id: number;
  number?: number;
  format: KittyImageFormat;
  compression?: 'z';
  width: number;
  height: number;
  cols?: number;
  rows?: number;
  unicode?: boolean;
  /** Base64 payload of the root frame. */
  data: string;
  rootDelayMs?: number;
  frames: KittyAnimationFrame[];
  /** Animation state from `a=a,s=...` (`1` = stopped, `2` = loading, `3` = looping). */
  animState?: number;
}

export interface KittyControlParams {
  a?: string;
  f?: number;
  t?: string;
  o?: string;
  i?: number;
  I?: number;
  p?: number;
  q?: number;
  m?: number;
  s?: number;
  v?: number;
  c?: number;
  r?: number;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  X?: number;
  Y?: number;
  C?: number;
  z?: number;
  U?: number;
  d?: string;
  /** Preserves whether `U=1` was set on a query so the reply echoes `,U=1` for capability probes. */
  rawKeys?: ReadonlySet<string>;
}

export type KittyCommandEffect =
  | { type: 'none' }
  | { type: 'query' }
  | { type: 'image'; image: KittyImageRecord; display?: KittyPlaceRequest }
  | { type: 'place'; image: KittyImageRecord; display: KittyPlaceRequest }
  | { type: 'animate'; image: KittyImageRecord }
  | { type: 'delete'; selector: string; imageId?: number; placementId?: number; z?: number; free: boolean };

export interface KittyPlaceRequest {
  imageId: number;
  placementId: number;
  unicode: boolean;
  cols?: number;
  rows?: number;
  srcX?: number;
  srcY?: number;
  srcW?: number;
  srcH?: number;
  offsetX?: number;
  offsetY?: number;
  noCursorMove: boolean;
  z: number;
}

export interface KittyProcessResult {
  reply?: string;
  effect: KittyCommandEffect;
}

export interface KittyStoreCheckpoint {
  images: readonly KittyImageRecord[];
  nextAutoId: number;
  pending?: {
    params: Omit<KittyControlParams, 'rawKeys'>;
    keys: string[];
    data: string;
  };
}

export interface KittyCheckpointPlacement {
  imageId: number;
  placementId: number;
  /** Zero is the oldest retained row of the normal screen. */
  row: number;
  col: number;
  cols: number;
  rows: number;
  z: number;
  srcX?: number;
  srcY?: number;
  srcW?: number;
  srcH?: number;
  offsetX?: number;
  offsetY?: number;
}

/** Office renders graphics itself, and these resources are outside the Ghostty checkpoint. */
export interface KittyGraphicsCheckpoint {
  store?: KittyStoreCheckpoint;
  placements: KittyCheckpointPlacement[];
  normalHistory?: number;
  region?: boolean;
  horizontalMargins?: boolean;
}
