import * as THREE from 'three';

// What a machine with this few colours would own. Orange is there for the headliner alone.
const FOUR = ['#2b6ae0', '#46a526', '#f6f9ff', '#ff6a10'];
const SIXTEEN = ['#0b2f94', '#2b6ae0', '#6aa7f5', '#b9dcff', '#0f3d12', '#25751c', '#46a526', '#86cf3c', '#f6f9ff', '#a9b4c6', '#4d5870', '#0a1226', '#ff6a10', '#ffd23e', '#7b5bd6', '#d8456b'];

/** Rows of pixels in each picture the world is drawn at. */
const ROWS = [16, 32, 64, 128] as const;

export type Screen = {
  /** Draws the world small, then this scene shows it big. */
  scene: THREE.Scene;
  /** `rows` of pixels, `colors` 1, 4 or 16, `hero` where the headliner is with half its size, and `line` the loading bar, both in parts of the frame. */
  show(rows: number, colors: number, hero: { at: THREE.Vector2; reach: THREE.Vector2 }, line: { y: number; done: number }): void;
  /** A wall round the runners with the same picture on its far side: past it the world is still pixels. */
  curtain: THREE.Mesh;
  /** Draws the picture for the curtain. The screen's own is drawn when it is. */
  paint(renderer: THREE.WebGLRenderer, camera: THREE.Camera): void;
  /** Pixels stay square whatever the window. */
  resize(aspect: number): void;
  dispose(): void;
};

/** The world in few pixels and few colours. `given` declares and `where` finds `vUv`, the place in the frame. */
const picturing = (given: string, where: string) => /* glsl */ `
${given}
uniform sampler2D tWorld; uniform vec2 uGrid, uHero, uLine, uReach; uniform float uColors; uniform vec3 uPalette[16];
float bayer(ivec2 p) {
  int v = 0;
  for (int i = 0; i < 2; i++) { int x = (p.x >> i) & 1, y = (p.y >> i) & 1; v = v * 4 + ((x ^ y) * 2 + y); }
  return (float(v) + 0.5) / 16.0 - 0.5;
}
void main() {
  ${where}
  vec2 cell = floor(vUv * uGrid);
  vec2 in1 = fract(vUv * uGrid);
  vec3 c = uPalette[0];
  if (uColors > 1.5) {
    c = sqrt(max(texture2D(tWorld, (cell + 0.5) / uGrid).rgb, 0.0));
    if (uColors > 4.5) c += bayer(ivec2(cell)) * 0.17;
    float best = 1e9;
    vec3 pick = c;
    for (int i = 0; i < (uColors > 4.5 ? 16 : 4); i++) {
      vec3 d = sqrt(uPalette[i]) - c;
      float far = dot(d * d, vec3(0.8, 1.2, 0.7));
      // Only the headliner may be orange.
      if (i == (uColors > 4.5 ? 12 : 3) && (c.r < c.g * 1.35 || abs(vUv.x - uHero.x) > uReach.x || abs(vUv.y - uHero.y) > uReach.y)) far += 1.0;
      if (far < best) { best = far; pick = uPalette[i]; }
    }
    c = pick;
  }
  if (uGrid.y < 12.0 && uGrid.y > 1.5) c = uPalette[(cell.y + 0.5) / uGrid.y < uLine.x ? 1 : 0];
  if (uGrid.y < 20.0 && uGrid.y > 1.5 && cell == floor(uHero * uGrid)) c = uPalette[uColors > 4.5 ? 12 : 3];
  // A little glass between the pixels while they are big enough to have edges.
  vec2 gap = min(in1, 1.0 - in1) / fwidth(vUv * uGrid);
  c *= uGrid.y < 140.0 && uGrid.y > 1.5 ? mix(0.86, 1.0, smoothstep(0.4, 1.6, min(gap.x, gap.y))) : 1.0;
  float thick = max(0.0055, 0.5 / max(uGrid.y, 64.0));
  float on = step(abs(vUv.y - uLine.x), thick);
  c = mix(c, vUv.x < uLine.y ? vec3(3.4, 3.0, 2.1) : c * 0.78, on);
  c += vec3(1.0, 0.8, 0.45) * exp(-abs(vUv.y - uLine.x) * 60.0) * 0.35 * smoothstep(0.02, -0.02, vUv.x - uLine.y);
  gl_FragColor = vec4(c, 1.0);
}`;

export function buildScreen(world: () => THREE.Scene): Screen {
  const targets = ROWS.map((rows) => new THREE.WebGLRenderTarget(Math.round(rows * 1.6), rows, { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }));
  const palette = (list: readonly string[]) => Array.from({ length: 16 }, (_, i) => new THREE.Color(list[i % list.length]));
  const [four, sixteen] = [palette(FOUR), palette(SIXTEEN)];
  const uniforms = {
    tWorld: { value: targets[0].texture },
    uGrid: { value: new THREE.Vector2(1, 1) },
    uColors: { value: 1 },
    uPalette: { value: four },
    uHero: { value: new THREE.Vector2() },
    uLine: { value: new THREE.Vector2() },
    /** Half the headliner's width and height, in parts of the frame. */
    uReach: { value: new THREE.Vector2(0.13, 0.3) },
  };
  let picture = targets[0];
  const sheet = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      uniforms,
      depthTest: false,
      depthWrite: false,
      vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: picturing('varying vec2 vUv;', ''),
    }),
  );
  sheet.frustumCulled = false;
  const paint = (renderer: THREE.WebGLRenderer, camera: THREE.Camera) => {
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(picture);
    renderer.clear();
    renderer.render(world(), camera);
    renderer.setRenderTarget(before);
  };
  sheet.onBeforeRender = (renderer, _scene, camera) => paint(renderer, camera);
  const curtain = new THREE.Mesh(
    new THREE.CylinderGeometry(1, 1, 1, 96, 1, true),
    new THREE.ShaderMaterial({
      uniforms,
      side: THREE.BackSide,
      vertexShader: /* glsl */ `varying vec4 vClip; void main() { vClip = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = vClip; }`,
      fragmentShader: picturing('varying vec4 vClip;', 'vec2 vUv = vClip.xy / vClip.w * 0.5 + 0.5;'),
    }),
  );
  curtain.frustumCulled = false;
  curtain.visible = false;
  const scene = new THREE.Scene();
  scene.add(sheet);
  let shape = 1.6;
  return {
    scene,
    curtain,
    paint(renderer, camera) {
      curtain.visible = false;
      paint(renderer, camera);
      curtain.visible = true;
    },
    show(rows, colors, hero, { y, done }) {
      picture = targets[Math.max(0, ROWS.indexOf(rows as (typeof ROWS)[number]))];
      uniforms.tWorld.value = picture.texture;
      uniforms.uGrid.value.set(rows < 2 ? 1 : Math.max(2, Math.round(rows * shape)), rows);
      uniforms.uColors.value = colors;
      uniforms.uPalette.value = colors > 4 ? sixteen : four;
      uniforms.uHero.value.copy(hero.at);
      uniforms.uReach.value.copy(hero.reach);
      uniforms.uLine.value.set(y, done);
    },
    resize(aspect) {
      if (Math.abs(aspect - shape) < 0.001) return;
      shape = aspect;
      targets.forEach((target, i) => void target.setSize(Math.round(ROWS[i] * aspect), ROWS[i]));
    },
    dispose() {
      for (const target of targets) target.dispose();
      sheet.geometry.dispose();
      sheet.material.dispose();
      curtain.geometry.dispose();
      curtain.material.dispose();
    },
  };
}
