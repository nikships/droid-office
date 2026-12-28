import { frag } from './common';

// Work in the photograph's coordinates, even when the viewport crops it. A custom
// picture gets only a diffuse reflection, never highlights from the stock subject.
const reflection = (body: string) =>
  frag(`
float glint(vec2 delta, vec2 radii) {
  vec2 p = delta / radii;
  return exp(-dot(p,p));
}
void main() {
  float t = uTime;
  if (uArt.x == 0.0) {
    outColor = lightColor(tone(0) * 0.06 * glint(centered() - vec2(0.55*sin(t*0.2),0.2),vec2(0.45,0.4)));
    return;
  }
  vec2 uv = artUV();
  vec3 base = texture(uLightMap,uv).rgb;
  ${body}
  outColor = lightColor(light);
}`);

export const ENGINEERING = {
  canopy: reflection(`
    float x = 0.47 + 0.14*sin(t*0.28);
    float sky = glint(uv - vec2(x,0.37),vec2(0.06,0.045));
    vec3 light = tone(1)*sky*smoothstep(0.06,0.28,base.b)*0.18;`),
  fans: reflection(`
    vec3 light = vec3(0.0);
    for(int i=0;i<2;i++) {
      vec2 hub = i==0 ? vec2(0.449,0.761) : vec2(0.791,0.616);
      vec2 p = (uv-hub)*vec2(1.78,1.0);
      float phase = 7.0*atan(p.y,p.x) - t*2.2 + 9.0*length(p);
      float ring = 1.0-smoothstep(0.12,0.19,length(p));
      light += tone(0)*base.g*ring*(0.13+0.12*cos(phase));
    }`),
  inlay: reflection(`
    float orange = smoothstep(0.15,0.5,base.r-base.b);
    vec3 light = tone(0)*orange*(0.08+0.08*sin(t*0.85));`),
  sill: reflection(`
    float x = 0.54+0.15*sin(t*0.15708);
    float edge = glint(uv-vec2(x,0.82+0.38*(x-0.53)),vec2(0.075,0.042));
    vec3 light = tone(1)*edge*(0.06+0.38*base.g);`),
  wafer: reflection(`
    float band = uv.x + 0.38*uv.y - 0.72 - 0.10*sin(0.32*t);
    float glass = glint(uv-vec2(0.43,0.73),vec2(0.38,0.15));
    vec3 light = mix(tone(0),tone(1),smoothstep(-0.04,0.04,band))*glass*base.g*0.26*exp(-band*band*190.0);`),
};
