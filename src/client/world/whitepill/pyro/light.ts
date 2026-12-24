import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { copies, glowing, piece, RIG_GLSL, strip, type RigUniforms } from './rig';

const LAMPS = 20;
const FANS = 4;
const RAYS = 15;

// Lamps stand in a horseshoe behind and beside the stage. On every clap they
// swing to a new formation and arrive hard, as an operator's cue would.
const AIM = /* glsl */ `
vec3 lampBase(float id, out float u) {
  u = (id / ${(LAMPS - 1).toFixed(1)}) * 2.0 - 1.0;
  float a = PI + u * 1.95;
  float r = uSpan * (0.5 + 0.05 * hash1(id * 3.1));
  return vec3(sin(a) * r * 1.12, 0.0, cos(a) * r);
}
vec3 formation(float k, float id, float u, vec3 base) {
  float pick = floor(hash1(k * 1.7) * 6.0);
  float wobble = hash1(id + k * 7.0) - 0.5;
  if (pick < 1.0) return normalize(vec3(u * 1.25, 1.0, -0.15 + 0.1 * wobble));
  if (pick < 2.0) return normalize(vec3(-u * 0.95, 1.0, 0.2));
  if (pick < 3.0) return normalize(vec3(hash1(k) > 0.5 ? 0.62 : -0.62, 1.0, 0.1 * wobble));
  if (pick < 4.0) return normalize(vec3(u * 0.12, 1.0, 0.1));
  if (pick < 5.0) return normalize(vec3(0.0, uSpan * 1.05, 0.0) - base);
  return normalize(vec3(sin(id * 2.4) * 0.6, 0.8, 0.75));
}
vec3 aim(float id, float u, vec3 base) {
  float every = mix(2.0, 8.0, uSoft);
  float q = (uBeat - 1.0) / every;
  float k = floor(q), e = q - k;
  float arrive = mix(1.0 - exp(-7.5 * max(0.0, e - 0.04 * hash1(id * 5.3))), smoothstep(0.0, 1.0, e), uSoft);
  vec3 d = mix(formation(k - 1.0, id, u, base), formation(k, id, u, base), arrive);
  d.xz += 0.05 * vec2(sin(uTime * 0.7 + id), cos(uTime * 0.6 + id * 1.7));
  return normalize(mix(normalize(d), normalize(uAimed.xyz - uCenter - base), uAimed.w));
}
float hit(float id) {
  float mine = mod(id + floor((uBeat - 1.0) / 2.0), 2.0);
  return 0.3 + uClap * mix(0.45, 1.25, mine) + uKick * 0.25 + 0.25 * uAimed.w;
}
vec3 toneOf(float id) { return uTones[int(mod(id * 3.0 + floor(id / 5.0), 4.0))]; }
`;

