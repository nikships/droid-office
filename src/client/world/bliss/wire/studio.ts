import * as THREE from 'three';
import { GAUGE, POINTS } from './bend';
import { buildSilver, wireChunk } from './silver';

/** The lamp is this broad, so a shadow is crisp where the wire touches the floor and soft where it is high. */
const LAMPS = 40;
const GLOOM = 24;
/** Points of the wire left out between two corners of its shadow. */
const SKIP = 6;
const SHADE = 2048;

/** What a polished wire sees: a white floor with its own shadow on it, a dark room above, one big window and one tall one. */
export const studioChunk = /* glsl */ `
uniform sampler2D tShade;
uniform vec4 uShade;
uniform vec2 uFall;
uniform vec3 uPaper, uDusk, uShadow, uSunset, uPulseColor;
uniform vec4 uPulse;
uniform float uWarm;
vec2 shadeAt(vec2 xz) {
  vec2 uv = (xz - uShade.xy) / uShade.zw + 0.5;
  vec2 edge = smoothstep(vec2(0.5), vec2(0.44), abs(uv - 0.5));
  return texture2D(tShade, vec2(uv.x, 1.0 - uv.y)).rg * edge.x * edge.y;
}
vec3 paper(vec2 xz) {
  vec2 s = shadeAt(xz);
  float shut = 1.0 - (1.0 - 0.84 * min(s.x, 1.0)) * (1.0 - 0.62 * min(s.y, 1.0));
  float ring = (length(xz - uPulse.xy) - uPulse.z) / (0.35 + uPulse.z * 0.12);
  return mix(uPaper, uShadow, shut) + uPulseColor * uPulse.w * (exp(-ring * ring) + 0.35 * smoothstep(0.6, -1.0, ring));
}
vec3 sweep(vec3 d) {
  float low = max(dot(d, normalize(vec3(-uFall.x, 0.45, -uFall.y))), 0.0);
  return mix(uPaper, uDusk, smoothstep(0.02, 0.62, d.y)) + uSunset * (pow(low, 4.0) + pow(low, 24.0));
}
vec3 around(vec3 p, vec3 d) {
  vec3 room = mix(vec3(0.44, 0.53, 0.70), vec3(0.010, 0.018, 0.050), smoothstep(0.0, 0.34, d.y));
  room = mix(room, mix(vec3(0.86, 0.62, 0.42), vec3(0.120, 0.050, 0.040), smoothstep(0.0, 0.4, d.y)), uWarm);
  room *= 1.0 - 0.8 * smoothstep(-0.1, 0.75, d.z);
  float window = smoothstep(0.0, 0.035, d.y - 0.60) * smoothstep(0.0, 0.05, 0.62 - abs(d.x + 0.28));
  float tall = smoothstep(0.0, 0.03, 0.10 - abs(d.x - 0.74)) * smoothstep(0.0, 0.06, d.y - 0.03) * smoothstep(0.0, 0.05, 0.62 - d.y);
  vec3 lamp = mix(vec3(2.5, 2.7, 3.0), vec3(2.5, 1.85, 1.25), uWarm);
  room += lamp * window + lamp * 0.8 * tall;
  if (d.y > -0.02) return room;
  vec2 hit = p.xz + d.xz * (p.y / -d.y);
  vec3 ground = paper(hit) * mix(1.0, 0.55, smoothstep(2.0, 9.0, length(hit - p.xz)));
  return mix(room, ground, smoothstep(-0.02, -0.10, d.y));
}`;

const finishChunk = /* glsl */ `
vec3 finish(vec3 c, vec3 place, float facing, float mirrored) {
  c *= vec3(0.92, 0.95, 1.0);
  // A black card either side of the lens, as a photographer of silver on white would hang.
  c *= mix(0.03, 1.0, smoothstep(0.12, 0.74, facing));
  return mirrored < 0.0 ? mix(c, uPaper, smoothstep(0.0, 2.6, place.y) * 0.7) : c;
}`;

