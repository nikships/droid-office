import * as THREE from 'three';
import { DOOR, ROOM, SUN } from './sketch';

/** The lamp is this broad, so a shadow is crisp where the line touches the page and soft where it is high. */
const LAMPS = 40;
const GLOOM = 24;
const SHADE = 2048;
export const BLOTS = 6;

/**
 * A white page as big as the world. `paper` is its colour on the ground, `sweep` where it curves up into the sky, and
 * `around` what something polished sees of both. Paint soaks into it from `uWash` and `uSky`, and from the owner's own blots.
 */
export const pageChunk = /* glsl */ `
uniform sampler2D tShade;
uniform vec4 uShade, uPulse, uWash, uBlots[${BLOTS}], uInks[${BLOTS}];
uniform vec2 uFall;
uniform vec3 uPaper, uDusk, uShadow, uPulseColor, uSunny;
uniform float uSky, uRidge;
const vec3 SUNWARD = vec3(${new THREE.Vector3(SUN.at.x, SUN.at.y, SUN.at.z + 40)
  .normalize()
  .toArray()
  .map((n) => n.toFixed(4))
  .join(', ')});
float chance2(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
float cloudy(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(chance2(i), chance2(i + vec2(1.0, 0.0)), f.x), mix(chance2(i + vec2(0.0, 1.0)), chance2(i + 1.0), f.x), f.y);
}
float wet(vec2 p) { return 0.55 * cloudy(p) + 0.3 * cloudy(p * 2.3 + 7.1) + 0.15 * cloudy(p * 5.1 + 3.7); }
// Pigment runs to the rim of wet paint and dries there.
vec4 soaked(float inside, float broad) { return vec4(smoothstep(0.0, 0.22 * broad, inside), exp(-pow(inside / (0.14 * broad) - 0.6, 2.0)), 0.0, 0.0); }
vec3 dyed(vec3 c, vec3 ink, float amount, float rim) { return mix(c, c * ink, amount * 0.9) * (1.0 - 0.2 * rim * amount); }
float splat(vec2 off, float size, float age, float dice) {
  float a = atan(off.y, off.x);
  float grown = size * (1.0 - 0.75 * exp(-age * 14.0));
  float arms = 0.72 + 0.2 * sin(a * 5.0 + dice * 40.0) + 0.16 * sin(a * 9.0 + dice * 90.0) + 0.1 * sin(a * 17.0 + dice * 30.0);
  return grown * arms - length(off);
}
vec2 shadeAt(vec2 xz) {
  vec2 uv = (xz - uShade.xy) / uShade.zw + 0.5;
  vec2 edge = smoothstep(vec2(0.5), vec2(0.42), abs(uv - 0.5));
  return texture2D(tShade, vec2(uv.x, 1.0 - uv.y)).rg * edge.x * edge.y;
}
vec3 painted(vec2 xz) {
  vec3 c = uPaper;
  if (uWash.w > 0.0) {
    float n = wet(xz * 0.11);
    vec4 k = soaked(uWash.z - length(xz - uWash.xy) + (n - 0.5) * 16.0, 9.0);
    c = dyed(c, mix(vec3(0.16, 0.56, 0.09), vec3(0.52, 0.86, 0.2), wet(xz * 0.045 + 3.0)), k.x * uWash.w * (0.78 + 0.3 * n), k.y);
  }
  for (int i = 0; i < ${BLOTS}; i++) {
    if (uBlots[i].w <= 0.0) continue;
    vec4 k = soaked(splat(xz - uBlots[i].xz, uBlots[i].w, uInks[i].w, uBlots[i].x), uBlots[i].w * 0.5);
    c = dyed(c, uInks[i].rgb, k.x, k.y);
  }
  return c;
}
vec3 paper(vec2 xz) {
  vec2 s = shadeAt(xz);
  float shut = 1.0 - (1.0 - 0.84 * min(s.x, 1.0)) * (1.0 - 0.62 * min(s.y, 1.0));
  float ring = (length(xz - uPulse.xy) - uPulse.z) / (0.9 + uPulse.z * 0.12);
  vec3 c = painted(xz);
  return mix(c, c * uShadow, shut) + uPulseColor * uPulse.w * (exp(-ring * ring) + 0.35 * smoothstep(0.6, -1.0, ring));
}
vec3 sweep(vec3 d) {
  vec3 c = mix(uPaper, uDusk, smoothstep(0.02, 0.62, d.y));
  float level = max(length(d.xz), 0.001);
  float toSun = dot(d, SUNWARD);
  if (uSky > 0.0) {
    vec2 q = d.xz / (max(d.y, 0.0) + 0.28);
    float n = wet(q * 1.7 + 2.0);
    vec4 k = soaked(uSky * 2.7 - (1.0 - toSun) + (n - 0.5) * 0.5, 0.5);
    // Where the brush never went, the paper is a cloud.
    float brush = 1.0 - smoothstep(0.52, 0.66, wet(q * vec2(0.8, 1.7) + 9.0)) * smoothstep(0.05, 0.2, d.y);
    c = dyed(c, mix(vec3(0.5, 0.82, 1.0), vec3(0.07, 0.36, 0.95), smoothstep(-0.05, 0.6, d.y + (n - 0.5) * 0.2)), k.x * brush * (0.85 + 0.25 * n), k.y * brush);
    float up = d.y / level, turn = atan(d.x, -d.z);
    float far1 = 0.108 + 0.034 * sin(turn * 3.0 + 0.6) + 0.018 * sin(turn * 7.0 + 2.0);
    float near1 = 0.056 + 0.03 * sin(turn * 4.0 + 2.6) + 0.014 * sin(turn * 9.0);
    float grown = smoothstep(0.0, 0.25, uRidge - abs(turn));
    float px = 0.0016;
    c = mix(c, uPaper * mix(vec3(0.5, 0.82, 0.42), vec3(0.34, 0.7, 0.3), n), smoothstep(px, -px, up - far1) * grown * 0.9);
    c = mix(c, uPaper * mix(vec3(0.36, 0.76, 0.2), vec3(0.5, 0.86, 0.26), n), smoothstep(px, -px, up - near1) * grown);
    float line = max(smoothstep(0.0034, 0.0016, abs(up - far1)), smoothstep(0.0046, 0.0022, abs(up - near1))) * step(abs(turn), uRidge);
    c = mix(c, vec3(0.1, 0.17, 0.3), 0.75 * line * step(near1 - 0.004, up));
  }
  for (int i = 0; i < ${BLOTS}; i++) {
    if (uBlots[i].w >= 0.0) continue;
    vec3 at = uBlots[i].xyz;
    vec3 side = normalize(cross(at, vec3(0.0, 1.0, 0.0)));
    vec4 k = soaked(splat(vec2(dot(d, side), dot(d, cross(side, at))), -uBlots[i].w, uInks[i].w, at.x), -uBlots[i].w * 0.5);
    c = dyed(c, uInks[i].rgb, k.x * step(0.0, dot(d, at)), k.y * step(0.0, dot(d, at)));
  }
  // The light of a press has run past the horizon by now, and goes on up.
  float climbs = (d.y + 0.05 - (uPulse.z - 24.0) * 0.022) / 0.13;
  c += uPulseColor * uPulse.w * 1.3 * exp(-climbs * climbs);
  float glare = max(toSun, 0.0);
  return c + uSunny * (0.5 * pow(glare, 6.0) + 0.9 * pow(glare, 60.0));
}
vec3 around(vec3 p, vec3 d) {
  vec3 room = mix(vec3(0.44, 0.53, 0.70), vec3(0.010, 0.018, 0.050), smoothstep(0.0, 0.34, d.y));
  room *= 1.0 - 0.8 * smoothstep(-0.1, 0.75, d.z);
  room = mix(room, uDusk * 0.8, 0.5 * min(uSky, 1.0));
  float window = smoothstep(0.0, 0.035, d.y - 0.60) * smoothstep(0.0, 0.05, 0.62 - abs(d.x + 0.28));
  float tall = smoothstep(0.0, 0.03, 0.10 - abs(d.x - 0.74)) * smoothstep(0.0, 0.06, d.y - 0.03) * smoothstep(0.0, 0.05, 0.62 - d.y);
  vec3 lamp = vec3(2.5, 2.7, 3.0);
  room += lamp * window + lamp * 0.8 * tall + uSunny * 3.0 * smoothstep(0.96, 0.99, dot(d, SUNWARD));
  if (d.y > -0.02) return room;
  vec2 hit = p.xz + d.xz * (p.y / -d.y);
  vec3 ground = paper(hit) * mix(1.0, 0.55, smoothstep(8.0, 36.0, length(hit - p.xz)));
  return mix(room, ground, smoothstep(-0.02, -0.10, d.y));
}`;

