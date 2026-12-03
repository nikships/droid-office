// The GLSL behind theme-stage.ts: one fragment source per THEME_SHADERS name, each drawn as a single
// fullscreen triangle. Every source shares HEADER's uniforms (uRes in device pixels, uTime in shader
// seconds, uColors and uColorCount from the theme) and helpers. Overlays paint premultiplied light on transparency over the artwork.

import type { ThemeShader } from '../../shared/companion-themes';

/** A fullscreen triangle from gl_VertexID alone, so the stage binds no buffers. */
export const THEME_VERTEX_SHADER = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

const HEADER = `precision highp float;
uniform vec2 uRes;
// Window UV -> top-left-origin artwork UV; zero when showing no picture or a custom wallpaper.
uniform vec4 uArt;
uniform sampler2D uLightMap;
uniform float uTime;
uniform vec3 uColors[4];
uniform int uColorCount;
uniform float uAlphaScale;
out vec4 outColor;

// Dave Hoskins' sine-free hashes: identical on every GPU and stable at large coordinates.
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
vec3 hash32(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yxz + 33.33);
  return fract((p3.xxy + p3.yzz) * p3.zyx);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x), mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
}
const mat2 OCTAVE = mat2(1.6, 1.2, -1.2, 1.6);
// Two independent value noises for the price of one lattice walk.
vec2 noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(hash22(i), hash22(i + vec2(1.0, 0.0)), u.x), mix(hash22(i + vec2(0.0, 1.0)), hash22(i + vec2(1.0, 1.0)), u.x), u.y);
}
vec2 fbm3x2(vec2 p) {
  vec2 v = noise2(p) * 0.5;
  p = OCTAVE * p;
  v += noise2(p) * 0.25;
  p = OCTAVE * p;
  return (v + noise2(p) * 0.125) / 0.875;
}
float fbm3(vec2 p) {
  float v = noise(p) * 0.5;
  p = OCTAVE * p;
  v += noise(p) * 0.25;
  p = OCTAVE * p;
  return (v + noise(p) * 0.125) / 0.875;
}
// The theme's i-th color (theme-stage.ts repeats the last one to fill all four).
vec3 tone(int i) { return uColors[clamp(i, 0, 3)]; }
// Centered coordinates: y runs -0.5..0.5 over the window's height, x by its aspect.
vec2 centered() { return (gl_FragCoord.xy - 0.5 * uRes) / uRes.y; }
vec2 artUV() { return vec2(gl_FragCoord.x / uRes.x, 1.0 - gl_FragCoord.y / uRes.y) * uArt.xy + uArt.zw; }
// Isotropic distance in heights of the original 5504 x 3072 painting.
vec2 artDelta(vec2 uv, vec2 origin) { return (uv - origin) * vec2(5504.0 / 3072.0, 1.0); }
mat2 turn(float a) { float s = sin(a), c = cos(a); return mat2(c,s,-s,c); }
// One device pixel in centered units.
float devicePx() { return 1.0 / uRes.y; }
// Triangular dither of about one 8-bit step, so long gradients never band.
float dither() { return (hash12(gl_FragCoord.xy) + hash12(gl_FragCoord.xy + 17.17) - 1.0) / 255.0; }
// At most one star per cell of a grid \`scale\` cells tall, \`chance\` of cells lit; returns its light.
float starLayer(vec2 p, float scale, float chance, float t) {
  vec2 g = p * scale;
  vec2 id = floor(g);
  vec3 h = hash32(id + scale * 7.0);
  if (h.z > chance) return 0.0;
  vec2 f = fract(g) - 0.5 - (h.xy - 0.5) * 0.7;
  float r = scale * devicePx() * mix(0.8, 2.0, h.x * h.x);
  float r2 = dot(f, f);
  if (r2 > 20.0 * r * r) return 0.0;
  float core = exp(-r2 / (r * r));
  float twinkle = 0.7 + 0.3 * sin(t * (0.6 + 2.2 * h.y) + h.x * 40.0);
  float mag = fract(h.x * 7.13 + h.y * 3.7);
  return core * twinkle * mix(0.25, 1.0, mag * mag * mag);
}
// Like starLayer, tinted by the theme, with a soft halo and, where spikes is 1, diffraction spikes on the brightest.
vec3 starCell(vec2 p, float scale, float chance, float t, float spikes) {
  vec2 g = p * scale;
  vec3 h = hash32(floor(g) + scale * 3.7);
  if (h.z > chance) return vec3(0.0);
  vec2 f = fract(g) - 0.5 - (h.xy - 0.5) * 0.6;
  float px = scale * devicePx();
  float mag = pow(fract(h.x * 7.13 + h.y * 3.7), 2.5);
  float r = px * mix(0.8, 2.1, mag);
  float core = exp(-dot(f, f) / (r * r));
  float halo = exp(-length(f) / (px * 6.0)) * 0.05 * mag;
  float spike = 0.0;
  if (spikes > 0.0 && mag >= 0.86) {
    vec2 d = abs(f) / px;
    spike = (exp(-dot(d, vec2(1.0 / 0.7, 1.0 / 9.0))) + exp(-dot(d, vec2(1.0 / 9.0, 1.0 / 0.7)))) * 0.35 * spikes;
  }
  float twinkle = 0.62 + 0.38 * sin(t * (0.8 + 2.4 * h.y) + h.x * 40.0);
  vec3 tint = mix(vec3(1.0), tone(int(h.y * 3.0)), 0.25 + 0.6 * fract(h.z * 31.0));
  return tint * (core + halo + spike) * twinkle * mix(0.3, 1.15, mag);
}
// Light over transparency, premultiplied: alpha is the light's strength scaled by uAlphaScale
// (0 for pure additive plus-lighter, 0.65 for screen-equivalent over dark artwork, 1 for normal).
vec4 lightColor(vec3 c) {
  c = max(c + dither(), 0.0);
  float a = clamp(max(c.r, max(c.g, c.b)), 0.0, 1.0);
  return vec4(min(c, vec3(a)), a * uAlphaScale);
}
`;

const frag = (body: string) => `#version 300 es\n${HEADER}${body}`;

