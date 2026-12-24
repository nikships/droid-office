import * as THREE from 'three';
import { buildGrain, GRAIN } from './grain';

const TONES = { plain: '#dfeaff', key: '#8fb8ff', call: '#7fe3f5', text: '#ffe08a', note: '#7d95c9', name: '#c9f07a' } as const;
type Tone = keyof typeof TONES;
/** What two people write at three in the morning. A tone, then its text. */
const SOURCE: readonly (readonly [indent: number, ...tokens: (readonly [Tone, string])[]])[] = [
  [0, ['key', 'while '], ['plain', '(us) {']],
  [1, ['call', 'vibe'], ['plain', '();']],
  [1, ['key', 'await '], ['call', 'kettle'], ['plain', '.boil();']],
  [0, ['plain', '}']],
  [0, ['note', '// it works. nobody knows why']],
  [0, ['key', 'const '], ['name', 'night'], ['plain', ' = '], ['key', 'new '], ['call', 'Night'], ['plain', '({ until: '], ['text', '"never"'], ['plain', ' });']],
  [0, ['key', 'if '], ['plain', '(you.laugh) stars.'], ['call', 'push'], ['plain', '(you);']],
  [0, ['key', 'function '], ['call', 'stay'], ['plain', '(five = '], ['text', '"more minutes"'], ['plain', ') {']],
  [1, ['key', 'return '], ['call', 'stay'], ['plain', '(five);']],
  [0, ['plain', '}']],
  [0, ['key', 'export const '], ['name', 'ours'], ['plain', ' = [mine, yours].'], ['call', 'flat'], ['plain', '();']],
  [0, ['note', '// TODO: sleep']],
  [0, ['key', 'try '], ['plain', '{ '], ['call', 'sayIt'], ['plain', '(); } '], ['key', 'catch '], ['plain', '{ '], ['call', 'sayItTomorrow'], ['plain', '(); }']],
  [0, ['key', 'for '], ['plain', '('], ['key', 'const '], ['name', 'song'], ['key', ' of '], ['plain', 'playlist) '], ['call', 'hum'], ['plain', '(song);']],
  [0, ['key', 'let '], ['name', 'coffee'], ['plain', ' = '], ['text', '3'], ['plain', ';']],
  [1, ['plain', 'coffee += '], ['call', 'ask'], ['plain', '('], ['text', '"another?"'], ['plain', ');']],
  [0, ['key', 'const '], ['name', 'plan'], ['plain', ' = '], ['key', 'await '], ['plain', 'Promise.'], ['call', 'all'], ['plain', '([you, me]);']],
  [0, ['key', 'type '], ['name', 'Us'], ['plain', ' = You & Me;']],
  [0, ['note', '// accept all']],
  [0, ['call', 'commit'], ['plain', '('], ['text', '"small fix"'], ['plain', '); '], ['note', '// 4,000 lines']],
  [0, ['key', 'switch '], ['plain', '(mood) { '], ['key', 'default'], ['plain', ': '], ['call', 'dance'], ['plain', '(); }']],
  [0, ['plain', 'tests.'], ['call', 'skip'], ['plain', '('], ['text', '"later, promise"'], ['plain', ');']],
];
const ROWS = 32;

/** Lines of code on black, wrapping in both directions. */
function page() {
  const size = 2048;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size, size);
  const pitch = size / ROWS;
  ctx.font = `600 ${pitch * 0.62}px ui-monospace, Menlo, monospace`;
  ctx.textBaseline = 'middle';
  let next = 0;
  for (let row = 0; row < ROWS; row++) {
    let x = ((row * 37) % 5) * 18;
    while (x < size * 0.86) {
      const [indent, ...tokens] = SOURCE[next++ % SOURCE.length];
      x += indent * 52;
      for (const [tone, text] of tokens) {
        const wide = ctx.measureText(text).width;
        ctx.fillStyle = TONES[tone];
        for (const wrap of [0, size]) ctx.fillText(text, x - wrap, (row + 0.5) * pitch);
        x += wide;
      }
      x += 90 + ((next * 53) % 4) * 60;
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** `codeSky(direction, blur)`: a galaxy with lines of code where its stars should be. */
const SKY = /* glsl */ `
uniform sampler2D uCode;
uniform float uScroll, uSkyGain;
uniform vec3 uFlash;
${GRAIN}
vec3 codeLayer(vec2 at, float scale, float speed, float blur) {
  vec2 uv = at * scale;
  uv.y -= uScroll * speed;
  return textureGrad(uCode, uv, dFdx(at) * scale * (1.0 + blur), dFdy(at) * scale * (1.0 + blur)).rgb;
}
vec3 codeSky(vec3 d, float blur) {
  float up = clamp(d.y, 0.0, 1.0);
  // A flat ceiling of text runs to the horizon, turned about at the middle so it reads the right way up from both sides.
  vec2 at = d.xz / (max(d.y, 0.0) + 0.42) * (d.z > 0.0 ? -1.0 : 1.0);
  float across = (at.y - 0.77 * at.x + 1.02) / 1.262 + 0.20 * (nFbm(at * 2.3) - 0.5);
  float river = exp(-pow(across * 3.4, 2.0));
  float heart0 = exp(-pow(across * 8.0, 2.0));
  float dust = nFbm(at * 5.1 + 4.0);
  float lane = smoothstep(0.50, 0.72, nFbm(vec2(across * 7.0, at.x * 2.0 + at.y) + 11.0)) * river;
  vec3 c = mix(vec3(0.016, 0.046, 0.170), vec3(0.003, 0.008, 0.038), pow(up, 0.4));
  c += vec3(0.030, 0.062, 0.165) * exp(-up * 13.0);
  c += (vec3(0.045, 0.085, 0.26) * (0.4 + dust) + vec3(0.30, 0.20, 0.30) * heart0 * dust) * river * (1.0 - 0.8 * lane);
  float fade = smoothstep(0.012, 0.14, d.y);
  float glint = pow(nNoise(at * 13.0 + 3.0), 6.0);
  vec3 far = codeLayer(at + 0.31, 1.7, 0.035, blur) * (0.014 + (1.0 - 0.9 * lane) * (0.62 * river * dust * dust * 2.0 + 2.8 * heart0 * dust) + 3.4 * glint);
  vec3 near = codeLayer(at + 0.17, 0.62, 0.07, blur) * (0.003 + 2.0 * pow(nNoise(at * vec2(2.0, 5.0) + 9.0), 7.0));
  c += (far * vec3(0.80, 0.90, 1.10) + near) * fade * uSkyGain;
  return c + uFlash * (0.35 + 0.65 * exp(-up * 2.0));
}`;

export function buildNight() {
  const code = page();
  const uniforms = {
    uGrain: { value: buildGrain() },
    uCode: { value: code },
    uScroll: { value: 0 },
    uSkyGain: { value: 1 },
    uFlash: { value: new THREE.Color(0, 0, 0) },
  };
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(2400, 48, 24),
    new THREE.ShaderMaterial({
      uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: 'varying vec3 vAt; void main() { vAt = position; vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }',
      fragmentShader: `varying vec3 vAt;\n${SKY}\nvoid main() { gl_FragColor = vec4(codeSky(normalize(vAt), 0.0), 1.0); }`,
    }),
  );
  dome.frustumCulled = false;
  dome.renderOrder = -10;
  return { dome, uniforms };
}
export type Night = ReturnType<typeof buildNight>;
