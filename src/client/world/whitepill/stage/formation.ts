import * as THREE from 'three';
import { PALETTE } from '../act';
import { bend, ground } from '../colony/survey';
import { seeded } from './kit';

/** Metres the crop formation covers: round the hull and along it. Its middle is the origin. */
export const FIELD = { width: 190, depth: 120 };
const PX = { width: 2048, height: Math.round((2048 * FIELD.depth) / FIELD.width) };
const M = PX.width / FIELD.width;

type Part = { color: string; draw(c: CanvasRenderingContext2D): void };
const pillPath = (c: CanvasRenderingContext2D, x: number, y: number, length: number, radius: number, angle: number, seam: boolean) => {
  c.save();
  c.translate(x, y);
  c.rotate(angle);
  c.beginPath();
  c.roundRect(-length / 2, -radius, length, radius * 2, radius);
  if (seam) {
    c.moveTo(0, -radius);
    c.lineTo(0, radius);
  }
  c.stroke();
  c.restore();
};
const rings = (c: CanvasRenderingContext2D, x: number, y: number, radii: readonly number[]) => {
  for (const r of radii) {
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    if (r <= 2) c.fill();
    else c.stroke();
  }
};

/** In metres, x to the viewer's right and y towards them, seen from above. */
const PARTS: readonly Part[] = [
  {
    color: '#ff4a34',
    draw(c) {
      pillPath(c, -58, -33, 46, 9.5, -0.42, true);
      rings(c, -84, -14, [1.9]);
      rings(c, -78, -8, [1.4]);
      rings(c, -36, -48, [1.9]);
      rings(c, -29.5, -51, [1.4]);
    },
  },
  {
    color: '#45a4ff',
    draw(c) {
      pillPath(c, 58, -33, 46, 9.5, 0.42, true);
      rings(c, 84, -14, [1.9]);
      rings(c, 78, -8, [1.4]);
      rings(c, 36, -48, [1.9]);
      rings(c, 29.5, -51, [1.4]);
    },
  },
  {
    color: '#fff4dc',
    draw(c) {
      c.lineWidth = 2;
      pillPath(c, 0, 8, 150, 19, 0, false);
      c.font = '900 24px "Futura", "Avenir Next", "Helvetica Neue", sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('WHITE', -34, 9.5, 62);
      c.fillText('PILL', 37, 9.5, 50);
    },
  },
  {
    color: PALETTE.gold,
    draw(c) {
      c.lineWidth = 1.7;
      c.beginPath();
      c.moveTo(0, 52);
      c.bezierCurveTo(-17, 40.5, -9.5, 30, 0, 38.5);
      c.bezierCurveTo(9.5, 30, 17, 40.5, 0, 52);
      c.stroke();
      rings(c, -22, 42, [3.6, 1.6]);
      rings(c, 22, 42, [3.6, 1.6]);
      rings(c, -33, 40, [1.8]);
      rings(c, 33, 40, [1.8]);
      rings(c, 0, -38, [13, 9, 1.9]);
    },
  },
];

function paint(draw: (c: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = PX.width;
  canvas.height = PX.height;
  const c = canvas.getContext('2d', { willReadFrequently: true })!;
  c.translate(PX.width / 2, PX.height / 2);
  c.scale(M, M);
  c.fillStyle = c.strokeStyle = '#fff';
  c.lineWidth = 1.7;
  c.lineCap = c.lineJoin = 'round';
  draw(c);
  return canvas;
}

export type Formation = {
  /** Red where the wheat is laid flat, green for when: each part in turn, left to right. Its top edge is -z. */
  mask: THREE.CanvasTexture;
  lanterns: THREE.Points;
  /** How much of each part has been lit: red, blue, white, heart. */
  update(time: number, lit: readonly [number, number, number, number], glow: number, pixels: number): void;
};

/** WHITE PILL laid into the wheat overnight, with a lantern every couple of steps along the cut. */
export function formation(perPart: number): Formation {
  const random = seeded(77);
  const positions: number[] = [];
  const seeds: number[] = [];
  const colors: number[] = [];
  const color = new THREE.Color();
  PARTS.forEach((part, index) => {
    const canvas = paint(part.draw);
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, PX.width, PX.height);
    const ink: number[] = [];
    for (let y = 0; y < PX.height; y += 2) for (let x = 0; x < PX.width; x += 2) if (data[(y * PX.width + x) * 4 + 3] > 200) ink.push(x, y);
    const count = Math.round(perPart * (index === 2 ? 2.2 : 1));
    color.set(part.color);
    for (let i = 0; i < count; i++) {
      const k = Math.floor(((i + random()) / count) * (ink.length / 2)) * 2;
      const x = (ink[k] - PX.width / 2) / M;
      const z = (ink[k + 1] - PX.height / 2) / M;
      positions.push(...bend(x, z, ground(x, z) + 0.5));
      // Lit from one side to the other, as if someone walked the line with a taper.
      seeds.push(index, (x + FIELD.width / 2) / FIELD.width, random(), random());
      colors.push(color.r, color.g, color.b);
    }
  });
  const mask = new THREE.CanvasTexture(
    paint((c) => {
      PARTS.forEach((part, index) => {
        c.save();
        const order = c.createLinearGradient(-FIELD.width / 2, 0, FIELD.width / 2, 0);
        order.addColorStop(0, `rgb(255, ${Math.round(index * 64)}, 0)`);
        order.addColorStop(1, `rgb(255, ${Math.round(index * 64 + 60)}, 0)`);
        c.fillStyle = c.strokeStyle = order;
        part.draw(c);
        c.restore();
      });
    }),
  );
  mask.anisotropy = 8;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('aSeed', new THREE.Float32BufferAttribute(seeds, 4));
  geometry.setAttribute('aColor', new THREE.Float32BufferAttribute(colors, 3));
  const uniforms = { uTime: { value: 0 }, uLit: { value: new THREE.Vector4() }, uGlow: { value: 1 }, uPixels: { value: 1 } };
  const lanterns = new THREE.Points(
    geometry,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute vec4 aSeed; attribute vec3 aColor; varying vec3 vColor;
        uniform float uTime, uGlow, uPixels; uniform vec4 uLit;
        void main() {
          float lit = aSeed.x < 0.5 ? uLit.x : aSeed.x < 1.5 ? uLit.y : aSeed.x < 2.5 ? uLit.z : uLit.w;
          float on = smoothstep(0.0, 0.12, lit * 1.12 - mix(aSeed.y, aSeed.z, 0.25));
          vColor = aColor * on * uGlow * (0.8 + 0.2 * sin(uTime * (3.0 + 4.0 * aSeed.w) + aSeed.z * 50.0)) * (1.0 + 2.0 * on * (1.0 - smoothstep(0.12, 0.35, lit * 1.12 - aSeed.y)));
          vec4 view = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * view;
          gl_PointSize = clamp(uPixels * 0.85 / -view.z, 1.6, 40.0) * step(0.001, on);
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        void main() {
          float r = length(gl_PointCoord - 0.5) * 2.0;
          gl_FragColor = vec4(vColor * (smoothstep(0.5, 0.1, r) * 1.5 + 0.5 * pow(max(0.0, 1.0 - r), 2.0)), 1.0);
        }`,
    }),
  );
  lanterns.frustumCulled = false;
  lanterns.renderOrder = 20;
  return {
    mask,
    lanterns,
    update(time, lit, glow, pixels) {
      uniforms.uTime.value = time;
      uniforms.uLit.value.set(...lit);
      uniforms.uGlow.value = glow;
      uniforms.uPixels.value = pixels;
    },
  };
}
