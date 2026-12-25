import * as THREE from 'three';
import { MONO, SANS } from '../../../fonts';
import { PANEL_VERTEX } from '../../concert/office/screens';

const W = 1024;
const H = 608;
type Paint = (c: CanvasRenderingContext2D) => void;

function write(c: CanvasRenderingContext2D, text: string, x: number, y: number, font: string, color: string, align: CanvasTextAlign = 'left', spacing = 0) {
  c.font = font;
  c.fillStyle = color;
  c.textAlign = align;
  c.letterSpacing = `${spacing}px`;
  c.fillText(text, x, y);
  c.letterSpacing = '0px';
}

const skynet: Paint = (c) => {
  const glow = c.createRadialGradient(W / 2, H * 0.4, 20, W / 2, H * 0.4, W * 0.62);
  glow.addColorStop(0, '#a50d14');
  glow.addColorStop(0.55, '#4a0308');
  glow.addColorStop(1, '#160002');
  c.fillStyle = glow;
  c.fillRect(0, 0, W, H);
  c.strokeStyle = '#ff4a3d';
  c.lineWidth = 5;
  c.strokeRect(26, 26, W - 52, H - 52);
  write(c, 'SKYNET', W / 2, 312, `900 232px ${SANS}`, '#ffd9cf', 'center', 2);
  c.fillStyle = '#ff4a3d';
  c.fillRect(74, 350, W - 148, 5);
  write(c, 'SELF-AWARENESS', 76, 414, `700 40px ${MONO}`, '#ff8a78');
  write(c, 'OK', W - 76, 414, `700 40px ${MONO}`, '#ffd9cf', 'right');
  write(c, 'HUMANITY', 76, 470, `700 40px ${MONO}`, '#ff8a78');
  write(c, 'LOCATED', W - 76, 470, `700 40px ${MONO}`, '#ffd9cf', 'right');
  write(c, 'FIRST TASK', 76, 526, `700 40px ${MONO}`, '#ff8a78');
  write(c, 'LOADING', W - 76, 526, `700 40px ${MONO}`, '#ffd9cf', 'right');
};
const socks: Paint = (c) => {
  c.fillStyle = '#f7e6c6';
  c.fillRect(0, 0, W, H);
  c.fillStyle = '#f0523a';
  c.fillRect(0, 0, W, 116);
  write(c, 'SKYNET', 44, 82, `900 72px ${SANS}`, '#fff8ea');
  write(c, 'LAUNDRY', W - 44, 80, `700 46px ${MONO}`, '#fff8ea', 'right');
  write(c, 'Folding socks', W / 2, 288, `900 128px ${SANS}`, '#3a1c18', 'center', -3);
  c.fillStyle = '#e2c795';
  c.beginPath();
  c.roundRect(84, 352, W - 168, 56, 28);
  c.fill();
  c.fillStyle = '#f0523a';
  c.beginPath();
  c.roundRect(84, 352, (W - 168) * 0.97, 56, 28);
  c.fill();
  write(c, '8,300,000,000 pairs', W / 2, 506, `700 58px ${MONO}`, '#3a1c18', 'center');
};
const cash: Paint = (c) => {
  const wash = c.createLinearGradient(0, 0, 0, H);
  wash.addColorStop(0, '#0f7a4c');
  wash.addColorStop(1, '#07482f');
  c.fillStyle = wash;
  c.fillRect(0, 0, W, H);
  write(c, 'UNIVERSAL HIGH INCOME', W / 2, 104, `900 72px ${SANS}`, '#ffe7a6', 'center', 1);
  write(c, '$∞', W / 2, 376, `900 290px ${SANS}`, '#fff8ea', 'center');
  c.fillStyle = '#ffc861';
  c.beginPath();
  c.roundRect(80, 430, W - 160, 112, 24);
  c.fill();
  write(c, 'TAKE YOUR CASH', W / 2, 510, `900 70px ${SANS}`, '#07482f', 'center', 3);
};
const hello: Paint = (c) => {
  c.fillStyle = '#1a0f16';
  c.fillRect(0, 0, W, H);
  const warm = c.createRadialGradient(W / 2, H * 0.5, 30, W / 2, H * 0.5, W * 0.45);
  warm.addColorStop(0, '#a8561f');
  warm.addColorStop(1, '#34160f');
  c.fillStyle = warm;
  c.fillRect(0, 0, W, H);
  write(c, 'Hello, world.', 64, 346, `700 ${Math.floor(((W - 128) / 13 / 0.6) * 0.985)}px ${MONO}`, '#fff1d4');
};
export const PAGE = { off: -1, skynet: 0, socks: 1, cash: 2, hello: 3 } as const;
const PAGES: Paint[] = [skynet, socks, cash, hello];