/** The floor itself, `vec4 floorAt(vec3 place)`. */
export const floorChunk = /* glsl */ `
uniform vec4 uDoor, uDay;
uniform vec2 uDoorway;
float daylight(vec2 xz) {
  vec2 d = xz - uDoor.xy;
  float c = cos(uDoor.z), s = sin(uDoor.z);
  vec2 p = vec2(d.x * c - d.y * s, d.x * s + d.y * c);
  if (p.y < 0.0) return 1.0;
  float k = p.y / (p.y - uDay.z);
  vec2 hit = vec2(p.x + (uDay.x - p.x) * k, uDay.y * k);
  float soft = 0.012 + 0.05 * k;
  float open = smoothstep(soft, -soft, abs(hit.x) - uDoorway.x) * smoothstep(soft, -soft, hit.y - uDoorway.y);
  return max(open * exp(-p.y * 0.05), uDay.w);
}
vec4 floorAt(vec3 place) {
  vec3 eye = place - cameraPosition;
  float away = length(eye);
  eye /= away;
  float glance = pow(1.0 - max(-eye.y, 0.0), 4.0);
  vec3 c = paper(place.xz);
  if (uDoor.w > 0.0) c += c * vec3(0.95, 0.72, 0.36) * uDoor.w * daylight(place.xz);
  c = mix(c, sweep(normalize(vec3(eye.x, 0.0, eye.z))), smoothstep(18.0, 60.0, away));
  return vec4(c, mix(0.94, 0.70, glance));
}`;

/** The wire pressed flat on the floor, once for every part of the lamp. */
function flat(copies: number) {
  const geometry = new THREE.InstancedBufferGeometry();
  const every = SKIP;
  const count = Math.floor((POINTS - 1) / every) + 1;
  const strip = new Float32Array(count * 2 * 3);
  const index = new Uint32Array((count - 1) * 6);
  for (let i = 0; i < count; i++) {
    strip.set([i * every, -1, 0, i * every, 1, 0], i * 6);
    if (i < count - 1) index.set([i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2], i * 6);
  }
  geometry.setAttribute('position', new THREE.BufferAttribute(strip, 3));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  geometry.instanceCount = copies;
  return geometry;
}

const flattenChunk = /* glsl */ `
uniform vec2 uFall;
uniform vec4 uShade;
varying vec2 vWeight;
// Where on the floor a point's shadow falls, for one part of the lamp. The last ${GLOOM} parts are the whole ceiling.
vec2 fallen(vec3 p) {
  float id = float(gl_InstanceID);
  float turn = id * 2.39996323;
  bool lamp = id < ${LAMPS}.0;
  float r = lamp ? sqrt((id + 0.5) / ${LAMPS}.0) * 0.085 : sqrt((id - ${LAMPS}.0 + 0.5) / ${GLOOM}.0) * 1.15;
  vWeight = lamp ? vec2(${(1 / LAMPS).toFixed(6)}, 0.0) : vec2(0.0, ${(1 / GLOOM).toFixed(6)});
  vec2 fall = (lamp ? uFall : uFall * 0.25) + vec2(cos(turn), sin(turn)) * r;
  return p.xz + fall * p.y;
}
vec4 onFloor(vec2 xz) { vec2 q = (xz - uShade.xy) / uShade.zw * 2.0; return vec4(q.x, -q.y, 0.0, 1.0); }`;

export type Mood = { paper: string; dusk: string; shadow: string; warm: number };

/**
 * A white sweep with one length of silver wire on it.
 * `places` is the wire's shape, `POINTS` positions. Call `light` once they are set, before the scene is drawn.
 */
