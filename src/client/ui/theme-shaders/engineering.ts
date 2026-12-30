import { frag } from './common';

// Subject coordinates are fractions of the uncropped photograph. Keep only the
// diffuse reflection when there's no reference artwork.
const reflection = (body: string) =>
  frag(`
float glint(vec2 delta, vec2 radii) {
  vec2 p = delta / radii;
  return exp(-dot(p,p));
}
float stripe(float distanceToEdge, float width) {
  float d = distanceToEdge / width;
  return exp(-d*d);
}
void main() {
  float t = uTime;
  if (uArt.x == 0.0) {
    outColor = lightColor(tone(0) * 0.06 * glint(centered() - vec2(0.55*sin(t*0.2),0.2),vec2(0.45,0.4)));
    return;
  }
  vec2 uv = artUV();
  vec3 base = texture(uLightMap,uv).rgb;
  vec3 light = vec3(0.0);
  ${body}
  outColor = lightColor(light);
}`);

export const ENGINEERING = {
  canopy: reflection(`
    // The bar bows slightly up in the middle. Its red spill lights the asphalt too.
    float x = uv.x - 0.8;
    float dy = uv.y - (0.4258 + 0.21*x*x);
    float bar = smoothstep(0.637,0.646,uv.x) * (1.0-smoothstep(0.883,0.895,uv.x));
    float brake = 0.5 + 0.5*sin(1.5708*t);
    float sweep = uv.x - (0.762 + 0.133*sin(1.5708*t));
    float hot = stripe(sweep,0.046);
    vec3 red = vec3(1.0,0.055,0.012);
    light = red * (0.12+0.42*brake+0.38*hot) * bar * stripe(dy,0.023);
    light += tone(1) * bar * hot * stripe(dy,0.005);
    light += red * (0.05+0.26*brake) * glint(vec2(sweep*0.65,uv.y-0.804+0.16*x),vec2(0.11,0.05));
    float sky = uv.x + 0.36*uv.y - 0.59 - 0.17*sin(0.7854*t);
    light += tone(1) * glint(uv-vec2(0.438,0.40),vec2(0.18,0.066))
      * stripe(sky,0.035) * smoothstep(0.045,0.24,base.b) * 0.39;`),

  fans: reflection(`
    // Undo perspective at each intake. Replace only the blade annulus, leaving
    // the machined hub and housing in the photograph stationary.
    bool left = uv.x < 0.59;
    vec2 hub = left ? vec2(0.450,0.759) : vec2(0.790,0.618);
    vec2 p = (uv-hub) / (left ? vec2(0.114,0.196) : vec2(0.097,0.181));
    p.y = (p.y + p.x*(left ? 0.235 : 0.34)) * (left ? 1.03 : 1.064);
    float r = length(p);
    if (r > 0.35 && r < 1.0) {
      float blade = fract(7.0 * (atan(p.y,p.x)/6.283185 - (left ? 0.19 : 0.17)*t + 0.126*r*r));
      float face = smoothstep(0.0,0.023,blade) * (1.0-smoothstep(0.67,0.70,blade));
      float key = 0.5 - dot(p,vec2(0.44,0.22));
      float brushed = (0.09+0.37*key) * (0.48+0.52*smoothstep(0.08,0.68,blade));
      float bevel = 0.18*stripe(blade-0.66,0.015);
      float mask = smoothstep(0.35,0.41,r) * (1.0-smoothstep(0.94,1.0,r));
      vec3 metal = tone(0) * (0.016 + face*(brushed+bevel));
      // Coverage hides the photographed blades even in shadow; lightColor would leave them visible.
      outColor = vec4(metal * mask,mask);
      return;
    }`),

  inlay: reflection(`
    vec2 p = (uv-0.5)*vec2(1.778,1.0);
    float r = length(p);
    if (r < 0.39) {
      // Two hot fronts follow the orange enamel, not the graphite between spokes.
      float enamel = smoothstep(0.19,0.62,base.r-base.b);
      float angle = atan(p.y,p.x+0.00001) - 0.7854*t + 3.6*r;
      float front = pow(abs(cos(angle)),12.0) * smoothstep(0.0,0.09,r);
      float core = stripe(r,0.076)*(0.55+0.45*cos(3.14159*t));
      light = tone(1) * enamel * (0.065 + 0.92*front + 0.71*core);
      light += tone(0) * (0.22*front+0.32*core) * (1.0-smoothstep(0.22,0.39,r));
    }`),

  sill: reflection(`
    // Follow the kick-up at the rear of the sill; the adjacent carbon catches
    // a wider, cooler reflection from the same light.
    float x = uv.x;
    float bend = max(0.0,x-0.595);
    float y = 0.826 + 0.46*(x-0.5) - bend*bend*(0.42+44.0*bend);
    float dy = uv.y - y;
    float rail = smoothstep(0.391,0.411,x) * (1.0-smoothstep(0.686,0.701,x));
    float dx = x - 0.548 - 0.161*sin(t*1.25664);
    float flare = stripe(dx,0.036);
    light = tone(0)*rail*stripe(dx,0.079)*(0.4*stripe(dy,0.023)+0.54*stripe(dy,0.005));
    light += vec3(1.0,1.0,0.8)*rail*flare*stripe(dy,0.0026);
    light += tone(1)*stripe(dx+0.18*dy,0.045)*stripe(dy-0.04,0.10)*base.g*1.52*rail;`),

  wafer: reflection(`
    // A tight inspection spot at the objective and a diffracted order sweeping
    // obliquely across the rows of dies. Dark scribe lanes break up the light.
    float phase = sin(1.25664*t);
    float x = 0.292 + 0.031*phase;
    float line = uv.x + 0.36*(uv.y-0.62) - 0.425 - 0.27*phase;
    float plate = glint(uv-vec2(0.426,0.697),vec2(0.457,0.21))
      * smoothstep(0.584,0.61,uv.y) * (1.0-smoothstep(0.85,0.93,uv.y+0.25*max(uv.x-0.5,0.0)));
    float dies = smoothstep(0.065,0.38,base.g);
    vec3 spectrum = mix(tone(0),tone(1),smoothstep(-0.024,0.024,line));
    light = plate*dies*(spectrum*stripe(line,0.079)*0.52 + tone(0)*stripe(line,0.006)*0.58
      + tone(1)*stripe(line-0.043,0.014)*0.36);
    light += tone(0)*glint(uv-vec2(x,0.622),vec2(0.043,0.021))*0.68;
    light += vec3(0.82,1.0,1.0)*glint(uv-vec2(x,0.622),vec2(0.012,0.004));`),
};
