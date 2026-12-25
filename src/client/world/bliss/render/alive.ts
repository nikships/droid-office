import * as THREE from 'three';
import { seeded } from '../../concert/crowd/seating';
import { breathe } from '../../concert/turns';
import { LIGHT_GLSL } from '../hill/light';
import { heightAt } from '../hill/shape';
import { ramp } from '../score';
import { BROW, DOUBLINGS, FOOT, spread } from './course';
import { COLORS_GLSL, FIELD_GLSL, type Field } from './field';

const MOTES = 1500;
/** Droids in the valley. */
const FOLK = 10000;
/** Height of the water that stands in the hollows past the hill. */
const LAKE = -9.4;
const COLORS = ['#19b7d4', '#f2b51d', '#e8437f', '#6b5bd6', '#35b34a', '#2f7ae6', '#ff8fb5', '#a4d93a', '#f4f1e6', '#19836f'];
/** The last doubling: the only one that brings anything to life. */
const LAST = DOUBLINGS[7];

/** Everything here shares the light of the hill, and is there once the ground it belongs to is finished. */
const READS = /* glsl */ `#define IN_VERTEX
${LIGHT_GLSL}
${FIELD_GLSL}
float diceAt(float n) { return fract(sin(n * 78.233) * 43758.5453); }`;

type Uniforms = Record<string, THREE.IUniform>;
const instanced = (from: THREE.BufferGeometry, count: number) => {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = from.index;
  for (const [name, attribute] of Object.entries(from.attributes)) geometry.setAttribute(name, attribute);
  geometry.instanceCount = count;
  return geometry;
};
const mesh = (geometry: THREE.BufferGeometry, material: THREE.ShaderMaterialParameters) => {
  const made = new THREE.Mesh(geometry, new THREE.ShaderMaterial(material));
  made.frustumCulled = false;
  return made;
};