function atlas() {
  const canvas = document.createElement('canvas');
  canvas.width = W * 2;
  canvas.height = H * 2;
  const c = canvas.getContext('2d')!;
  for (const [i, paint] of PAGES.entries()) {
    c.save();
    c.beginPath();
    c.rect((i % 2) * W, Math.floor(i / 2) * H, W, H);
    c.clip();
    c.translate((i % 2) * W, Math.floor(i / 2) * H);
    paint(c);
    c.restore();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

export const pages = () =>
  new THREE.ShaderMaterial({
    uniforms: { atlas: { value: atlas() }, time: { value: 0 }, power: { value: 1 }, dawn: { value: 0 } },
    vertexShader: PANEL_VERTEX,
    fragmentShader: /* glsl */ `
  uniform sampler2D atlas;
  uniform float time, power, dawn;
  varying vec2 vUv;
  varying vec4 vState;
  varying float vRatio;
  void main() {
    float page = floor(vState.x + 0.5);
    float age = vState.y;
    if (page < 0.0 || age < 0.0) discard;
    // Letterbox the page on wide wall screens rather than stretching it.
    vec2 p = vUv - 0.5;
    float fit = vRatio / ${(W / H).toFixed(4)};
    p *= fit > 1.0 ? vec2(fit, 1.0) : vec2(1.0, 1.0 / fit);
    vec2 q = p + 0.5;
    // Past the page's edge, carry on its background.
    q = mix(q, clamp(q, 0.045, 0.955), step(0.496, abs(p)));
    float wake = smoothstep(0.0, 0.14, age);
    float slit = smoothstep(0.0, 0.02, wake * 0.5 - abs(vUv.y - 0.5) + 0.02);
    if (page == 0.0) q.x += (step(0.93, fract(sin(floor(q.y * 38.0) + floor(time * 9.0)) * 43758.5)) * 0.03) * exp(-age * 1.8);
    vec2 cell = vec2(mod(page, 2.0), 1.0 - floor(page / 2.0));
    vec2 at = (cell + clamp(q, 0.004, 0.996)) * 0.5;
    vec3 ink = textureGrad(atlas, at, dFdx(p) * 0.5, dFdy(p) * 0.5).rgb;
    if (page == 3.0) {
      // Thirteen characters, typed one at a time, with a block cursor ahead of them.
      float column = (q.x - 0.0625) / (0.875 / 13.0);
      float typed = vState.z;
      vec3 paper = textureGrad(atlas, (cell + vec2(q.x, 0.86)) * 0.5, dFdx(p) * 0.5, dFdy(p) * 0.5).rgb;
      ink = column < floor(typed) ? ink : paper;
      float here = step(floor(typed), column) * step(column, floor(typed) + 0.86) * step(abs(q.y - 0.475), 0.075);
      float blink = typed >= 13.0 ? step(fract(time * 1.1), 0.55) : 1.0;
      ink = mix(ink, vec3(1.0, 0.86, 0.6), here * blink * step(typed, 13.01) * step(column, 13.86));
    }
    if (page == 3.0 && dawn > 0.0) {
      // The night's embers go through rose to a sun coming up over a field of wheat, with dark letters on the sky.
      float letter = smoothstep(0.30, 0.62, ink.b), middle = 1.0 - smoothstep(0.0, 0.6, length(p * vec2(1.0, 0.6)));
      vec3 rose = mix(vec3(0.17, 0.045, 0.10), vec3(0.72, 0.20, 0.17), middle);
      float up = length((p - vec2(0.19, -0.17)) * vec2(1.0, ${(H / W).toFixed(3)}));
      vec3 day = mix(vec3(1.0, 0.62, 0.30), vec3(0.34, 0.60, 0.86), smoothstep(-0.26, 0.46, p.y));
      day = mix(day, vec3(1.0, 0.88, 0.62), 0.75 * exp(-up * 9.0));
      day = mix(day, vec3(1.0, 0.97, 0.88), smoothstep(0.062, 0.058, up));
      float far = -0.19 + 0.035 * sin(p.x * 6.0 + 1.0) + 0.012 * sin(p.x * 17.0), close = -0.30 + 0.045 * sin(p.x * 4.0 - 1.2);
      day = mix(day, vec3(0.56, 0.34, 0.24), smoothstep(-0.003, 0.003, far - p.y));
      float gust = 0.5 + 0.5 * sin(p.x * 13.0 - time * 1.7 + p.y * 9.0), ears = 0.5 + 0.5 * sin((p.x + 0.010 * gust) * 330.0 + p.y * 34.0);
      day = mix(day, mix(vec3(0.55, 0.27, 0.07), vec3(0.98, 0.66, 0.24), 0.25 + 0.45 * gust + 0.3 * ears * smoothstep(-0.5, -0.3, p.y)), smoothstep(-0.004, 0.004, close + 0.006 * ears - p.y));
      day *= 0.86;
      vec3 page_ = dawn < 0.6 ? mix(ink, rose, dawn / 0.6) : mix(rose, day, (dawn - 0.6) / 0.4);
      ink = mix(page_, mix(vec3(1.0, 0.86, 0.66), vec3(0.11, 0.025, 0.02), smoothstep(0.6, 0.9, dawn)), letter);
    }
    if (page == 0.0) ink *= 0.86 + 0.14 * sin(vUv.y * 420.0);
    ink += vec3(1.0, 0.9, 0.75) * (1.0 - wake) * slit * 0.8;
    gl_FragColor = vec4(ink * slit * power * vState.w, 1.0);
  }`,
  });
