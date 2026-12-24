import * as THREE from 'three';
import { AIR_GLSL, SHADOW_GLSL, type AirUniforms } from './air';
import { HEAVE_GLSL } from './heave';
import { bend, ground, HALF_LENGTH, RADIUS, smooth, toWindow, WINDOW } from './survey';

/** Even steps near the origin, growing further out. */
function steps(fine: number, reach: number, end: number, growth: number): number[] {
  const out = [0];
  for (let x = 0, d = fine; x < end; ) {
    if (x >= reach) d *= growth;
    x = Math.min(end, x + d);
    out.push(end - x < d * 0.4 ? (x = end) : x);
  }
  return [
    ...out
      .slice(1)
      .reverse()
      .map((x) => -x),
    ...out,
  ];
}

function landGeometry(): THREE.BufferGeometry[] {
  const around = steps(4, 130, Math.PI * RADIUS, 1.045);
  const along = steps(6, 160, HALF_LENGTH, 1.05);
  const position: number[] = [];
  const survey: number[] = [];
  const halves: number[][] = [[], []];
  for (const z of along)
    for (const s of around) {
      position.push(...bend(s, z, ground(s, z)));
      survey.push(s, z);
    }
  for (let j = 0; j < along.length - 1; j++)
    for (let i = 0; i < around.length - 1; i++) {
      if (toWindow((around[i] + around[i + 1]) / 2) < -2) continue;
      const a = j * around.length + i;
      halves[along[j] < 0 ? 0 : 1].push(a, a + around.length, a + 1, a + 1, a + around.length, a + around.length + 1);
    }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('survey', new THREE.Float32BufferAttribute(survey, 2));
  geometry.setIndex(halves.flat());
  geometry.computeVertexNormals();
  return halves.map((index, i) => {
    const half = new THREE.BufferGeometry();
    for (const [name, attribute] of Object.entries(geometry.attributes)) half.setAttribute(name, attribute);
    half.setIndex(index);
    half.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, RADIUS, (i - 0.5) * HALF_LENGTH), Math.hypot(HALF_LENGTH / 2, RADIUS + 4));
    return half;
  });
}

