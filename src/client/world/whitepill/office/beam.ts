import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import type { Host } from '../../concert/act';
import type { Friend } from '../../concert/owner';

export const SHEETS = 6;
/** A cloth on a line: the middle of its top edge, the way it runs, and how far it reaches either side and down. */
export type Sheet = { at: THREE.Vector3; along: THREE.Vector3; half: number; drop: number };

/** The ring of socks that turns round the lamp: how far out, how high the cord is, and how many pairs march on it. */
export const HANGING = { radius: 2.5, cord: 2.52, pairs: 24, height: 0.294, spin: (pace: number) => (pace * 0.17) / 2.5 } as const;

/** How far the eye can throw its light, in metres. */
const REACH = 48;

const RANGE_VERTEX = /* glsl */ `
#include <common>
#include <batching_pars_vertex>
varying vec3 vWorld;
void main() {
  #include <batching_vertex>
  vec4 at = vec4(position, 1.0);
  #ifdef USE_BATCHING
    at = batchingMatrix * at;
  #endif
  #ifdef USE_INSTANCING
    at = instanceMatrix * at;
  #endif
  at = modelMatrix * at;
  vWorld = at.xyz;
  gl_Position = projectionMatrix * viewMatrix * at;
}`;

const SCREEN = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

/** The beam as any surface can ask about it: `shape` of the light, what it has `seen`, and what stands in the way. */
export const LIGHT = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tDepth;
uniform samplerCube tRange;
uniform vec2 clip;
uniform vec3 eye, across, upward, forward;
uniform vec3 at, aim, feet, color, core;
uniform float cone, power, fog, time, tall, flood, fade, pace, phase;
uniform vec3 sheetAt[${SHEETS}], sheetAlong[${SHEETS}];
uniform vec2 sheetSize[${SHEETS}];
uniform int sheets;
uniform vec4 friends[4];