/** The page underfoot, `vec4 floorAt(vec3 place)`: glossy, faintly ruled, and lit through the door while there are walls. */
export const floorChunk = /* glsl */ `
// How far the walls are up, and how far the door is open.
uniform vec2 uRoom;
float daylight(vec2 xz) {
  float back = xz.y - ${DOOR.z.toFixed(1)};
  vec2 out2 = vec2(abs(xz.x) - ${ROOM.half.toFixed(1)}, abs(xz.y - ${((ROOM.front + DOOR.z) / 2).toFixed(2)}) - ${((ROOM.front - DOOR.z) / 2).toFixed(2)});
  float beside = smoothstep(-0.1, 0.1, max(out2.x, out2.y));
  float k = back / (xz.y - ${SUN.at.z.toFixed(1)});
  vec2 hit = vec2(mix(xz.x, ${(SUN.at.x * 0.25).toFixed(1)}, k), ${(SUN.at.y * 0.9).toFixed(1)} * k);
  float soft = 0.05 + 0.6 * max(k, 0.0);
  float through = smoothstep(soft, -soft, abs(hit.x) - ${DOOR.half.toFixed(1)}) * smoothstep(soft, -soft, hit.y - ${DOOR.high.toFixed(1)});
  return mix(1.0, max(beside, through * uRoom.y), uRoom.x);
}
float ruled(float at, float half1, float px) { return smoothstep(half1 + px, half1 - px * 0.3, abs(at)) * min(1.0, half1 / px * 2.0); }
vec4 floorAt(vec3 place) {
  vec3 eye = place - cameraPosition;
  float away = length(eye);
  eye /= away;
  float glance = pow(1.0 - max(-eye.y, 0.0), 4.0);
  vec3 c = paper(place.xz);
  vec2 px = fwidth(place.xz);
  float near = 1.0 - smoothstep(60.0, 160.0, away);
  float row = (fract(place.z / 2.4) - 0.5) * 2.4;
  c = mix(c, c * vec3(0.4, 0.62, 0.95), 0.75 * near * ruled(row, 0.045, px.y));
  c = mix(c, c * vec3(1.0, 0.36, 0.38), 0.75 * near * ruled(place.x + 8.0, 0.055, px.x));
  c *= 0.985 + 0.03 * cloudy(place.xz * 3.0);
  float lit = daylight(place.xz);
  c *= mix(vec3(0.44, 0.53, 0.78), vec3(1.0), lit) + uSunny * 0.36 * lit;
  c = mix(c, sweep(normalize(vec3(eye.x, -eye.y, eye.z))), 0.05 + 0.3 * glance);
  c = mix(c, sweep(normalize(vec3(eye.x, 0.0, eye.z))), smoothstep(90.0, 320.0, away));
  return vec4(c, mix(0.93, 0.74, glance));
}`;

