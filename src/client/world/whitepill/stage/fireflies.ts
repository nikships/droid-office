import * as THREE from 'three';
import { seeded } from './kit';

export type Drawing = { color: THREE.ColorRepresentation; draw(c: CanvasRenderingContext2D): void; size?: number };
export type Fireflies = {
  points: THREE.Points;
  /** Blend from one drawing to another. -1 is the loose swarm over the wheat. */
  update(time: number, from: number, to: number, progress: number, glow: number): void;
};

const GRID = 192;

/** Where a drawing has ink, in -1..1 with y up, evenly and in a repeatable order. */
function sample(drawing: Drawing, count: number, random: () => number) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = GRID;
  const c = canvas.getContext('2d', { willReadFrequently: true })!;
  c.translate(GRID / 2, GRID / 2);
  c.scale(GRID / 2, -GRID / 2);
  c.fillStyle = c.strokeStyle = '#fff';
  c.lineWidth = 0.04;
  c.lineCap = c.lineJoin = 'round';
  drawing.draw(c);
  const { data } = c.getImageData(0, 0, GRID, GRID);
  const ink: number[] = [];
  for (let i = 0; i < GRID * GRID; i++) if (data[i * 4 + 3] > 110) ink.push(i);
  return Array.from({ length: count }, () => {
    const i = ink[Math.floor(random() * ink.length)];
    return [(((i % GRID) + random()) / GRID) * 2 - 1, 1 - ((Math.floor(i / GRID) + random()) / GRID) * 2] as const;
  });
}

/**
 * Fireflies that draw. Every drawing is a row of a float texture, so flying between any two of
 * them is one texture read each and a seek lands exactly where playback would.
 */
export function fireflies(count: number, drawings: readonly Drawing[], scale: number, pixels: () => number): Fireflies {
  const random = seeded(214);
  const data = new Float32Array(count * drawings.length * 4);
  drawings.forEach((drawing, row) => {
    const spots = sample(drawing, count, random);
    for (let i = 0; i < count; i++) data.set([spots[i][0] * scale * (drawing.size ?? 1), spots[i][1] * scale * (drawing.size ?? 1), (random() - 0.5) * 0.24, 1], (row * count + i) * 4);
  });
  const map = new THREE.DataTexture(data, count, drawings.length, THREE.RGBAFormat, THREE.FloatType);
  map.needsUpdate = true;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute(
    'aSeed',
    new THREE.BufferAttribute(
      new Float32Array(count * 4).map(() => random()),
      4,
    ),
  );
  const uniforms = {
    uMap: { value: map },
    uTime: { value: 0 },
    uFrom: { value: 0 },
    uTo: { value: 0 },
    uK: { value: 0 },
    uGlow: { value: 1 },
    uPixels: { value: 1 },
    uColors: { value: [new THREE.Color('#ffd98a'), new THREE.Color('#ffd98a')] },
  };
  const points = new THREE.Points(
    geometry,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute vec4 aSeed; varying vec3 vColor; varying float vOn;
        uniform sampler2D uMap; uniform float uTime, uFrom, uTo, uK, uGlow, uPixels; uniform vec3 uColors[2];
        vec3 swarm() {
          float t = uTime * (0.16 + 0.2 * aSeed.w);
          vec3 base = (aSeed.xyz - 0.5) * vec3(34.0, 0.0, 26.0);
          base.y = 0.7 + pow(aSeed.y, 3.0) * 6.0;
          return base + vec3(sin(t * 3.1 + aSeed.x * 50.0), 0.45 * sin(t * 4.3 + aSeed.y * 50.0), cos(t * 2.7 + aSeed.z * 50.0)) * 0.9 - vec3(0.0, uMid(), 0.0);
        }
        vec3 at(float row) { return row < 0.0 ? swarm() : texelFetch(uMap, ivec2(gl_VertexID, int(row)), 0).xyz; }
        void main() {
          // Each one leaves at its own moment and flies an arc, so the drawing pours into the next.
          float k = smoothstep(0.0, 1.0, clamp(uK * 1.7 - aSeed.x * 0.7, 0.0, 1.0));
          vec3 p = mix(at(uFrom), at(uTo), k);
          float flight = sin(k * 3.14159);
          p += flight * vec3(sin(aSeed.y * 40.0 + uTime * 2.0), cos(aSeed.z * 40.0 + uTime * 1.6), sin(aSeed.w * 40.0)) * (0.5 + aSeed.w);
          p += 0.02 * sin(uTime * 5.0 + aSeed.xyz * 60.0);
          vColor = mix(uColors[0], uColors[1], k);
          float blink = 0.55 + 0.45 * sin(uTime * (2.0 + 3.0 * aSeed.y) + aSeed.z * 60.0);
          float loose = mix(uFrom < 0.0 ? 1.0 : 0.0, uTo < 0.0 ? 1.0 : 0.0, k);
          // Most of the swarm is dark at any moment; a drawing needs all of them lit.
          vOn = uGlow * mix(0.75 + 0.25 * blink, blink * step(aSeed.w, 0.3), loose);
          vec4 view = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * view;
          gl_PointSize = clamp(uPixels * length(modelMatrix[0].xyz) * (0.055 + 0.05 * aSeed.w * aSeed.w) / -view.z, 1.5, 60.0);
        }`.replace('uMid()', scale.toFixed(2)),
      fragmentShader: /* glsl */ `
        varying vec3 vColor; varying float vOn;
        void main() {
          float r = length(gl_PointCoord - 0.5) * 2.0;
          float core = smoothstep(0.45, 0.1, r), halo = pow(max(0.0, 1.0 - r), 2.2);
          gl_FragColor = vec4((vColor * (core * 1.7 + halo * 0.6) + core * 0.35) * vOn, 1.0);
        }`,
    }),
  );
  points.frustumCulled = false;
  // In front of the clouds, which are see-through too and sort by their distant centre.
  points.renderOrder = 20;
  const loose = new THREE.Color('#ffce7a');
  const hues = drawings.map((d) => new THREE.Color(d.color));
  return {
    points,
    update(time, from, to, progress, glow) {
      uniforms.uTime.value = time;
      uniforms.uFrom.value = from;
      uniforms.uTo.value = to;
      uniforms.uK.value = progress;
      uniforms.uGlow.value = glow;
      uniforms.uPixels.value = pixels();
      uniforms.uColors.value[0].copy(hues[from] ?? loose);
      uniforms.uColors.value[1].copy(hues[to] ?? loose);
    },
  };
}
