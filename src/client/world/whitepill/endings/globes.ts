import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { breathe } from '../../concert/turns';
import { typeface } from '../paper/glyphs';
import { pop, seeded } from '../stage/kit';
import { ENDINGS } from './tree';
import { MOVES, worldGeometry, WORLDS } from './worlds';

/** Balls of glass at once, and how many of them can hold the same ending. */
const MOST = 128;
const ALIKE = 16;
/** The first of them are always about, and the rest only come up when it is shaken. */
const FLAKES = 110;
const FALLING = 26;
const PLATE = { wide: 1024, tall: 128 } as const;

/** One ending: a light until it is `open`, and then a ball of glass with a world in it, stood on brass. */
export type Globe = {
  at: THREE.Vector3;
  /** Metres from its middle to its side when it is open. */
  radius: number;
  /** The way its plate faces, as a yaw is: 0 is +z. */
  yaw: number;
  /** 0 a light, 1 a world. */
  open: number;
  /** How bright it is. */
  lit: number;
  kind: number;
  /** 1 when it has just been shaken, down to 0 as it settles. */
  stir?: number;
};

/** Names of the worlds, one under the other, with the number each of them has among all the rest. */
async function engraving() {
  const family = await typeface();
  const canvas = document.createElement('canvas');
  canvas.width = PLATE.wide;
  canvas.height = PLATE.tall * WORLDS.length;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  const random = seeded(605);
  for (const [i, { title }] of WORLDS.entries()) {
    const y = i * PLATE.tall;
    let size = 66;
    do ctx.font = `700 ${--size}px ${family}`;
    while (ctx.measureText(title).width > PLATE.wide - 90);
    ctx.fillText(title, PLATE.wide / 2, y + 66);
    ctx.font = `500 32px ${family}`;
    ctx.letterSpacing = '6px';
    ctx.fillText(`ENDING ${Math.floor(ENDINGS * random()).toLocaleString('en-US')}`, PLATE.wide / 2, y + 110);
    ctx.letterSpacing = '0px';
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 8;
  return texture;
}

/** Turned brass, and the plate in front. `plate` is 1 on the part that is engraved. */
function standGeometry() {
  const turned = [
    [0, -0.7],
    [0.72, -0.7],
    [0.75, -0.75],
    [0.68, -0.81],
    [0.7, -0.99],
    [0.8, -1.03],
    [0.82, -1.09],
    [0, -1.09],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const parts = [new THREE.LatheGeometry(turned, 40), new THREE.CylinderGeometry(0.715, 0.735, 0.17, 28, 1, true, -0.98, 1.96).translate(0, -0.9, 0)];
  for (const [i, part] of parts.entries()) part.setAttribute('plate', new THREE.BufferAttribute(new Float32Array(part.getAttribute('position').count).fill(i), 1));
  const whole = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return whole;
}

const placed = /* glsl */ `
attribute vec4 aOrb, aState;
vec3 turned(vec3 v) { float c = cos(aState.x), s = sin(aState.x); return vec3(v.x * c + v.z * s, v.y, v.z * c - v.x * s); }
vec3 stood(vec3 p) { return aOrb.xyz + turned(p) * aOrb.w * aState.y; }`;

type Pool = { orb: THREE.InstancedBufferAttribute; state: THREE.InstancedBufferAttribute; geometry: THREE.InstancedBufferGeometry; count: number };
function pool(from: THREE.BufferGeometry, most: number, shared?: Pool): Pool {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = from.index;
  for (const [name, attribute] of Object.entries(from.attributes)) geometry.setAttribute(name, attribute);
  const orb = shared?.orb ?? new THREE.InstancedBufferAttribute(new Float32Array(most * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const state = shared?.state ?? new THREE.InstancedBufferAttribute(new Float32Array(most * 4), 4).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('aOrb', orb);
  geometry.setAttribute('aState', state);
  geometry.instanceCount = 0;
  return { orb, state, geometry, count: 0 };
}

/** Every ending that is near enough to look into. */
export async function buildGlobes() {
  const uniforms = { uTime: { value: 0 }, uBeat: { value: 0 }, uHeight: { value: 720 }, tPlate: { value: await engraving() } };
  const group = new THREE.Group();
  const worlds: Pool[] = [];
  const inside = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
attribute vec4 tone, pivot;
uniform float uTime, uBeat;
varying vec4 vTone; varying vec3 vFlat, vAt; varying float vLit;
${placed}
vec2 round2(vec2 v, float a) { float c = cos(a), s = sin(a); return vec2(v.x * c - v.y * s, v.x * s + v.y * c); }
void main() {
  vec3 p = position, n = normal, d = position - pivot.xyz;
  int how = int(pivot.w + 0.001);
  float late = fract(pivot.w + 0.001) * 6.2831853, own = aOrb.x + floor(aState.w) * 1.7, stir = fract(aState.w);
  if (how == ${MOVES.wave}) {
    float a = 0.34 * sin(uTime * 6.5 + late + own);
    p.xy = pivot.xy + round2(d.xy, a); n.xy = round2(n.xy, a);
  } else if (how == ${MOVES.turn}) {
    float a = uTime * 0.8 + own;
    p.xz = pivot.xz + round2(d.xz, a); n.xz = round2(n.xz, a);
  } else if (how == ${MOVES.bob}) {
    p.y += 0.03 * sin(uTime * 2.7 + late + own); p.x += 0.012 * sin(uTime * 1.9 + late);
  } else if (how == ${MOVES.orbit}) {
    float a = uTime * 0.8 + late;
    p.xz = round2(p.xz, a); n.xz = round2(n.xz, a);
  } else if (how == ${MOVES.toast}) {
    p.y += -0.16 + 0.5 * pow(max(0.0, sin(uTime * 2.4 + late * 0.3 + own)), 2.0);
  } else if (how == ${MOVES.hop}) {
    float k = uBeat * 3.14159265 + late * 0.5;
    p.y += 0.06 * abs(sin(k)); p.x += 0.02 * sin(k);
  } else if (how == ${MOVES.sway}) {
    float a = 0.055 * sin(uTime * 1.4 + late + own);
    p.xy = pivot.xy + round2(d.xy, a); n.xy = round2(n.xy, a);
  }
  // Nobody in there was ready for that.
  if (how != 0) p += vec3(0.05 * sin(uTime * 17.0 + late), 0.16 * abs(sin(uTime * 11.0 + late * 2.0)), 0.0) * stir;
  vTone = tone; vFlat = turned(n); vAt = p; vLit = aState.z;
  gl_Position = projectionMatrix * viewMatrix * vec4(stood(p), 1.0);
}`,
    fragmentShader: /* glsl */ `
varying vec4 vTone; varying vec3 vFlat, vAt; varying float vLit;
void main() {
  if (dot(vAt, vAt) > 1.0) discard;
  vec3 n = normalize(vFlat);
  if (!gl_FrontFacing) n = -n;
  // Its own small sun hangs under the top of the glass.
  vec3 to = normalize(vec3(0.18, 0.95, 0.5) - vAt * vec3(0.35, 0.8, 0.35));
  float day = max(dot(n, to) * 0.8 + 0.2, 0.0);
  float low = smoothstep(-0.55, 0.1, vAt.y);
  vec3 light = vec3(1.5, 1.18, 0.8) * day + vec3(0.10, 0.15, 0.27) * (0.6 + 0.4 * n.y) + vec3(0.16, 0.08, 0.03) * (1.0 - low);
  gl_FragColor = vec4(vTone.rgb * (light * (0.72 + 0.28 * low) + vTone.a * 1.5) * vLit, 1.0);
}`,
  });
  for (let kind = 0; kind < WORLDS.length; kind++) {
    worlds.push(pool(worldGeometry(kind), ALIKE));
    group.add(new THREE.Mesh(worlds[kind].geometry, inside));
    await breathe();
  }

  const all = pool(standGeometry(), MOST);
  const stand = new THREE.Mesh(
    all.geometry,
    new THREE.ShaderMaterial({
      uniforms,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
attribute float plate;
varying vec3 vAt, vFlat, vView; varying vec2 vUv2; varying float vPlate, vLit, vKind;
${placed}
void main() {
  vec3 world = stood(position);
  vAt = position; vFlat = turned(normal); vView = cameraPosition - world; vUv2 = uv; vPlate = plate; vLit = aState.z; vKind = floor(aState.w);
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}`,
      fragmentShader: /* glsl */ `
varying vec3 vAt, vFlat, vView; varying vec2 vUv2; varying float vPlate, vLit, vKind;
uniform sampler2D tPlate;
void main() {
  vec3 n = normalize(vFlat), view = normalize(vView);
  if (dot(n, view) < 0.0) n = -n;
  float brushed = 0.94 + 0.06 * sin(vAt.y * 420.0);
  vec3 base = vec3(0.62, 0.37, 0.13) * brushed;
  float facing = max(dot(n, view), 0.0);
  vec3 r = reflect(-view, n);
  // It stands in the light that comes down through the glass.
  float lit = 0.16 + 0.55 * max(n.y, 0.0) + 0.5 * smoothstep(-1.1, -0.72, vAt.y) * facing;
  vec3 c = base * lit * vec3(1.35, 1.0, 0.66) + base * pow(max(r.y, 0.0), 6.0) * 1.1 + vec3(0.12, 0.17, 0.3) * pow(1.0 - facing, 3.0);
  if (vPlate > 0.5) {
    float cut = texture2D(tPlate, vec2(vUv2.x, (float(${WORLDS.length}) - 1.0 - vKind + vUv2.y) / float(${WORLDS.length}))).r;
    vec2 edge = min(vUv2, 1.0 - vUv2) * vec2(8.0, 1.0);
    vec3 enamel = mix(vec3(0.92, 0.84, 0.66), vec3(0.42, 0.26, 0.10), smoothstep(0.06, 0.03, min(edge.x, edge.y)));
    c = mix(enamel, vec3(0.05, 0.03, 0.06), cut) * (0.42 + 0.5 * facing);
  }
  gl_FragColor = vec4(c * vLit, 1.0);
}`,
    }),
  );

  const additive = { uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending } as const;
  const shell = pool(new THREE.SphereGeometry(1, 40, 24), MOST, all);
  const glass = new THREE.Mesh(
    shell.geometry,
    new THREE.ShaderMaterial({
      ...additive,
      vertexShader: /* glsl */ `
varying vec3 vFlat, vView; varying float vLit;
${placed}
void main() {
  vec3 world = stood(position);
  vFlat = turned(normal); vView = cameraPosition - world; vLit = aState.z;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}`,
      fragmentShader: /* glsl */ `
varying vec3 vFlat, vView; varying float vLit;
void main() {
  vec3 n = normalize(vFlat), view = normalize(vView);
  float facing = max(dot(n, view), 0.0);
  float rim = pow(1.0 - facing, 3.2);
  vec3 r = reflect(-view, n);
  // Two windows of light, the way every glass ball has them, and the warm world bent round its edge.
  vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), view));
  vec2 at = vec2(dot(n, side), n.y);
  float pane = smoothstep(0.17, 0.12, abs(at.x + 0.42)) * smoothstep(0.2, 0.15, abs(at.y - 0.52)) * (1.0 - 0.75 * smoothstep(0.022, 0.012, abs(at.x + 0.42)));
  pane += 0.4 * smoothstep(0.1, 0.05, length(at - vec2(0.5, -0.42)));
  vec3 c = vec3(0.42, 0.62, 1.0) * rim * 0.75 + vec3(1.0, 0.62, 0.26) * rim * rim * 0.9 + vec3(0.8, 0.9, 1.0) * pane * 0.42 + vec3(0.02, 0.024, 0.032);
  gl_FragColor = vec4(c * vLit, 1.0);
}`,
    }),
  );
  glass.renderOrder = 3;

  const quads = new THREE.BufferGeometry();
  const [corners, seeds, index]: [number[], number[], number[]] = [[], [], []];
  for (let i = 0; i < FLAKES; i++) {
    for (const [x, y] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ]) {
      corners.push(x, y, 0);
      seeds.push(i);
    }
    index.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 2, i * 4 + 1, i * 4 + 3);
  }
  quads.setAttribute('position', new THREE.Float32BufferAttribute(corners, 3)).setAttribute('seed', new THREE.Float32BufferAttribute(seeds, 1)).setIndex(index);
  const flurry = pool(quads, MOST, all);
  const flakes = new THREE.Mesh(
    flurry.geometry,
    new THREE.ShaderMaterial({
      ...additive,
      vertexShader: /* glsl */ `
attribute float seed;
uniform float uTime;
varying vec2 vAt; varying float vLit;
${placed}
float hash(float n) { return fract(sin(n * 91.3458 + floor(aState.w) * 3.1) * 47453.5453); }
void main() {
  // Shaken up as it opens, and then it settles.
  float fall = fract(hash(seed) - uTime * (0.07 + 0.08 * hash(seed + 20.0)));
  float a = hash(seed + 40.0) * 6.2831853 + uTime * (0.35 + 0.5 * hash(seed + 60.0)) + fall * 3.0;
  float y = mix(-0.4, 0.86, fall), r = sqrt(max(0.0, 0.88 - y * y)) * sqrt(hash(seed + 80.0));
  float stir = fract(aState.w), whirl = hash(seed + 140.0) * 6.2831853 + uTime * (5.0 + 4.0 * hash(seed + 120.0));
  float high = 0.75 * sin(whirl * 0.37 + seed), wide = sqrt(max(0.0, 0.8 - high * high)) * (0.35 + 0.65 * hash(seed + 160.0));
  vec3 p = mix(vec3(sin(a) * r, y, cos(a) * r), vec3(sin(whirl) * wide, high, cos(whirl) * wide), smoothstep(0.0, 0.8, stir));
  vec4 view = viewMatrix * vec4(stood(p), 1.0);
  view.xy += position.xy * aOrb.w * aState.y * (0.008 + 0.011 * hash(seed + 100.0)) * (1.0 + 2.4 * smoothstep(0.0, 0.3, stir));
  vAt = position.xy; vLit = aState.z * smoothstep(0.0, 0.1, fall) * smoothstep(0.5, 1.0, aState.y) * (seed < ${FALLING}.0 ? 1.0 : 2.2 * smoothstep(0.02, 0.3, stir));
  gl_Position = projectionMatrix * view;
}`,
      fragmentShader: `varying vec2 vAt; varying float vLit; void main() { float a = exp(-dot(vAt, vAt) * 3.0) - 0.05; if (a <= 0.0) discard; gl_FragColor = vec4(vec3(1.0, 0.9, 0.72) * a * vLit * 1.1, 1.0); }`,
    }),
  );
  flakes.renderOrder = 2;

  const flat = new THREE.PlaneGeometry(2, 2);
  const light = pool(flat, MOST, all);
  const lights = new THREE.Mesh(
    light.geometry,
    new THREE.ShaderMaterial({
      ...additive,
      vertexShader: /* glsl */ `
attribute vec4 aOrb, aState;
uniform float uHeight;
varying vec2 vAt; varying vec2 vState; varying float vHue;
void main() {
  vec4 view = viewMatrix * vec4(aOrb.xyz, 1.0);
  float away = max(-view.z, 0.1), metre = uHeight * projectionMatrix[1][1] * 0.5 / away;
  // As a light it is never less than a few pixels. Open, it glows a little round the glass.
  float shut = max(aOrb.w * 0.9, 9.0 / metre), wide = mix(shut, aOrb.w * 2.1, aState.y);
  view.xy += position.xy * wide;
  vAt = position.xy; vState = aState.yz; vHue = fract(aOrb.x * 7.3 + floor(aState.w) * 0.37);
  gl_Position = aState.z <= 0.002 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * view;
}`,
      fragmentShader: /* glsl */ `
varying vec2 vAt; varying vec2 vState; varying float vHue;
void main() {
  float d = length(vAt);
  if (d > 1.0) discard;
  float edge = smoothstep(1.0, 0.6, d);
  vec3 hue = mix(vec3(1.0, 0.62, 0.26), vec3(0.75, 0.86, 1.0), step(0.78, vHue));
  float star = exp(-d * d * 260.0) * 7.0 + exp(-d * 9.0) * 0.8 + (exp(-abs(vAt.y) * 60.0) * exp(-abs(vAt.x) * 5.0) + exp(-abs(vAt.x) * 60.0) * exp(-abs(vAt.y) * 5.0)) * 0.5;
  float glow = 0.1 * exp(-pow((d - 0.47) * 4.2, 2.0));
  gl_FragColor = vec4(hue * mix(star, glow, smoothstep(0.0, 0.5, vState.x)) * edge * vState.y, 1.0);
}`,
    }),
  );
  lights.renderOrder = 4;
  group.add(stand, glass, flakes, lights);
  const meshes = group.children as THREE.Mesh[];
  for (const mesh of meshes) {
    mesh.frustumCulled = false;
    mesh.onBeforeRender = (renderer) => {
      uniforms.uHeight.value = renderer.getRenderTarget()?.viewport.w ?? renderer.domElement.height;
    };
  }
  const pools = [all, shell, flurry, light];
  const write = (one: Pool, i: number, { at, radius, yaw, lit, kind, stir = 0 }: Globe, open: number) => {
    one.orb.setXYZW(i, at.x, at.y, at.z, radius);
    one.state.setXYZW(i, yaw, open, lit, kind + 0.95 * stir);
  };
  return {
    group,
    /** Only their lights are seen in the water. */
    mirrored(on: boolean) {
      for (const mesh of meshes) mesh.visible = !on || mesh === lights;
    },
    clear() {
      for (const one of [...worlds, all]) one.count = 0;
    },
    put(globe: Globe) {
      if (all.count >= MOST || globe.lit <= 0.002) return;
      const open = pop(globe.open);
      write(all, all.count++, globe, open);
      const world = worlds[globe.kind];
      if (open > 0.01 && world.count < ALIKE) write(world, world.count++, globe, open);
    },
    commit(time: number, beat: number) {
      uniforms.uTime.value = time;
      uniforms.uBeat.value = beat;
      for (const one of [...worlds, all]) one.orb.needsUpdate = one.state.needsUpdate = true;
      for (const world of worlds) world.geometry.instanceCount = world.count;
      for (const one of pools) one.geometry.instanceCount = all.count;
    },
    dispose() {
      for (const mesh of meshes) {
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
      }
      flat.dispose();
      uniforms.tPlate.value.dispose();
      group.clear();
    },
  };
}
