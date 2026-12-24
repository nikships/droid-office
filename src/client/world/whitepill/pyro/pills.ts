import * as THREE from 'three';
import { seeded } from '../../concert/crowd/seating';
import { copies, glowing, piece, strip, type RigUniforms } from './rig';

const STARS = 560;
const OUTLINE = 330;
const SEAM = 50;
/** Beats of climb before a burst, and beats between one slot's bursts. */
const CLIMB = 2.5;
const CYCLE = 8;
/** [beat of the cycle, side (0 is the middle), how much `burst` it takes, colours of the top and bottom half]. */
const SLOTS: readonly (readonly [number, number, number, number, number])[] = [
  [0, 0, 0, 0, 1],
  [0, -1, 0.25, 0, 2],
  [0, 1, 0.25, 1, 2],
  [2, -1, 0.5, 2, 1],
  [2, 1, 0.5, 2, 0],
  [4, 0, 0, 2, 2],
  [4, -1, 0.25, 1, 2],
  [4, 1, 0.25, 0, 2],
  [6, -1, 0.5, 2, 0],
  [6, 1, 0.5, 2, 1],
  [7, 0, 0.75, 1, 0],
];
const COUNT = SLOTS.length;

/** x and y on a capsule two units tall, and what the star is: 0 outline, 1 seam, 2 the crackle inside. */
function stars(): Float32Array {
  const random = seeded(131);
  const out = new Float32Array(STARS * 3);
  const radius = 0.44;
  const body = 1 - radius;
  const cap = Math.PI * radius;
  const around = 4 * body + 2 * cap;
  for (let i = 0; i < STARS; i++) {
    if (i < OUTLINE) {
      let at = (i / OUTLINE) * around;
      const flip = at >= around / 2 ? -1 : 1;
      at %= around / 2;
      const a = (at - 2 * body) / radius;
      const [x, y] = at < 2 * body ? [radius, at - body] : [Math.cos(a) * radius, body + Math.sin(a) * radius];
      out.set([x * flip, y * flip, 0], i * 3);
    } else if (i < OUTLINE + SEAM) out.set([(((i - OUTLINE) / (SEAM - 1)) * 2 - 1) * radius, 0, 1], i * 3);
    else {
      const r = Math.sqrt(random()) * 0.8;
      const a = random() * Math.PI * 2;
      out.set([Math.cos(a) * r * radius, Math.sin(a) * r, 2], i * 3);
    }
  }
  return out;
}

const SLOT_GLSL = /* glsl */ `
const vec3 DYE[3] = vec3[3](vec3(1.0, 0.035, 0.03), vec3(0.03, 0.2, 1.0), vec3(1.0, 0.9, 0.74));
// Beats since this slot last burst, negative while its shell climbs, or -9 when it has none.
float burstAt(vec4 slot, out float seed, out float strength) {
  float turn = floor((uBeat - slot.x + ${CLIMB.toFixed(1)}) / ${CYCLE.toFixed(1)});
  float hit = turn * ${CYCLE.toFixed(1)} + slot.x;
  seed = turn * 5.0 + slot.x * 1.7 + slot.y * 3.1 + 2.0;
  strength = smoothstep(slot.z, slot.z + 0.24, uBurst);
  return hit < uSinceBeat || strength < 0.01 ? -9.0 : uBeat - hit;
}
vec3 burstSpot(vec4 slot, float seed) {
  vec3 r = hash3(seed);
  bool middle = slot.y == 0.0;
  return uSky + uSkySpan * vec3(middle ? (r.x - 0.5) * 0.3 : slot.y * (0.62 + 0.42 * r.x), middle ? 1.12 + 0.2 * r.y : 0.7 + 0.4 * r.y, -0.35 - 0.5 * r.z);
}`;