export function buildLight(uniforms: RigUniforms) {
  const shape = strip(6);
  const beams = piece(
    copies(shape, LAMPS, 3),
    glowing(
      uniforms,
      /* glsl */ `${AIM}
varying vec3 vTone, vAt; varying float vAcross, vHalf, vAlong, vBright;
void main() {
  float u;
  vec3 base = lampBase(aId, u);
  vec3 dir = aim(aId, u, base);
  vec3 foot = onLand(base + uCenter) + (vec3(0.0, 0.62, 0.0) + dir * 0.34) * uScale;
  float reach = 3.1 * uSpan;
  float t = position.y * position.y;
  vHalf = 0.19 * uScale + t * reach * 0.075;
  vec3 at = foot + dir * reach * t;
  vec3 look = normalize(at - eyeAt());
  vec3 across = cross(dir, look);
  float turned = length(across);
  vAcross = position.x * vHalf;
  vAlong = t;
  vAt = at + across / max(turned, 0.001) * vAcross;
  vTone = toneOf(aId);
  vBright = uBeams * hit(aId) * smoothstep(0.03, 0.35, turned);
  gl_Position = vBright < 0.002 ? GONE : toClip(vAt);
}`,
      /* glsl */ `varying vec3 vTone, vAt; varying float vAcross, vHalf, vAlong, vBright; uniform float uTime, uScale, uLight;
void main() {
  float s = clamp(vAcross / vHalf, -1.0, 1.0);
  float body = pow(1.0 - s * s, 1.6);
  float core = exp(-s * s * 14.0);
  // Haze hanging in the air, drifting through the light.
  vec3 q = vAt * 0.32 / uScale + vec3(uTime * 0.22, -uTime * 0.1, 0.0);
  float haze = sin(q.x + 1.7 * sin(q.y * 0.9)) * sin(q.y * 1.1 + 1.3 * sin(q.z)) * sin(q.z * 0.8 + q.x * 0.7);
  haze = 0.78 + 0.42 * haze;
  float fall = pow(clamp(1.0 - vAlong, 0.0, 1.0), 1.7) * (0.3 / (0.12 + vHalf / uScale));
  vec3 c = vTone * body * haze + mix(vTone, vec3(1.0, 0.95, 0.85), 0.6) * core * 0.9;
  gl_FragColor = vec4(c * fall * vBright * (0.95 + 1.7 * uLight), 1.0);
}`,
    ),
    8,
  );

  const can = (() => {
    const mark = (geometry: THREE.BufferGeometry, part: number) => {
      const plain = geometry.toNonIndexed();
      geometry.dispose();
      plain.deleteAttribute('uv');
      return plain.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(plain.attributes.position.count).fill(part), 1));
    };
    const profile = [
      [0, -0.3],
      [0.1, -0.3],
      [0.15, -0.22],
      [0.17, 0.2],
      [0.21, 0.3],
      [0.21, 0.34],
      [0.18, 0.34],
    ].map(([x, y]) => new THREE.Vector2(x, y));
    const parts = [mark(new THREE.LatheGeometry(profile, 16), 0), mark(new THREE.CircleGeometry(0.18, 16).rotateX(-Math.PI / 2).translate(0, 0.33, 0), 1), mark(new THREE.CylinderGeometry(0.22, 0.27, 0.12, 14).translate(0, 0.06, 0), 2)];
    for (const side of [-1, 1]) parts.push(mark(new THREE.BoxGeometry(0.03, 0.62, 0.07).translate(side * 0.24, 0.38, 0), 2));
    const merged = mergeGeometries(parts);
    for (const part of parts) part.dispose();
    return merged;
  })();
  const lamps = piece(
    copies(can, LAMPS, 5),
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: /* glsl */ `${RIG_GLSL}
attribute float aId, aPart; ${AIM}
varying vec3 vNormal2, vTone; varying float vPart, vHot;
void main() {
  float u;
  vec3 base = lampBase(aId, u);
  vec3 dir = aim(aId, u, base);
  vec3 side = normalize(cross(dir, vec3(0.0, 0.05, 1.0)));
  mat3 tilt = mat3(side, dir, cross(side, dir));
  vec3 p = aPart > 1.5 ? position : tilt * position + vec3(0.0, 0.62, 0.0);
  vNormal2 = aPart > 1.5 ? normal : tilt * normal;
  vPart = aPart; vTone = toneOf(aId); vHot = uBeams * hit(aId);
  gl_Position = uBeams < 0.01 ? GONE : toClip(onLand(base + uCenter) + p * uScale);
}`,
      fragmentShader: /* glsl */ `varying vec3 vNormal2, vTone; varying float vPart, vHot; uniform float uLight;
void main() {
  vec3 n = normalize(vNormal2);
  float sun = max(0.0, dot(n, normalize(vec3(-0.5, 0.75, 0.45))));
  vec3 metal = vPart > 1.5 ? vec3(0.035, 0.025, 0.03) : vec3(0.38, 0.2, 0.06);
  vec3 c = metal * (0.12 + uLight * (0.35 + 0.9 * sun)) + metal * pow(sun, 18.0) * uLight * 2.0;
  if (vPart > 0.5 && vPart < 1.5) c = mix(vTone, vec3(1.0, 0.96, 0.88), 0.6) * (0.4 + 4.0 * vHot);
  gl_FragColor = vec4(c, 1.0);
}`,
    }),
    0,
  );

  const card = new THREE.PlaneGeometry(2, 2);
  const flares = piece(
    copies(card, LAMPS, 5),
    glowing(
      uniforms,
      /* glsl */ `${AIM}
varying vec2 vAt; varying vec3 vTone;
void main() {
  float u;
  vec3 base = lampBase(aId, u);
  vec3 dir = aim(aId, u, base);
  vec3 lens = onLand(base + uCenter) + (vec3(0.0, 0.62, 0.0) + dir * 0.36) * uScale;
  vec3 toEye = eyeAt() - lens;
  float facing = max(0.0, dot(normalize(toEye), dir));
  float bright = uBeams * hit(aId) * (0.22 + 1.5 * pow(facing, 5.0));
  vec4 view = modelViewMatrix * vec4(lens + normalize(toEye) * 0.25 * uScale, 1.0);
  view.xy += position.xy * uScale * (0.7 + 1.5 * pow(facing, 5.0));
  vAt = position.xy;
  vTone = toneOf(aId) * bright;
  gl_Position = bright < 0.01 ? GONE : projectionMatrix * view;
}`,
      /* glsl */ `varying vec2 vAt; varying vec3 vTone;
void main() {
  float d = length(vAt);
  if (d > 1.0) discard;
  float f = pow(1.0 - d, 3.0) + 0.6 * exp(-d * d * 60.0) + 0.25 * exp(-abs(vAt.y) * 40.0) * pow(1.0 - d, 2.0);
  gl_FragColor = vec4(vTone * f * 1.6, 1.0);
}`,
    ),
    9,
  );

  const FAN = /* glsl */ `
vec3 fanBase(float fan) { return vec3((fan < 2.0 ? -1.0 : 1.0) * (mod(fan, 2.0) < 1.0 ? 0.52 : 0.24) * uSpan, mod(fan, 2.0) < 1.0 ? 1.0 : 0.6, -0.42 * uSpan); }
vec3 fanRay(float fan, float a) {
  float side = fan < 2.0 ? -1.0 : 1.0;
  float bar = uBeat / 8.0, k = floor(bar);
  float turn = smoothstep(0.0, 0.2, bar - k);
  float open = mix(0.35 + 0.75 * hash1(k - 1.0), 0.35 + 0.75 * hash1(k), turn);
  float lift = mix(0.34 + 0.6 * hash1(k * 3.0 - 3.0 + mod(fan, 2.0)), 0.34 + 0.6 * hash1(k * 3.0 + mod(fan, 2.0)), turn) + 0.1 * sin(uTime * 0.5 + fan);
  float roll = side * (0.25 + 0.3 * sin(uBeat * PI / 16.0 + mod(fan, 2.0) * 1.5));
  vec2 f = vec2(sin(a * open - side * 0.35), cos(a * open - side * 0.35));
  vec3 d = vec3(f.x, 0.0, f.y);
  d.y += f.x * roll;
  d = vec3(d.x, d.y * cos(lift) + d.z * sin(lift), d.z * cos(lift) - d.y * sin(lift));
  return normalize(d);
}
vec3 fanTone(float fan) { return mod(fan, 2.0) < 1.0 ? uTones[3] : uTones[0]; }`;
  const rays = piece(
    copies(shape, FANS * RAYS, 9),
    glowing(
      uniforms,
      /* glsl */ `${FAN}
varying vec3 vTone; varying float vAcross, vAlong;
void main() {
  float fan = floor(aId / ${RAYS.toFixed(1)}), j = mod(aId, ${RAYS.toFixed(1)});
  float a = (j / ${(RAYS - 1).toFixed(1)}) * 2.0 - 1.0;
  vec3 dir = fanRay(fan, a);
  float t = position.y * position.y;
  vec3 at = onLand(fanBase(fan) + uCenter) + dir * t * uSpan * 3.4;
  vec3 away = at - eyeAt();
  vec3 across = cross(dir, normalize(away));
  float px = pixelAt(length(away));
  float half1 = max(0.035 * uScale, px * 1.6);
  // Rays wink in a chase, never all at once.
  float chase = 0.45 + 0.55 * smoothstep(-0.2, 0.6, sin(a * 5.0 * (fan < 2.0 ? 1.0 : -1.0) + uBeat * PI));
  vTone = fanTone(fan) * uLasers * mix(chase, 0.6, uSoft) * min(1.0, 0.05 * uScale / half1) * (0.75 + 0.6 * uKick);
  vAcross = position.x; vAlong = t;
  gl_Position = uLasers < 0.01 ? GONE : toClip(at + normalize(across + 1e-5) * position.x * half1);
}`,
      /* glsl */ `varying vec3 vTone; varying float vAcross, vAlong;
void main() {
  float s = max(0.0, 1.0 - abs(vAcross));
  gl_FragColor = vec4((vTone * s * s * 2.6 + vec3(1.0, 0.95, 0.88) * pow(s, 6.0) * dot(vTone, vec3(0.5))) * pow(clamp(1.0 - vAlong, 0.0, 1.0), 0.8), 1.0);
}`,
    ),
    8,
  );
  const sheet = new THREE.PlaneGeometry(2, 1, 14, 3).translate(0, 0.5, 0);
  const sheets = piece(
    copies(sheet, FANS, 9),
    glowing(
      uniforms,
      /* glsl */ `${FAN}
varying vec3 vTone, vAt; varying float vAlong, vAcross;
void main() {
  vec3 dir = fanRay(aId, position.x);
  vAlong = position.y; vAcross = position.x;
  vAt = onLand(fanBase(aId) + uCenter) + dir * position.y * position.y * uSpan * 1.9;
  vTone = fanTone(aId) * uLasers;
  gl_Position = uLasers < 0.01 ? GONE : toClip(vAt);
}`,
      /* glsl */ `varying vec3 vTone, vAt; varying float vAlong, vAcross; uniform float uTime, uScale;
void main() {
  // Smoke curling through a sheet of light.
  vec2 q = vAt.xz * 0.42 / uScale + vec2(uTime * 0.35, uTime * 0.2);
  q += 1.3 * vec2(sin(q.y * 0.8 + uTime * 0.3), sin(q.x * 0.7 - vAt.y * 0.5));
  q += 0.6 * vec2(sin(q.y * 1.9), sin(q.x * 2.3 + uTime * 0.4));
  float smoke = 0.5 + 0.5 * sin(q.x) * sin(q.y);
  float f = smoke * smoke * max(0.0, 1.0 - vAcross * vAcross) * pow(clamp(1.0 - vAlong, 0.0, 1.0), 1.5) * smoothstep(0.0, 0.08, vAlong);
  gl_FragColor = vec4(vTone * f * 0.3, 1.0);
}`,
    ),
    7,
  );
  return {
    meshes: [lamps, beams, flares, sheets, rays],
    shared: [shape, can, card, sheet],
    show() {
      lamps.visible = beams.visible = flares.visible = uniforms.uBeams.value > 0.01;
      rays.visible = sheets.visible = uniforms.uLasers.value > 0.01;
    },
  };
}
