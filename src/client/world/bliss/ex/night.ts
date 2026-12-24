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
  return { dome, uniforms, sky: SKY };
}
export type Night = ReturnType<typeof buildNight>;

/** Towers all round, seen from the top of one of them. Every tower is a level meter that keeps time. */
export function buildCity(night: Night, count = 900) {
  let seed = 11;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, -0.5, 0);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = box.index;
  for (const name of ['position', 'normal']) geometry.setAttribute(name, box.getAttribute(name));
  const place = new Float32Array(count * 4);
  const shape = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const far = 42 + 620 * random() ** 1.5;
    const a = random() * Math.PI * 2;
    // Straight ahead the skyline opens into a valley so the couple have the sky to themselves.
    const ahead = Math.max(0, Math.cos(a - Math.PI * 1.5));
    const top = -7 - 26 * random() + (far / 620) * 46 * random() ** 2 - 9 * ahead ** 6 - (far < 90 ? 8 : 0);
    const [w, d] = [9 + 15 * random(), 9 + 15 * random()];
    place.set([Math.cos(a) * far, top, Math.sin(a) * far, Math.floor(random() * 4) * 0.12], i * 4);
    shape.set([w, 150, d, random()], i * 4);
  }
  geometry.setAttribute('place', new THREE.InstancedBufferAttribute(place, 4));
  geometry.setAttribute('shape', new THREE.InstancedBufferAttribute(shape, 4));
  geometry.instanceCount = count;
  const uniforms = { uGrain: night.uniforms.uGrain, uBeat: { value: 0 }, uKick: { value: 0 }, uFlash: { value: new THREE.Color(0, 0, 0) } };
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: /* glsl */ `
      attribute vec4 place, shape;
      varying vec3 vN, vW; varying vec2 vCell; varying float vSeed, vTop;
      void main() {
        float c = cos(place.w), s = sin(place.w);
        mat3 turn = mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c);
        vec3 local = position * shape.xyz;
        vec3 at = turn * local + place.xyz;
        vN = turn * normal;
        vW = at;
        vTop = -local.y;
        vCell = vec2(abs(normal.x) > 0.5 ? local.z : local.x, local.y) / vec2(1.7, 3.1);
        vSeed = shape.w;
        gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0);
      }`,
      fragmentShader: /* glsl */ `
      varying vec3 vN, vW; varying vec2 vCell; varying float vSeed, vTop;
      uniform float uBeat, uKick; uniform vec3 uFlash;
      ${GRAIN}
      void main() {
        float away = length(vW.xz);
        vec3 wall = mix(vec3(0.010, 0.022, 0.070), vec3(0.018, 0.040, 0.120), vSeed) * (0.6 + 0.6 * max(vN.z * 0.6 + vN.x * 0.4, 0.0));
        wall += uFlash * 0.10 * (0.4 + max(vN.y, 0.0));
        vec3 c = wall;
        if (abs(vN.y) < 0.5) {
          vec2 id = floor(vCell), f = fract(vCell);
          float aa = max(fwidth(vCell.x), fwidth(vCell.y));
          vec2 e = smoothstep(vec2(0.16, 0.24) - aa, vec2(0.16, 0.24) + aa, f) * (1.0 - smoothstep(vec2(0.80, 0.76) - aa, vec2(0.80, 0.76) + aa, f));
          float pane = mix(e.x * e.y, 0.33, smoothstep(0.35, 1.2, aa));
          float r = nHash(id + vSeed * 91.0);
          float home = step(0.86, r);
          // The lit part of each tower jumps on the beat and falls back like a meter.
          float step4 = nHash(vec2(floor(vSeed * 311.0), floor(uBeat)));
          float level = (0.10 + 0.55 * step4 * (0.35 + 0.65 * uKick)) * 46.0;
          float meter = smoothstep(level + 1.0, level, vTop / 1.0) * step(vSeed, 0.62) * step(0.25, nHash(id.xx + 5.0));
          vec3 lamp = r > 0.94 ? vec3(0.62, 0.92, 1.0) : vec3(1.0, 0.80, 0.42);
          vec3 bar = mix(vec3(0.32, 0.72, 1.0), vec3(1.0, 0.86, 0.46), smoothstep(26.0, 2.0, vTop));
          c += pane * (lamp * home * 0.75 + bar * meter * (0.35 + 0.95 * uKick));
        }
        float haze = 1.0 - exp(-max(away - 60.0, 0.0) / 330.0);
        c = mix(c, vec3(0.028, 0.062, 0.190) + uFlash * 0.12, haze * 0.82);
        c = mix(c, vec3(0.030, 0.070, 0.21), smoothstep(-20.0, -90.0, vW.y) * 0.8);
        gl_FragColor = vec4(c, 1.0);
      }`,
    }),
  );
  mesh.frustumCulled = false;
  box.dispose();
  return { mesh, uniforms };
}
