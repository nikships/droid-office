import * as THREE from 'three';
import { GRID, PICTURE } from '../desk/spring';

/** The one pixel `render` begins as, and how often the picture halves on its way there. */
const PIXEL = '#2b6ae0';
const HALVINGS = 8;
/** How far the pixels go on behind the glass. */
const DEEP = 4;

type Shared = Record<string, THREE.IUniform>;

/** The picture once it is out of its monitor: a window on the spring, and in the end a wall of light with nothing behind it. */
export function buildPicture(shared: Shared, glass: THREE.IUniform<THREE.Vector4>) {
  const uniforms = {
    ...shared,
    glass,
    blue: { value: new THREE.Color(PIXEL) },
    grown: { value: 0 },
    /** Pixels of the picture to each one that shows, and how much of it is the last pixel already. */
    coarse: { value: 1 },
    last: { value: 0 },
    /** Where its hand is on the glass, and how much of the glass shows for it. */
    pane: { value: new THREE.Vector3() },
    /** Where the owner's hand goes in, the seconds since, and how far. */
    dip: { value: new THREE.Vector4() },
  };
  const face = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: 'varying vec2 vUv; varying vec3 vAt; void main() { vUv = uv; vec4 p = modelMatrix * vec4(position, 1.0); vAt = p.xyz; gl_Position = projectionMatrix * viewMatrix * p; }',
      fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vAt;
      uniform vec4 glass, dip;
      uniform vec3 blue, pane;
      uniform float grown, coarse, last;
      ${PICTURE}
      void main() {
        vec3 eye = normalize(vAt - cameraPosition);
        // Places in the picture for every metre behind the glass.
        vec2 slide = eye.xy / max(0.25, -eye.z) / glass.xy;
        vec2 from = vAt.xy - dip.xy;
        float r = length(from);
        float front = dip.z * 1.3;
        float ring = sin(r * 34.0 - dip.z * 10.0) * exp(-r * 2.2 - dip.z * 0.35) * smoothstep(front + 0.04, front - 0.22, r) * dip.w;
        vec2 uv = vUv + from / max(r, 0.03) * ring * 0.035 / glass.xy;
        float pool = smoothstep(0.30, 0.05, length((uv - vec2(0.47, 0.575)) * vec2(1.07, 1.34)));
        // Past the edge of the picture there is more country, much like this.
        vec2 deep = abs(uv + slide * (0.35 + 1.6 * pool) * grown);
        // Its pines stay a hem at the top of a photograph. Up close the ground goes on instead.
        vec2 shore = vec2(1.0, mix(1.0, 0.88, smoothstep(0.5, 0.9, grown)));
        deep = mix(uv, clamp(shore - abs(shore - deep), 0.003, 0.997), step(1e-4, grown));
        vec2 grid = vec2(${GRID[0]}.0, ${GRID[1]}.0);
        float span = max(length(dFdx(vUv * grid)), length(dFdy(vUv * grid)));
        vec3 c = picture(deep, max(0.0, log2(max(span, 1e-4) * ${(2048 / GRID[0]).toFixed(3)})));

        // Up close it is no longer a photograph: crust with grit in it, and light walking about under the water.
        vec2 metres = deep * glass.xy;
        float grit = texture2D(grain, metres * 0.9).b * 0.5 + texture2D(grain, metres * 2.7 + 0.3).g * 0.3 + texture2D(grain, metres * 7.0).b * 0.2;
        vec2 wander = vec2(clock * 0.021, -clock * 0.016);
        float a = texture2D(grain, metres * 0.23 + wander).g, b = texture2D(grain, metres * 0.27 - wander.yx + 0.4).g;
        float caustic = pow(max(0.0, 1.0 - abs(a - b) * 3.0), 5.0) * smoothstep(0.35, 0.7, texture2D(grain, metres * 0.11 - wander).b);
        // Terraces a finger high, wherever the water has run over and dried.
        vec2 run = metres + 0.10 * texture2D(grain, metres * 0.5).rg;
        float height = texture2D(grain, run * 0.42).r * 9.0 + 0.7 * texture2D(grain, run * 1.9).g;
        float ledge = fract(height);
        float dry = smoothstep(0.02, 0.16, c.r - c.b) * smoothstep(0.35, 0.65, texture2D(grain, metres * 0.17 + 0.6).b);
        float lit = dry * (smoothstep(0.80, 0.97, ledge) * smoothstep(1.0, 0.985, ledge) - 0.7 * smoothstep(0.22, 0.0, ledge));
        // Small waves, each of them flat for a moment, and then it has the sun in it.
        vec2 wave = metres * 1.3 + wander * 4.0;
        vec2 tilt = vec2(texture2D(grain, wave + vec2(0.008, 0.0)).r - texture2D(grain, wave).r, texture2D(grain, wave + vec2(0.0, 0.008)).r - texture2D(grain, wave).r);
        float glint = pow(max(0.0, 1.0 - 26.0 * length(tilt - vec2(0.010, 0.022))), 6.0) * smoothstep(0.5, 0.75, texture2D(grain, metres * 0.31 - wander).a);
        c *= mix(1.0, mix((0.40 + 1.2 * grit) * (1.0 + 0.30 * lit), 0.88 + 0.4 * caustic, pool), grown);
        c += vec3(1.0, 0.96, 0.86) * glint * pool * grown * live * 2.2;
        // A veil of steam nearer than the water, so the one moves against the other.
        vec2 veil = (uv + slide * 0.12) * glass.xy * 0.16 + vec2(clock * 0.012, -clock * 0.034);
        float steam = texture2D(grain, veil + 0.08 * texture2D(grain, veil * 1.7).rg).r;
        steam = smoothstep(0.52, 0.80, steam) * (0.55 + 0.9 * texture2D(grain, veil * 3.1 + 0.2).g);
        c = mix(c, vec3(0.92, 0.95, 1.0) * power, grown * 0.26 * steam * smoothstep(0.95, 0.45, uv.y));

        // Its hand is on glass, and glass is pixels.
        float shown = max(max(1.0 - smoothstep(0.1, 0.45, grown), smoothstep(0.80, 0.42, length(vAt.xy - pane.xy)) * pane.z), step(1.5, coarse));
        // So near and so big, its own pixels are too fine to be seen for what they are.
        float fat = max(coarse, mix(1.0, 3.0, step(0.5, grown)));
        vec2 at = vUv * grid / fat;
        float wide = span / fat;
        shown *= smoothstep(0.42, 0.16, wide);
        if (shown > 0.0) {
          vec3 cell = picture((floor(at) + 0.5) * fat / grid, 2.0 + log2(fat));
          vec2 f = fract(at);
          float row = smoothstep(0.0, 0.16, f.y) * smoothstep(1.0, 0.84, f.y);
          vec3 lamps = smoothstep(0.30, 0.10, abs(vec3(f.x) - vec3(0.18, 0.5, 0.82)));
          cell *= mix(vec3(1.0), 0.35 + 1.55 * lamps * row, 0.75 * smoothstep(0.16, 0.06, wide) * step(coarse, 1.5));
          c = mix(c, mix(cell, blue, last), shown);
        }
        // Warm where a hand is in it, and brightest right round the wrist.
        c += vec3(1.0, 0.62, 0.26) * dip.w * (0.55 * exp(-r * 5.0) + max(0.0, ring) * 0.7);
        vec2 rim = min(vUv, 1.0 - vUv) * glass.xy;
        float worn = texture2D(grain, vAt.xy * 0.4 + clock * 0.02).r;
        float edge = smoothstep(0.0, 0.02 + 0.5 * grown, min(rim.x, rim.y) - 0.35 * grown * worn);
        gl_FragColor = vec4(c, mix(1.0, edge, step(coarse, 1.5)));
      }`,
      transparent: true,
    }),
  );
  // Inside it there are only its pixels, a few of them on every side, whichever way anybody looks.
  const inside = new THREE.Mesh(
    new THREE.BoxGeometry(1, 1, 1).translate(0, 0, -0.5),
    new THREE.ShaderMaterial({
      uniforms,
      side: THREE.DoubleSide,
      vertexShader: 'varying vec3 vAt; void main() { vec4 p = modelMatrix * vec4(position, 1.0); vAt = p.xyz; gl_Position = projectionMatrix * viewMatrix * p; }',
      fragmentShader: /* glsl */ `
      varying vec3 vAt;
      uniform vec4 glass;
      uniform vec3 blue;
      uniform float coarse, last;
      ${PICTURE}
      void main() {
        vec2 grid = vec2(${GRID[0]}.0, ${GRID[1]}.0) / coarse;
        vec2 uv = vec2((vAt.x + vAt.z - glass.w) / glass.x + 0.5, (vAt.y - glass.z) / glass.y + 0.5);
        gl_FragColor = vec4(mix(picture(clamp((floor(uv * grid) + 0.5) / grid, 0.04, 0.96), min(8.0, 2.0 + log2(coarse))), blue, last), 1.0);
      }`,
    }),
  );
  const group = new THREE.Group();
  group.add(face, inside);
  return {
    group,
    uniforms,
    show(growth: number, over: number) {
      const { x: wide, y: high, z: y, w: z } = glass.value;
      group.visible = growth > 0;
      group.position.set(0, y, z);
      face.scale.set(wide, high, 1);
      inside.position.z = -0.02;
      inside.scale.set(wide, high, DEEP);
      inside.visible = over > 0;
      uniforms.grown.value = growth;
      // The next halving, to a single pixel, is the first frame of the next place.
      const step = Math.min(HALVINGS - 1, Math.floor(over * HALVINGS));
      uniforms.coarse.value = 2 ** step;
      uniforms.last.value = (step / HALVINGS) ** 2;
    },
  };
}

const PUFFS = 32;
/** Steam that comes over the edge of the picture and along the floor, in the colours it came out of. */
export function buildSteam(shared: Shared, glass: THREE.IUniform<THREE.Vector4>) {
  const uniforms = { ...shared, glass, amount: { value: 0 } };
  const geometry = new THREE.InstancedBufferGeometry();
  const quad = new THREE.PlaneGeometry(1, 1);
  geometry.index = quad.index;
  geometry.setAttribute('position', quad.attributes.position);
  geometry.setAttribute('uv', quad.attributes.uv);
  const seeds = Float32Array.from({ length: PUFFS * 4 }, (_, i) => (Math.sin((i + 1) * 127.1) * 43758.5453) % 1).map(Math.abs);
  geometry.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds, 4));
  geometry.instanceCount = PUFFS;
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
      attribute vec4 seed;
      varying vec2 vUv;
      varying vec3 vTint;
      varying float vThick, vSeed;
      varying vec2 vOff;
      uniform vec4 glass;
      uniform float amount;
      ${PICTURE}
      void main() {
        float age = fract(clock / (7.0 + 4.0 * seed.y) + seed.x);
        float x = (seed.z - 0.5) * min(glass.x, 9.0);
        vec3 p = vec3(x + 0.5 * sin(age * 3.0 + seed.w * 6.0), 0.05 + 0.5 * seed.w + 0.55 * age * age, glass.w + 0.05 + 3.4 * age * (0.4 + seed.y));
        float size = 0.7 + 1.9 * age + 0.5 * seed.w;
        vec4 view = viewMatrix * vec4(p, 1.0);
        vThick = amount * smoothstep(0.0, 0.18, age) * smoothstep(1.0, 0.45, age) * smoothstep(0.35, 1.3, -view.z);
        vec2 wide = position.xy * size * vec2(1.5, 0.8);
        view.xy += wide;
        vOff = (vec4(wide, 0.0, 0.0) * viewMatrix).xz + p.xz - cameraPosition.xz;
        vUv = uv;
        vSeed = seed.x + seed.w;
        vTint = picture(vec2(x / glass.x + 0.5, clamp((0.7 - glass.z) / glass.y + 0.5, 0.05, 0.95)), 7.0) * vThick * 0.20;
        gl_Position = projectionMatrix * view;
      }`,
      fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vTint;
      varying float vSeed;
      varying vec2 vOff;
      uniform sampler2D grain;
      uniform float clock;
      void main() {
        // Round the legs of whoever looks down it is gone, or it would cut straight through them.
        float body = smoothstep(0.5, 0.0, length(vUv - 0.5)) * sqrt(smoothstep(0.6, 1.1, length(vOff)));
        if (body <= 0.0) discard;
        float curl = texture2D(grain, vUv * 0.45 + vSeed + vec2(0.0, -clock * 0.03)).r;
        gl_FragColor = vec4(vTint * body * body * smoothstep(0.32, 0.8, curl) * 1.3, 1.0);
      }`,
    }),
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = 8;
  return { mesh, uniforms };
}

const WISPS = 40;
const DROPS = 18;
/** What a hand that has been in hot water does in a cold room: it steams, and drips. */
export function buildBreath(grain: THREE.Texture) {
  const uniforms = { grain: { value: grain }, from: { value: new THREE.Vector3() }, since: { value: 0 }, amount: { value: 0 } };
  const quad = new THREE.PlaneGeometry(1, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = quad.index;
  geometry.setAttribute('position', quad.attributes.position);
  geometry.setAttribute('uv', quad.attributes.uv);
  const seeds = Float32Array.from({ length: (WISPS + DROPS) * 4 }, (_, i) => Math.abs((Math.sin((i + 7) * 91.7) * 43758.5453) % 1));
  geometry.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds, 4));
  const kinds = Float32Array.from({ length: WISPS + DROPS }, (_, i) => (i < WISPS ? 0 : 1));
  geometry.setAttribute('drop', new THREE.InstancedBufferAttribute(kinds, 1));
  geometry.instanceCount = WISPS + DROPS;
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
      attribute vec4 seed;
      attribute float drop;
      uniform vec3 from;
      uniform float since, amount;
      varying vec2 vUv;
      varying float vThick, vDrop, vSeed;
      void main() {
        float span = mix(1.0 + 0.9 * seed.y, 0.42 + 0.2 * seed.y, drop);
        float age = fract(since / span + seed.x);
        // The steam came out of the water with it. The drops start now.
        float born = step(age * span, since + 0.8 * (1.0 - drop)) * step(0.001, amount);
        vec3 p = from + vec3((seed.z - 0.5) * 0.17, 0.0, (seed.w - 0.5) * 0.10);
        if (drop > 0.5) p.y -= 0.05 + 4.9 * pow(age * span, 2.0);
        else p += vec3((0.02 + 0.09 * age) * sin(age * 6.0 + seed.w * 6.3), -0.07 + 0.52 * age, 0.04 * cos(age * 4.0 + seed.z * 6.3));
        float size = mix(0.05 + 0.15 * age, 0.008, drop) * born;
        vec4 view = viewMatrix * vec4(p, 1.0);
        view.xy += position.xy * size * mix(vec2(0.75, 1.9), vec2(0.8, 1.0 + 9.0 * age), drop);
        vThick = amount * born * smoothstep(0.18, 0.42, -view.z) * mix(smoothstep(0.0, 0.15, age) * smoothstep(1.0, 0.35, age), step(age, 0.9), drop);
        vUv = uv;
        vDrop = drop;
        vSeed = seed.x + seed.w;
        gl_Position = projectionMatrix * view;
      }`,
      fragmentShader: /* glsl */ `
      uniform sampler2D grain;
      uniform float since;
      varying vec2 vUv;
      varying float vThick, vDrop, vSeed;
      void main() {
        float body = smoothstep(0.5, 0.0, length(vUv - 0.5));
        // Wisps are drawn out upwards and never still.
        float curl = texture2D(grain, vec2(vUv.x * 0.34, vUv.y * 0.12) + vSeed * vec2(1.0, 3.7) + vec2(0.0, -since * 0.07)).r;
        float wisp = body * smoothstep(0.36, 0.62, curl) * 0.72;
        gl_FragColor = vec4(mix(vec3(1.0, 0.95, 0.88), vec3(1.6, 1.15, 0.6), vDrop), mix(wisp, body * 0.9, vDrop) * vThick);
      }`,
    }),
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = 9;
  return { mesh, uniforms };
}
