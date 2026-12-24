import * as THREE from 'three';
import { level, timeOfBar } from '../score';

const RATE = 60;
/** Loudest each band gets in the drop, so that a full meter is a full meter. */
const PEAK = { bass: 0.6, mid: 0.92, air: 0.8 } as const;
/** How long a peak cap hangs before it falls, and how fast it speeds up, in meters per second squared where 1 is a full meter. */
const HANG = 0.1;
const DROP = 4;

/** The recording's own bass, mid and air as a texture: row 0 is the level, row 1 the falling peak. Read it with `heard`. */
export function soundtrack(fromBar: number, untilBar: number) {
  const start = timeOfBar(fromBar);
  const count = Math.ceil((timeOfBar(untilBar) - start) * RATE);
  const data = new Float32Array(count * 2 * 4);
  (['bass', 'mid', 'air'] as const).forEach((band, c) => {
    const heard = Float32Array.from({ length: count }, (_, i) => Math.min(1, level(band, start + i / RATE) / PEAK[band]) ** 0.85);
    let shown = 0;
    let peak = 0;
    let since = 0;
    for (let i = 0; i < count; i++) {
      shown = heard[i] > shown ? shown + (heard[i] - shown) * 0.62 : Math.max(heard[i], shown - 2.6 / RATE);
      const fallen = peak - 0.5 * DROP * Math.max(0, (i - since) / RATE - HANG) ** 2;
      if (shown >= fallen) void ((peak = shown), (since = i));
      data[i * 4 + c] = shown;
      data[(count + i) * 4 + c] = Math.max(shown, fallen);
    }
  });
  const texture = new THREE.DataTexture(data, count, 2, THREE.RGBAFormat, THREE.FloatType);
  texture.needsUpdate = true;
  return {
    uniforms: { tSound: { value: texture }, uHeard: { value: 0 } },
    start,
    /** The level a shader reads, for whatever has to be stood on: bass 0, mid 1 or air 2, at a moment of the song. */
    level(time: number, band: 0 | 1 | 2) {
      const x = THREE.MathUtils.clamp((time - start) * RATE, 0, count - 1.001);
      const i = Math.floor(x);
      return THREE.MathUtils.lerp(data[i * 4 + band], data[(i + 1) * 4 + band], x - i);
    },
    dispose: () => texture.dispose(),
  };
}
export type Soundtrack = ReturnType<typeof soundtrack>;

/** `heard(late, row)` is bass, mid and air as they were `late` seconds ago. */
export const HEARD = /* glsl */ `
uniform highp sampler2D tSound; uniform float uHeard;
vec3 heard(float late, int row) {
  float x = clamp((uHeard - late) * ${RATE}.0, 0.0, float(textureSize(tSound, 0).x) - 1.001);
  int i = int(x);
  return mix(texelFetch(tSound, ivec2(i, row), 0).rgb, texelFetch(tSound, ivec2(i + 1, row), 0).rgb, x - float(i));
}`;