float noise(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
vec3 ray() { return forward + across * (vUv.x * 2.0 - 1.0) + upward * (vUv.y * 2.0 - 1.0); }
float metres(vec2 uv) { return clip.x * clip.y / (clip.y - texture2D(tDepth, uv).x * (clip.y - clip.x)); }

float sock(vec2 p) {
  vec2 q = abs(p - vec2(-0.012, 0.175)) - vec2(0.052, 0.12);
  return min(max(q.x, q.y), length(p - vec2(clamp(p.x, -0.025, 0.115), 0.052)) - 0.054);
}
/** The marching socks between the lamp and wherever the light is going. */
float marching(vec3 way) {
  float level = length(way.xz);
  if (pace < 0.0 || level < ${HANGING.radius.toFixed(2)}) return 1.0;
  float y = at.y + way.y / level * ${HANGING.radius.toFixed(2)} - ${(HANGING.cord - HANGING.height).toFixed(3)};
  if (y < -0.05 || y > 0.42) return 1.0;
  float share = 6.283185 / ${HANGING.pairs.toFixed(1)};
  float turn = (atan(way.z, way.x) - phase - pace * ${(0.17 / HANGING.radius).toFixed(5)}) / share;
  float x = (turn - floor(turn + 0.5)) * share * ${HANGING.radius.toFixed(2)};
  float swing = cos(pace * 3.14159) * 0.08;
  float lift = sin(pace * 3.14159) * 0.1;
  float near = min(sock(vec2(x - swing, y - max(lift, 0.0))), sock(vec2(x + swing, y - max(-lift, 0.0))));
  return smoothstep(-0.012, 0.012, near);
}
/** The shadow of somebody standing: legs, shoulders, and a round head on a neck. Close enough for a wall. */
float person(vec3 at_, float tall_, vec3 way) {
  float k = clamp(dot(at_ - at, vec3(way.x, 0.0, way.z)) / max(dot(way.xz, way.xz), 1e-4), 0.0, 1.0);
  if (k > 0.985) return 1.0;
  vec3 near = at + way * k - at_;
  float up = near.y / tall_;
  if (up < 0.0 || up > 1.02) return 1.0;
  float level = length(near.xz) / tall_;
  float girth = mix(0.085, 0.125, smoothstep(0.3, 0.72, up)) * smoothstep(0.86, 0.79, up);
  float inside = max(smoothstep(girth + 0.012, girth - 0.012, level) * step(up, 0.86), smoothstep(0.088, 0.066, length(vec2(level, up - 0.915))));
  // Daylight between the legs.
  inside *= 1.0 - smoothstep(0.03, 0.012, level) * smoothstep(0.42, 0.3, up);
  return 1.0 - max(inside, smoothstep(0.04, 0.03, level) * step(0.7, up) * step(up, 0.92));
}
float friends_(vec3 way) {
  float open = 1.0;
  for (int i = 0; i < 4; i++) if (friends[i].w > 0.0) open *= person(friends[i].xyz, friends[i].w, way);
  return open;
}
/** How much of the beam gets past the washing and the owner to a point. Cloth lets a little through. */
float past(vec3 p) {
  vec3 way = p - at;
  float open = marching(way);
  for (int i = 0; i < ${SHEETS}; i++) {
    if (i >= sheets) break;
    vec3 along = sheetAlong[i];
    vec3 face = vec3(along.z, 0.0, -along.x);
    float meet = dot(sheetAt[i] - at, face) / dot(way, face);
    // A sheet that swings must not fall into its own shadow.
    if (meet <= 0.0 || (1.0 - meet) * length(way) < 0.16) continue;
    vec3 on = at + way * meet - sheetAt[i];
    float side = abs(dot(on, along)) - sheetSize[i].x;
    float cloth = smoothstep(0.03, -0.03, side) * smoothstep(0.03, -0.03, on.y) * smoothstep(-0.03, 0.03, on.y + sheetSize[i].y);
    open *= 1.0 - 0.86 * cloth;
  }
  return open * person(feet, tall, way);
}
float seen(vec3 p, float slack) {
  vec3 way = p - at;
  return step(length(way) - slack, texture(tRange, way).r);
}
/** The light thrown one way: a hot middle that slides over things, and a soft red spill with no edge to it. */
vec3 shape(vec3 way) {
  float middle = dot(way, aim);
  if (middle <= cone) return vec3(0.0);
  if (flood == 1.0) return color;
  float out_ = sqrt(max(1.0 - middle * middle, 0.0) / max(1.0 - cone * cone, 1e-4));
  float spill = smoothstep(1.0, 0.25, out_);
  vec3 side = normalize(vec3(-aim.z, 0.0, aim.x));
  float turn = atan(dot(way, cross(side, aim)), dot(way, side));
  float ribs = 1.0 - 0.1 * smoothstep(0.1, 0.5, out_) * (0.5 + 0.5 * sin(turn * 28.0 + time * 0.7));
  vec3 lamp = (color * spill * spill * 0.42 + core * exp(-out_ * out_ * 7.0)) * ribs;
  return mix(lamp, color, flood);
}
`;

const WASH = /* glsl */ `
${LIGHT}
void main() {
  float z = metres(vUv);
  vec3 p = eye + ray() * z;
  vec3 way = p - at;
  float far = length(way);
  vec3 lit = shape(way / far);
  if (lit.r <= 0.0 || far > ${REACH.toFixed(1)}) discard;
  vec3 n = normalize(cross(dFdx(p), dFdy(p)));
  float facing = max(dot(n, -way / far), 0.0);
  float slack = 0.05 + 0.012 * far;
  float a = noise(gl_FragCoord.xy) * 6.2832;
  vec3 side = normalize(cross(way, vec3(0.0, 1.0, 0.0))), up = normalize(cross(side, way));
  float shade = 0.0;
  for (int i = 0; i < 4; i++) {
    float turn = a + float(i) * 1.5708;
    shade += seen(p + (side * cos(turn) + up * sin(turn)) * (0.012 + 0.0035 * far), slack) * 0.25;
  }
  float fall = 1.0 / (1.0 + far * far * fade);
  // Friends come already lit, and would burn white.
  for (int i = 0; i < 4; i++) {
    vec3 on = p - friends[i].xyz;
    fall *= 1.0 - 0.96 * step(0.05, on.y) * step(on.y, friends[i].w * 1.1) * smoothstep(0.62, 0.5, length(on.xz));
  }
  gl_FragColor = vec4(lit * (power * shade * past(p) * friends_(way) * fall * (0.12 + 0.88 * facing)), 1.0);
}`;

const STEPS = 18;
const HAZE = /* glsl */ `
${LIGHT}
float dust(vec3 p) { return 0.72 + 0.28 * sin(p.x * 1.9 + time * 0.6) * sin(p.y * 3.1 - time * 0.5 + p.z) * sin(p.z * 2.3 + time * 0.3); }
void main() {
  vec3 r = ray();
  float z = min(metres(vUv), ${REACH.toFixed(1)});
  float long_ = length(r);
  // Sample only where the ray is inside the cone's own ball, or a far wall spends every step on empty air.
  float jitter = noise(gl_FragCoord.xy);
  vec3 sum = vec3(0.0);
  float before = 0.0;
  for (int i = 0; i < ${STEPS}; i++) {
    float k = (float(i) + jitter) / ${STEPS.toFixed(1)};
    float reach = z * k * k;
    float stride = (reach - before) * long_;
    before = reach;
    vec3 p = eye + r * reach;
    vec3 way = p - at;
    float far = max(length(way), 0.15);
    vec3 lit = shape(way / far);
    if (lit.r <= 0.0) continue;
    sum += lit * seen(p, 0.08) * past(p) * dust(p) * stride / (0.6 + far * far * 0.016);
  }
  sum *= fog;
  // Thick air glows, but never hides the room.
  gl_FragColor = vec4(sum / (1.0 + 2.6 * sum.r), 1.0);
}`;

/** Specks of dust that only the lamp shows. They stay where they are in the room as the owner walks through them. */
const MOTES = 2600;
const MOTE_VERTEX = /* glsl */ `
${LIGHT}
uniform float pixels;
varying vec3 vLit;
void main() {
  vUv = vec2(0.0);
  vec3 box = vec3(11.0, 4.6, 11.0);
  vec3 p = position * box + vec3(sin(time * 0.21 + position.y * 40.0), sin(time * 0.17 + position.x * 50.0) - time * 0.05, cos(time * 0.19 + position.z * 30.0)) * 0.35;
  p = cameraPosition + mod(p - cameraPosition + box * 0.5, box) - box * 0.5;
  vec3 way = p - at;
  float far = length(way);
  vLit = shape(way / far) * seen(p, 0.05) * past(p) * fog * 60.0 / (1.0 + far * far * fade);
  vec4 view = viewMatrix * vec4(p, 1.0);
  gl_Position = vLit.r < 0.002 ? vec4(0.0, 0.0, 9.0, 1.0) : projectionMatrix * view;
  gl_PointSize = clamp(pixels * (0.006 + 0.008 * position.x) / max(-view.z, 0.2), 1.5, 14.0);
}`;
const MOTE_FRAGMENT = /* glsl */ `
varying vec3 vLit;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  gl_FragColor = vec4(vLit * smoothstep(1.0, 0.2, r), 1.0);
}`;

/**
 * A lamp for a room that is already drawn. It reads how deep the finished picture is, works out what its light falls
 * on, and multiplies it up, so everything in the live office is lit in its own colours and throws a true shadow
 * without one of its materials changing.
 */
export class Beam {
  readonly group = new THREE.Group();
  private readonly ranges: THREE.WebGLCubeRenderTarget[];
  private readonly depth = new THREE.WebGLRenderTarget(1, 1, { format: THREE.RedFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType) });
  private readonly air = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  private readonly quad = new FullScreenQuad();
  readonly uniforms;
  private readonly wash: THREE.ShaderMaterial;
  private readonly haze: THREE.ShaderMaterial;
  private readonly dust: THREE.Mesh;
  private readonly motes: THREE.Points;

  /** Photographs how far every surface is from each place the eye can be, once. `dressed` does some work with the room as it should be then. */
  static async make(host: Host, scene: THREE.Scene, places: readonly THREE.Vector3[], dressed: (work: () => void) => void): Promise<Beam> {
    const beam = new Beam(places);
    for (const [i, at] of places.entries()) {
      const range = new THREE.ShaderMaterial({
        uniforms: { at: { value: at } },
        vertexShader: RANGE_VERTEX,
        fragmentShader: 'uniform vec3 at; varying vec3 vWorld; void main() { gl_FragColor = vec4(distance(vWorld, at), 0.0, 0.0, 1.0); }',
        side: THREE.DoubleSide,
        blending: THREE.NoBlending,
      });
      const run = () => dressed(() => beam.measure(host.renderer, scene, at, beam.ranges[i], range));
      await host.picture(run);
      range.dispose();
    }
    return beam;
  }

  private constructor(readonly places: readonly THREE.Vector3[]) {
    this.ranges = places.map(() => new THREE.WebGLCubeRenderTarget(1024, { type: THREE.HalfFloatType, format: THREE.RedFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }));
    this.uniforms = {
      tDepth: { value: this.depth.depthTexture },
      tRange: { value: this.ranges[0].texture },
      clip: { value: new THREE.Vector2() },
      eye: { value: new THREE.Vector3() },
      across: { value: new THREE.Vector3() },
      upward: { value: new THREE.Vector3() },
      forward: { value: new THREE.Vector3() },
      at: { value: places[0].clone() },
      aim: { value: new THREE.Vector3(1, 0, 0) },
      feet: { value: new THREE.Vector3(0, -99, 0) },
      tall: { value: 1.75 },
      color: { value: new THREE.Color(1, 0.035, 0.012) },
      core: { value: new THREE.Color(1, 0.27, 0.14) },
      cone: { value: 0.94 },
      flood: { value: 0 },
      fade: { value: 0 },
      friends: { value: Array.from({ length: 4 }, () => new THREE.Vector4()) },
      pace: { value: -1 },
      phase: { value: 0 },
      pixels: { value: 1000 },
      power: { value: 0 },
      fog: { value: 0 },
      time: { value: 0 },
      sheets: { value: 0 },
      sheetAt: { value: Array.from({ length: SHEETS }, () => new THREE.Vector3()) },
      sheetAlong: { value: Array.from({ length: SHEETS }, () => new THREE.Vector3(1, 0, 0)) },
      sheetSize: { value: Array.from({ length: SHEETS }, () => new THREE.Vector2()) },
    };

    const over = { vertexShader: SCREEN, depthTest: false, depthWrite: false, transparent: true };
    this.wash = new THREE.ShaderMaterial({ ...over, uniforms: this.uniforms, fragmentShader: WASH, blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.OneFactor });
    this.haze = new THREE.ShaderMaterial({ ...over, uniforms: this.uniforms, fragmentShader: HAZE, blending: THREE.NoBlending });
    const plane = new THREE.PlaneGeometry(2, 2);
    const surfaces = new THREE.Mesh(plane, this.wash);
    this.dust = new THREE.Mesh(
      plane,
      new THREE.ShaderMaterial({
        ...over,
        uniforms: { map: { value: this.air.texture } },
        // Four soft taps cover the sixteen texels its noise repeats over.
        fragmentShader: /* glsl */ `
          uniform sampler2D map;
          varying vec2 vUv;
          void main() {
            vec2 t = 1.0 / vec2(textureSize(map, 0));
            gl_FragColor = vec4(0.25 * (texture2D(map, vUv + t * vec2(1.0, 1.0)) + texture2D(map, vUv + t * vec2(-1.0, 1.0)) + texture2D(map, vUv + t * vec2(1.0, -1.0)) + texture2D(map, vUv - t)).rgb, 1.0);
          }`,
        blending: THREE.AdditiveBlending,
      }),
    );
    for (const [i, mesh] of [surfaces, this.dust].entries()) {
      mesh.frustumCulled = false;
      mesh.renderOrder = 50 + i;
    }
    surfaces.onBeforeRender = (r, _scene, camera) => this.look(r, camera as THREE.PerspectiveCamera);
    const seeds = new Float32Array(MOTES * 3).map((_, i) => (Math.sin(i * 12.9898) * 43758.5453) % 1).map(Math.abs);
    const specks = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(seeds, 3));
    this.motes = new THREE.Points(specks, new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: MOTE_VERTEX, fragmentShader: MOTE_FRAGMENT, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.motes.frustumCulled = false;
    this.motes.renderOrder = 52;
    this.group.add(surfaces, this.dust, this.motes);
  }

  private measure(renderer: THREE.WebGLRenderer, scene: THREE.Scene, at: THREE.Vector3, into: THREE.WebGLCubeRenderTarget, range: THREE.ShaderMaterial) {
    const hidden: THREE.Object3D[] = [];
    scene.traverseVisible((node) => {
      if (node instanceof THREE.Points || node instanceof THREE.Line || node instanceof THREE.Sprite) hidden.push(node);
      else if (node instanceof THREE.Mesh && [node.material].flat().every((m: THREE.Material) => m.transparent || !m.depthWrite)) hidden.push(node);
    });
    const { overrideMaterial, background } = scene;
    const clear = renderer.getClearColor(new THREE.Color());
    const alpha = renderer.getClearAlpha();
    const camera = new THREE.CubeCamera(0.12, REACH * 2, into);
    camera.position.copy(at);
    for (const node of hidden) node.visible = false;
    try {
      scene.overrideMaterial = range;
      scene.background = null;
      renderer.setClearColor(new THREE.Color(1000, 0, 0), 1);
      camera.update(renderer, scene);
    } finally {
      scene.overrideMaterial = overrideMaterial;
      scene.background = background;
      renderer.setClearColor(clear, alpha);
      for (const node of hidden) node.visible = true;
    }
  }

  /** Everything opaque is on the plate by now. Takes its depth, which nobody else keeps, and lights the air in front of it. */
  private look(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera) {
    const plate = renderer.getRenderTarget();
    if (!plate) return;
    const { width, height } = plate;
    if (this.depth.width !== width || this.depth.height !== height) {
      this.depth.setSize(width, height);
      this.air.setSize(Math.max(2, width >> 2), Math.max(2, height >> 2));
    }
    const gl = renderer.getContext() as WebGL2RenderingContext;
    const from = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING) as WebGLFramebuffer;
    renderer.setRenderTarget(this.depth);
    renderer.state.bindFramebuffer(gl.READ_FRAMEBUFFER, from);
    gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    renderer.state.bindFramebuffer(gl.READ_FRAMEBUFFER, null);

    const u = this.uniforms;
    const rise = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    camera.matrixWorld.extractBasis(u.across.value, u.upward.value, u.forward.value);
    u.across.value.multiplyScalar(rise * camera.aspect);
    u.upward.value.multiplyScalar(rise);
    u.forward.value.negate();
    u.eye.value.setFromMatrixPosition(camera.matrixWorld);
    u.clip.value.set(camera.near, camera.far);
    u.pixels.value = height / rise;
    if (u.fog.value > 0) {
      this.quad.material = this.haze;
      renderer.setRenderTarget(this.air);
      this.quad.render(renderer);
    }
    renderer.setRenderTarget(plate);
  }

  /**
   * `power` lights what is there and `fog` the dust in between. `half` is the angle from the middle of the light to where
   * it is gone. `pace` is how far the socks round the lamp have marched from where `phase` starts them, below 0 for none. `flood` 1 is an even light with
   * no middle and no end, as the sun is.
   */
  show(o: {
    place: number;
    aim: THREE.Vector3;
    half: number;
    power: number;
    fog: number;
    time: number;
    feet: THREE.Vector3;
    sheets?: readonly Sheet[];
    friends?: readonly Pick<Friend, 'at' | 'size' | 'present'>[];
    color: THREE.Color;
    pace?: number;
    phase?: number;
    flood?: number;
  }) {
    const u = this.uniforms;
    this.group.visible = o.power > 0.001;
    if (!this.group.visible) return;
    u.tRange.value = this.ranges[o.place].texture;
    u.at.value.copy(this.places[o.place]);
    u.aim.value.copy(o.aim).normalize();
    u.cone.value = Math.cos(o.half);
    u.pace.value = o.pace ?? -1;
    u.phase.value = o.phase ?? 0;
    u.flood.value = o.flood ?? 0;
    u.fade.value = o.flood ? 0 : 0.003;
    this.dust.visible = this.motes.visible = o.fog > 0;
    u.power.value = o.power;
    u.fog.value = o.fog;
    u.time.value = o.time;
    u.feet.value.copy(o.feet);
    u.color.value.copy(o.color);
    for (const [i, slot] of u.friends.value.entries()) {
      const friend = o.friends?.[i];
      if (friend) slot.set(friend.at.x, friend.at.y, friend.at.z, friend.present > 0.5 ? friend.size * 1.55 : 0);
      else slot.w = 0;
    }
    const list = o.sheets ?? [];
    u.sheets.value = Math.min(SHEETS, list.length);
    for (let i = 0; i < u.sheets.value; i++) {
      u.sheetAt.value[i].copy(list[i].at);
      u.sheetAlong.value[i].copy(list[i].along);
      u.sheetSize.value[i].set(list[i].half, list[i].drop);
    }
  }

  dispose() {
    for (const range of this.ranges) range.dispose();
    this.depth.depthTexture?.dispose();
    this.depth.dispose();
    this.air.dispose();
    this.haze.dispose();
    this.quad.dispose();
  }
}
