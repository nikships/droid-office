import * as THREE from 'three';
import { LIGHT_GLSL, SHADOW_GLSL, type LightUniforms } from './light';
import { landGeometry } from './shape';

const vertex = /* glsl */ `#define IN_VERTEX
uniform mat4 shadowMatrix;
varying vec3 vWorld, vUp;
varying vec4 vShade;
${LIGHT_GLSL}
void main() {
  vec3 lift = moundAt(position.xz);
  vWorld = position + vec3(0.0, lift.x, 0.0);
  vUp = normalize(normal + normal.y * vec3(lift.y, 0.0, lift.z));
  vShade = shadowMatrix * vec4(vWorld + vUp * 0.06, 1.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;
const fragment = /* glsl */ `
varying vec3 vWorld, vUp;
varying vec4 vShade;
${LIGHT_GLSL}
${SHADOW_GLSL}
void main() {
  vec2 p = vWorld.xz;
  vec3 away = vWorld - cameraPosition;
  float d = length(away);
  vec3 dir = away / d;
  vec3 n = normalize(vUp);
  float growth = growthAt(p);
  float gust = gustAt(p);
  vec2 wave = waveAt(p);
  // Bare ground, copses and the finest nap are each only paid for where they can be seen.
  vec2 combed = vec2(dot(p, WIND), dot(p, vec2(-WIND.y, WIND.x)));
  // The nap of the grass: long strokes the way the wind lies, finer as you come closer.
  float nap = texture2D(noiseMap, combed * vec2(0.09, 0.11)).a * 0.45 + texture2D(noiseMap, combed * vec2(0.41, 0.53) + 0.3).a * 0.35 + texture2D(noiseMap, combed * 0.023).b * 0.2;
  if (d < 180.0) nap = mix(nap, texture2D(noiseMap, combed * vec2(0.9, 1.9)).b * 0.6 + texture2D(noiseMap, combed * vec2(2.3, 4.1)).a * 0.4, 0.42 * (1.0 - smoothstep(60.0, 180.0, d)));
  float far = smoothstep(3.0, 60.0, d);
  float grazing = pow(1.0 - max(dot(n, -dir), 0.0), 3.0);

  vec3 color = fieldAt(p);
  // Past the hill: hedges and copses, then only the shapes of the ridges.
  float wild = smoothstep(260.0, 700.0, length(p));
  if (wild > 0.0) {
    float scrub = smoothstep(0.56, 0.68, texture2D(noiseMap, p * 0.0033 + 0.7).g * 0.6 + texture2D(noiseMap, p * 0.013).b * 0.4);
    color = mix(color, vec3(0.022, 0.075, 0.018), scrub * wild * 0.85);
  }
  color *= mix(1.0, 0.55 + 0.90 * nap, 0.85 - 0.4 * smoothstep(80.0, 500.0, d));
  color = awake(color, wave);
  // From above you look down between the blades; from low you see only their tips.
  float open = mix(0.80, 1.02, grazing);
  if (far < 1.0) open = mix(0.26 + 0.26 * texture2D(noiseMap, p * 1.7).b, open, far);
  float sun = sunAt(vShade) * cloudShade(p);
  vec3 lit = color * lightOn(n, sun) * open;
  lit += color * LEAF_GLOW * sunColor * throughLeaf(dir) * sun * 0.72 * far;
  lit += (sunColor * 0.055 * sun + fillColor * 0.05) * (gust * 1.3 + 0.25) * grazing * far;
  lit += CREST * lightOn(n, sun) * wave.x * 0.30 * mix(0.3, 1.0, far) * (0.75 + 0.5 * nap);
  lit += rimLight(n, dir, 0.55 + 0.9 * nap);
  if (growth < 1.0) {
    vec2 lump = vec2(texture2D(noiseMap, p * 0.33).b, texture2D(noiseMap, p * 0.33 + 0.5).b) - 0.5;
    lit = mix(soilAt(p) * lightOn(normalize(n + vec3(lump.x, 0.0, lump.y) * 0.9), sun), lit, growth);
  }
  lit *= underfoot(p);
  gl_FragColor = vec4(throughAir(lit, vWorld), 1.0);
}`;

export async function buildLand(u: LightUniforms): Promise<THREE.Group> {
  const group = new THREE.Group();
  const material = new THREE.ShaderMaterial({ vertexShader: vertex, fragmentShader: fragment, uniforms: u });
  for (const geometry of await landGeometry()) {
    // Room for a mound to come up in.
    geometry.boundingBox!.max.y += 40;
    geometry.boundingBox!.getBoundingSphere(geometry.boundingSphere!);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.renderOrder = 1;
    group.add(mesh);
  }
  return group;
}

/** The shadow map is drawn after update() and before the first mesh, so this is the earliest it can be read. */
export function readShadow(u: LightUniforms, sun: THREE.DirectionalLight) {
  const map = sun.castShadow ? sun.shadow.map : null;
  u.shadowOn.value = map ? 1 : 0;
  if (!map) return;
  u.shadowMap.value = map.depthTexture;
  u.shadowMatrix.value.copy(sun.shadow.matrix);
}
