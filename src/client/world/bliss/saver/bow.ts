import * as THREE from 'three';

/** Where the bow hangs, and the beats on which it is begun, pulled tight and undone. */
export const BOW = { center: new THREE.Vector3(0, 92, -720), size: 1.28, gather: 25.4, tight: 28, open: 30 } as const;

/** How far the loops have sprung open: pulled tight on the kick, then ringing. */
export function sprung(beat: number): number {
  const x = Math.max(0, beat - BOW.tight);
  return THREE.MathUtils.smoothstep(beat, BOW.tight - 0.35, BOW.tight) + 0.2 * Math.exp(-2 * x) * Math.sin(7 * x) * Math.min(1, x * 8);
}
/** How far the finished bow has been drawn aside. */
export const drawn = (beat: number) => THREE.MathUtils.clamp((beat - BOW.open) / 2.1, 0, 1) ** 1.8;
/** The upper edge of a loop, for anybody who wants to stand on it. `p` is 0 at the knot and 0.5 at the far end. */
export function perch(side: 1 | -1, p: number, beat: number, out: THREE.Vector3): THREE.Vector3 {
  const around = 2 * Math.PI * p;
  const reach = Math.sin(Math.PI * p) ** 0.72;
  const puff = sprung(beat);
  const wide = 31 * THREE.MathUtils.lerp(0.2, 1, reach ** 1.35);
  const across = new THREE.Vector3(-side * 0.18, 0.84, 0.5 * Math.cos(around * 0.5)).normalize();
  out.set(side * 158 * reach * THREE.MathUtils.lerp(0.55, 1, puff), (44 * Math.sin(around) * (0.35 + 0.65 * reach) + 24 * reach) * THREE.MathUtils.lerp(1.5, 1, puff), 6 - 30 * Math.sin(around)).addScaledVector(across, wide);
  out.set(-out.x, out.y, -out.z).multiplyScalar(BOW.size).add(BOW.center);
  out.x -= side * drawn(beat) * 330;
  return out;
}