const landVertex = /* glsl */ `
attribute vec2 survey;
uniform mat4 shadowMatrix;
varying vec3 vWorld, vNormal2;
varying vec2 vSurvey;
varying vec4 vShade;
#ifdef HEAVES
${HEAVE_GLSL}
#endif
void main() {
  vWorld = position; vNormal2 = normal; vSurvey = survey;
#ifdef HEAVES
  // Blocks standing out of the field are models of their own, so only the rings move this.
  if (heaveFrom.w > 0.5 && abs(survey.x) < 300.0) {
    float t = survey.x / ${RADIUS.toFixed(1)};
    vec2 at = vec2(${RADIUS.toFixed(1)} * tan(t), survey.y);
    float h = ringsAt(at);
    vec2 slope = vec2(ringsAt(at + vec2(1.0, 0.0)), ringsAt(at + vec2(0.0, 1.0))) - h;
    vWorld += vec3(-sin(t), cos(t), 0.0) * h;
    vNormal2 = normalize(normal - vec3(cos(t), sin(t), 0.0) * slope.x - vec3(0.0, 0.0, slope.y));
  }
#endif
  vShade = shadowMatrix * vec4(vWorld + vNormal2 * 0.06, 1.0);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(vWorld, 1.0);
}`;
const landFragment = /* glsl */ `
varying vec3 vWorld, vNormal2;
varying vec2 vSurvey;
varying vec4 vShade;
${AIR_GLSL}
${SHADOW_GLSL}
// One dropped stalk in each square, lying any way it fell.
float strawAt(vec2 q) {
  vec2 cell = floor(q);
  vec3 h = fract(sin(vec3(dot(cell, vec2(127.1, 311.7)), dot(cell, vec2(269.5, 183.3)), dot(cell, vec2(419.2, 371.9)))) * 43758.5453);
  vec2 at = fract(q) - 0.5 - (h.xy - 0.5) * 0.3;
  float turn = h.z * 6.283;
  vec2 along = vec2(cos(turn), sin(turn));
  float off = length(at - along * clamp(dot(at, along), -0.36, 0.36) - vec2(-along.y, along.x) * (h.x - 0.5) * 0.5 * dot(at, along) * dot(at, along));
  float blur = fwidth(q.x) + fwidth(q.y);
  return (1.0 - smoothstep(0.006, 0.013 + blur, off)) * step(0.25, h.x) * (1.0 - smoothstep(0.15, 0.5, blur));
}
void main() {
  vec3 away = vWorld - landEye;
  float d = length(away);
  vec3 dir = away / d;
  vec3 n = normalize(vNormal2);
  vec2 p = vSurvey;
  // The painted map is a pixel every half metre. Close to, its edges fray along clods and roots instead of blurring.
  float hand = 1.0 - smoothstep(10.0, 60.0, d);
  vec4 clod = vec4(0.5);
  vec4 crumb = vec4(0.5);
  vec2 uv = mapUv(p.x, p.y);
  if (hand > 0.0) {
    clod = texture2D(noiseMap, p * 0.31);
    crumb = texture2D(noiseMap, p * 1.7);
    uv = mapUv(p.x + (clod.b + crumb.b - 1.0) * 0.9 * hand, p.y + (clod.a + crumb.a - 1.0) * 0.9 * hand);
  }
  vec3 color = texture2D(landMap, uv).rgb;
  vec3 data = texture2D(dataMap, uv).rgb;
  if (vWorld.y < 60.0) {
    float pool = lakeAt(vWorld.xz);
    data = mix(data, vec3(0.0, 1.0, 0.0), pool);
  }
  vec4 broad = texture2D(noiseMap, p * 0.013);
  float near = 1.0 - smoothstep(5.0, 30.0, d);
  float wheat = data.r;
  float valley = 1.0 - smoothstep(110.0, 170.0, abs(p.x));
  float standing = 1.0;
  float cut = 0.0;
  if (valley > 0.0) { standing = standingAt(vWorld.xz); cut = mownAt(vWorld.xz); }
  vec2 laid = drawnAt(vWorld);
  float crop = wheat * standing * (1.0 - cut);

  color *= 0.84 + 0.32 * broad.g;
  float dry = 1.0 - smoothstep(0.05, 0.4, data.g);
  if (hand > 0.0) {
    // Everything that isn't wheat: turf, vine rows, turned earth, and grass under the poppies.
    float bare = (1.0 - wheat) * dry * hand;
    float red = smoothstep(2.6, 3.5, color.r / max(color.g, 0.01));
    float turf = max(red, smoothstep(0.84, 1.0, color.g / max(color.r, 0.01)));
    vec3 under = mix(color, vec3(0.20, 0.27, 0.06), red * (1.0 - smoothstep(6.0, 34.0, d)));
    float blades = crumb.b * 0.55 + crumb.a * 0.45;
    vec3 grass = under * mix(vec3(0.36, 0.42, 0.30), vec3(1.5, 1.42, 1.1), smoothstep(0.3, 0.72, blades)) * (0.8 + 0.4 * clod.g);
    vec3 soil = color * mix(vec3(0.62, 0.55, 0.52), vec3(1.24, 1.2, 1.14), smoothstep(0.32, 0.68, crumb.b * 0.6 + clod.a * 0.4));
    soil *= 1.0 - 0.5 * smoothstep(0.7, 0.8, crumb.a) * smoothstep(0.55, 0.65, clod.b);
    vec3 ground1 = mix(soil, grass, turf);
    float paved = smoothstep(0.12, 0.3, data.b) * (1.0 - turf);
    if (paved > 0.0) {
      // Setts in rows, worn pale on top, with moss and shadow between them.
      vec2 sett = vec2(p.x / 0.34 + 0.5 * step(0.5, fract(p.y / 0.5)), p.y / 0.25);
      vec2 rim = 0.5 - abs(fract(sett) - 0.5);
      float own = fract(sin(dot(floor(sett), vec2(12.9, 78.2))) * 43758.5);
      float blur = fwidth(sett.y) * 1.2;
      float top = smoothstep(0.05, 0.17 + blur, min(rim.x * 1.3, rim.y) + (crumb.b - 0.5) * 0.09);
      vec3 stone = mix(vec3(0.60, 0.47, 0.34), vec3(0.86, 0.73, 0.55), own) * (0.84 + 0.3 * crumb.a);
      vec3 gap = mix(vec3(0.24, 0.17, 0.12), vec3(0.22, 0.26, 0.09), smoothstep(0.45, 0.65, clod.g));
      ground1 = mix(ground1, mix(mix(gap, stone, top), stone * 0.86, smoothstep(0.25, 0.8, blur)), paved);
    }
    color = mix(color, ground1, bare);
    n = normalize(n + (vec3(crumb.b, 0.5, crumb.a) - 0.5) * 0.9 * bare * (1.0 - smoothstep(4.0, 26.0, d)));
  }
  // Ears lie over in a gust and show their pale side.
  float gust = gustAt(p) * wind;
  vec3 sheen = vec3(1.0, 0.83, 0.5);
  color = mix(color, sheen * 0.9, crop * gust * 0.42);
  color *= mix(1.0, 0.86 + 0.28 * texture2D(noiseMap, p * vec2(0.11, 0.05)).b, crop);
  if (near > 0.0 && crop > 0.0) {
    // Looking down between the stalks there is straw and shadow, not ears.
    float straw = max(strawAt(p * 2.3), max(strawAt(p.yx * 3.3 + 7.7), strawAt(p * 4.7 + 3.1)));
    vec3 floorOf = mix(vec3(0.15, 0.062, 0.028), vec3(0.44, 0.205, 0.075), crumb.b * 0.6 + clod.g * 0.4);
    floorOf = mix(floorOf, vec3(0.66, 0.43, 0.18) * (0.55 + 0.7 * crumb.a), straw * 0.7);
    color = mix(color, floorOf, crop * near * 0.92);
  }
  if (cut > 0.0 || wheat * (1.0 - standing) > 0.0) {
    vec4 grit = hand > 0.0 ? clod : texture2D(noiseMap, p * 0.31);
    vec4 fine = hand > 0.0 ? crumb : texture2D(noiseMap, p * 1.7);
    vec3 lane = mix(vec3(0.66, 0.43, 0.22), vec3(0.88, 0.68, 0.42), grit.b * 0.55 + fine.a * 0.45);
    // Cart ruts with a grassy crown, pressed deeper where the soil is damp.
    float rut = exp(-pow((abs(vWorld.x) - 0.78) * 4.2, 2.0)) * step(0.9, pathHalf) * smoothstep(0.3, 0.6, grit.g + 0.15);
    lane *= 1.0 - 0.3 * rut;
    lane = mix(lane, vec3(0.93, 0.80, 0.58), smoothstep(0.72, 0.8, fine.a) * smoothstep(0.5, 0.62, grit.b) * 0.7);
    float green = smoothstep(0.5, 0.75, grit.g * 0.5 + fine.g * 0.35 + 0.42 * borderAt(vWorld.xz) - rut * 0.3);
    lane = mix(lane, mix(vec3(0.27, 0.33, 0.08), vec3(0.50, 0.50, 0.15), fine.b), green * 0.85);
    color = mix(color, lane, wheat * (1.0 - standing));
    vec3 stubble = mix(vec3(0.93, 0.80, 0.55), vec3(0.80, 0.60, 0.32), smoothstep(0.35, 0.65, texture2D(noiseMap, vec2(p.x * 0.42, p.y * 0.03)).b));
    color = mix(color, stubble, cut);
    if (mownReveal > 0.0) color *= 1.0 - 0.55 * cut * (1.0 - mownAt(vWorld.xz + keyDir.xz * 1.7));
  }
  color = mix(color * (1.0 - 0.8 * laid.y), vec3(0.97, 0.86, 0.62), laid.x * 0.85);
  float outside = valley > 0.0 ? roadAt(vWorld.xz) : 1.0;
  if (outside < 0.1) {
    // Setts in rows, in diamonds of two colours, inside a pale kerb with a red line let in beside it.
    vec2 w = vWorld.xz;
    float blur = fwidth(w.x) + fwidth(w.y);
    vec2 sett = vec2(w.x / 0.36 + 0.5 * step(0.5, fract(w.y / 0.52)), w.y / 0.26);
    vec2 rim = 0.5 - abs(fract(sett) - 0.5);
    vec3 own = fract(sin(dot(floor(sett), vec2(12.9, 78.2))) * vec3(43758.5, 22578.1, 19642.3));
    float fine2 = 1.0 - smoothstep(0.08, 0.34, blur);
    float top = mix(0.86, smoothstep(0.03, 0.15 + blur * 2.0, min(rim.x * 1.35, rim.y) + (crumb.b - 0.5) * 0.08), fine2);
    vec2 turned = vec2(w.x + w.y, w.x - w.y) / 4.4;
    float check = smoothstep(-0.03 - blur * 0.2, 0.03 + blur * 0.2, (abs(fract(turned.x) - 0.5) - 0.25) * (abs(fract(turned.y) - 0.5) - 0.25) * 16.0);
    vec3 stone = mix(vec3(0.70, 0.42, 0.26), vec3(0.88, 0.70, 0.47), check);
    stone *= mix(1.0, 0.8 + 0.34 * own.x, 0.35 + 0.65 * fine2) * (0.86 + 0.28 * crumb.a);
    float kerb = smoothstep(-0.46 - blur, -0.46 + blur, outside);
    float inlay = (1.0 - smoothstep(0.07, 0.07 + blur, abs(outside + 0.72)));
    stone = mix(stone, vec3(0.62, 0.09, 0.05) * (0.85 + 0.3 * crumb.a), inlay);
    stone = mix(stone, vec3(0.95, 0.86, 0.70) * (0.86 + 0.26 * crumb.b), kerb);
    top = max(top, kerb * step(0.03, abs(outside + 0.46)));
    vec3 paving = mix(vec3(0.20, 0.13, 0.09), stone, top);
    float on = 1.0 - smoothstep(-0.02 - blur, 0.05 + blur, outside);
    // Worn to a dull shine down the middle, where everybody walks.
    paving *= 1.0 + 0.1 * smoothstep(0.0, 3.0, -outside) * broad.a;
    color = mix(color, paving, on);
    crop *= 1.0 - on;
    n = normalize(n + vec3(own.y - 0.5, 0.0, own.z - 0.5) * 0.22 * fine2 * on * (1.0 - kerb));
  }
  if (valley > 0.0 && crop > 0.0) color += sheen * rippleAt(vWorld.xz) * 0.25 * crop;
  n = normalize(n + (vec3(broad.b, 0.5, texture2D(noiseMap, p * 0.013 + 0.37).b) - 0.5) * 0.3);
  float sun = valley > 0.0 ? sunAt(vShade) : 1.0;
  sun *= cloudShade(p);
  color = moonlit(color);
  vec3 c = color * lit(n, vWorld, sun);
  // Wheat between the eye and the sun glows through.
  float through = pow(max(dot(dir, normalize(vec3(-0.12, 0.05, -1.0))), 0.0), 4.0);
  c += color * blazeColor * through * crop * 0.35 * sun;
  c += color * lampsAt(vWorld, n, 0.0);

  if (data.g > 0.02) {
    float t = clock * 0.35;
    vec2 q = vec2(p.x, p.y);
    vec2 wave = texture2D(noiseMap, q * vec2(0.055, 0.02) + vec2(t * 0.05, t * 0.06)).ba + texture2D(noiseMap, q * vec2(0.021, 0.034) - vec2(t * 0.03, t * -0.04)).gb - 1.0;
    float lap = 1.0 - smoothstep(12.0, 90.0, d);
    if (lap > 0.0) wave += lap * (texture2D(noiseMap, q * vec2(0.24, 0.11) + vec2(t * 0.11, t * 0.16)).ab + texture2D(noiseMap, q * vec2(0.13, 0.31) - vec2(t * 0.13, t * 0.09)).ba - 1.0) * 1.5;
    vec3 up = normalize(vec3(-vWorld.x, HULL - vWorld.y, 0.0));
    vec3 side = vec3(up.y, -up.x, 0.0);
    vec3 wn = normalize(up + side * wave.x * 0.16 + vec3(0.0, 0.0, 1.0) * wave.y * 0.16);
    vec3 r = reflect(dir, wn);
    // The sun-line runs overhead, so every river carries a long broken streak of it.
    vec2 toAxis = vec2(-vWorld.x, HULL - vWorld.y);
    float miss = abs(r.x * toAxis.y - r.y * toAxis.x) / length(toAxis);
    float streak = exp(-miss * miss * 160.0) + exp(-miss * miss * 9.0) * 0.16;
    // From near the axis every river would mirror the whole line at once and burn out white.
    streak *= 0.05 + 0.95 * smoothstep(0.3, 0.85, length(landEye.xy - vec2(0.0, HULL)) / HULL);
    float glint = pow(max(dot(r, keyDir), 0.0), 220.0);
    float fresnel = 0.12 + 0.88 * pow(1.0 - max(dot(-dir, up), 0.0), 4.0);
    vec3 deep = vec3(0.02, 0.21, 0.27) * (shadeColor + axisColor + keyColor * 0.8);
    vec3 water = mix(deep, mix(paneColor, airColor(r), 0.45) * 0.9, fresnel) + (axisColor * 2.2 + blazeColor * 0.4) * lineLevel * streak + keyColor * glint * 5.0 * sun;
    if (lake.z > 0.0) water += vec3(1.0, 0.62, 0.2) * rippleAt(vWorld.xz) * lakeAt(vWorld.xz) * (0.7 + 0.9 * abs(wave.x));
    // Close in, the bed shows through the shallows and the water breaks white along the bank.
    float shore = lap * (1.0 - smoothstep(0.55, 0.98, data.g));
    water = mix(water, color * vec3(0.5, 0.78, 0.74) * (shadeColor + axisColor + keyColor * sun * 0.7), shore * 0.55 * (1.0 - fresnel));
    water += (keyColor * sun + shadeColor) * shore * smoothstep(0.56, 0.7, texture2D(noiseMap, q * 0.5 + vec2(t * 0.06, sin(clock * 0.7) * 0.05)).b) * 0.55;
    c = mix(c, water, smoothstep(0.3, 0.7, data.g));
  }
  // Night: lanes and squares glow, and farm lamps prick the fields.
  if (night > 0.0) {
    vec2 cell = floor(p / 19.0);
    float h = fract(sin(dot(cell, vec2(41.3, 289.1))) * 43758.5);
    vec2 at = fract(p / 19.0) - vec2(0.3 + 0.4 * h, 0.3 + 0.4 * fract(h * 57.0));
    float lamp = step(0.86, h) * exp(-dot(at, at) * 160.0) * smoothstep(60.0, 120.0, abs(p.x)) * (1.0 - data.g);
    float street = data.b * dry * (0.35 + 1.2 * smoothstep(0.5, 0.8, texture2D(noiseMap, p * 0.19).a));
    if (hand > 0.0) {
      // Among the houses the light lies in pools under the lamps, on the setts and not over them.
      vec2 post = floor(p / 9.0);
      vec2 off = (fract(p / 9.0) - 0.5 - (vec2(fract(sin(dot(post, vec2(41.3, 289.1))) * 43758.5), fract(sin(dot(post, vec2(97.1, 13.7))) * 43758.5)) - 0.5) * 0.5) * 9.0;
      street = mix(street, data.b * dry * (0.06 + 1.5 * exp(-dot(off, off) * 0.2)) * dot(color, vec3(0.8, 1.1, 0.8)), hand);
    }
    c += vec3(1.0, 0.50, 0.17) * night * (street * 1.5 + lamp * 2.4);
  }
  gl_FragColor = vec4(throughAir(c, vWorld), 1.0);
}`;