const flattenChunk = /* glsl */ `
uniform vec2 uFall;
uniform vec4 uShade;
varying vec2 vWeight;
// Where on the page a point's shadow falls, for one part of the lamp. The last ${GLOOM} parts are the whole ceiling.
vec2 fallen(vec3 p) {
  float id = float(gl_InstanceID);
  float turn = id * 2.39996323;
  bool lamp = id < ${LAMPS}.0;
  float r = lamp ? sqrt((id + 0.5) / ${LAMPS}.0) * 0.06 : sqrt((id - ${LAMPS}.0 + 0.5) / ${GLOOM}.0) * 1.05;
  vWeight = lamp ? vec2(${(1 / LAMPS).toFixed(6)}, 0.0) : vec2(0.0, ${(1 / GLOOM).toFixed(6)});
  vec2 fall = (lamp ? uFall : uFall * 0.1) + vec2(cos(turn), sin(turn)) * r;
  return p.xz + fall * max(p.y, 0.0);
}
vec4 onFloor(vec2 xz) { vec2 q = (xz - uShade.xy) / uShade.zw * 2.0; return vec4(q.x, -q.y, 0.0, 1.0); }`;

/** Nearly as far as anything is drawn. A seam takes the sky to be further still, so past the rim it would cut a slit along the horizon. */
const RIM = 3900;