/** Gold suspended in the cathedral's shafts of light; free nebula and stars on other backdrops. */
const NEBULA = frag(`
// An orthographic ray through a tumbling, double-ended crystal. Horizontal slices
// are squares: of the two faces toward the eye, the first intersection supplies the normal.
vec4 splinter(vec2 delta, float spin, float size, float px) {
  if (dot(delta,delta)>size*size*5.0) return vec4(0.0);
  vec2 p = turn(0.56*sin(spin*0.72)+0.23)*delta/vec2(size*0.52,size*1.65);
  vec2 axis = vec2(cos(spin),sin(spin));
  // A flat shank with two broken end planes, rather than a symmetrical gem.
  float width = 1.0-max(max((-p.y-0.29)*1.41,(p.y-0.12)*1.14),0.0);
  p.x += 0.23*p.y;
  float edge = width-abs(p.x)/(abs(axis.x)+abs(axis.y));
  float cover = smoothstep(-px/size,px/size,edge);
  if (cover==0.0) return vec4(0.0);
  vec2 nx = sign(vec2(axis.y,axis.x))*vec2(axis.x,-axis.y);
  vec2 nz = abs(axis.yx);
  vec2 z = (width-nx*p.x)/max(nz,vec2(0.0001));
  vec2 n = z.x<z.y ? vec2(nx.x,nz.x) : vec2(nx.y,nz.y);
  float key = max(0.0,dot(n,vec2(-0.84,0.54))-sign(p.y)*step(width,0.999)*0.21);
  float hit = min(z.x,z.y);
  float along = z.x<z.y ? axis.x*hit-axis.y*p.x : axis.x*p.x+axis.y*hit;
  // Borrow the grain from the illuminated left face of the actual monolith.
  vec3 stone = texture(uLightMap,vec2(0.564+0.009*along,0.30+0.134*p.y)).rgb;
  vec3 facet = stone*(0.55+key*1.8) + vec3(0.73,0.51,0.27)*key*key;
  facet += tone(1)*max(0.0,p.y)*0.46;
  return vec4(facet,1.0)*cover;
}
// q is measured in orbit radii from the amber corner of each painted stone, y down.
vec3 votive(vec2 q, float halfWidth, float phase, float px, inout vec4 grains) {
  if (abs(q.x)>1.25 || q.y < -1.5 || q.y>3.2) return vec3(0.0);
  float t = uTime*0.53 + phase + 2.5;
  float down = q.y + 0.36*min(abs(q.x),halfWidth);
  float width = 0.11 + 0.15*max(down,0.0);
  float ray = (q.x + 0.09*down)/width;
  float shaft = exp(-ray*ray - 1.6*max(down,0.0))*smoothstep(-0.07,0.05,down);
  float streak = noise(vec2(ray*4.5+0.25*sin(t),down-t*0.46));
  vec3 gold = mix(tone(1),vec3(1.0,0.59,0.33),0.5);
  vec3 light = gold*shaft*(0.31+0.67*streak);
  if (q.y > -0.15 || q.y < -1.34) return light;

  // Unproject an inclined circle. Its far half passes behind the monolith; the nearer
  // sweep runs across the face and throws a wider, softer amber wash onto the stone.
  mat2 tilt = turn(0.19*sin(t*0.31));
  vec2 offset = vec2(q.x,q.y+0.75);
  float incline = 0.30 + 0.055*sin(t*0.37);
  vec2 orbit = (tilt*offset)/vec2(1.0,incline);
  float radius = length(orbit);
  float face = 1.0-smoothstep(halfWidth-px,halfWidth+px,abs(q.x));
  float visible = orbit.y<0.0 ? 1.0-face : 1.0;
  for (int i=0;i<3;i++) {
    float k = float(i);
    float a = t-0.58*k+0.15*sin(t*0.41+k);
    float depth = sin(a);
    float track = 0.94 + 0.045*sin(3.0*a-t*0.8);
    vec2 center = transpose(tilt)*vec2(cos(a),depth*incline)*track;
    center.y += 0.052*sin(t*1.2+k*2.0);
    float size = (0.075-0.017*k)*(1.0+0.23*depth);
    vec4 grain = splinter(offset-center,t*1.18+k*2.5,size,px);
    grain *= depth<0.0 ? 1.0-face : 1.0;
    grains = grain + grains*(1.0-grain.a);
  }
  if (radius<0.58 || radius>1.31 || visible<0.001) return light;
  float angle = atan(orbit.y,orbit.x);
  float wave = angle-t;
  float crest = 0.5+0.5*cos(wave);
  float current = pow(crest,5.0) + 0.28*pow(1.0-crest,4.0);
  float lane = 0.94 + 0.045*sin(3.0*angle-t*0.8);
  float r = radius-lane;
  float dust = noise(orbit*vec2(38.0,11.0)-vec2(t*1.7,t*0.8));
  float veil = exp(-r*r*92.0)*(0.20+0.56*dust);
  // A few grains pick up the light at a time, rather than outlining the whole ellipse.
  float cell = fract(wave*(30.0/6.2831853));
  float grain = exp(-160.0*(cell-0.5)*(cell-0.5)-1250.0*r*r);
  float flecks = grain*smoothstep(0.27,0.74,dust);
  float bounce = face*exp(-r*r*24.0)*0.26;
  return light + visible*current*(gold*(veil+bounce) + mix(gold,tone(2),0.57)*flecks);
}
vec4 cathedral(vec2 uv) {
  vec3 paint = texture(uLightMap,uv).rgb;
  float opening = smoothstep(0.29,0.56,paint.b);
  vec3 light = vec3(0.0);
  if (uv.y<0.78 && opening>0.0) {
    // Shafts rake down-left with the painted skylight; dust moves across them, not with them.
    float slant = uv.x+0.115*uv.y;
    float shafts = noise(vec2(slant*64.0+uTime*0.11,uv.y*0.85));
    float altitude = 1.0-smoothstep(0.59,0.78,uv.y);
    vec2 air = artDelta(uv,vec2(0.5)) + uTime*vec2(0.005,0.008);
    float motes = starLayer(air,38.0,0.32,uTime)+0.54*starLayer(air*1.4+vec2(3.3,-uTime*0.01),91.0,0.22,uTime);
    light = opening*altitude*(tone(0)*0.16*shafts*shafts + mix(tone(2),tone(1),0.45)*motes*(0.24+shafts));
    // Low mist drifts through successive arches, invisible against their dark piers.
    float mist = 1.0-smoothstep(0.02,0.117,abs(uv.y-0.69+0.095*(uv.x-0.55)));
    if (mist>0.0) {
      vec2 drift = uv*vec2(14.0,24.0)-vec2(uTime*0.19,0.0);
      light += tone(0)*0.24*opening*mist*(1.0-smoothstep(0.75,0.78,uv.y))*smoothstep(0.2,0.8,noise(drift+0.56*noise(drift*2.1)));
    }
  }
  float px = uArt.y*devicePx();
  vec4 grains = vec4(0.0);
  light += votive(artDelta(uv,vec2(0.5754,0.513))/0.118,0.36,0.0,px/0.118,grains);
  light += votive(artDelta(uv,vec2(0.189,0.254))/0.078,0.38,1.8,px/0.078,grains);
  light += votive(artDelta(uv,vec2(0.910,0.398))/0.056,0.36,4.1,px/0.056,grains);
  if (uv.y>0.814) {
    // Roughness breaks the reflection across the flagstones. It fans out toward the viewer.
    float depth = uv.y-0.674;
    float across = (uv.x-0.549)/depth;
    float pulse = sin(uTime*0.53+2.5);
    float streak = (across-0.045-0.036*pulse)*4.7;
    float polish = smoothstep(0.04,0.41,paint.r-0.39*paint.b);
    light += tone(1)*exp(-streak*streak)*polish*smoothstep(0.814,0.834,uv.y)*(0.24+0.22*pulse);
  }
  return grains + lightColor(light)*(1.0-grains.a);
}
void main() {
  if (uArt.x>0.0) {
    outColor = cathedral(artUV());
    return;
  }
  vec2 p = centered();
  float t = uTime * 0.035;
  vec2 q = p * 1.9 + vec2(t * 0.5, -t * 0.2);
  vec2 w = fbm3x2(q * 0.6 + vec2(t * -0.3, t));
  float f = fbm3(q + 1.7 * w);
  float gas = smoothstep(0.3, 0.95, f);
  // Fine wisps only where there is gas to carry them.
  if (gas > 0.003) gas *= 0.45 + 0.9 * fbm3(q * 4.3 + w * 3.0 - t * 0.6);
  float region = smoothstep(0.45, 0.65, w.y + 0.25 * (f - 0.5));
  vec3 cloud = mix(tone(0), tone(1), region);
  float dust = smoothstep(0.5, 0.78, w.x * 0.55 + f * 0.5);
  vec3 light = (cloud * (gas * 0.5 + gas * gas * 1.2) + tone(2) * pow(gas, 4.0) * 1.1) * (1.0 - 0.5 * dust) + cloud * 0.03 * smoothstep(0.2, 0.7, f);
  vec3 stars = starCell(p, 32.0, 0.12, uTime, 1.0) + vec3(starLayer(p + 1.7, 90.0, 0.1, uTime) * 0.7 + starLayer(p - 4.3, 200.0, 0.1, uTime) * 0.4);
  outColor = lightColor(light * 0.6 + stars * 0.35);
}
`);