const paneFragment = /* glsl */ `
varying vec3 vWorld, vNormal2;
varying vec2 vSurvey;
varying vec4 vShade;
${AIR_GLSL}
void main() {
  vec3 dir = normalize(vWorld - landEye);
  float across = (abs(vSurvey.x) - ${WINDOW.at.toFixed(1)}) / ${WINDOW.half.toFixed(1)};
  float cloud = texture2D(noiseMap, vec2(vSurvey.x * 0.0021, vSurvey.y * 0.0009) + clock * 0.0008).r * 0.7 + texture2D(noiseMap, vSurvey * vec2(0.009, 0.0042)).g * 0.3;
  vec3 sky = paneColor * (1.05 + 0.35 * across);
  sky = mix(sky, mix(hazeColor, vec3(1.0, 0.95, 0.86), 0.5) * (1.0 - night), smoothstep(0.5, 0.72, cloud) * 0.75 * (1.0 - night));
  if (night > 0.0) {
    vec2 g = vSurvey / 5.2;
    vec2 cell = floor(g);
    float h = fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5453);
    vec2 at = fract(g) - 0.5 - (vec2(h, fract(h * 91.7)) - 0.5) * 0.7;
    float star = step(0.52, h) * smoothstep(0.17 * (0.35 + fract(h * 13.0)), 0.0, length(at));
    float band = smoothstep(0.45, 0.75, texture2D(noiseMap, vSurvey * vec2(0.004, 0.0012) + 0.2).r);
    sky += night * (vec3(1.0, 0.93, 0.85) * star * (0.7 + 2.6 * fract(h * 7.0)) + vec3(0.32, 0.2, 0.5) * band * 0.35);
  }
  vec2 frame = vec2(abs(fract(across * 3.0 + 0.5) - 0.5) / 3.0 * ${WINDOW.half.toFixed(1)}, abs(fract(vSurvey.y / 48.0 + 0.5) - 0.5) * 48.0);
  vec2 blur = fwidth(vSurvey) * 0.8 + 0.01;
  float bar = max(1.0 - smoothstep(0.9, 0.9 + blur.x, frame.x), 1.0 - smoothstep(1.7, 1.7 + blur.y, frame.y));
  bar = max(bar, smoothstep(0.94, 0.95, abs(across)));
  float major = 1.0 - smoothstep(4.5, 4.5 + blur.y, abs(fract(vSurvey.y / 240.0 + 0.5) - 0.5) * 240.0);
  vec3 stone = vec3(0.86, 0.73, 0.53) * lit(normalize(vNormal2), vWorld, 1.0);
  vec3 c = mix(sky, stone, max(bar, major) * 0.92);
  gl_FragColor = vec4(mix(c, airColor(dir), hazeAt(distance(vWorld, landEye)) * 0.86), 1.0);
}`;