export function buildPage() {
  const shade = new THREE.WebGLRenderTarget(SHADE, SHADE, { type: THREE.HalfFloatType, format: THREE.RGFormat, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
  const four = (count: number) => Array.from({ length: count }, () => new THREE.Vector4());
  const uniforms = {
    tShade: { value: shade.texture },
    /** The patch of the page that can hold a shadow: its middle and its size. */
    uShade: { value: new THREE.Vector4(0, 0, 110, 110) },
    /** Which way the light travels per metre it falls. */
    uFall: { value: new THREE.Vector2(0.2, 0.3) },
    uPaper: { value: new THREE.Color() },
    uDusk: { value: new THREE.Color() },
    /** What is left of the page's colour in a shadow. */
    uShadow: { value: new THREE.Color('#7f97c9') },
    uSunny: { value: new THREE.Color(0) },
    /** Green soaking through the page: from where (x, z), how far, how strong. */
    uWash: { value: new THREE.Vector4() },
    /** How far the blue has run round the sky from the sun, 0 to 1, and how far round the hills are drawn, in radians. */
    uSky: { value: 0 },
    uRidge: { value: 0 },
    /** What the owner has thrown: a place on the page and its size, or a direction in the sky and minus its size. With the ink, and how old it is. */
    uBlots: { value: four(BLOTS) },
    uInks: { value: four(BLOTS) },
    /** Light spreading over the page: where from (x, z), how far it has got, how strong. */
    uPulse: { value: new THREE.Vector4() },
    uPulseColor: { value: new THREE.Color('#4dffd0') },
    /** A round piece left out of the page: its middle (x, z) and its radius. */
    uHole: { value: new THREE.Vector3(0, 0, -1) },
    uRoom: { value: new THREE.Vector2() },
  };
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(RIM, 96).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      vertexShader: 'varying vec3 vPlace; void main() { vPlace = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
varying vec3 vPlace;
uniform vec3 uHole;
${pageChunk}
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
      fragmentShader: `varying vec3 vDir;\n${pageChunk}\nvoid main() { gl_FragColor = vec4(sweep(normalize(vDir)), 1.0); }`,
    }),
  );
  backdrop.renderOrder = -3;
  for (const mesh of [floor, backdrop]) mesh.frustumCulled = false;
  const group = new THREE.Group();
  group.add(backdrop, floor);
  /** Whatever shades the page, drawn flat on to it. */
  const casters = new THREE.Scene();
  const eye = new THREE.Camera();
  const black = new THREE.Color(0);
  const before = new THREE.Color();
  return {
    group,
    uniforms,
    casters,
    /** For a caster's own material: a vertex shader that ends with `gl_Position = onFloor(fallen(world))`, and `copies` instances of it. */
    casting: {
      chunk: flattenChunk,
      state: { depthTest: false, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendEquation: THREE.AddEquation } as const,
      fragmentShader: 'varying vec2 vWeight; void main() { gl_FragColor = vec4(vWeight, 0.0, 1.0); }',
      copies: LAMPS + GLOOM,
    },
    light(renderer: THREE.WebGLRenderer) {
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
      shade.dispose();
      for (const mesh of [floor, backdrop]) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
    },
  };
}
export type Page = ReturnType<typeof buildPage>;
