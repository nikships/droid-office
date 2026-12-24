import * as THREE from 'three';

const SUN_SIZE = 2048;
const TOP_SIZE = 512;
const SUN_HALF = 6.2;
const TOP_HALF = 5.5;
const DEPTH = 32;
/** Low and from the left, so every crease and fibre throws a shadow. */
export const SUN = new THREE.Vector3(-0.7, 0.58, 0.42).normalize();

const depthTarget = (size: number) => {
  const target = new THREE.WebGLRenderTarget(size, size, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  target.depthTexture = new THREE.DepthTexture(size, size, THREE.UnsignedIntType);
  target.depthTexture.minFilter = target.depthTexture.magFilter = THREE.NearestFilter;
  return target;
};
const lamp = (half: number, from: THREE.Vector3) => {
  const camera = new THREE.OrthographicCamera(-half, half, half, -half, 0, DEPTH);
  camera.position.copy(from).multiplyScalar(DEPTH / 2);
  camera.position.y += 1;
  if (Math.abs(from.y) > 0.99) camera.up.set(0, 0, -1);
  camera.lookAt(0, 1, 0);
  camera.updateMatrixWorld();
  return camera;
};

/**
 * One raking sun whose shadows soften with distance, and an overhead map for how much sky each point sees.
 * Rendered by hand because the office leaves three's shadow maps off.
 */
export function paperLight() {
  const sun = lamp(SUN_HALF, SUN);
  const top = lamp(TOP_HALF, new THREE.Vector3(0, 1, 0));
  const targets = [depthTarget(SUN_SIZE), depthTarget(TOP_SIZE)] as const;
  const matrix = (camera: THREE.Camera) => new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const uniforms = {
    tSunDepth: { value: targets[0].depthTexture },
    tTopDepth: { value: targets[1].depthTexture },
    uSunView: { value: matrix(sun) },
    uTopView: { value: matrix(top) },
    uSun: { value: SUN },
    uShade: { value: 1 },
  };
  return {
    uniforms,
    render(renderer: THREE.WebGLRenderer, casters: THREE.Scene) {
      const before = renderer.getRenderTarget();
      const { autoClear } = renderer;
      renderer.autoClear = true;
      for (const [i, camera] of [sun, top].entries()) {
        renderer.setRenderTarget(targets[i]);
        renderer.render(casters, camera);
      }
      renderer.autoClear = autoClear;
      renderer.setRenderTarget(before);
    },
    dispose() {
      for (const target of targets) {
        target.depthTexture?.dispose();
        target.dispose();
      }
    },
  };
}

export const lightChunk = /* glsl */ `
uniform highp sampler2D tSunDepth, tTopDepth;
uniform mat4 uSunView, uTopView;
uniform vec3 uSun;
uniform float uShade;
const float DEPTH = ${DEPTH}.0;
float speckle(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
vec2 vogel(int i, int n, float turn) {
  float a = float(i) * 2.39996323 + turn;
  return vec2(cos(a), sin(a)) * sqrt((float(i) + 0.5) / float(n));
}
// x: sunlight that arrives. y: how much paper it had to pass through, in metres.
vec2 sunlight(vec3 world, vec3 n) {
  if (uShade <= 0.0) return vec2(1.0, 0.0);
  vec3 p = (uSunView * vec4(world + n * 0.012, 1.0)).xyz * 0.5 + 0.5;
  if (any(greaterThan(abs(p.xy - 0.5), vec2(0.495)))) return vec2(1.0, 0.0);
  float turn = speckle(gl_FragCoord.xy) * 6.2831853;
  float blocker = 0.0, hits = 0.0;
  for (int i = 0; i < 6; i++) {
    float d = textureLod(tSunDepth, p.xy + vogel(i, 6, turn) * 0.016, 0.0).r;
    if (d < p.z - 0.0005) { blocker += d; hits += 1.0; }
  }
  if (hits < 0.5) return vec2(1.0, 0.0);
  float gap = (p.z - blocker / hits) * DEPTH;
  float wide = clamp(gap * 0.055, 0.012, 0.3) / ${(2 * SUN_HALF).toFixed(2)};
  float lit = 0.0;
  for (int i = 0; i < 12; i++) lit += step(p.z - 0.0005, textureLod(tSunDepth, p.xy + vogel(i, 12, turn) * wide, 0.0).r);
  float edge = smoothstep(0.42, 0.495, max(abs(p.x - 0.5), abs(p.y - 0.5)));
  return vec2(mix(1.0, mix(lit / 12.0, 1.0, edge), uShade), gap);
}
float openSky(vec3 world, vec3 n) {
  if (uShade <= 0.0) return 1.0;
  vec3 p = (uTopView * vec4(world + n * 0.03, 1.0)).xyz * 0.5 + 0.5;
  if (any(greaterThan(abs(p.xy - 0.5), vec2(0.49)))) return 1.0;
  float turn = speckle(gl_FragCoord.yx + 17.0) * 6.2831853;
  float shut = 0.0;
  for (int i = 0; i < 8; i++) {
    vec2 o = vogel(i, 8, turn);
    float up = (p.z - textureLod(tTopDepth, p.xy + o * ${(0.75 / (2 * TOP_HALF)).toFixed(4)}, 0.0).r) * DEPTH;
    float reach = 0.1 + length(o) * 0.75;
    shut += smoothstep(0.02, reach, up) * (1.0 - 0.6 * smoothstep(1.0, 3.0, up));
  }
  return 1.0 - 0.72 * uShade * shut / 8.0;
}`;

/** The set is a blue sweep. When uOpen rises it turns out to have been the sky. */
export const skyChunk = /* glsl */ `
uniform float uOpen, uNight;
vec3 sky(vec3 dir) {
  float up = dir.y;
  vec3 set = mix(vec3(0.150, 0.385, 0.520), vec3(0.075, 0.250, 0.400), smoothstep(-0.05, 0.7, up));
  vec3 low = mix(vec3(0.98, 0.80, 0.62), vec3(0.42, 0.70, 0.84), smoothstep(0.0, 0.2, up));
  vec3 high = mix(low, vec3(0.105, 0.345, 0.590), smoothstep(0.08, 0.75, up));
  float glow = max(dot(dir, normalize(vec3(-0.62, 0.17, -0.76))), 0.0);
  high += vec3(1.0, 0.62, 0.30) * (pow(glow, 7.0) * 0.35 + pow(glow, 900.0) * 5.0);
  // The last light of the week: a coal-red horizon under the bridge's own night.
  vec3 late = mix(vec3(0.46, 0.165, 0.110), vec3(0.075, 0.045, 0.115), smoothstep(0.0, 0.16, up));
  late = mix(late, vec3(0.0035, 0.0050, 0.0180), smoothstep(0.08, 0.55, up));
  return mix(set, mix(high, late, uNight), uOpen);
}`;
