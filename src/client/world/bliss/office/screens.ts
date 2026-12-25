import * as THREE from 'three';
import { MONO, SANS } from '../../../fonts';
import { PANEL_VERTEX } from '../../concert/office/screens';
import { LYRICS } from '../lyrics';
import type { CloudMaps } from './clouds';

const W = 1024;
const H = 608;
type Paint = (c: CanvasRenderingContext2D) => void;
export const PAGE = { off: -1, welcome: 0, hill: 1, safe: 2 } as const;

const welcome: Paint = (c) => {
  const wash = c.createLinearGradient(0, 0, W, H);
  wash.addColorStop(0, '#3f86f0');
  wash.addColorStop(0.5, '#1c57cf');
  wash.addColorStop(1, '#0b2f94');
  c.fillStyle = wash;
  c.fillRect(0, 0, W, H);
  const lamp = c.createRadialGradient(W * 0.2, H * 0.12, 10, W * 0.2, H * 0.12, W * 0.62);
  lamp.addColorStop(0, 'rgba(190,226,255,0.85)');
  lamp.addColorStop(1, 'rgba(190,226,255,0)');
  c.fillStyle = lamp;
  c.fillRect(0, 0, W, H);
  c.textAlign = 'center';
  c.font = `600 132px ${SANS}`;
  c.letterSpacing = '-4px';
  c.fillStyle = 'rgba(6,24,92,0.5)';
  c.fillText('welcome back', W / 2 + 4, H / 2 + 46);
  c.fillStyle = '#ffffff';
  c.fillText('welcome back', W / 2, H / 2 + 40);
  c.letterSpacing = '0px';
};
/** Where each sung word sits, so that it can be lit as it is sung. */
export const SAFE = LYRICS.find((line) => line.section === 'outro')!;
const ROWS = [SAFE.words.slice(0, 3), SAFE.words.slice(3, 6), SAFE.words.slice(6)];
const safe: Paint = (c) => {
  c.fillStyle = '#000000';
  c.fillRect(0, 0, W, H);
  c.font = `700 104px ${MONO}`;
  c.textAlign = 'center';
  for (const [row, words] of ROWS.entries()) {
    // Green carries the order of the word; the shader turns it into light.
    const text = words.map(([word]) => word);
    const full = c.measureText(text.join(' ')).width;
    let x = W / 2 - full / 2;
    for (const [i, word] of text.entries()) {
      const width = c.measureText(word).width;
      const order = ROWS.slice(0, row).reduce((n, r) => n + r.length, 0) + i;
      c.fillStyle = `rgb(255 ${(order + 1) * 24} 0)`;
      c.textAlign = 'left';
      c.fillText(word, x, 150 + row * 128);
      x += width + c.measureText(' ').width;
    }
  }
};
/** The clouds on the hill page, far ones first: where each sits, as a share of the sky, and how wide it is. */
const HEAPS = [
  [0.62, 0.13, 0.2],
  [-0.42, 0.11, 0.17],
  [0.24, 0.17, 0.26],
  [-0.2, 0.36, 0.42],
  [0.66, 0.42, 0.5],
  [-0.62, 0.62, 0.78],
  [0.24, 0.72, 0.86],
].map(([x, y, wide]) => new THREE.Vector3(x, y, wide));
const PAGES: (Paint | null)[] = [welcome, null, safe];

