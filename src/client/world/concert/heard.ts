import * as THREE from 'three';
import type { Sound } from './act';
import type { Body } from './body';

const { clamp } = THREE.MathUtils;
/** Sizes a second a body has to go before it hears the air, and where the air is all it hears. A run is 7.5. */
const BREEZE = 8;
const STORM = 36;
/** A stair or a kerb is a step, and not a landing. */
const TOUCH = 2;
/** From here on it is a fall, and there is weight under it. */
const FALL = 14;

/** What the owner's own body sounds like this frame: their shoes, their clothes, the ground coming up. */
export function heard({ cues }: Pick<Body, 'cues'>): { kind: Sound; strength: number }[] {
  const out: { kind: Sound; strength: number }[] = [];
  for (const { kind, strength } of cues) {
    if (kind === 'land') {
      out.push(strength < TOUCH ? { kind: 'step', strength: 0.5 } : { kind, strength: clamp(0.25 + (strength - TOUCH) / 22, 0, 1.2) });
      if (strength > FALL) out.push({ kind: 'heavy', strength: clamp(0.35 + (strength - FALL) / 20, 0, 1) });
    } else if (kind === 'launch') out.push({ kind, strength: clamp(0.3 + strength / 28, 0, 1.2) });
    else if (kind === 'bounce') out.push({ kind, strength: clamp(0.3 + strength / 20, 0, 1.2) });
    else out.push({ kind, strength });
  }
  return out;
}

/** Where they hear something from: -1 left to 1 right, and how many of their sizes away. */
export function whence({ pos, size, yaw }: Pick<Body, 'pos' | 'size' | 'yaw'>, at: THREE.Vector3): { pan: number; far: number } {
  const away = at.distanceTo(pos) / size;
  if (away < 1) return { pan: 0, far: 0 };
  const across = ((at.x - pos.x) * Math.cos(yaw) - (at.z - pos.z) * Math.sin(yaw)) / (away * size);
  return { pan: 0.8 * across, far: away - 1 };
}

/** How hard the air goes past, 0 to 1, and which ear is into it, -1 left to 1 right. */
export function air({ velocity, size, yaw }: Pick<Body, 'velocity' | 'size' | 'yaw'>): { rush: number; from: number } {
  const speed = velocity.length();
  if (speed < 1e-6) return { rush: 0, from: 0 };
  const across = (velocity.x * Math.cos(yaw) - velocity.z * Math.sin(yaw)) / speed;
  return { rush: clamp((speed / size - BREEZE) / (STORM - BREEZE), 0, 1) ** 0.8, from: across };
}