/** A rotating crescent sets behind the painted planet, seen through folded sheets of auroral light. */
const STARFIELD = frag(`
// Use fewer tiles at high latitudes to keep the scattered impact bowls round.
vec3 basins(vec2 angles, float bands) {
  float v = (angles.y / 3.141593 + 0.5) * bands;
  float around = max(3.0, floor(2.0*bands*sin((floor(v)+0.5)*3.141593/bands)+0.5));
  vec2 g = vec2(fract(angles.x/6.283185 + 0.5 + floor(v)*0.354)*around, v);
  vec3 seed = hash32(floor(g) + bands);
  if (seed.x < 0.24) return vec3(0.0);
  vec2 d = (fract(g)-0.5-(seed.xy-0.5)*0.31) / mix(0.095,0.27,seed.z);
  float r = length(d);
  // Inward-facing slopes inside the bowl, outward-facing slopes over the lip.
  float wall = smoothstep(0.22,0.70,r)*(1.0-smoothstep(0.79,0.97,r));
  float rim = smoothstep(0.81,0.97,r)*(1.0-smoothstep(1.01,1.25,r));
  return vec3(d/max(r,0.01)*(0.48*rim-0.74*wall), 0.20*rim-0.14*(1.0-smoothstep(0.62,1.0,r)));
}

vec4 crescent(vec2 uv, float altitude, float px, float t) {
  float a = t*0.045 + 0.22;
  float depth = sin(a);
  vec2 pos = vec2(0.49 + 0.23*depth + 0.032*cos(a), 0.516 - 0.33*cos(a) + 0.044*depth);
  float radius = 0.068 + 0.010*depth;
  vec2 q = artDelta(uv,pos)/radius;
  float aa = px/radius;
  float r2 = dot(q,q);
  if (altitude < -px || r2 > 1.0+2.0*aa) return vec4(0.0);

  vec3 n = vec3(q, sqrt(max(0.0,1.0-r2)));
  vec2 az = n.xz / max(length(n.xz),0.0001);
  vec3 east = vec3(az.y,0.0,-az.x);
  vec3 north = cross(n,east);
  float spin = t*0.085 + 0.46;
  vec2 angles = vec2(atan(n.x,n.z+0.00001)+spin, asin(clamp(n.y,-1.0,1.0)));
  vec3 rock = n;
  rock.xz = turn(-spin)*rock.xz;
  vec2 ground = rock.xy + vec2(-0.62,0.38)*rock.z;
  vec2 strata = fbm3x2(ground*3.1 + 0.5*fbm3x2(ground*6.7));
  float highland = smoothstep(0.32,0.68,strata.x);
  // Broad lava plains interrupt the crater field; fine relief disappears where the limb foreshortens it.
  vec3 relief = (0.6*basins(angles,5.0) + 0.39*basins(angles+vec2(0.53,0.0),14.0))
    * (0.25+0.75*highland)*smoothstep(0.11,0.44,n.z);
  vec3 normal = normalize(n + relief.x*east + relief.y*north);
  vec3 sun = normalize(vec3(0.76,0.53,-0.39));
  // The sunrise on the lower right lights the crater walls; cool planetshine separates the night side from space.
  float day = max(0.0,dot(normal,sun))*smoothstep(-0.06,0.12,dot(n,sun));
  float albedo = 0.38 + 0.52*highland + relief.z + 0.14*strata.y + 0.12*noise(ground*58.0);
  vec3 stone = albedo*(vec3(0.13,0.10,0.18)*(0.64+0.39*n.z) + mix(tone(2),tone(0),0.26)*day*1.22);
  // The moon loses contrast through thicker atmosphere, then sets behind the solid limb.
  float transmission = smoothstep(-px,px,altitude)*(0.16+0.84*smoothstep(0.0,0.11,altitude));
  float mask = (1.0-smoothstep(1.0-aa,1.0+aa,r2))*transmission;
  return vec4(stone*mask,mask);
}

// Ribbon footpoints follow the limb. Rising rays shear sideways with height, revealing folds at two depths.
float curtain(float x, float h, float t, float seed) {
  float s = x + h*(0.19+0.08*sin(9.0*x+seed)) + seed;
  float fold = sin(17.0*s+t*0.19 + 2.1*sin(8.0*s-t*0.16));
  float foot = 0.012+0.013*fold + 0.006*sin(42.0*s+t*0.24);
  float rise = h-foot;
  float gather = 0.28+0.72*noise(vec2(s*36.0-t*0.27,seed));
  float rays = noise(vec2(180.0*s+1.2*fold-t*0.42,seed));
  float base = exp(-abs(rise)*235.0);
  float veil = smoothstep(-0.004,0.007,rise)*exp(-max(rise,0.0)/(0.018+0.035*gather));
  return gather*(0.34*base+veil*(0.14+0.81*rays*rays));
}

void main() {
  vec2 p = centered();
  float t = uTime;
  vec3 c = starCell(p + vec2(t * 0.002, 0.0), 26.0, 0.2, t, 1.0);
  c += starCell(p + vec2(t * 0.0012, 0.0) + 5.3, 60.0, 0.1, t, 0.0) * 0.8;
  c += starCell(p + vec2(t * 0.0006, 0.0) - 2.9, 140.0, 0.06, t, 0.0) * 0.55;
  c *= smoothstep(-0.28, 0.02, p.y);
  float period = 9.0;
  float k = floor(t / period);
  float phase = fract(t / period) / 0.11;
  if (phase < 1.0) {
    vec2 h = hash22(vec2(k, 7.0));
    vec2 start = vec2(mix(-0.4, 0.9, h.x), mix(0.2, 0.48, h.y));
    vec2 dir = normalize(vec2(-1.0, -0.42 - 0.3 * h.y));
    vec2 head = start + dir * phase * 0.55;
    vec2 rel = p - head;
    float along = -dot(rel, dir);
    float across = abs(rel.x * dir.y - rel.y * dir.x);
    float len = 0.16;
    float tail = step(0.0, along) * (1.0 - smoothstep(0.0, len, along)) * smoothstep(-0.004, 0.0, along + 0.002);
    float width = devicePx() * (1.0 + 1.5 * (1.0 - along / len));
    float fade = sin(3.14159265 * phase);
    c += mix(vec3(1.0), tone(2), 0.3) * tail * exp(-across * across / (width * width)) * fade * 1.4;
  }
  vec4 moon = vec4(0.0);
  if (uArt.x > 0.0) {
    vec2 uv = artUV();
    float limb = 0.663 + 0.47*(uv.x-0.448)*(uv.x-0.448) - uv.y;
    moon = crescent(uv,limb,devicePx()*uArt.y,t);
    c *= 0.62*smoothstep(0.006,0.045,limb)*(1.0-moon.a);
    if (limb > 0.0 && limb < 0.23) {
      float far = curtain(uv.x,limb+0.008,t*0.73,3.4);
      float near = curtain(uv.x,limb-0.011,t,0.7);
      float night = 1.0-smoothstep(0.56,0.93,uv.x);
      vec3 glow = vec3(0.39,0.19,0.82)*near + tone(1)*far*0.58;
      c += glow*(0.18+0.82*night)*smoothstep(0.0,0.009,limb)*(1.0-smoothstep(0.13,0.23,limb));
    }
  }
  outColor = moon + lightColor(c);
}
`);

