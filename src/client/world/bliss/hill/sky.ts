import * as THREE from 'three';
import { cloudAtlas, cloudBank, KINDS, TILES } from './clouds';
import { LIGHT_GLSL, type LightUniforms } from './light';

const domeVertex = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
  gl_Position = p.xyww;
}`;
const domeFragment = /* glsl */ `
varying vec3 vDir;
${LIGHT_GLSL}
float hash(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
vec3 starsAt(vec3 dir, float cells, float some, float size, float pixel) {
  vec3 g = dir * cells;
  vec3 cell = floor(g);
  float h = hash(cell);
  vec3 off = vec3(hash(cell + 11.0), hash(cell + 23.0), hash(cell + 37.0)) * 0.6 + 0.2;
  float r = max(size, pixel * cells * 0.75);
  float d = length(fract(g) - off);
  float bright = step(some, h) * pow(fract(h * 91.7), 3.0);
  float twinkle = 0.8 + 0.2 * sin(clock * (2.0 + 4.0 * fract(h * 57.0)) + h * 400.0);
  vec3 tint = mix(vec3(1.0, 0.84, 0.66), vec3(0.72, 0.84, 1.0), fract(h * 31.0));
  return tint * bright * twinkle * exp(-d * d / (r * r)) * (size * size) / (r * r);
}
void main() {
  vec3 dir = normalize(vDir);
  vec3 c = skyAt(dir);
  float up = max(dir.y, 0.0);
  // Ice cloud, combed out by a wind that is nothing to do with the one down here.
  vec2 plane = dir.xz / (up + 0.16);
  vec2 q = mat2(0.86, 0.5, -0.5, 0.86) * plane + vec2(clock * 0.0016, 0.0);
  vec2 bend = vec2(texture2D(noiseMap, q * 0.07).r, texture2D(noiseMap, q * 0.09 + 0.4).r) - 0.5;
  float hair = texture2D(noiseMap, (q + bend * 1.1) * vec2(0.060, 0.115)).a * 0.62 + texture2D(noiseMap, (q + bend * 0.7) * vec2(0.19, 0.31)).a * 0.38;
  float veil = smoothstep(0.40, 0.72, texture2D(noiseMap, q * 0.045 + 0.2).r);
  float ice = smoothstep(0.42, 0.98, hair) * veil * smoothstep(0.03, 0.30, up) * smoothstep(0.05, 0.6, cloudiness);
  vec3 iceLight = sunColor * 0.40 + fillColor * 0.10 + horizonColor * 0.12 + glowColor * pow(max(dot(dir, sunDir), 0.0), 8.0) * 0.6;
  c = mix(c, iceLight * vec3(1.02, 1.0, 0.98), ice * 0.62);
  float toward = dot(dir, sunDir);
  float day = 1.0 - stars;
  float disc = smoothstep(0.99985, 0.99992, toward);
  c += glowColor * disc * 16.0 * smoothstep(0.05, 0.3, day) + glowColor * pow(max(toward, 0.0), 2400.0) * 2.0 * day;
  if (stars > 0.01) {
    float pixel = length(fwidth(dir));
    vec3 pole = normalize(vec3(0.80, 0.50, 0.28));
    float across = dot(dir, pole);
    vec3 along = normalize(dir - pole * across);
    vec2 band = vec2(atan(along.x, along.z) * 0.32, across * 0.5);
    float dust = texture2D(noiseMap, band * 1.1).r * 0.6 + texture2D(noiseMap, band * 3.7 + 0.2).g * 0.4;
    float river = exp(-across * across * 26.0);
    float rift = smoothstep(0.42, 0.66, dust) * exp(-across * across * 160.0);
    vec3 milk = mix(vec3(0.42, 0.50, 0.86), vec3(1.0, 0.86, 0.74), exp(-across * across * 90.0) * 0.6);
    vec3 night = milk * river * (0.30 + 0.75 * dust) * (1.0 - 0.72 * rift) * 0.30;
    night += starsAt(dir, 58.0, 0.55, 0.034, pixel) * 9.0;
    night += starsAt(dir, 131.0, 0.40, 0.045, pixel) * 4.0 * (0.45 + river);
    night += starsAt(dir, 260.0, 0.35, 0.07, pixel) * 2.2 * (0.12 + 1.5 * river * (1.0 - 0.7 * rift));
    c += night * stars * smoothstep(0.0, 0.22, dir.y);
    // The moon: a small lit ball with its seas.
    vec3 mx = normalize(cross(sunDir, vec3(0.0, 1.0, 0.0)));
    vec2 m = vec2(dot(dir, mx), dot(dir, cross(mx, sunDir))) / 0.021;
    float r2 = dot(m, m);
    if (toward > 0.0 && r2 < 1.6) {
      float ball = smoothstep(1.06, 0.94, r2);
      float seas = smoothstep(0.42, 0.62, texture2D(noiseMap, m * 0.11 + 0.62).r);
      float lit = smoothstep(-0.15, 0.5, dot(vec3(m, sqrt(max(1.0 - r2, 0.0))), normalize(vec3(-0.55, 0.35, 0.7))));
      c = mix(c, vec3(0.92, 0.96, 1.0) * (1.5 - 0.5 * seas) * (0.03 + lit), ball * smoothstep(0.55, 1.0, stars));
    }
  }
  gl_FragColor = vec4(c, 1.0);
}`;

const cloudVertex = /* glsl */ `#define IN_VERTEX
attribute vec4 cloud;
attribute vec2 more;
varying vec2 vUv, vAtlas;
varying vec3 vDir;
varying vec4 vSix;
varying vec2 vRest;
varying float vShow;
${LIGHT_GLSL}
void main() {
  // The bank wheels slowly round the hill, and the nearer, higher clouds go fastest.
  float turn = cloud.x + (clock - 165.0) * (0.0009 + 0.0011 * cloud.y);
  float c = cos(cloud.y);
  vec3 dir = vec3(sin(turn) * c, sin(cloud.y), -cos(turn) * c);
  dir = normalize(dir - vec3(cameraPosition.x, max(cameraPosition.y - 10.0, 0.0), cameraPosition.z) / 4200.0);
  vec3 right = normalize(cross(dir, vec3(0.0, 1.0, 0.0)));
  vec3 up = cross(right, dir);
  float flip = sign(cloud.z);
  float half1 = tan(abs(cloud.z) * 0.5);
  vec2 at = position.xy;
  vec3 p = dir + right * at.x * half1 + up * at.y * half1 * 0.5 * more.y;
  vDir = p;
  vUv = vec2(at.x * flip, at.y) * 0.5 + 0.5;
  vAtlas = vec2(mod(cloud.w, 2.0), floor(cloud.w / 2.0 + 0.01));
  vec3 toSun = vec3(dot(sunDir, right) * flip, dot(sunDir, up), dot(sunDir, dir));
  vec3 plus = max(toSun, 0.0), minus = max(-toSun, 0.0);
  vSix = vec4(plus.x, minus.x, plus.y, minus.y) * vec4(plus.x, minus.x, plus.y, minus.y);
  vRest = vec2(minus.z * minus.z, plus.z * plus.z);
  vShow = smoothstep(more.x - 0.001, more.x + 0.05, cloudiness) * smoothstep(0.0, 0.12, cloudiness);
  vec4 q = projectionMatrix * vec4(mat3(viewMatrix) * p, 1.0);
  gl_Position = vShow > 0.0 ? q.xyww : vec4(2.0, 2.0, 2.0, 1.0);
}`;
const cloudFragment = /* glsl */ `
uniform sampler2D atlasA, atlasB;
varying vec2 vUv, vAtlas;
varying vec3 vDir;
varying vec4 vSix;
varying vec2 vRest;
varying float vShow;
${LIGHT_GLSL}
void main() {
  // Slow boil: the edges creep while the mass holds its shape.
  vec2 roll = vec2(texture2D(noiseMap, vUv * vec2(0.9, 0.45) + clock * 0.0035).g, texture2D(noiseMap, vUv * vec2(0.9, 0.45) + 0.5 - clock * 0.003).g) - 0.5;
  vec2 uv = clamp(vUv + roll * vec2(0.010, 0.020), 0.002, 0.998);
  vec2 at = (uv + vAtlas) / vec2(${TILES[0].toFixed(1)}, ${TILES[1].toFixed(1)});
  vec4 a = texture2D(atlasA, at);
  if (a.a < 0.004) discard;
  vec4 b = texture2D(atlasB, at);
  vec3 dir = normalize(vDir);
  float sun = dot(vSix, vec4(a.r, a.g, a.b, b.r)) + b.g * vRest.x + b.b * vRest.y * mix(0.3, 1.15, smoothstep(0.15, 0.75, a.b));
  vec3 day = skyAt(vec3(dir.x, 0.05, dir.z));
  vec3 lit = sunColor * (sun * 0.42 + sun * sun * 0.13);
  lit += (fillColor * 0.52 + zenithColor * 0.10) * a.b + fillColor * 0.20 * (a.r + a.g + b.g) * 0.5;
  lit += (horizonColor * 0.17 + fillColor * 0.05) * b.r;
  // The far ones sit in the same air as the ridges.
  float far = 1.0 - smoothstep(0.03, 0.26, dir.y);
  lit = mix(lit, day, far * 0.5);
  gl_FragColor = vec4(lit, smoothstep((1.0 - vShow) * 0.95, 1.0 - (1.0 - vShow) * 0.02, a.a) * smoothstep(0.0, 0.05, dir.y) * smoothstep(0.0, 0.3, vShow));
}`;

export function buildSky(u: LightUniforms) {
  const group = new THREE.Group();
  const atlas = cloudAtlas();
  const dome = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 3), new THREE.ShaderMaterial({ vertexShader: domeVertex, fragmentShader: domeFragment, uniforms: u, side: THREE.BackSide, depthWrite: false }));
  dome.frustumCulled = false;
  // Last of the solid things, so it is only shaded where it shows.
  dome.renderOrder = 1000;
  const bank = cloudBank();
  const quad = new THREE.InstancedBufferGeometry();
  quad.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  quad.setIndex([0, 1, 2, 0, 2, 3]);
  const rad = Math.PI / 180;
  quad.setAttribute('cloud', new THREE.InstancedBufferAttribute(new Float32Array(bank.flatMap((c) => [c.turn * rad, c.rise * rad, c.size * rad, c.kind % KINDS])), 4));
  quad.setAttribute('more', new THREE.InstancedBufferAttribute(new Float32Array(bank.flatMap((c) => [c.cover, c.squash])), 2));
  quad.instanceCount = bank.length;
  const clouds = new THREE.Mesh(
    quad,
    new THREE.ShaderMaterial({
      vertexShader: cloudVertex,
      fragmentShader: cloudFragment,
      uniforms: { ...u, atlasA: { value: atlas.textures[0] }, atlasB: { value: atlas.textures[1] } },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  clouds.frustumCulled = false;
  clouds.renderOrder = -1000;
  group.add(dome, clouds);
  return { group, bake: (renderer: THREE.WebGLRenderer) => atlas.make(renderer), dispose: () => atlas.dispose() };
}
