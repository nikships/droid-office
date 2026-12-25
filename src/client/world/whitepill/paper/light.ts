import * as THREE from 'three';

const SIZE = 2048;
/** Pills that can have burst on the paper at once. */
export const STAINS = 8;
/** Metres each way from the middle that the sun throws shadows over, and how deep it looks. */
const REACH = 78;
const DEPTH = 320;
/** Over whoever has come in, behind their right shoulder and then their left, so that all that stands up in front of them is lit. In the evening it is ahead of them, and thin paper glows. */
const RIGHT = new THREE.Vector3(0.52, 0.45, 0.72).normalize();
const LEFT = new THREE.Vector3(-0.62, 0.36, 0.68).normalize();
const EVENING = new THREE.Vector3(-0.44, 0.24, -0.86).normalize();

/** The sun of the paper town, and its shadows. Rendered by hand because the office leaves three's shadow maps off. */
export function paperLight() {
  const target = new THREE.WebGLRenderTarget(SIZE, SIZE, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  target.depthTexture = new THREE.DepthTexture(SIZE, SIZE, THREE.UnsignedIntType);
  target.depthTexture.minFilter = target.depthTexture.magFilter = THREE.NearestFilter;
  const camera = new THREE.OrthographicCamera(-REACH, REACH, REACH, -REACH, 0, DEPTH);
  const casters = new THREE.Scene();
  casters.matrixWorldAutoUpdate = true;
  const sun = RIGHT.clone();
  const uniforms = {
    tSunDepth: { value: target.depthTexture },
    uSunView: { value: new THREE.Matrix4() },
    uSun: { value: sun },
    /** 0 the middle of the day, 1 the sun on the horizon, 2 the first stars. */
    uDusk: { value: 0 },
    /** Where the ink went, and how far it has soaked: blue above nothing, red below it. */
    uStains: { value: Array.from({ length: STAINS }, () => new THREE.Vector4()) },
  };
  return {
    casters,
    uniforms,
    sun,
    /** `over` from one shoulder to the other, by way of the top of the sky, and `down` to the evening. */
    turn(over: number, down: number) {
      sun.lerpVectors(RIGHT, LEFT, over);
      sun.y += 0.5 * Math.sin(over * Math.PI);
      sun.lerp(EVENING, down);
      sun.y += 0.5 * Math.sin(down * Math.PI);
      sun.normalize();
    },
    render(renderer: THREE.WebGLRenderer, x: number, z: number) {
      camera.position.copy(sun).multiplyScalar(DEPTH / 2);
      camera.position.x += x;
      camera.position.z += z;
      camera.lookAt(x, 0, z);
      camera.updateMatrixWorld();
      uniforms.uSunView.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      const before = renderer.getRenderTarget();
      const { autoClear } = renderer;
      renderer.autoClear = true;
      renderer.setRenderTarget(target);
      renderer.render(casters, camera);
      renderer.autoClear = autoClear;
      renderer.setRenderTarget(before);
    },
    dispose() {
      // The visible meshes own the geometry and textures, but shadow casters have their own shaders.
      casters.traverse((node) => {
        if (!(node instanceof THREE.Mesh)) return;
        if (node instanceof THREE.InstancedMesh) node.dispose();
        node.material.dispose();
      });
      target.depthTexture?.dispose();
      target.dispose();
    },
  };
}
/** For everything that throws a shadow. */
export const DARK = 'void main() { gl_FragColor = vec4(1.0); }';

export const skyChunk = /* glsl */ `
uniform float uDusk;
uniform vec3 uSun;
const vec3 LOW_SUN = vec3(-0.478, 0.1, -0.872);
vec3 sky(vec3 dir) {
  float up = dir.y;
  float to = max(dot(dir, normalize(mix(uSun, LOW_SUN, min(1.0, uDusk)))), 0.0);
  vec3 day = mix(vec3(0.98, 0.80, 0.60), vec3(0.34, 0.66, 0.74), smoothstep(-0.02, 0.24, up));
  day = mix(day, vec3(0.055, 0.27, 0.43), smoothstep(0.14, 0.85, up));
  day += vec3(1.0, 0.66, 0.34) * (pow(to, 5.0) * 0.34 + pow(to, 60.0) * 0.5);
  vec3 low = mix(vec3(1.05, 0.44, 0.2), vec3(0.44, 0.2, 0.34), smoothstep(-0.02, 0.22, up));
  low = mix(low, vec3(0.045, 0.05, 0.16), smoothstep(0.14, 0.75, up));
  low += vec3(1.0, 0.45, 0.14) * (pow(to, 6.0) * 0.6 + pow(to, 90.0) * 0.8);
  // The last light of the week: a coal-red horizon under the bridge's own night.
  vec3 late = mix(vec3(0.46, 0.165, 0.110), vec3(0.075, 0.045, 0.115), smoothstep(0.0, 0.16, up));
  late = mix(late, vec3(0.0035, 0.0050, 0.0180), smoothstep(0.08, 0.55, up));
  return mix(mix(day, low, smoothstep(0.0, 1.0, uDusk)), late, smoothstep(1.0, 2.0, uDusk));
}`;

/** How paper takes the light. Everything in the town is lit by \`paper\`, whatever is printed on it. */
export const paperChunk = /* glsl */ `
${skyChunk}
uniform highp sampler2D tSunDepth;
uniform sampler2D tFibre;
uniform mat4 uSunView;
const float DEPTH = ${DEPTH.toFixed(1)};
float speckle(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
vec2 vogel(int i, int n, float turn) {
  float a = float(i) * 2.39996323 + turn;
  return vec2(cos(a), sin(a)) * sqrt((float(i) + 0.5) / float(n));
}
// x: sunlight that arrives. y: metres between here and what is in the way.
vec2 sunlight(vec3 world, vec3 n) {
  vec3 p = (uSunView * vec4(world + n * 0.12, 1.0)).xyz * 0.5 + 0.5;
  float rim = max(abs(p.x - 0.5), abs(p.y - 0.5));
  if (rim > 0.495) return vec2(1.0, 99.0);
  float turn = speckle(gl_FragCoord.xy) * 6.2831853;
  float blocker = 0.0, hits = 0.0;
  for (int i = 0; i < 5; i++) {
    float d = textureLod(tSunDepth, p.xy + vogel(i, 5, turn) * 0.007, 0.0).r;
    if (d < p.z - 0.0006) { blocker += d; hits += 1.0; }
  }
  if (hits < 0.5) return vec2(1.0, 99.0);
  float gap = (p.z - blocker / hits) * DEPTH;
  // Everything within a metre is in the dark, so this is nowhere near the edge of a shadow.
  if (hits > 4.5) return vec2(0.0, gap);
  float wide = clamp(gap * 0.014, 0.05, 0.9) / ${(2 * REACH).toFixed(1)};
  float lit = 0.0;
  for (int i = 0; i < 9; i++) lit += step(p.z - 0.0006, textureLod(tSunDepth, p.xy + vogel(i, 9, turn) * wide, 0.0).r);
  return vec2(mix(lit / 9.0, 1.0, smoothstep(0.42, 0.49, rim)), gap);
}
// Paper that has been folded before never lies quite flat again: every scrap of it leans its own way.
vec2 crumpled(vec2 p) {
  vec2 lean = vec2(0.0);
  for (int i = 0; i < 4; i++) {
    float a = float(i) * 0.93 + 0.4;
    vec2 d = vec2(cos(a), sin(a));
    float x = dot(p, d) * (0.31 + 0.17 * float(i)) + 0.7 * sin(dot(p, d.yx) * 0.21 + float(i));
    lean += d * (abs(fract(x) - 0.5) < 0.25 ? 1.0 : -1.0) * (0.55 + 0.45 * sin(floor(x * 2.0 + 0.5) * 2.4 + float(i)));
  }
  return lean * 0.25;
}
struct Fibres { float long1; float tooth; };
// Mulberry fibres as long as a street from far off, and as long as a hand from near by.
Fibres fibresAt(vec2 at, float far) {
  vec2 a = texture2D(tFibre, at / 23.0).rg, b = texture2D(tFibre, at.yx / 3.7 + 0.31).rg;
  float near = exp(-far * 0.05);
  return Fibres(a.r * 0.8 + b.r * near, mix(0.5, b.g, near));
}
uniform vec4 uStains[${STAINS}];
float scatter(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
// A pill is full of ink. It soaks into all the paper that is round it when it bursts, and runs down whatever stands up.
vec3 inked(vec3 base, vec3 world, vec3 n) {
  float steep = 1.0 - smoothstep(0.3, 0.7, abs(n.y));
  for (int i = 0; i < ${STAINS}; i++) {
    vec4 stain = uStains[i];
    if (stain.w == 0.0) break;
    vec3 d = world - stain.xyz;
    float r = abs(stain.w);
    if (dot(d, d) > r * r * 9.0) continue;
    vec2 q = mix(d.xz, vec2(d.x + d.z, d.y), step(0.5, steep));
    float run = scatter(vec2(floor(q.x * 2.4), stain.x));
    float drip = smoothstep(0.5, 0.2, abs(fract(q.x * 2.4) - 0.5));
    if (d.y < 0.0) d.y /= 1.0 + 2.0 * steep * run * run * drip;
    float a = atan(q.y, q.x);
    float edge = r * (0.86 + 0.13 * sin(a * 5.0 + stain.x) + 0.08 * sin(a * 11.0 + stain.z) + 0.3 * (texture2D(tFibre, q / 9.0).r - 0.3));
    float far = length(d), wet = smoothstep(edge, edge - 0.22, far);
    vec2 cell = floor(q * 1.3), off = fract(q * 1.3) - 0.5;
    float drop = 0.42 * scatter(cell + stain.x) * smoothstep(r * 2.1, r, far);
    wet = max(wet, smoothstep(drop, drop - 0.08, length(off)) * step(0.62, scatter(cell.yx - stain.z)));
    base = mix(base, stain.w > 0.0 ? vec3(0.018, 0.09, 0.34) : vec3(0.64, 0.03, 0.025), wet * (0.84 + 0.14 * smoothstep(edge - 0.7, edge - 0.1, far)));
  }
  return base;
}
vec3 paper(vec3 world, vec3 n, vec3 view, vec2 at, vec3 base, float shut, float thick) {
  base = inked(base, world, n);
  float far = length(cameraPosition - world);
  Fibres f = fibresAt(at, far);
  vec2 lean = crumpled(at) * 0.13 * exp(-far * 0.012);
  vec3 side = normalize(cross(abs(n.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0), n));
  n = normalize(n + (f.tooth - 0.5) * 0.16 * vec3(0.7, 0.0, 0.6) + f.long1 * 0.05 + side * lean.x + cross(n, side) * lean.y);
  vec2 sun = sunlight(world, n);
  float dusk = min(1.0, uDusk), night = clamp(uDusk - 1.0, 0.0, 1.0);
  vec3 warm = mix(vec3(1.58, 1.25, 0.9), vec3(1.7, 0.62, 0.24), dusk) * (1.0 - night);
  float face = dot(n, uSun);
  base *= 0.94 + 0.12 * f.tooth - 0.1 * f.long1;
  vec3 c = base * warm * max(face, 0.0) * sun.x;
  // Sun on the far side of a leaf comes through it, and shows what the leaf is made of.
  float through = max(-face, 0.0) * (sun.y < 90.0 ? smoothstep(4.0, 0.4, sun.y) : 1.0) * (1.0 - thick);
  c += base * base * warm * vec3(0.95, 0.52, 0.24) * through * (0.78 - 0.5 * f.long1);
  vec3 cool = mix(vec3(0.36, 0.52, 0.66), vec3(0.17, 0.12, 0.25), dusk) * mix(1.0, 0.16, night);
  c += base * shut * (cool * (0.62 + 0.38 * n.y) + warm * vec3(0.17, 0.13, 0.09) * (0.62 - 0.38 * n.y));
  // A leaf seen along its face catches the sky.
  c += cool * 0.16 * pow(1.0 - max(dot(n, view), 0.0), 4.0) * shut;
  return c;
}
// Pencilled fold lines, as whoever planned all this drew them: dashes for a valley, dots and dashes for a ridge.
float planned(vec2 p, float every, float soft) {
  float line = 0.0;
  for (int i = 0; i < 3; i++) {
    float a = float(i) * 1.0471976 + 0.26;
    vec2 q = vec2(cos(a) * p.x + sin(a) * p.y, -sin(a) * p.x + cos(a) * p.y);
    float dash = i == 1 ? max(step(0.45, fract(q.y / 2.4)), step(abs(fract(q.y / 2.4) - 0.22), 0.05)) : step(0.4, fract(q.y / 1.7));
    line = max(line, (1.0 - smoothstep(0.035 - soft, 0.05 + soft, abs(fract(q.x / every) - 0.5) * every)) * dash);
  }
  return line * (1.0 - smoothstep(0.08, 0.4, soft));
}
vec3 airy(vec3 c, vec3 world) {
  vec3 d = world - cameraPosition;
  float far = length(d);
  vec3 dir = d / max(far, 0.001);
  return mix(c, sky(vec3(dir.x, max(dir.y, 0.0) + 0.015, dir.z)), 1.0 - exp(-far / 520.0 - far * far / 3.2e5));
}`;