/** Fireflies above the waterline, lanterns on its surface, and koi swimming beneath it. */
const FIREFLIES = frag(`
// The pond plane recedes beneath the bridge. Keep fish, reflections and wakes off its moss banks.
float pondMask(vec2 uv) {
  float left = 0.217 + 0.163*smoothstep(0.80,1.01,uv.y) + 0.34*(1.0-smoothstep(0.652,0.73,uv.y));
  float right = 0.694 + 0.115*(1.0-smoothstep(0.70,0.81,uv.y)) + 0.126*smoothstep(0.883,1.0,uv.y);
  return smoothstep(0.656,0.684,uv.y)*smoothstep(left,left+0.016,uv.x)*(1.0-smoothstep(right-0.016,right,uv.x));
}
const float pitch = 0.53, lift = 0.848; // the receding pond and vertical air axes in screen y
vec4 koiPose(float a, float small) {
  vec2 travel = mix(vec2(0.105,0.073),vec2(0.088,0.049),small);
  vec2 pos = mix(vec2(0.548,0.846),vec2(0.522,0.797),small)+travel*vec2(sin(a),cos(a));
  vec2 tangent = travel*vec2(1.792*cos(a),-sin(a)/pitch);
  return vec4(pos,normalize(tangent)*mix(1.0,-1.0,small));
}
float sinceBreath() { return mod(uTime-16.4,14.0); }
// Ray through a flexing, tapered body. Its markings stay attached to the hit point on the skin.
vec4 koi(vec2 uv, float a, float small, float wave, vec3 water) {
  vec4 pose = koiPose(a,small);
  float size = mix(0.064,0.043,small)*(0.96+0.12*cos(a));
  vec2 p = artDelta(uv,pose.xy)/size;
  if (dot(p,p)>2.5) return vec4(0.0);
  float surface = 1.0-smoothstep(0.0,4.2,min(sinceBreath(),14.0-sinceBreath()));
  p.y -= (1.0-surface)*(1.0-small)*0.12;
  p.x += wave*0.016;
  vec2 fwd = pose.zw;
  vec2 side = vec2(-fwd.y,fwd.x);
  vec2 plane = vec2(p.x,p.y/pitch);
  vec2 q = vec2(dot(plane,fwd),dot(plane,side));
  float beat = uTime*3.15+small*4.3;
  float bend = pow(clamp((0.60-q.x)/1.94,0.0,1.0),2.0)*0.49*sin(beat+q.x*2.3);
  q.y -= bend;

  // Paired oar-shaped pectorals sweep back; the split caudal fin folds upright behind the body.
  float sweep = 0.38+0.17*sin(beat*0.55);
  vec2 wing = vec2((q.x-0.24+(abs(q.y)-0.17)*sweep*2.4)/0.18,(abs(q.y)-0.27)/0.21);
  float pec = 1.0-smoothstep(0.70,1.12,dot(wing,wing));
  vec2 along = vec2(fwd.x,pitch*fwd.y), across = vec2(side.x,pitch*side.y);
  float baseBend = 0.22*sin(beat-1.56);
  vec2 tailRoot = -0.68*along+baseBend*across;
  vec2 tailVec = -0.66*along+(0.49*sin(beat-2.8)-baseBend)*across;
  vec2 fanAxis = across*0.13-vec2(0.0,lift*0.28);
  mat2 fan = mat2(tailVec,fanAxis);
  float caudal = 0.0;
  if (abs(determinant(fan))>0.018) {
    vec2 v = inverse(fan)*(p-tailRoot);
    float spread = 0.10+0.84*smoothstep(0.12,0.94,v.x), lobe = abs(v.y);
    float finEdge = max(max(-v.x,lobe-spread),v.x-0.72-0.26*sin(min(lobe,1.0)*2.1));
    float rays = cos(clamp(v.y/max(0.16,spread),-1.0,1.0)*16.0);
    caudal = (1.0-smoothstep(-0.035,0.10,finEdge))*(0.93-0.34*v.x+0.15*rays);
  }
  float finCover = max(pec,caudal)*0.42;
  vec4 fish = vec4(vec3(0.56,0.55,0.45),1.0)*finCover;

  vec3 origin = vec3(dot(vec2(p.x,pitch*p.y),fwd),dot(vec2(p.x,pitch*p.y),side),-lift*p.y);
  vec3 ray = vec3(lift*fwd.y,lift*side.y,pitch);
  float girth = mix(0.43,1.0,smoothstep(-0.82,0.30,q.x));
  vec3 radii = vec3(0.89,0.275*girth,0.205*girth);
  vec3 o = (origin-vec3(0.035,bend,0.0))/radii, d = ray/radii;
  vec3 mid = o-d*(dot(o,d)/dot(d,d));
  float disc = 1.0-dot(mid,mid);
  if (disc > 0.0) {
    vec3 hit = mid+d*sqrt(disc/dot(d,d));
    vec3 n = normalize(hit/radii);
    vec3 normal = vec3(fwd*n.x+side*n.y,n.z);
    float pigment = noise(vec2(hit.x*3.7,hit.y*1.3+hit.z*0.45)+small*13.2);
    vec3 color = mix(vec3(0.82,0.77,0.63),mix(vec3(0.86,0.235,0.085),vec3(0.81,0.52,0.15),small),smoothstep(0.36,0.50,pigment));
    color *= mix(1.0,0.19,smoothstep(0.75,0.84,pigment)*(0.55+small*0.45));
    float eye = length(vec3(hit.x,abs(hit.y),hit.z)-vec3(0.79,0.55,0.27));
    color *= 0.20+0.80*smoothstep(0.060,0.11,eye);
    float scales = noise(vec2(hit.x*38.0,hit.y*9.0+hit.z*4.0));
    float sun = max(0.0,dot(normal,vec3(-0.49,-0.36,0.79)));
    color = color*(0.26+0.57*sun)+vec3(0.045,0.087,0.092)+0.12*water+smoothstep(0.35,0.81,scales)*0.09*sun*sun;
    float cover = smoothstep(0.0,0.11,disc);
    fish = mix(fish,vec4(color,1.0),cover);
  }
  // Let the original vertical reflections pass over the backs; the smaller fish swims deeper.
  float film = smoothstep(0.04,0.54,max(water.r,water.b))*(0.59+0.16*wave);
  return fish*mix(0.63+0.17*surface,0.56,small)*(1.0-film);
}
vec3 bankFireflies(vec2 uv, float wet, float wave) {
  vec3 light = vec3(0.0);
  for (int i=0;i<16;i++) {
    vec3 h = hash32(vec2(float(i),14.0));
    float pulse = fract(uTime*(0.21+0.12*h.x)+h.y*8.0);
    float blink = smoothstep(0.01,0.19,pulse)*(1.0-smoothstep(0.22,0.80,pulse));
    if (blink<0.002) continue;
    float a = uTime*(0.32+0.27*h.z)+float(i)*2.4;
    // The nearest two patrol opposite banks instead of disappearing outside the garden crop.
    float depth = 1.0/((i<2 ? 1.25 : 1.28+2.3*h.x)+0.23*cos(a));
    float bank = i<2 ? mix(-0.32,0.29,float(i)) : (h.y-0.52)*2.6;
    float x = bank + 0.104*sin(a)+0.038*sin(2.41*a);
    float base = 0.569+0.42*depth;
    float altitude = (0.060+0.51*h.z+0.052*sin(1.31*a))*depth;
    vec2 lamp = vec2(0.588+x*depth,base-altitude);
    float r = max(0.60*devicePx()*uArt.y,0.00063+0.0037*depth*depth);
    vec2 d = artDelta(uv,lamp)/r;
    vec3 hue = mix(tone(0),tone(1),h.z*h.z);
    float rr = dot(d,d);
    if (rr<260.0) light += (mix(hue,vec3(1.0),0.43)*exp(-rr*0.69) + hue*(0.42*exp(-rr*0.11)+0.16*exp(-rr*0.018)))*blink;
    if (wet>0.0) {
      d = artDelta(uv,vec2(lamp.x,base+altitude))/r;
      d = vec2((d.x+wave*0.85)*0.54,d.y*0.13);
      rr = dot(d,d);
      if (rr<10.0) light += hue*(wet*blink*exp(-rr)*0.40*(0.53+0.47*wave));
    }
  }
  return light;
}
vec3 swarm(vec2 p, float scale, float t, float soft) {
  vec2 g = p * scale;
  vec2 id = floor(g);
  vec2 side = step(0.5, fract(g)) * 2.0 - 1.0;
  float px = scale * devicePx();
  vec3 c = vec3(0.0);
  for (int y = 0; y <= 1; y++) {
    for (int x = 0; x <= 1; x++) {
      vec2 cell = id + vec2(float(x), float(y)) * side;
      vec3 h = hash32(cell + scale * 1.7);
      if (h.z > 0.55) continue;
      vec2 wander = 0.3 * vec2(sin(t * (0.21 + 0.2 * h.x) + h.y * 30.0) + 0.4 * sin(t * 0.53 + h.x * 9.0), cos(t * (0.17 + 0.2 * h.y) + h.x * 21.0) + 0.4 * cos(t * 0.47 + h.y * 7.0));
      vec2 pos = cell + 0.5 + (h.xy - 0.5) * 0.12 + wander;
      vec2 d = g - pos;
      float r2 = dot(d, d);
      float pulse = 0.5 + 0.5 * sin(t * (0.5 + 0.6 * h.y) + h.x * 50.0);
      float blink = pulse * pulse * pulse;
      float core = exp(-r2 / (px * px * mix(4.0, 9.0, h.y) * soft * soft));
      float halo = exp(-r2 * 26.0 / (soft * soft)) * 0.22 * smoothstep(0.25, 0.09, r2);
      vec3 tint = tone(int(fract(h.x * 13.0) * 3.0));
      c += tint * (core * 1.3 + halo) * blink;
    }
  }
  return c;
}
void main() {
  float t = uTime;
  if (uArt.x==0.0) {
    vec2 p = centered();
    vec3 c = swarm(p + vec2(0.0, t * 0.004), 4.0, t, 2.2) * 0.75;
    c += swarm(p + vec2(3.1, 1.7 + t * 0.003), 9.0, t * 0.9, 1.0) * 0.8;
    outColor = lightColor(c*(0.15+0.85*(1.0-smoothstep(-0.05,0.42,p.y))));
    return;
  }
  vec2 uv = artUV();
  if (uv.y<0.32) { outColor = vec4(0.0); return; }
  float wet = pondMask(uv), wave = 0.0;
  vec4 fish = vec4(0.0);
  vec3 light = vec3(0.0);
  if (wet>0.0) {
    vec3 water = texture(uLightMap,uv).rgb;
    // Visible lily pads carry pigment, unlike the blue/black water around them.
    float pads = smoothstep(0.015,0.095,water.g-water.b)*smoothstep(0.0,0.042,water.g-water.r);
    wet *= 1.0-pads;
    float ripples = (uv.y-0.65)/(uv.y-0.47)*154.0;
    wave = sin(ripples*3.2 + 1.9*sin(uv.x*42.0+t*0.53) - t*2.7);
    vec3 glint = texture(uLightMap,uv+vec2(wave*0.0029,0.0)).rgb;
    light = max(glint-water*0.76,0.0)*wet*(0.32+0.51*wave*wave);
    vec4 deep = koi(uv,-0.132*t+0.14,1.0,wave,water);
    vec4 near = koi(uv,0.156*t,0.0,wave,water);
    fish = (near+deep*(1.0-near.a))*wet;

    // An intermittent breath leaves a pair of wavefronts behind at the point of surfacing.
    float age = sinceBreath();
    if (age<3.9) {
      float a = 0.156*(t-age), nose = 0.056*(0.96+0.12*cos(a));
      vec4 pose = koiPose(a,0.0);
      vec2 delta = artDelta(uv,pose.xy)*vec2(1.0,1.0/pitch)-nose*pose.zw;
      float radius = length(delta)-0.034*age+wave*0.0012;
      float ring = exp(-abs(radius)*660.0)+0.47*exp(-abs(radius+0.014)*500.0);
      float slope = 0.2+0.8*abs(dot(delta,vec2(-0.81,0.59)))/max(length(delta),0.001);
      light += (vec3(0.025,0.065,0.072)+0.60*glint)*wet*slope*ring*smoothstep(0.0,0.29,age)*(1.0-smoothstep(1.0,3.9,age));
    }
  }
  outColor = fish+lightColor(light+bankFireflies(uv,wet,wave));
}
`);

