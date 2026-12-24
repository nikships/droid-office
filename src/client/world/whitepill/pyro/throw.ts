import * as THREE from 'three';
import { seeded } from '../../concert/crowd/seating';
import { buildThrowable } from '../../concert/thrown';
import type { Throwable } from '../../concert/viewer';

const BITS = 220;

/** Pills the owner throws: a glowing capsule on an arc, then a small burst of paper and light. */
export function buildThrown(soft: boolean): Throwable {
  const { add, throwable } = buildThrowable(soft, seeded(214));
  const capsule = new THREE.CapsuleGeometry(0.055, 0.12, 4, 12, 1);
  add(
    capsule,
    1,
    /* glsl */ `varying vec3 vNormal2;
void main() {
  int i = int(aSlot + 0.5);
  float t = uTime - uFrom[i].w;
  float a = t * 11.0 + aDice.x * 6.0;
  mat3 turn = mat3(cos(a), sin(a), 0.0, -sin(a), cos(a), 0.0, 0.0, 0.0, 1.0);
  vNormal2 = normalMatrix * (turn * normal);
  bool up = t >= 0.0 && uTime < uVelocity[i].w;
  gl_Position = up ? projectionMatrix * modelViewMatrix * vec4(flight(i, t) + turn * position, 1.0) : GONE;
}`,
    /* glsl */ `varying vec3 vNormal2;
void main() { gl_FragColor = vec4(vec3(1.0, 0.95, 0.86) * (1.3 + 1.5 * max(0.0, normalize(vNormal2).z)), 1.0); }`,
    3,
  );

  // One card a slot is its glow in flight, then the flash it ends in.
  const card = new THREE.PlaneGeometry(2, 2);
  add(
    card,
    1,
    /* glsl */ `varying vec2 vAt; varying float vGlow, vRing;
void main() {
  int i = int(aSlot + 0.5);
  float t = uTime - uFrom[i].w;
  float after = uTime - uVelocity[i].w;
  bool flying = t >= 0.0 && after < 0.0;
  vec3 p = flight(i, flying ? t : uVelocity[i].w - uFrom[i].w);
  vec4 view = modelViewMatrix * vec4(p, 1.0);
  float size = flying ? 0.55 : 1.0 + 3.4 * (1.0 - exp(-8.0 * max(0.0, after)));
  view.xy += position.xy * size;
  vAt = position.xy;
  vGlow = flying ? 0.55 : exp(-6.0 * after) * mix(2.6, 0.4, uSoft);
  vRing = flying ? 0.0 : 1.0;
  gl_Position = t < 0.0 || after > 0.8 ? GONE : projectionMatrix * view;
}`,
    /* glsl */ `varying vec2 vAt; varying float vGlow, vRing;
void main() {
  float r = length(vAt);
  if (r >= 1.0) discard;
  float f = pow(1.0 - r, 3.0) + vRing * 0.5 * exp(-pow((r - 0.8) * 14.0, 2.0));
  gl_FragColor = vec4(vec3(1.0, 0.88, 0.66) * f * vGlow, 1.0);
}`,
    9,
    true,
  );

  const bit = new THREE.PlaneGeometry(2, 2);
  add(
    bit,
    BITS,
    /* glsl */ `varying vec3 vTone; varying vec2 vAt; varying float vSpark;
void main() {
  int i = int(aSlot + 0.5);
  float t = uTime - uVelocity[i].w;
  bool light = aDice.w < 0.45;
  float life = light ? 0.55 + 0.5 * aDice.x : 2.0 + 1.6 * aDice.x;
  vec3 from = flight(i, uVelocity[i].w - uFrom[i].w);
  float h = 2.0 * aDice.y - 1.0, a = aDice.z * 2.0 * PI;
  vec3 dir = vec3(cos(a) * sqrt(1.0 - h * h), h, sin(a) * sqrt(1.0 - h * h));
  float speed = light ? 7.0 + 5.0 * aDice.x : 3.0 + 6.0 * aDice.x;
  float K = light ? 3.0 : 2.6;
  float e = (1.0 - exp(-K * t)) / K;
  // Paper sinks as slowly as the act's gravity lets it.
  float sink = light ? 0.35 * uHow[i].x : 0.11 * uHow[i].x;
  vec3 p = from + (uVelocity[i].xyz * 0.25 + dir * speed) * e - vec3(0.0, sink * (light ? t * t : t - e), 0.0);
  float left = clamp(1.0 - t / life, 0.0, 1.0);
  vSpark = light ? 1.0 : 0.0;
  vAt = position.xy;
  vec4 view;
  if (light) {
    view = modelViewMatrix * vec4(p, 1.0);
    view.xy += position.xy * 0.045 * (0.4 + left);
    vTone = mix(vec3(1.0, 0.5, 0.16), vec3(1.0, 0.92, 0.75), left) * left * 3.2;
  } else {
    p.xz += 0.25 * vec2(sin(t * (2.0 + aDice.x) + aDice.z * 30.0), cos(t * (1.7 + aDice.y) + aDice.x * 30.0)) * min(1.0, t);
    p.y = max(p.y, uHow[i].y + 0.03);
    float s = t * (4.0 + 7.0 * aDice.x) + aDice.y * 6.0;
    vec3 u = vec3(cos(a), 0.0, sin(a)), v = cos(s) * vec3(0.0, 1.0, 0.0) + sin(s) * vec3(-sin(a), 0.0, cos(a));
    p += (u * position.x * 0.035 + v * position.y * 0.055) * smoothstep(0.0, 0.2, left);
    view = modelViewMatrix * vec4(p, 1.0);
    float shade = 0.6 + 0.5 * abs(cos(s));
    float dye = fract(aDice.z * 7.3);
    vTone = (dye < 0.45 ? vec3(1.0, 0.95, 0.86) : dye < 0.7 ? vec3(1.0, 0.62, 0.15) : dye < 0.88 ? vec3(0.9, 0.12, 0.07) : vec3(0.15, 0.5, 0.75)) * shade;
  }
  gl_Position = t < 0.0 || left <= 0.0 ? GONE : projectionMatrix * view;
}`,
    /* glsl */ `varying vec3 vTone; varying vec2 vAt; varying float vSpark;
void main() {
  if (vSpark > 0.5 && dot(vAt, vAt) > 1.0) discard;
  gl_FragColor = vec4(vTone * (vSpark > 0.5 ? 1.5 - dot(vAt, vAt) : 1.0), 1.0);
}`,
    3,
  );

  return throwable;
}