/** Pollen, brightest between the eye and the sun. The same few hold for wherever they stand. */
function buildMotes(uniforms: Uniforms) {
  const random = seeded(5);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(Float32Array.from({ length: MOTES * 3 }, random), 3));
  const points = new THREE.Points(
    geometry,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
varying float vBright;
${READS}
void main() {
  const vec3 BOX = vec3(26.0, 9.0, 26.0);
  float id = float(gl_VertexID);
  vec3 drift = vec3(WIND.x, 0.1, WIND.y) * clock * (0.5 + 0.7 * diceAt(id)) + 0.35 * vec3(sin(clock * 0.9 + id), sin(clock * 0.7 + id * 1.7), cos(clock * 0.8 + id * 0.6));
  vec3 p = cameraPosition + (fract(position + (drift - cameraPosition) / BOX) - 0.5) * BOX;
  vec3 away = p - cameraPosition;
  float far = length(away);
  float up = clamp(levelOf(p.xz) - 7.0, 0.0, 1.0);
  vBright = up * smoothstep(13.0, 7.0, far) * smoothstep(0.5, 1.4, far) * (0.12 + 1.6 * pow(max(dot(away / far, sunDir), 0.0), 5.0));
  gl_Position = vBright <= 0.001 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(p, 1.0);
  gl_PointSize = clamp(projectionMatrix[1][1] * 7.0 / far, 2.0, 14.0) * (0.6 + 0.8 * diceAt(id + 9.0));
}`,
      fragmentShader: /* glsl */ `
varying float vBright; uniform vec3 sunColor;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  gl_FragColor = vec4(sunColor * vBright * (smoothstep(1.0, 0.0, d) * 0.35 + smoothstep(0.4, 0.2, d) * 0.5), 1.0);
}`,
    }),
  );
  points.frustumCulled = false;
  points.renderOrder = 1002;
  return points;
}

/** Whether somebody one step under the brow can see a pair of feet there. */
function insight(x: number, z: number, y: number) {
  const eye = { x: FOOT.x, y: heightAt(FOOT.x, BROW) + 1.7, z: BROW };
  for (let k = 0.03; k < 0.98; k += 0.045) if (heightAt(eye.x + (x - eye.x) * k, eye.z + (z - eye.z) * k) > eye.y + (y + 1.5 - eye.y) * k) return false;
  return true;
}
/** The other side of the hill, full of droids on cards. When the light has been over them, every card turns round and somebody is there. */
async function buildFolk(uniforms: Uniforms) {
  const random = seeded(2001);
  const at = new Float32Array(FOLK * 4);
  const own = new Float32Array(FOLK * 4);
  const color = new THREE.Color();
  for (let i = 0, tries = 0; i < FOLK; tries++) {
    if (tries % 64 === 0) await breathe();
    const turn = (random() - 0.5) * 2.5;
    const off = 44 + 330 * random() ** 1.25;
    const [x, z] = [FOOT.x + Math.sin(turn) * off, BROW - Math.cos(turn) * off];
    const y = heightAt(x, z);
    if (tries < FOLK * 12 && (y < LAKE + 0.6 || !insight(x, z, y))) continue;
    at.set([x, y, z, 1.6 + 0.5 * random()], i * 4);
    color.set(COLORS[Math.floor(random() * COLORS.length)]);
    own.set([color.r, color.g, color.b, random()], i * 4);
    i++;
  }
  const geometry = instanced(new THREE.PlaneGeometry(1.1, 1.25).translate(0, 0.6, 0), FOLK);
  geometry.setAttribute('aAt', new THREE.InstancedBufferAttribute(at, 4));
  geometry.setAttribute('aOwn', new THREE.InstancedBufferAttribute(own, 4));
  return mesh(geometry, {
    uniforms,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
uniform float beat;
attribute vec4 aAt, aOwn;
varying vec2 vUv2; varying vec3 vAt, vPaint; varying float vReal, vSeed, vLevel;
${READS}
void main() {
  float level = levelOf(aAt.xz);
  float k = clamp(level - 7.0, 0.0, 1.0);
  // Half way round is where one side ends and the other begins.
  float turned = cos(k * 3.14159);
  vReal = step(turned, 0.0); vSeed = aOwn.w; vPaint = aOwn.rgb; vLevel = level;
  vUv2 = position.xy;
  vec3 to = cameraPosition - aAt.xyz;
  vec2 side = normalize(vec2(to.z, -to.x));
  float hop = vReal * abs(sin((beat + 0.25 * aOwn.w) * 3.14159)) * (0.1 + 0.32 * aOwn.w);
  vec3 p = aAt.xyz + vec3(side.x, 0.0, side.y) * position.x * aAt.w * abs(turned) + vec3(0.0, position.y * aAt.w + hop + 0.5 * sin(k * 3.14159), 0.0);
  vAt = p;
  gl_Position = level < 2.6 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(p, 1.0);
}`,
    fragmentShader: /* glsl */ `#define IN_VERTEX
uniform float beat;
varying vec2 vUv2; varying vec3 vAt, vPaint; varying float vReal, vSeed, vLevel;
${LIGHT_GLSL}
${COLORS_GLSL}
float box(vec2 p, vec2 half_, float r) { vec2 d = abs(p) - half_ + r; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r; }
float limb(vec2 p, vec2 a, vec2 b, float r) { vec2 q = b - a; return length(p - a - q * clamp(dot(p - a, q) / dot(q, q), 0.0, 1.0)) - r; }
void main() {
  vec2 p = vUv2, m = vec2(abs(p.x), p.y);
  float wave = vReal * sin(beat * 3.14159 + vSeed * 9.0);
  float body = box(p - vec2(0.0, 0.46), vec2(0.15, 0.17), 0.07);
  float legs = limb(m, vec2(0.075, 0.27), vec2(0.085, 0.04), 0.045);
  float head = box(p - vec2(0.0, 0.81), vec2(0.21, 0.155), 0.09);
  float arms = limb(m, vec2(0.17, 0.58), vec2(0.33, mix(0.40, 0.92 + 0.07 * wave, vReal)), 0.036);
  float tip = min(limb(p, vec2(0.0, 0.95), vec2(0.0, 1.04), 0.012), length(p - vec2(0.0, 1.06)) - 0.034);
  float all = min(min(body, legs), min(min(head, arms), tip));
  float blur = fwidth(p.x);
  if (vReal < 0.5) {
    // Printed on card, in one colour, with a margin and a foot to stand on.
    if (min(all - 0.05, box(p - vec2(0.0, 0.0), vec2(0.3, 0.05), 0.02)) > 0.0) discard;
    vec3 card = mix(vec3(0.62, 0.66, 0.72), vec3(0.94, 0.95, 0.97), smoothstep(-blur, blur, all));
    card = inColors(card * 0.9, vLevel, floor(gl_FragCoord.xy * 0.5));
    gl_FragColor = vec4(vLevel < 3.5 ? card : throughAir(card * lightOn(vec3(0.0, 1.0, 0.0), 1.0) * 0.62, vAt), 1.0);
    return;
  }
  if (all > 0.0) discard;
  vec3 c = vPaint;
  if (legs < min(body, head)) c *= 0.32;
  c = mix(c, vPaint * 1.25 + 0.06, smoothstep(blur, -blur, box(p - vec2(0.0, 0.5), vec2(0.075, 0.06), 0.02)));
  float visor = box(p - vec2(0.0, 0.80), vec2(0.165, 0.095), 0.06);
  c = mix(c, vec3(0.012, 0.016, 0.028), smoothstep(blur, -blur, visor));
  vec3 n = normalize(vec3(p.x * 2.6, 0.55 + p.y * 0.4, 0.8));
  vec3 lit = c * lightOn(n, 1.0);
  float eyes = length(vec2(m.x - 0.07, (p.y - 0.80) * 0.8)) - 0.026;
  lit += vec3(0.55, 0.95, 1.0) * 1.6 * smoothstep(blur, -blur, eyes);
  lit += vPaint * sunColor * throughLeaf(normalize(vAt - cameraPosition)) * 0.35 * smoothstep(-0.05, 0.0, all);
  gl_FragColor = vec4(throughAir(lit, vAt), 1.0);
}`,
  });
}