/** Sparks rising through a turbulent updraft at three depths, leaning with their drift and flickering as they cool, thickest near the floor. */
const SPARKS = `
vec3 sparks(vec2 p, float scale, float rise, float t, float soft, float chance) {
  vec2 g = p * scale + vec2(0.0, -t * rise);
  vec2 id = floor(g);
  float px = scale * devicePx();
  vec3 c = vec3(0.0);
  for (int y = -1; y <= 0; y++) {
    vec2 cell = id + vec2(0.0, float(y));
    vec3 h = hash32(cell + scale * 5.1);
    if (h.z > chance) continue;
    float rate = 0.9 + h.y;
    float phase = t * rate + h.x * 20.0 + cell.y * 0.7;
    vec2 pos = cell + vec2(0.5 + (h.x - 0.5) * 0.45 + 0.28 * sin(phase), 0.5 + (h.y - 0.5) * 0.8);
    vec2 d = g - pos;
    float r2 = dot(d, d);
    float w = px * mix(1.0, 1.9, h.y) * soft;
    // The glow is the widest falloff (sqrt(40) * w; the core is at most 3.2 * w).
    if (r2 > 20.0 * 40.0 * w * w) continue;
    vec2 dir = normalize(vec2(0.28 * rate * cos(phase), rise));
    vec2 local = vec2(dot(d, vec2(dir.y, -dir.x)), dot(d, dir));
    float len = w * mix(1.3, 3.2, h.x);
    float core = exp(-(local.x * local.x) / (w * w) - (local.y * local.y) / (len * len));
    float glow = exp(-r2 / (w * w * 40.0)) * 0.16;
    float flicker = 0.6 + 0.4 * sin(t * (6.0 + 8.0 * h.x) + h.y * 60.0) * sin(t * 2.3 + h.x * 11.0);
    float heat = 0.3 + 0.7 * fract(h.z * 17.0 + h.x);
    vec3 tint = mix(tone(0), tone(1), heat * fract(h.y * 23.0));
    if (fract(h.x * 91.0) > 0.94) tint = tone(2);
    c += tint * (core * mix(1.2, 2.4, heat) + glow) * flicker;
  }
  return c;
}
`;
const EMBERS = frag(`${SPARKS}
// The polished fold across the foreground laminate, in the uncropped painting.
float foldY(float x) { return 0.941 - 0.395*x + 0.025*exp(-7.0*x) + 0.0015*(1.0-smoothstep(0.29,0.40,x)); }
float hotSpot(float t) { return 0.37 + 0.24*sin(t*0.31+1.1); }

// Hot copper flakes peel off at the point of contact; each keeps its launch position
// as the highlight moves on. The near face hides flakes that fall back behind it.
vec3 copperFlakes(vec2 uv, float t, float edge) {
  if (abs(uv.x-hotSpot(t)) > 0.31 || edge < -0.31 || edge > 0.070) return vec3(0.0);
  vec3 c = vec3(0.0);
  float aa = devicePx()*uArt.y;
  // Below the lip only a short, softened reflection reaches the resin face.
  uv.y -= 2.9*max(edge,0.0);
  float reflection = exp(-max(0.0,edge)*95.0);
  for (int i = 0; i < 12; ++i) {
    float cycle = t*0.56 + float(i)/12.0;
    float age = fract(cycle);
    vec3 h = hash32(vec2(float(i),floor(cycle)));
    float start = hotSpot(t-age/0.56) + (h.x-0.5)*0.008;
    vec2 launch = vec2((h.y-0.36)*0.42,-0.26-0.35*h.z);
    vec2 travel = age*(launch+vec2(0.0,0.48*age));
    vec2 d = artDelta(uv,vec2(start,foldY(start))) - travel;
    float r2 = dot(d,d);
    if (r2 > 0.0016) continue;
    float spin = age*(3.4+5.5*h.z) + h.y*16.0;
    vec2 flake = turn(spin)*d;
    // The swarf curls: its width foreshortens, and the two sides catch the light at different angles.
    float reach = (0.003+0.014*h.x*h.x)*(1.0-0.34*age);
    float u = clamp(flake.x/reach,-1.0,1.0);
    float tilt = spin*1.7+u*0.87;
    flake.y -= reach*(0.18*u*u-0.09)*sin(tilt);
    float width = reach*(0.04+0.27*abs(cos(tilt)))*(1.0-0.70*abs(u));
    float body = 1.0-smoothstep(-aa,aa,max(abs(flake.y)-width,abs(flake.x)-reach));
    float flash = pow(max(0.0,cos(tilt+sign(flake.y)*0.58)),6.0);
    // An incandescent wake only at launch, along the tangent of the ballistic arc.
    vec2 stepBack = min(age,0.052)*(launch+vec2(0.0,0.96*age));
    float tail = clamp(-dot(stepBack,d)/max(dot(stepBack,stepBack),0.000001),0.0,1.0);
    float wake = (1.0-smoothstep(0.0002,0.0014,length(d+tail*stepBack)))*(1.0-tail)*(1.0-smoothstep(0.04,0.47,age));
    float heat = (1.0-smoothstep(0.38,1.0,age))*reflection;
    c += heat*((tone(0)*(1.2-0.61*age)+vec3(0.64,0.88,0.73)*flash)*body + tone(0)*(wake*0.82+0.22*exp(-r2*21000.0)));
  }
  return c;
}

void main() {
  vec2 p = centered();
  float t = uTime;
  vec2 drift = vec2(noise(p * 2.2 + vec2(0.0, -t * 0.25)) - 0.5, 0.0) * 0.14;
  vec2 q = p + drift;
  vec3 near = sparks(q, 5.0, 0.5, t, 2.6, 0.2) * 0.9;
  vec3 far = sparks(q + vec2(1.3, 0.0), 11.0, 0.8, t, 1.2, 0.26);
  far += sparks(q - vec2(2.1, 0.0), 22.0, 1.2, t, 1.0, 0.24) * 0.65;
  float floorHeat = 1.0-smoothstep(-0.55,0.6,p.y);
  float air = 0.15 + 0.85*floorHeat*floorHeat;
  if (uArt.x <= 0.0) {
    outColor = lightColor((near+far)*air + tone(0)*0.06*exp(-(p.y+0.5)*5.0));
    return;
  }

  vec2 uv = artUV();
  float edge = uv.y-foldY(uv.x);
  vec3 finish = texture(uLightMap,uv).rgb;
  vec3 c = air*(near*0.26 + far*0.39*(1.0-smoothstep(-0.05,0.0,edge)));

  // Light stretches along the polished lip but breaks into individual yarns on the matte face.
  float along = uv.x-hotSpot(t);
  float lip = exp(-along*along*520.0-abs(edge)*350.0);
  float graze = exp(-along*along*90.0-abs(edge)*32.0);
  float yarn = max(0.0, finish.r - textureOffset(uLightMap,uv,ivec2(2,-1)).r);
  c += tone(0)*graze*(0.30+finish.r*1.26+yarn*2.5) + vec3(2.25,1.55,0.83)*lip;
  // The same light reflected up the sloping back plate picks out only the raised twill.
  float bounce = along - 0.31*edge;
  c += vec3(1.0,0.68,0.48)*yarn*exp(-bounce*bounce*68.0)*1.85;
  c += copperFlakes(uv,t,edge);

  // The opposing reflection tracks the lacquered facets. Only existing blue steel catches it.
  float sweep = uv.x + 0.39*uv.y - 0.98 - 0.22*sin(t*0.23);
  float steel = max(0.0,finish.b-finish.r*0.85);
  c += vec3(0.58,0.78,1.0)*steel*exp(-sweep*sweep*98.0)*1.16;
  outColor = lightColor(c);
}
`);