/** The far ends: terraces of garden round an iris full of sun. */
const capFragment = /* glsl */ `
varying vec3 vWorld, vNormal2;
varying vec2 vSurvey;
varying vec4 vShade;
${AIR_GLSL}
void main() {
  vec2 q = vec2(vWorld.x, vWorld.y - HULL) / HULL;
  float r = length(q);
  float turn = atan(q.y, q.x) / 6.28318;
  vec3 dir = normalize(vWorld - landEye);
  float ring = (r - 0.36) / 0.64 * 7.0;
  float k = fract(ring);
  vec3 garden = mix(vec3(0.44, 0.50, 0.20), vec3(0.86, 0.56, 0.22), step(0.5, fract(floor(ring) * 0.5)));
  garden *= 0.75 + 0.5 * texture2D(noiseMap, vec2(turn * 9.0, r * 3.0)).g;
  vec3 stone = vec3(0.93, 0.81, 0.6);
  vec3 c = mix(garden, stone, smoothstep(0.80, 0.84, k)) * (0.45 + 0.75 * k);
  float fall = smoothstep(0.007, 0.003, abs(fract(turn * 5.0 + 0.25) - 0.5) / 5.0 * r);
  c = mix(c, vec3(0.8, 0.95, 1.0), fall * 0.6);
  c *= shadeColor * 1.2 + axisColor + keyColor * 0.55;
  float window = step(0.72, fract(sin(dot(floor(vec2(turn * 420.0, ring * 6.0)), vec2(12.98, 78.2))) * 43758.5)) * step(0.42, k) * step(k, 0.78);
  c += vec3(1.0, 0.6, 0.24) * window * night * 1.6 * moon * moon;
  c = mix(c, mix(airColor(dir), blazeColor, 0.35), (0.62 - 0.22 * night) * (0.45 + 0.55 * haze));
  float iris = 1.0 - smoothstep(0.33, 0.336, r);
  float petal = smoothstep(0.02, 0.0, abs(fract(turn * 12.0 + r * 1.4) - 0.5) / 12.0 * r);
  vec3 light = mix(blazeColor, vec3(1.0, 0.95, 0.84), exp(-r * r * 16.0) * 0.8) * (1.2 + 1.5 * exp(-r * r * 30.0));
  light = mix(light, vec3(0.55, 0.6, 1.0) * (0.35 + 1.7 * exp(-r * r * 60.0)) * moon * moon, night);
  c = mix(c, light * (1.0 - petal * 0.35), iris);
  c = mix(c, stone * (shadeColor + axisColor + keyColor), smoothstep(0.012, 0.008, abs(r - 0.345)) * 0.7);
  gl_FragColor = vec4(c, 1.0);
}`;