function atlas() {
  const canvas = document.createElement('canvas');
  canvas.width = W * 2;
  canvas.height = H * 2;
  const c = canvas.getContext('2d')!;
  for (const [i, paint] of PAGES.entries()) {
    if (!paint) continue;
    c.save();
    c.translate((i % 2) * W, Math.floor(i / 2) * H);
    c.beginPath();
    c.rect(0, 0, W, H);
    c.clip();
    paint(c);
    c.restore();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.NoColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/**
 * The hill is drawn live under the same clouds as the roof. A panel's `typed` is how many words are lit on the last page, and how far it has switched
 * off on the others: 0 on, 1 a line, 2 a dot, 3 gone. Once it is gone, `gain` is how much of the black glass is left, for a material that is made transparent.
 */
export const pages = (maps: CloudMaps) =>
  new THREE.ShaderMaterial({
    uniforms: {
      layer: { value: maps.layer },
      puffs: { value: maps.puffs },
      heaps: { value: HEAPS },
      horizon: { value: 0.42 },
      soft: { value: 0 },
      dawn: { value: new THREE.Color(0, 0, 0) },
      atlas: { value: atlas() },
      time: { value: 0 },
      power: { value: 1 },
    },
    vertexShader: PANEL_VERTEX,
    fragmentShader: /* glsl */ `
      uniform sampler2D atlas, layer, puffs;
      uniform vec3 heaps[7];
      uniform float time, power, horizon, soft;
      uniform vec3 dawn;
      varying vec2 vUv;
      varying vec4 vState;
      varying float vRatio;
      varying vec3 vEye;
      vec3 hill(vec2 p, float wide) {
        float edge = 0.003 + 0.022 * soft;
        float far = horizon + 0.05 * sin(p.x * wide * 1.5 + 0.6) - 0.02;
        float near = horizon - 0.1 + 0.14 * sin(p.x * wide * 1.15 + 2.9);
        float up = max(p.y - horizon + 0.16, 0.02);
        vec3 c = mix(vec3(0.5, 0.76, 1.0), vec3(0.03, 0.2, 0.78), smoothstep(0.0, 0.8, up));
        vec2 at = vec2((p.x - 0.5) * wide * 0.3, p.y * 0.3);
        // Slopes are taken out here, where they are smooth, or every cloud would show the edge of its card.
        vec2 acrossX = dFdx(p) * vec2(wide, 0.485) * exp2(soft * 3.5), acrossY = dFdy(p) * vec2(wide, 0.485) * exp2(soft * 3.5);
        for (int i = 0; i < 7; i++) {
          vec3 heap = heaps[i];
          vec2 q = (vec2((p.x - 0.5) * 1.72, p.y) - vec2(mod(heap.x + time * 0.05 * heap.z + 1.5, 3.0) - 1.5, horizon + heap.y * (1.0 - horizon))) / heap.z;
          q.x *= wide / 1.72;
          q = q * vec2(1.0, 2.0) + vec2(0.5, 0.26);
          if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) continue;
          vec4 cloud = textureGrad(puffs, vec2(q.x, (q.y * 0.97 + 0.015 + mod(float(i), 4.0)) / 4.0), acrossX / heap.z, acrossY / heap.z);
          c = c * (1.0 - cloud.a) + vec3(1.0, 0.98, 0.95) * cloud.r * 1.15 + vec3(0.42, 0.62, 0.98) * cloud.g * 0.62;
        }
        float blades = sin(p.x * wide * 260.0 + sin(p.y * 190.0) * 2.0) * sin(p.y * 420.0);
        float shade = 1.0 - 0.45 * smoothstep(0.3, 0.75, texture2D(layer, at * 0.6 + 0.4).a);
        vec3 back = mix(vec3(0.2, 0.42, 0.06), vec3(0.42, 0.68, 0.1), smoothstep(far - 0.16, far, p.y)) * shade;
        vec3 front = mix(vec3(0.05, 0.2, 0.02), vec3(0.3, 0.6, 0.05), smoothstep(near - 0.42, near, p.y)) * (1.0 + 0.07 * blades * (1.0 - soft));
        c = mix(c, back, smoothstep(edge, -edge, p.y - far));
        return mix(c, front, smoothstep(edge, -edge, p.y - near));
      }
      vec3 linear(vec3 c) { return pow(c, vec3(2.2)); }
      void main() {
        float page = floor(vState.x + 0.5), age = vState.y;
        if (page < 0.0 || age < 0.0) discard;
        float off = page == 2.0 ? max(-vState.z, 0.0) : vState.z;
        float glass = off >= 3.0 ? vState.w : 1.0;
        if (glass <= 0.0) discard;
        vec2 p = vUv - 0.5;
        // The picture is squeezed to a line, the line to a dot, and the dot goes out.
        float flat_ = clamp(off, 0.0, 1.0), narrow = clamp(off - 1.0, 0.0, 1.0), gone = clamp(off - 2.0, 0.0, 1.0);
        vec2 room = vec2(mix(0.5, 0.006 / max(vRatio, 0.1), narrow * narrow), mix(0.5, 0.005, 1.0 - (1.0 - flat_) * (1.0 - flat_)));
        vec2 s = p * 0.5 / room;
        float fit = vRatio / ${(W / H).toFixed(4)};
        vec2 q = s * (page == 2.0 ? (fit > 1.0 ? vec2(fit, 1.0) : vec2(1.0, 1.0 / fit)) : (fit > 1.0 ? vec2(1.0, 1.0 / fit) : vec2(fit, 1.0)));
        vec2 cell = vec2(mod(page, 2.0), 1.0 - floor(page / 2.0));
        vec3 raw = textureGrad(atlas, (cell + clamp(q + 0.5, 0.004, 0.996)) * 0.5, dFdx(q) * 0.5, dFdy(q) * 0.5).rgb;
        vec3 ink = page == 1.0 ? hill(clamp(s + 0.5, 0.0, 1.0), vRatio) : linear(raw);
        if (page == 2.0) {
          float order = raw.r > 0.05 ? raw.g / raw.r * 255.0 / 24.0 : 0.0;
          float lit = vState.z < 0.0 ? 1.0 : clamp(vState.z - order + 1.0, 0.0, 1.0);
          ink = vec3(1.0, 0.27, 0.012) * smoothstep(0.15, 0.85, raw.r) * lit * (1.05 + 1.3 * exp(-abs(lit - 0.5) * 9.0));
          ink += vec3(0.007, 0.0028, 0.001) * (1.0 - dot(p, p) * 2.0);
        }
        // A tube warming up: light first, then the picture, one slow breath over.
        float wake = smoothstep(0.0, 0.5, age);
        float breath = 1.0 + 0.55 * exp(-age * 3.4) * sin(min(age * 5.2, 3.1416));
        ink = mix(vec3(0.12, 0.34, 0.95) * exp(-dot(p, p) * 7.0) * smoothstep(0.0, 0.2, age), ink * breath, page == 2.0 ? 1.0 : wake);
        vec2 inside = smoothstep(room + 0.002, room - 0.002, abs(p));
        float squeeze = flat_ * (1.0 + 5.0 * narrow) * (1.0 - gone);
        ink = mix(ink, vec3(0.75, 0.88, 1.0), flat_) * inside.x * inside.y * (1.0 + squeeze * 2.2) * (1.0 - gone);
        ink += vec3(0.4, 0.62, 1.0) * exp(-length(p * vec2(vRatio, 1.0)) * mix(9.0, 26.0, narrow)) * flat_ * (1.0 - gone) * 0.55;
        if (page == 2.0 || gone > 0.0) {
          // Black glass has the windows of the room in it, and they move as somebody walks past.
          vec2 g = -vEye.xy / max(vEye.z, 0.05) + vec2(0.0, -0.06);
          g.x = (fract(g.x / 1.5 + 0.7) - 0.5) * 1.5;
          vec2 pane = smoothstep(vec2(0.42, 0.24), vec2(0.36, 0.18), abs(g)) * vec2(smoothstep(0.008, 0.022, abs(g.x)), 1.0);
          ink += dawn * (0.018 + 0.04 * (0.5 - p.y) + 0.2 * pane.x * pane.y) * (page == 2.0 ? 1.0 : gone);
        }
        gl_FragColor = vec4(ink * power * vState.w, glass);
      }`,
  });