/** Light in the painted corona, behind the ring's dark framework. */
const FOUNDRY = frag(`${SPARKS}
void main() {
  float t = uTime;
  vec3 light = sparks(centered(),9.0,0.38,t,1.35,0.16)*0.54;
  if (uArt.x>0.0) {
    vec2 uv = artUV();
    vec3 steel = texture(uLightMap,uv).rgb;
    float hot = smoothstep(0.18,0.62,steel.r-steel.b);
    vec2 radial = artDelta(uv,vec2(0.492,0.625));
    float corona = noise(radial/max(length(radial),0.001)*18.0 + t*0.42 + length(radial)*9.0);
    light += mix(tone(0),tone(2),corona)*hot*(0.06+0.36*corona*corona);
  }
  outColor = lightColor(light);
}
`);
/** Sunlight through a moving surface: a caustic net brightest near the top, slanting shafts and drifting motes. */
const CAUSTICS = frag(`
vec4 medusa(vec2 uv, vec2 center, float size, float phase, float visibility) {
  float eddy = uTime*0.16 + phase, beat = uTime*(1.48+0.09*phase) + phase;
  // A short contraction draws the margin in and jets the bell up, followed by a long refill.
  float stroke = 0.5 + 0.5*cos(beat - 0.56*(1.0-cos(beat)));
  float width = 1.0 - 0.22*stroke*stroke, height = 0.61 + 0.23*stroke*stroke;
  center += vec2(0.045*sin(eddy),0.039*cos(eddy*0.81) - size*(0.18*sin(beat)+0.051*sin(2.0*beat)));
  mat2 tilt = turn(-0.08-0.30*cos(eddy));
  vec2 q = tilt*artDelta(uv,center)/size;
  float px = devicePx()*uArt.y/size;
  if (q.y < -height-px || q.y > 3.24 || abs(q.x)>1.03+px+0.76*max(q.y,0.0)) return vec4(0);
  vec3 light = vec3(0);
  vec4 lens = vec4(0);

  // Look through the front of the dome to the far rim and the folded stomach at its base.
  vec2 cap = vec2(q.x/width,min(q.y,0.0)/height);
  float radius = length(cap);
  if (radius < 1.0+px && q.y < 0.31) {
    float z = sqrt(max(0.0,1.0-radius*radius));
    float span = sqrt(max(0.0,1.0-cap.x*cap.x));
    float fringe = 0.035*cos(15.0*atan(cap.x,max(0.002,span))+phase)*span;
    float lip = span*0.20+fringe;
    float skin = (1.0-smoothstep(1.0-px,1.0+px,radius))*(1.0-smoothstep(lip-px,lip+px,q.y));
    vec3 normal = vec3(cap,z);
    // Bend the actual ribbon or rock seen through the bell, retaining the clear path around its edge.
    vec2 bend = transpose(tilt)*cap*size*z*0.55 / vec2(5504.0/3072.0,1.0);
    lens = vec4(texture(uLightMap,uv-bend).rgb,1.0)*(0.46*z*skin*visibility);
    float facing = max(0.0,dot(normal,vec3(0.35,-0.78,0.52)));
    float canal = 0.5+0.5*cos(12.0*atan(cap.x,max(z,0.002))+1.3*cap.y+phase);
    float rim = exp(-abs(q.y-lip)/(0.022+0.4*px)) + 0.28*exp(-abs(q.y+0.14*span+fringe)*26.0);
    float folds = sin(14.0*q.x/width+phase);
    float core = exp(-q.x*q.x*4.8 - 49.0*pow(abs(q.y+height*0.34-0.10*folds),2.0));
    light = skin*(tone(1)*(0.13+0.35*core) + tone(0)*(0.09+0.31*canal*canal*canal)*facing
      + tone(2)*(rim*0.66+0.53*pow(1.0-z,2.0)+0.25*pow(facing,9.0)));
  }

  if (q.y > -0.13 && q.y < 3.24) {
    float down = max(0.0,q.y);
    // The distal ends are still in the water the animal has just swum through.
    float lag = (sin(eddy-down*0.25)-sin(eddy))*0.064/size;
    float wake = lag + 0.10*down*sin(2.3*down-beat*0.57+phase);
    for (int i=0; i<8; ++i) {
      float k = float(i), a = k*2.39996 + 0.34;
      bool oral = i<2;
      float root = oral ? (k-0.5)*0.36 : 0.87*cos(a);
      float y = q.y - (oral ? -0.10 : 0.16*sin(a));
      float along = clamp(y/(oral ? 1.55+0.42*k : 2.0+1.0*sin(a+1.1)),0.0,1.0);
      float taper = 1.0-smoothstep(0.48,1.0,along);
      if (y<0.0 || taper<=0.0) continue;
      float curl = 3.9*y-beat*0.68+a;
      float path = root*width*(1.0-0.47*along)+wake+0.10*sin(curl)*down;
      float fold = sin(11.0*y-curl+phase);
      float w = (oral ? 0.04+0.075*abs(fold) : 0.013+0.006*cos(a))*taper;
      float across = q.x-path;
      float strand = (1.0-smoothstep(w*0.5,w+px,abs(across)))*taper*w/(w+0.5*px)*smoothstep(0.0,0.10,y);
      float edge = oral ? exp(-abs(across-w*fold)/(0.014+px)) : 1.0;
      light += mix(tone(1),tone(0),0.30+0.26*sin(a))*strand*(0.23+0.48*edge);
    }
  }
  vec4 emission = lightColor(light*visibility);
  return emission + lens*(1.0-emission.a);
}
float caustic(vec2 uv, float t) {
  vec2 p = mod(uv * 6.2831853, 6.2831853) - 250.0;
  vec2 i = p;
  float c = 1.0;
  vec2 base = p * 0.005;
  for (int n = 0; n < 4; n++) {
    float tt = t * (1.0 - 3.5 / float(n + 1));
    i = p + vec2(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
    vec2 wave = vec2(sin(i.x + tt), cos(i.y + tt));
    // Multiply through the reciprocal length by |wave.x * wave.y| to avoid per-axis divides.
    vec2 weighted = base * wave.yx;
    c += abs(wave.x * wave.y) * inversesqrt(max(dot(weighted, weighted), 1e-20));
  }
  c /= 4.0;
  c = 1.17 - pow(c, 1.4);
  c *= c;
  c *= c;
  return c * c;
}
vec3 motes(vec2 g, float radius) {
  vec3 h = hash32(floor(g));
  if (h.z > 0.12) return vec3(0);
  vec2 f = fract(g) - 0.5 - (h.xy - 0.5) * 0.6;
  float mr = radius * mix(1.0, 2.2, h.x);
  float r2 = dot(f, f);
  if (r2 > 20.0*mr*mr) return vec3(0);
  return mix(tone(2), tone(1), h.y) * exp(-r2/(mr*mr)) * (0.5+0.5*sin(uTime*(0.6+h.y)+h.x*30.0));
}
// Unregistered ambient water for a custom picture or the gradient alone.
vec3 openWater(vec2 p, float t) {
  vec2 uv = p * vec2(1.0, 1.35) * 0.9 + vec2(0.0, t * 0.02);
  float net = caustic(uv, t);
  float depth = smoothstep(-0.55, 0.5, p.y);
  float mixT = smoothstep(0.3, 0.7, noise(p * 1.3 + t * 0.05));
  vec3 hue = mix(tone(0), tone(1), mixT);
  vec3 c = mix(hue, tone(2), clamp(net * 0.6, 0.0, 1.0)) * net * (0.15 + 0.85 * depth) * 1.2;
  float sx = p.x + p.y * 0.35;
  float shafts = noise(vec2(sx * 7.0 + t * 0.2, t * 0.15)) * noise(vec2(sx * 3.0 - t * 0.1, 4.0));
  c += mix(tone(2), tone(0), 0.4) * pow(shafts, 1.5) * smoothstep(-0.4, 0.5, p.y) * 0.22;
  return c + motes((p+vec2(t*0.01,t*0.025))*34.0,34.0*devicePx())*0.5;
}
void main() {
  float t = uTime*0.35;
  if (uArt.x <= 0.0) { outColor = lightColor(openWater(centered(),t)); return; }
  vec2 uv = artUV();
  vec3 rock = texture(uLightMap,uv).rgb;
  // Diverging shafts originate at the painted surface break. Only scattered light reaches open water.
  float ray = (uv.x-0.67+uv.y*0.17)/(0.20+0.46*uv.y);
  float aperture = exp(-ray*ray*2.0 - uv.y*2.8);
  float shaft = noise(vec2(ray*9.0+t*0.43,t*0.18));
  shaft *= 0.28+0.72*noise(vec2(ray*24.0-t*0.34,t*0.18+3.7));
  float light = shaft*aperture*smoothstep(0.06,0.26,rock.b);
  vec3 c = mix(tone(0),tone(2),0.60)*light*0.46;

  // Project sharp, compressed light onto ledges and surface ripples, never across the water column.
  float slope = max(0.08+0.41*uv.y-uv.x, uv.x-(0.94-0.36*uv.y));
  float surface = (1.0-smoothstep(0.015,0.14,uv.y))*smoothstep(0.08,0.52,rock.g);
  float wall = smoothstep(-0.05,0.08,slope)*smoothstep(0.06,0.48,rock.g);
  if (wall+surface > 0.004) {
    vec2 relief = vec2(uv.x*2.8+uv.y*0.64, uv.y*4.0+0.16*rock.g);
    float net = caustic(relief,t);
    c += mix(tone(0),tone(2),0.34)*net*(1.4*wall+0.9*surface);
  }
  vec2 water = artDelta(uv,vec2(0.5));
  vec2 drift = vec2(0.008*sin(6.0*uv.y+t*0.53)-t*0.008,-t*0.012);
  c += motes((water+drift)*38.0,0.032)*(0.16+light);
  c += motes((water+drift*2.6)*11.0+3.7,0.022)*(0.18+0.5*light);
  vec4 nearBell = medusa(uv,vec2(0.647,0.313),0.066,0.0,1.48);
  vec4 farBell = medusa(uv,vec2(0.417,0.576),0.029,3.7,0.69);
  vec4 animals = nearBell + farBell*(1.0-nearBell.a);
  outColor = animals + lightColor(c)*(1.0-animals.a);
}
`);