/** The sun-line: from far a thread of light, from close a lit glass tube in brass collars. */
const lineFragment = /* glsl */ `
varying vec3 vWorld;
${AIR_GLSL}
void main() {
  vec3 away = vWorld - landEye;
  float d = length(away);
  vec3 n = vec3(normalize(vWorld.xy - vec2(0.0, HULL)), 0.0);
  float facing = clamp(-dot(n, normalize(vec3(away.xy, 0.0001))), 0.0, 1.0);
  float distant = smoothstep(40.0, 260.0, d);
  float collar = smoothstep(1.4, 1.1, abs(fract(vWorld.z / 30.0) - 0.5) * 30.0);
  vec3 warm = mix(blazeColor, vec3(1.0, 0.86, 0.62), 0.5);
  vec3 glass = warm * lineLevel * mix(0.22 + 0.42 * pow(facing, 1.5), 1.0, distant);
  vec3 brass = vec3(0.62, 0.36, 0.13) * (shadeColor + axisColor + keyColor * (0.3 + 0.7 * facing));
  vec3 c = mix(glass, brass, collar * (1.0 - distant));
  gl_FragColor = vec4(mix(c, airColor(away / d) * 1.1, hazeAt(d) * 0.8), 1.0);
}`;

export function buildLand(u: AirUniforms, sun: THREE.DirectionalLight) {
  const group = new THREE.Group();
  const ashore = new THREE.Matrix4();
  const material = (fragmentShader: string, defines: Record<string, unknown> = {}) => new THREE.ShaderMaterial({ vertexShader: landVertex, fragmentShader, uniforms: u, defines });
  // The shadow map is drawn after update() and before the first mesh, so this is the earliest it can be read.
  // The camera is only known here too.
  const settle = (_renderer: THREE.WebGLRenderer, _scene: THREE.Scene, camera: THREE.Camera) => {
    u.landEye.value.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(ashore.copy(line.matrixWorld).invert());
    u.shadowOn.value = sun.castShadow && sun.shadow.map ? 1 : 0;
    if (!sun.shadow.map) return;
    u.shadowMap.value = sun.shadow.map.depthTexture;
    u.shadowMatrix.value.copy(sun.shadow.matrix).multiply(line.matrixWorld);
  };
  const skin = material(landFragment, { SUN_SHADOW: '', HEAVES: '' });
  const land = landGeometry().map((half) => {
    const mesh = new THREE.Mesh(half, skin);
    // The dearest pixels in the colony, and crops and houses cover many of them, so it goes down last.
    mesh.renderOrder = 10;
    return mesh;
  });

  const panes = [-1, 1].map((side) => {
    const plane = new THREE.PlaneGeometry(WINDOW.half * 2 + 6, HALF_LENGTH * 2, 16, 1);
    const position = plane.getAttribute('position');
    const survey = new Float32Array(position.count * 2);
    for (let i = 0; i < position.count; i++) {
      const [s, z] = [side * WINDOW.at + position.getX(i), position.getY(i)];
      survey.set([s, z], i * 2);
      position.setXYZ(i, ...bend(s, z, -5));
    }
    plane.setAttribute('survey', new THREE.BufferAttribute(survey, 2));
    plane.setIndex([...plane.index!.array].reverse());
    plane.computeVertexNormals();
    return new THREE.Mesh(plane, material(paneFragment));
  });
  const caps = [-1, 1].map((side) => {
    const disc = new THREE.RingGeometry(0.01, RADIUS + 14, 96, 12);
    const position = disc.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      const r = Math.hypot(position.getX(i), position.getY(i));
      position.setZ(i, 130 * smooth(0.3, 1, r / RADIUS));
    }
    if (side > 0) disc.rotateY(Math.PI);
    disc.translate(0, RADIUS, side * HALF_LENGTH);
    disc.setAttribute('survey', new THREE.BufferAttribute(new Float32Array(position.count * 2), 2));
    disc.computeVertexNormals();
    return new THREE.Mesh(disc, material(capFragment));
  });
  const line = new THREE.Mesh(
    new THREE.CylinderGeometry(1.5, 1.5, HALF_LENGTH * 2, 10, 1, true).rotateX(Math.PI / 2).translate(0, RADIUS, 0),
    new THREE.ShaderMaterial({
      vertexShader: 'varying vec3 vWorld; void main() { vWorld = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: lineFragment,
      uniforms: u,
    }),
  );
  line.renderOrder = -20;
  line.frustumCulled = false;
  line.onBeforeRender = settle;
  group.add(...land, ...panes, ...caps, line);
  return group;
}
