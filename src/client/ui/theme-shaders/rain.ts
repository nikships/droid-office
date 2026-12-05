import { frag } from './common';

/** Rain slanting past the lens at three depths, tinted by the neon, and beads that land on the glass and fade. */
export const RAIN = frag(`
float streaks(vec2 p, float cols, float fall, float t, float len, float chance) {
  vec2 g = vec2((p.x + p.y * 0.12) * cols, p.y * cols * 0.12 + t * fall);
  vec2 id = floor(g);
  vec3 h = hash32(id + cols);
  if (h.z > chance) return 0.0;
  vec2 f = fract(g);
  float x = (f.x - 0.5 - (h.x - 0.5) * 0.7) / cols;
  float w = devicePx() * mix(0.7, 1.4, h.y);
  float y = f.y - h.y * (1.0 - len);
  if (y <= 0.0 || y >= len || x * x > 20.0 * w * w) return 0.0;
  float body = smoothstep(0.0, 0.04, y) * (1.0 - smoothstep(0.0, len, y));
  return exp(-x * x / (w * w)) * body * body * mix(0.4, 1.0, h.x);
}
void main() {
  vec2 p = centered();
  float t = uTime;
  vec2 uv = artUV();
  vec3 city = vec3(0.25,0.25,0.35);
  if (uArt.x > 0.0) {
    city = texture(uLightMap,uv).rgb;
    // The lower desk, laptop, mullions and unlit foliage are in front of the rain.
    float sill = uv.x < 0.32 ? 0.56 : 0.735 + 0.25*max(uv.x-0.76,0.0);
    if (uv.y > sill || abs(uv.x-0.324)<0.015 || abs(uv.x-0.92)<0.018 || max(city.b,city.r)<0.095) { outColor=vec4(0); return; }
  }
  float r = streaks(p, 90.0, 2.6, t, 0.55, 0.22) * 0.55;
  r += streaks(p + 1.3, 55.0, 2.0, t, 0.5, 0.18) * 0.8;
  r += streaks(p + 2.9, 28.0, 1.5, t, 0.45, 0.14);
  vec3 neon = mix(tone(0), tone(1), smoothstep(-0.2, 0.6, p.x + 0.2 * p.y));
  if (uArt.x > 0.0) neon = mix(neon, city, 0.55);
  vec3 c = mix(neon, tone(2), 0.25) * r * 1.5;
  vec2 g = p * vec2(12.0,6.0);
  vec2 id = floor(g);
  vec3 h = hash32(id + 41.0);
  vec4 glass = vec4(0);
  if (h.z < 0.53) {
    float life = fract(t * (0.065+0.047*h.y) + h.x * 7.0);
    float slide = smoothstep(0.31,0.84,life);
    float show = smoothstep(0.0,0.18,life)*(1.0-smoothstep(0.82,1.0,life));
    float radius = mix(0.035,0.105,h.y);
    vec2 f = fract(g) - vec2(0.2+0.6*h.x+sin(slide*6.0+h.x)*0.014,0.72-0.5*slide);
    vec2 n = f * vec2(1.0,1.55) / radius;
    float rr = dot(n,n), aa = 12.0*devicePx()/radius;
    if (rr < 1.0 + aa) {
      float cover = (1.0-smoothstep(1.0-aa,1.0+aa,rr))*show;
      float z = sqrt(max(0.0,1.0-rr));
      vec3 bent = uArt.x > 0.0 ? texture(uLightMap,uv+vec2(-n.x,n.y)*(0.034+0.115*z)).rgb : neon*0.28;
      float specular = pow(max(0.0,dot(vec3(n,z),vec3(-0.38,0.71,0.59))),18.0);
      glass = vec4(bent*1.6 + neon*(0.15+0.48*rr)*rr + vec3(specular),1.0)*cover;
    }
  }
  outColor = glass + lightColor(c)*(1.0-glass.a);
}
`);
