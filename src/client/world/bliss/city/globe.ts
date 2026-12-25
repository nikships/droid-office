import * as THREE from 'three';

/** Where the headliner's globe is, how big, and how bright: the only daylight left in a dark city. `uStar` is where the last star has come down to, and how strong. */
export const globeUniforms = () => ({ uStar: { value: new THREE.Vector4(0, 0, 0, 0) }, uGlobe: { value: new THREE.Vector4(0, 0, 0, 1) }, uDay: { value: new THREE.Color(0, 0, 0) } });

export const GLOBE_GLSL = /* glsl */ `
uniform vec4 uGlobe, uStar;
uniform vec3 uDay;
// The globe in something shiny at 'at', looking along 'back': its hill, its sky, and the shine round it.
vec3 globeIn(vec3 at, vec3 back) {
  vec3 to = uGlobe.xyz - at;
  float along = dot(to, back);
  if (along < 0.0) return vec3(0.0);
  vec3 off = (back * along - to) / uGlobe.w;
  float d = length(off);
  float hill = off.y + 0.12 - 0.22 * exp(-off.x * off.x * 3.0);
  vec3 c = mix(vec3(0.16, 0.5, 0.04), mix(vec3(0.62, 0.84, 1.0), vec3(0.1, 0.34, 0.95), clamp(off.y, 0.0, 1.0)), smoothstep(-0.03, 0.03, hill));
  // By night there is only a moon in it.
  c *= mix(0.22, 1.0, smoothstep(0.35, 0.7, uDay.r / max(uDay.b, 1e-3)));
  return uDay * (c * smoothstep(1.0, 0.94, d) + vec3(0.1, 0.2, 0.34) * exp(-max(0.0, d - 1.0) * 1.6));
}
// What it throws on a wall or a floor.
vec3 dayOn(vec3 at, vec3 n) {
  vec3 to = uGlobe.xyz - at;
  float far = dot(to, to), wide = uGlobe.w * uGlobe.w;
  vec3 day = uDay * vec3(0.8, 0.95, 1.1) * max(0.0, dot(n, to) / sqrt(far) + 0.12) * 4.0 * wide / (wide * 3.0 + far);
  vec3 up = uStar.xyz - at;
  float off = dot(up, up);
  return day + uStar.w * vec3(1.0, 0.52, 0.17) * max(0.0, 0.75 * dot(n, up) / sqrt(off) + 0.25) * (1.0 / (1.2 + off) + 0.05 / (1.0 + off * 0.006));
}
// A wet floor shows it as a long broken streak.
vec3 wetAt(vec3 at, vec3 ray, vec2 rough) {
  if (uDay.b <= 0.0) return vec3(0.0);
  vec3 back = reflect(ray, normalize(vec3(rough.x, 1.0, rough.y)));
  back.y = abs(back.y);
  return globeIn(at, back) * (0.05 + 0.95 * pow(1.0 - max(0.0, -ray.y), 5.0));
}`;