export function buildStudio(mood: Mood, fall: { x: number; z: number }) {
  const shade = new THREE.WebGLRenderTarget(SHADE, SHADE, { type: THREE.HalfFloatType, format: THREE.RGFormat, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
  const uniforms = {
    tShade: { value: shade.texture },
    /** The patch of floor that can hold a shadow: its middle and its size. */
    uShade: { value: new THREE.Vector4(0, 1.2, 20, 20) },
    uFall: { value: new THREE.Vector2(fall.x, fall.z) },
    uPaper: { value: new THREE.Color(mood.paper) },
    uDusk: { value: new THREE.Color(mood.dusk) },
    uShadow: { value: new THREE.Color(mood.shadow) },
    /** A low sun behind the sweep, on the side the shadows run from. */
    uSunset: { value: new THREE.Color(0) },
    uWarm: { value: mood.warm },
    /** Light spreading over the floor: where from (x, z), how far it has got, how strong. */
    uPulse: { value: new THREE.Vector4() },
    uPulseColor: { value: new THREE.Color(0) },
    /** A round piece left out of the floor: its middle (x, z) and its radius. */
    uHole: { value: new THREE.Vector3(0, 0, -1) },
    /** Daylight through a doorway: where the doorway is (x, z), the way it faces, and how strong the light is. */
    uDoor: { value: new THREE.Vector4() },
    /** Where that light comes from, in the doorway's own metres, and how much of the wall round it has gone. */
    uDay: { value: new THREE.Vector4(0, 3, -9, 0) },
    uDoorway: { value: new THREE.Vector2(0.5, 2.2) },
  };
  const silver = buildSilver(studioChunk + finishChunk, uniforms);
  const { line, places } = silver;
  const mirrored = silver.mirrored();
  mirrored.renderOrder = -2;

  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(880, 96).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      vertexShader: 'varying vec3 vPlace; void main() { vPlace = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
varying vec3 vPlace;
uniform vec3 uHole;
${studioChunk}
${floorChunk}
void main() {
  if (distance(vPlace.xz, uHole.xy) < uHole.z) discard;
  gl_FragColor = floorAt(vPlace);
}`,
    }),
  );
  floor.renderOrder = -1;
  const backdrop = new THREE.Mesh(
    new THREE.SphereGeometry(900, 32, 16),
    new THREE.ShaderMaterial({
      uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0); }',
      fragmentShader: `varying vec3 vDir;\n${studioChunk}\nvoid main() { gl_FragColor = vec4(sweep(normalize(vDir)), 1.0); }`,
    }),
  );
  backdrop.renderOrder = -3;

  const casters = new THREE.Scene();
  const adding = { depthTest: false, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendEquation: THREE.AddEquation } as const;
  const shadow = new THREE.Mesh(
    flat(LAMPS + GLOOM),
    new THREE.ShaderMaterial({
      ...adding,
      uniforms: { ...uniforms, tWire: { value: silver.texture } },
      vertexShader: /* glsl */ `
${wireChunk}
${flattenChunk}
void main() {
  int i = int(position.x + 0.5);
  vec2 at = fallen(wireAt(i));
  vec2 d = fallen(wireAt(i + ${SKIP / 2})) - fallen(wireAt(i - ${SKIP / 2}));
  float reach = length(d);
  d = reach > 1e-4 ? d / reach : vec2(1.0, 0.0);
  gl_Position = onFloor(at + vec2(-d.y, d.x) * position.y * ${GAUGE.toFixed(4)});
}`,
      fragmentShader: 'varying vec2 vWeight; void main() { gl_FragColor = vec4(vWeight, 0.0, 1.0); }',
    }),
  );
  casters.add(shadow);
  const scene = [backdrop, mirrored, floor, line];
  for (const mesh of [...scene, shadow]) mesh.frustumCulled = false;
  const group = new THREE.Group();
  group.add(...scene);
  const eye = new THREE.Camera();
  const black = new THREE.Color(0);
  const before = new THREE.Color();

  return {
    group,
    line,
    mirrored,
    places,
    glint: silver.glint,
    hot: silver.hot,
    uniforms,
    casters,
    /** For a solid that should shade the floor as well: a vertex shader that ends with `gl_Position = onFloor(fallen(world))`. */
    casting: { chunk: flattenChunk, state: adding, copies: LAMPS + GLOOM },
    light(renderer: THREE.WebGLRenderer) {
      silver.send();
      const target = renderer.getRenderTarget();
      const { autoClear } = renderer;
      const alpha = renderer.getClearAlpha();
      renderer.getClearColor(before);
      renderer.setClearColor(black, 0);
      renderer.autoClear = true;
      renderer.setRenderTarget(shade);
      renderer.render(casters, eye);
      renderer.setRenderTarget(target);
      renderer.setClearColor(before, alpha);
      renderer.autoClear = autoClear;
    },
    dispose() {
      silver.dispose();
      shade.dispose();
      for (const mesh of [...scene, shadow]) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
    },
  };
}
export type Studio = ReturnType<typeof buildStudio>;
