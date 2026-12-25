import * as THREE from 'three';
import { buildThrowable, type Throwable } from '../concert/thrown';
import { seeded } from '../concert/crowd/seating';

/** The copies a window leaves hanging behind it as it flies. */
const COPIES = 12;
const PIXELS = 90;
/** Sizes from the eye at which a window is as big as it gets. Nearer than that it takes up no more of the picture. */
const FULL = 4;
/** Every window still in the air, coming and going smoothly. */
const FLYING = /* glsl */ `float flying() {
  float all = 0.0;
  for (int k = 0; k < uFrom.length(); k++) all += smoothstep(0.0, 0.12, uTime - uFrom[k].w) * (1.0 - smoothstep(0.0, 0.12, uTime - uVelocity[k].w));
  return all;
}
`;

/** Windows the owner throws: each hangs, leaving copies of itself in the air, and closes on the beat into loose pixels. */
export function buildThrown(soft: boolean): Throwable {
  const { add, throwable } = buildThrowable(soft, seeded(2001));
  const card = new THREE.PlaneGeometry(2, 2);
  add(
    card,
    COPIES,
    /* glsl */ `varying vec2 vAt; varying float vShade;
${FLYING}void main() {
  int i = int(aSlot + 0.5);
  float left = uFrom[i].w, burst = uVelocity[i].w;
  // The last copy is the window itself, still flying.
  bool live = aTurn < 0.5;
  float hung = left + aTurn * 0.055;
  float at = live ? min(uTime, burst) : hung;
  vec3 p = flight(i, at - left);
  float t = at - left;
  // Closed from the oldest copy to the newest, each down to a line and then nothing.
  float shut = uTime - burst + 0.012 * (live ? 0.0 : float(${COPIES}) - aTurn);
  // With several in the air the copies close sooner, or whoever keeps clicking sees nothing else.
  if (!live) shut = max(shut, uTime - hung - mix(1.2, 0.1, smoothstep(1.0, 2.6, flying())));
  float thin = 1.0 - smoothstep(0.0, 0.07, shut), narrow = 1.0 - smoothstep(0.05, 0.12, shut);
  float near = clamp(-(modelViewMatrix * vec4(p, 1.0)).z / (uSize * ${FULL.toFixed(1)}), 0.0, 1.0);
  vec2 q = position.xy * vec2(0.48, 0.353) * near * vec2(narrow, max(thin, 0.03));
  float a = (fract(aSlot * 0.618) - 0.5) * 1.2 + t * 5.5, b = t * 7.0;
  mat2 roll = mat2(cos(a), sin(a), -sin(a), cos(a));
  vec3 v = vec3(q.x * cos(b), q.y, q.x * sin(b));
  v.xy = roll * v.xy;
  vec4 view = facing(p, v * seen(p));
  vAt = position.xy;
  vShade = 0.72 + 0.28 * abs(cos(b));
  gl_Position = uTime < left || at > burst || uTime < at || narrow <= 0.0 ? GONE : projectionMatrix * view;
}`,
    /* glsl */ `varying vec2 vAt; varying float vShade;
void main() {
  vec2 p = vAt * vec2(0.34, 0.25);
  vec2 corner = abs(p) - vec2(0.30, 0.21);
  if (p.y > 0.0 && corner.x > 0.0 && corner.y > 0.0 && length(corner) > 0.04) discard;
  float bar = step(0.165, p.y);
  float up = clamp((p.y - 0.165) / 0.085, 0.0, 1.0);
  vec3 tone = mix(vec3(0.05, 0.22, 0.8), vec3(0.16, 0.48, 1.0), smoothstep(0.55, 0.95, up) + 0.35 * smoothstep(0.3, 0.0, up));
  vec2 knob = abs(p - vec2(0.285, 0.207)) - 0.026;
  if (max(knob.x, knob.y) < 0.0) {
    vec2 x = abs(p - vec2(0.285, 0.207));
    tone = abs(x.x - x.y) < 0.006 && x.x < 0.016 ? vec3(1.0) : vec3(0.88, 0.2, 0.1);
  }
  if (abs(p.y - 0.207) < 0.008 && p.x < 0.02 && p.x > -0.3) tone = vec3(0.95);
  float hill = -0.13 + 0.1 * exp(-pow((p.x + 0.08) * 4.5, 2.0));
  vec3 inside = p.y < hill ? mix(vec3(0.14, 0.42, 0.06), vec3(0.42, 0.74, 0.12), smoothstep(-0.25, hill, p.y)) : mix(vec3(0.62, 0.84, 1.0), vec3(0.1, 0.36, 0.92), smoothstep(hill, 0.16, p.y));
  inside += 0.5 * smoothstep(0.05, 0.0, abs(p.y - 0.07 - 0.02 * sin(p.x * 30.0)) + 0.4 * abs(p.x - 0.1));
  bool frame = abs(p.x) > 0.322 || p.y < -0.232;
  gl_FragColor = vec4(mix(frame ? vec3(0.06, 0.26, 0.86) : inside, tone, bar) * vShade * 1.15, 1.0);
}`,
    3,
  );
  add(
    card,
    1,
    /* glsl */ `varying vec2 vAt; varying float vGlow;
void main() {
  int i = int(aSlot + 0.5);
  float after = uTime - uVelocity[i].w;
  vec3 p = flight(i, uVelocity[i].w - uFrom[i].w);
  vec4 view = facing(p, position * seen(p) * (0.4 + 0.75 * (1.0 - exp(-9.0 * max(0.0, after)))));
  vAt = position.xy;
  vGlow = exp(-7.0 * after) * mix(1.7, 0.3, uSoft);
  gl_Position = after < 0.0 || after > 0.7 ? GONE : projectionMatrix * view;
}`,
    /* glsl */ `varying vec2 vAt; varying float vGlow;
void main() {
  float r = length(vAt);
  if (r >= 1.0) discard;
  gl_FragColor = vec4(vec3(0.72, 0.9, 1.0) * (pow(1.0 - r, 3.0) + 0.6 * exp(-pow((r - 0.8) * 16.0, 2.0))) * vGlow, 1.0);
}`,
    9,
    true,
  );
  add(
    card,
    PIXELS,
    /* glsl */ `varying vec3 vTone; varying vec2 vAt;
void main() {
  int i = int(aSlot + 0.5);
  float t = uTime - uVelocity[i].w;
  float life = 0.7 + 1.1 * aDice.x;
  float h = 2.0 * aDice.y - 1.0, a = aDice.z * 2.0 * PI;
  vec3 dir = vec3(cos(a) * sqrt(1.0 - h * h), h, sin(a) * sqrt(1.0 - h * h));
  float e = (1.0 - exp(-3.2 * t)) / 3.2;
  vec3 p = flight(i, uVelocity[i].w - uFrom[i].w);
  float big = seen(p);
  p += (went * 0.25 + dir * (2.0 + 5.5 * aDice.x) * big) * e;
  p.y = max(p.y - 0.3 * uHow[i].x * t * t, uHow[i].y + 0.03);
  float left = clamp(1.0 - t / life, 0.0, 1.0);
  vec4 view = facing(p, position * big * (0.022 + 0.03 * aDice.w) * smoothstep(0.0, 0.35, left));
  vAt = position.xy;
  float dye = fract(aDice.z * 7.3);
  vTone = dye < 0.4 ? vec3(0.2, 0.52, 1.0) : dye < 0.65 ? vec3(0.95, 0.98, 1.0) : dye < 0.88 ? vec3(0.45, 0.8, 0.12) : vec3(1.0, 0.82, 0.24);
  gl_Position = t < 0.0 || left <= 0.0 ? GONE : projectionMatrix * view;
}`,
    // Each has the lit top and left edge of a button.
    /* glsl */ `varying vec3 vTone; varying vec2 vAt;
void main() { gl_FragColor = vec4(vTone * (vAt.y > 0.6 || vAt.x < -0.6 ? 1.5 : vAt.y < -0.6 || vAt.x > 0.6 ? 0.6 : 1.0), 1.0); }`,
    3,
  );
  return throwable;
}
