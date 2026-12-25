/** The dark round the tree, and how far the gold has got in it. For any shader that sets `uLit`. */
export const NIGHT = /* glsl */ `
/** What is behind the tree: nothing, over something that has been burning for a long time. */
vec3 night(vec3 d) {
  float low = max(-d.y, 0.0);
  vec3 c = mix(vec3(0.016, 0.010, 0.030), vec3(0.075, 0.014, 0.020), smoothstep(0.35, -0.35, d.y));
  c += vec3(0.62, 0.115, 0.022) * (low * low * 0.55 + 0.10 * exp(-abs(d.y + 0.10) * 9.0));
  return c + vec3(0.016, 0.008, 0.038) * pow(max(d.y, 0.0), 2.0);
}
uniform vec4 uLit;
/** How far the light has got at a place that belongs to metre s of the line and is this far off it. */
float litAt(float s, float away) {
  float near = smoothstep(uLit.x - 3.0, uLit.x + 3.0, s) * smoothstep(uLit.y + 2.0, uLit.y - 6.0, s);
  return max(near, smoothstep(0.0, 34.0, uLit.z * 230.0 - away));
}
/** Whether an ending that hangs there has turned out well. */
float goodAt(float s, float away) {
  return max(step(away, 9.0) * litAt(s, 1e4), step(0.01, uLit.z) * smoothstep(0.0, 34.0, uLit.z * 230.0 - away));
}`;