/** Sakura Mist: loose petals in the valley air and a close bough shedding blossoms into the sunrise. */
const PETALS = frag(`
// Clip the curved sheet to a tapered base and two rounded, notched lobes.
float outline(vec2 q) {
  float x = q.x - 0.07*(1.0-q.y*q.y);
  float tip = max(q.y,0.0)*0.18*exp(-46.0*(x-0.06)*(x-0.06));
  return length(vec2(x / max(0.24,0.61+0.26*q.y), q.y+tip-0.055*x)) - 1.0;
}
// In petal space z = k.x*x² + k.y*y². Intersect both sides of the curl so even its
// edge-on silhouette has thickness; use the visible surface normal to light the lip.
vec4 silk(vec2 offset, float px, float roll, float swing, float seed, vec3 sun) {
  if (dot(offset,offset) > 1.5) return vec4(0);
  float pitch = 0.55 + 0.32*sin(roll*0.64+seed);
  vec3 across = vec3(cos(swing),-sin(swing),0);
  vec3 along = vec3(-across.y*cos(pitch),across.x*cos(pitch),sin(pitch));
  across = cos(roll)*across - sin(roll)*cross(across,along);
  mat3 basis = mat3(across, along, cross(across,along));
  vec3 o = vec3(offset,0)*basis, ray = vec3(0,0,1)*basis;
  vec2 k = vec2(0.87+0.20*sin(seed+roll),0.32);
  float a = dot(k,ray.xy*ray.xy), b = 2.0*dot(k,o.xy*ray.xy)-ray.z;
  float disc = b*b - 4.0*a*(dot(k,o.xy*o.xy)-o.z);
  if (disc <= 0.0) return vec4(0);
  float root = sqrt(disc);
  vec2 q = o.xy + ray.xy*((-b+root)/(2.0*a));
  // If the nearer solution falls outside the petal it doesn't cover the far lip.
  float edge = outline(q);
  float aa = min(0.32,px*(0.7+0.55/max(root,0.1)));
  vec2 far = o.xy + ray.xy*((-b-root)/(2.0*a));
  float farEdge = outline(far);
  if (edge > 0.0 && farEdge < edge) { q = far; edge = farEdge; }
  float alpha = (1.0-smoothstep(-aa,aa,edge))*smoothstep(0.0,max(0.001,2.0*a*px),disc);
  if (alpha <= 0.0) return vec4(0);

  // Fluted silk and fine veins fan out from the narrow base. Keep their contrast in the
  // close pass; distant petals should read as the same material, not flickering threads.
  float fan = atan(q.x-0.09*(1.0-q.y*q.y),max(0.13,q.y+1.10));
  float detail = 1.0-smoothstep(0.045,0.14,px);
  float flutes = cos(15.0*fan+0.65*q.y);
  float veins = pow(max(cos(37.0*fan+q.y+0.34*sin(16.0*fan)),0.0),7.0)*detail;
  vec3 n = basis*normalize(vec3(-2.0*k*q + vec2(0.24*flutes,0),1));
  if (n.z < 0.0) n = -n;
  float light = dot(n,sun);
  float tip = smoothstep(-0.87,0.82,q.y);
  float thin = smoothstep(-0.52,0.03,edge);
  float transmitted = max(-light,0.0)*(0.36+0.38*tip+0.26*thin);
  vec3 pigment = mix(tone(2)*vec3(0.92,0.74,0.91),tone(0),0.11+0.60*tip+0.14*sin(seed));
  vec3 color = mix(pigment,tone(1),0.10+0.67*transmitted+0.68*max(light,0.0));
  color += tone(1)*(0.11*exp(-abs(edge)*15.0)+0.022*flutes*detail);
  color -= vec3(0.038,0.078,0.043)*veins*(0.5+0.5*transmitted);
  alpha *= 0.96-0.12*thin;
  return vec4(clamp(color,0.0,1.0)*alpha,alpha);
}
vec4 over(vec4 front, vec4 back) { return front + back * (1.0 - front.a); }

vec4 airborne(vec2 p, float scale, float chance, float t, float px, vec3 sun) {
  vec2 g = p*scale + vec2(-0.38,0.29)*t;
  g.x += 0.31*sin(p.y*4.6+t*0.54);
  vec3 h = hash32(floor(g)+scale*2.3);
  if (h.z > chance) return vec4(0);
  float beat = t*(0.69+h.x*0.65)+h.y*26.0;
  vec2 delta = fract(g)-0.5-(h.xy-0.5)*0.35 - vec2(0.12*sin(beat),0.07*cos(beat*1.3));
  float size = 0.08+0.074*h.y;
  return silk(delta/size,px*scale/size,beat,0.92*sin(beat*0.73)+h.x*5.0,h.y*16.0,sun);
}

// Release under a real spray of blossoms. The petal rocks up on each gust, drops in the
// lull, then passes closer to the camera: the perspective scales its travel and silhouette together.
vec4 fromBough(vec2 uv, vec2 start, float stream, float t, vec3 sun) {
  float clock = t*(0.067+0.009*stream)+stream*0.231;
  float life = fract(clock);
  vec3 h = hash32(vec2(floor(clock)+19.0,stream+3.0));
  float beat = life*(11.0+5.0*h.y)+6.28*h.x;
  float gust = smoothstep(0.0,0.20,life);
  float depth = 1.0-0.55*life;
  vec2 travel = vec2((0.48+0.29*h.x)*life, -(0.25+0.28*h.z)*life);
  travel += gust*vec2(0.064*sin(beat),0.048*cos(beat));
  vec2 pos = artDelta(uv,start)*vec2(1,-1)*depth-travel;
  float size = (0.020+0.012*h.y)*(0.8+0.2*gust);
  vec4 petal = silk(pos/size,devicePx()*uArt.y*depth/size,beat+0.55*sin(beat),0.94*sin(beat*0.73)+0.55*stream,h.z*8.0,sun);
  return petal*smoothstep(0.0,0.055,life)*(1.0-smoothstep(0.92,1.0,life));
}
void main() {
  bool painted = uArt.x>0.0;
  vec2 uv = artUV();
  vec2 p = painted ? artDelta(uv,vec2(0.5))*vec2(1,-1) : centered();
  float px = devicePx()*(painted ? uArt.y : 1.0);
  vec2 towardSun = painted ? artDelta(vec2(0.272,0.466),uv)*vec2(1,-1) : vec2(-0.5,0.27);
  vec3 sun = normalize(vec3(towardSun,-0.52));
  vec4 away = airborne(p,15.0,0.13,uTime*0.76,px,sun)*0.53;
  vec4 mid = airborne(p+vec2(2.1,0.6),6.7,0.24,uTime,px,sun)*0.77;
  vec4 c = over(mid,away);
  if (painted) {
    vec3 ink = texture(uLightMap,uv).rgb;
    // Near blossom sprays screen the distant drift, but not the petals they shed in front of us.
    float bough = 1.0-smoothstep(0.26,0.40,uv.x+0.44*uv.y);
    bough += smoothstep(1.20,1.37,uv.x+0.56*uv.y);
    c *= 1.0 - bough*smoothstep(0.075,0.20,ink.r-ink.g);
    // Morning haze follows only the pale gaps between blue ridgelines.
    float valley = smoothstep(0.50,0.65,uv.y)*smoothstep(0.76,0.95,ink.r)*(1.0-smoothstep(0.04,0.13,ink.r-ink.g));
    if (valley>0.0) {
      vec2 drift = uv*vec2(5,31)-uTime*vec2(0.10,0.045);
      float fog = smoothstep(0.29,0.77,noise(drift)*0.72+noise(drift*2.1)*0.28);
      c = over(c,vec4(mix(vec3(1.0,0.89,0.85),vec3(0.90,0.88,0.98),uv.x),1)*valley*fog*0.22);
    }
    c = over(fromBough(uv,vec2(0.294,0.285),0.0,uTime,sun),c);
    c = over(fromBough(uv,vec2(0.433,0.030),1.0,uTime,sun),c);
    c = over(fromBough(uv,vec2(0.070,0.210),2.0,uTime,sun),c);
    c = over(fromBough(uv,vec2(0.196,0.114),3.0,uTime,sun),c);
  } else {
    c = over(airborne(p,3.8,0.21,uTime,px*1.5,sun)*0.85,c);
  }
  outColor = c;
}
`);
/** Rain slanting past the lens at three depths, tinted by the neon, and beads that land on the glass and fade. */
const RAIN = frag(`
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

export const THEME_FRAGMENT_SHADERS: Record<ThemeShader, string> = {
  nebula: NEBULA,
  starfield: STARFIELD,
  fireflies: FIREFLIES,
  embers: EMBERS,
  foundry: FOUNDRY,
  caustics: CAUSTICS,
  petals: PETALS,
  rain: RAIN,
};
