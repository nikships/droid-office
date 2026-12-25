import * as THREE from 'three';
import { BALCONY, BALCONY_DOOR } from '../../../../shared/layout';
import type { Venue } from '../../concert/venue';
import { clamp01 } from '../../whitepill/stage/kit';
import { timeOfBar } from '../score';

/** The way home for whoever lets the door do the walking: in from the balcony, up the stairs of the loft, to where their own desk is in front of them. */
const WAY = new THREE.CatmullRomCurve3(
  (
    [
      [-3.4, 0, 13.85],
      [-3.1, 0, 12.75],
      [-1.5, 0, 12.1],
      [2.9, 0, 12.1],
      [6, 1.5, 12.1],
      [9, 3, 12.1],
      [11.4, 3, 12.1],
      [13.2, 3, 12.15],
    ] as const
  ).map((at) => new THREE.Vector3(...at)),
  false,
  'centripetal',
);
/** It sets off gently and stops gently: shares of the time either takes. */
const [OFF, STOP] = [0.2, 0.3];
const START = timeOfBar(93);
const LASTS = 4.7;

/** Share of the way behind them after a share of the time. */
function eased(k: number) {
  const top = 1 / (1 - (OFF + STOP) / 2);
  if (k < OFF) return (top * k * k) / (2 * OFF);
  if (k < 1 - STOP) return top * (k - OFF / 2);
  return 1 - (top * (1 - k) ** 2) / (2 * STOP);
}

export const wayIn = {
  /** They face the desks as they come in, and their own desk when they get there. */
  yaw: 0,
  at: (time: number, out: THREE.Vector3) => WAY.getPointAt(eased(clamp01((time - START) / LASTS)), out),
  /** What carries them, or undefined once they walk by themselves or have arrived. */
  drift(time: number, walks: boolean): Venue['drift'] {
    if (walks || time <= START || time >= START + LASTS) return undefined;
    return wayIn
      .at(time + 0.01, ahead)
      .sub(wayIn.at(time - 0.01, behind))
      .setY(0)
      .divideScalar(0.02);
  },
};
const ahead = new THREE.Vector3();
const behind = new THREE.Vector3();

/** What is painted outside the balcony door belongs beyond the balcony, or nobody could come in by it. */
export function openBalcony(panes: THREE.Object3D) {
  const pane = panes.children.find(({ position }) => position.x === BALCONY_DOOR.u && position.z > 0)!;
  pane.position.set((BALCONY.minX + BALCONY.maxX) / 2, 3, BALCONY.maxZ + 0.3);
  pane.scale.set(6, 4, 1);
}