/** Fireworks shaped like the pill. They turn to face whoever is watching, so the outline reads from anywhere. */
export function buildPills(uniforms: RigUniforms) {
  const shape = strip();
  const geometry = copies(shape, COUNT * STARS, 41);
  const one = stars();
  const at = new Float32Array(COUNT * STARS * 3);
  const slot = new Float32Array(COUNT * STARS * 4);
  const dye = new Float32Array(COUNT * STARS);
  for (let i = 0; i < COUNT; i++) {
    const [beat, side, needs, top, bottom] = SLOTS[i];
    at.set(one, i * one.length);
    for (let k = 0; k < STARS; k++) {
      slot.set([beat, side, needs, i], (i * STARS + k) * 4);
      dye[i * STARS + k] = one[k * 3 + 1] > 0 ? top : bottom;
    }
  }
  geometry.setAttribute('aStar', new THREE.InstancedBufferAttribute(at, 3));
  geometry.setAttribute('aSlot', new THREE.InstancedBufferAttribute(slot, 4));
  geometry.setAttribute('aDye', new THREE.InstancedBufferAttribute(dye, 1));
  const material = glowing(
    uniforms,
    /* glsl */ `${SLOT_GLSL}
attribute vec3 aStar; attribute vec4 aSlot; attribute float aDye;
varying vec4 vTone; varying vec2 vAt;
void main() {
  float seed, strength;
  float b = burstAt(aSlot, seed, strength);
  vec3 spot = burstSpot(aSlot, seed);
  float i = mod(aId, ${STARS.toFixed(1)});
  float size = uSkySpan * (aSlot.y == 0.0 ? 0.42 : 0.29 + 0.07 * hash1(seed + 5.0));
  vec3 p = spot, v = vec3(0.0, 1.0, 0.0), tone = vec3(1.0, 0.72, 0.34);
  float show = 0.0, half1 = size * mix(0.0095, 0.016, uLight), tail = 0.04;
  if (b > -${CLIMB.toFixed(1)} && b < 0.0) {
    float shed = aDice.x * 0.8;
    float u = clamp((b + ${CLIMB.toFixed(1)} - shed) / ${CLIMB.toFixed(1)}, 0.0, 1.0);
    p = mix(vec3(spot.x * 0.75, uSky.y, spot.z), spot, vec3(u, 1.0 - (1.0 - u) * (1.0 - u), u));
    p += ((aDice.yzw - 0.5) * shed * 1.3 - vec3(0.0, shed * shed * 0.9, 0.0)) * uSkyScale;
    show = step(i, 60.0) * step(shed, b + ${CLIMB.toFixed(1)}) * pow(1.0 - shed / 0.85, 2.0) * (1.0 - smoothstep(-0.4, 0.0, b)) * 1.3;
    tail = 0.3;
  } else if (b >= 0.0) {
    float t = b * uSpb;
    vec3 toEye = normalize(eyeAt() - spot);
    vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), toEye) + vec3(1e-4, 0.0, 0.0));
    vec3 up = cross(toEye, right);
    // Side by side they lean apart, like the pair on the stage.
    float lean = aSlot.y == 0.0 ? (hash1(seed + 9.0) - 0.5) * 0.9 : -aSlot.y * (0.25 + 0.4 * hash1(seed + 9.0));
    float c = cos(lean), s = sin(lean);
    vec2 flat2 = mat2(c, s, -s, c) * aStar.xy;
    bool inside = aStar.z > 1.5;
    float life = inside ? 0.7 + 0.7 * aDice.x : 1.9 + 0.6 * aDice.x;
    float grow = 1.0 - exp(-7.0 * t);
    vec3 dir = right * flat2.x + up * flat2.y + (aDice.yzw - 0.5) * (inside ? 0.25 : 0.02);
    float droop = 1.3 * uSkyScale;
    p = spot + dir * size * (grow + 0.05 * t) - vec3(0.0, droop * t * t, 0.0);
    v = dir * size * (7.0 * exp(-7.0 * t) + 0.05) - vec3(0.0, 2.0 * droop * t, 0.0);
    float left = 1.0 - t / life;
    float flicker = step(0.4, fract(aDice.z * 7.0 + uTime * (5.0 + 4.0 * aDice.w)));
    show = left > 0.0 ? pow(left, 0.6) * (1.55 + 1.3 * exp(-6.0 * t)) : 0.0;
    show *= mix(1.0, flicker * 1.5, (inside ? 0.8 : 1.0 - smoothstep(0.15, 0.4, left)) * (1.0 - uSoft));
    // Reduced motion: it blooms into place without the flash.
    show *= mix(1.0, smoothstep(0.05, 0.6, t), uSoft);
    tone = inside ? vec3(1.0, 0.66, 0.26) * 0.7 : aStar.z > 0.5 ? DYE[2] * 0.8 : DYE[int(aDye + 0.5)];
    // White hot first, then the colour comes through.
    tone = mix(tone, vec3(1.0, 0.86, 0.68), 0.75 * exp(-9.0 * t));
    if (inside) half1 *= 0.6;
  }
  vec3 look = p - eyeAt();
  half1 = max(half1, pixelAt(length(look)) * 1.5);
  float speed = length(v);
  vec3 along = v / max(speed, 0.001) * max(half1 * 2.0, speed * tail);
  p += along * (position.y - 0.5) + normalize(cross(v, look) + 1e-5) * position.x * half1;
  show *= strength;
  vTone = vec4(tone * show * 3.4, min(1.0, show) * uLight);
  vAt = vec2(position.x, position.y * 2.0 - 1.0);
  gl_Position = b < -8.0 || show < 0.01 ? GONE : toClip(p);
}`,
    /* glsl */ `varying vec4 vTone; varying vec2 vAt;
void main() {
  float d = max(0.0, 1.0 - dot(vAt, vAt));
  gl_FragColor = vec4(vTone.rgb * d, vTone.a * min(1.0, d * 2.0));
}`,
  );
  // By day red light added to a pale sky is only paler, so the stars cover it in proportion to the daylight.
  material.blending = THREE.CustomBlending;
  material.blendSrc = THREE.OneFactor;
  material.blendDst = THREE.OneMinusSrcAlphaFactor;
  const pills = piece(geometry, material, 6);

  const card = new THREE.PlaneGeometry(2, 2);
  const glows = copies(card, COUNT, 43);
  glows.setAttribute('aSlot', new THREE.InstancedBufferAttribute(Float32Array.from(SLOTS.flatMap(([beat, side, needs], i) => [beat, side, needs, i])), 4));
  glows.setAttribute('aDyes', new THREE.InstancedBufferAttribute(Float32Array.from(SLOTS.flatMap(([, , , top, bottom]) => [top, bottom])), 2));
  const glow = piece(
    glows,
    glowing(
      uniforms,
      /* glsl */ `${SLOT_GLSL}
attribute vec4 aSlot; attribute vec2 aDyes;
varying vec2 vAt; varying vec3 vTone;
void main() {
  float seed, strength;
  float t = burstAt(aSlot, seed, strength) * uSpb;
  float show = t < 0.0 ? 0.0 : (0.75 * exp(-8.0 * t) * (1.0 - uSoft) + 0.2 * exp(-1.4 * t)) * strength;
  vec4 view = modelViewMatrix * vec4(burstSpot(aSlot, seed), 1.0);
  view.xy += position.xy * uSkySpan * 0.55;
  vAt = position.xy;
  vTone = mix(DYE[int(aDyes.x + 0.5)] + DYE[int(aDyes.y + 0.5)], vec3(1.0, 0.8, 0.55), 0.35) * show;
  gl_Position = show < 0.004 ? GONE : projectionMatrix * view;
}`,
      /* glsl */ `varying vec2 vAt; varying vec3 vTone;
void main() { float d = 1.0 - length(vAt); if (d <= 0.0) discard; gl_FragColor = vec4(vTone * (d * d * 0.3 + pow(d, 8.0)), 1.0); }`,
    ),
    6,
  );
  return {
    meshes: [glow, pills],
    shared: [shape, card],
    show() {
      pills.visible = glow.visible = uniforms.uBurst.value > 0.01;
    },
  };
}