/** What stood in the hollows as a sheet of blue is wet. */
function buildLake(uniforms: Uniforms) {
  const geometry = new THREE.RingGeometry(40, 1500, 72, 14).rotateX(-Math.PI / 2).translate(0, LAKE, 0);
  return mesh(geometry, {
    uniforms,
    vertexShader: /* glsl */ `varying vec3 vAt; void main() { vAt = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `varying vec3 vAt;
${LIGHT_GLSL}
${FIELD_GLSL}
${COLORS_GLSL}
void main() {
  float level = levelOf(vAt.xz);
  if (level < 7.0) {
    vec3 c = level < 3.5 ? inColors(vec3(0.03, 0.16, 0.72), level, floor(vAt.xz / 1.6)) : throughAir(vec3(0.05, 0.22, 0.74) * lightOn(vec3(0.0, 1.0, 0.0), 1.0) * 0.6, vAt);
    gl_FragColor = vec4(c, 1.0);
    return;
  }
  vec3 away = vAt - cameraPosition;
  float far = length(away);
  vec3 dir = away / far;
  vec2 a = texture2D(noiseMap, vAt.xz * 0.034 + WIND * clock * 0.021).rg - 0.5, b = texture2D(noiseMap, vAt.xz * 0.13 - WIND.yx * clock * 0.045).gb - 0.5;
  vec3 n = normalize(vec3((a.x + b.x) * 0.16, 1.0, (a.y + b.y) * 0.16));
  vec3 r = reflect(dir, n);
  r.y = abs(r.y);
  float skin = 0.06 + 0.94 * pow(1.0 - max(dot(-dir, n), 0.0), 4.0);
  vec3 c = mix(vec3(0.012, 0.07, 0.10) * (fillColor + sunColor * 0.5), skyAt(r), skin);
  // Every ripple that happens to be tipped the right way has a sun in it.
  float glint = pow(max(dot(normalize(vec3(r.x, r.y * 0.45, r.z)), normalize(vec3(sunDir.x, sunDir.y * 0.45, sunDir.z))), 0.0), 90.0);
  float spark = step(0.62, fract(sin(dot(floor(vAt.xz * 1.3), vec2(12.98, 78.23)) + floor(clock * 7.0)) * 43758.5));
  c += glowColor * glint * (0.7 + 5.0 * spark);
  c += vec3(1.0, 0.95, 0.85) * smoothstep(8.0, 7.6, level) * 0.7;
  gl_FragColor = vec4(throughAir(c, vAt), 1.0);
}`,
  });
}

/** The last sample of the picture goes over the country as a wall of light, and leaves everything behind it alive. */
function buildWall(uniforms: Uniforms) {
  const wall = mesh(new THREE.CylinderGeometry(1, 1, 1, 128, 1, true).translate(0, 0.5, 0), {
    uniforms: { ...uniforms, strength: { value: 0 }, high: { value: 1 } },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `varying vec2 vWall; varying vec3 vFrom; void main() { vWall = uv; vFrom = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `varying vec2 vWall; varying vec3 vFrom;
uniform float strength, high; uniform sampler2D noiseMap; uniform float clock;
void main() {
  float a = atan(vFrom.z, vFrom.x) * 1.9099;
  float streak = texture2D(noiseMap, vec2(a, vWall.y * 0.05 - clock * 0.4)).g * 0.6 + texture2D(noiseMap, vec2(a * 3.0, vWall.y * 0.11 - clock * 0.7)).b * 0.4;
  float up = 1.0 - vWall.y;
  float c = up * up * (0.35 + 1.5 * smoothstep(0.35, 0.75, streak)) + 1.6 * pow(up, 14.0);
  gl_FragColor = vec4(mix(vec3(1.0, 0.80, 0.45), vec3(1.0, 0.98, 0.92), up) * c * strength, 1.0);
}`,
  });
  wall.renderOrder = 1003;
  return wall as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
}

/** Everything on the hill and behind it that only the last doubling brings. */
export async function buildAlive(light: Uniforms, field: Field) {
  const beat = { value: 0 };
  const uniforms: Uniforms = { ...light, ...field.uniforms, beat };
  const group = new THREE.Group();
  const lake = buildLake(uniforms);
  const folk = await buildFolk(uniforms);
  await breathe();
  const motes = buildMotes(uniforms);
  const wall = buildWall(uniforms);
  group.add(lake, folk, wall, motes);
  return {
    group,
    /** `from` is where the wall set out, `level` the least finished the country is anywhere. */
    show(time: number, level: number, from: THREE.Vector4, ground: number) {
      beat.value = (time - LAST) / (DOUBLINGS[7] - DOUBLINGS[6]) / 0.25;
      const age = time - LAST;
      motes.visible = level >= 7;
      folk.visible = level >= 2;
      lake.visible = level >= 1;
      const reach = spread(age);
      wall.visible = level === 7 && age > 0 && reach < 560;
      if (!wall.visible) return;
      const high = 9 + 0.42 * reach;
      wall.position.set(from.x, ground - 3 - 0.12 * reach, from.y);
      wall.scale.set(reach, high, reach);
      wall.material.uniforms.high.value = high;
      // It starts at their own feet, and must not blind them on its way past their eyes.
      wall.material.uniforms.strength.value = 1.15 * ramp(reach, 1.5, 9) * (1 - ramp(reach, 90, 560));
    },
  };
}
