import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

export const SHEETS = 6;
/** A cloth on a line: the middle of its top edge, the way it runs, and how far it reaches either side and down. */
export type Sheet = { at: THREE.Vector3; along: THREE.Vector3; half: number; drop: number };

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
uniform vec3 at, aim, feet, color;
uniform vec2 cone;
uniform float power, fog, time, tall;
uniform vec3 sheetAt[${SHEETS}], sheetAlong[${SHEETS}];
uniform vec2 sheetSize[${SHEETS}];
uniform int sheets;

float noise(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
vec3 ray() { return forward + across * (vUv.x * 2.0 - 1.0) + upward * (vUv.y * 2.0 - 1.0); }
float metres(vec2 uv) { return clip.x * clip.y / (clip.y - texture2D(tDepth, uv).x * (clip.y - clip.x)); }

/** How much of the beam gets past the washing and the owner to a point. Cloth lets a little through. */
float past(vec3 p) {
  vec3 way = p - at;
  float open = 1.0;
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
  // The owner is a post with a round head, close enough for a shadow.
  float k = clamp(dot(feet - at, vec3(way.x, 0.0, way.z)) / max(dot(way.xz, way.xz), 1e-4), 0.0, 1.0);
  vec3 near = at + way * k - feet;
  float girth = mix(0.27, 0.13, smoothstep(0.76, 0.84, near.y / tall));
  float body = smoothstep(girth + 0.05, girth - 0.03, length(near.xz)) * step(near.y, tall) * step(0.0, near.y);
  return open * (1.0 - body * step(k, 0.985));
}
float seen(vec3 p, float slack) {
  vec3 way = p - at;
  return step(length(way) - slack, textureCube(tRange, way).r);
}
/** The lens is ridged like an iris, and its light keeps the pattern. */
float shape(vec3 way) {
  float middle = dot(way, aim);
  float edge = smoothstep(cone.y, cone.x, middle);
  float out_ = sqrt(max(1.0 - middle * middle, 0.0)) / sqrt(max(1.0 - cone.y * cone.y, 1e-4));
  vec3 side = normalize(vec3(-aim.z, 0.0, aim.x));
  float turn = atan(dot(way, cross(side, aim)), dot(way, side));
  float ribs = 0.88 + 0.12 * sin(turn * 28.0 + time * 0.7);
  float ring = 1.0 + 0.7 * exp(-pow((out_ - 0.86) * 13.0, 2.0)) + 0.9 * exp(-out_ * out_ * 16.0);
  return edge * ribs * ring;
}
`;

const WASH = /* glsl */ `
${LIGHT}
void main() {
  float z = metres(vUv);
  vec3 p = eye + ray() * z;
  vec3 way = p - at;
  float far = length(way);
  float lit = shape(way / far);
  if (lit <= 0.0 || far > ${REACH.toFixed(1)}) discard;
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
  float fall = 1.0 / (1.0 + far * far * 0.012);
  gl_FragColor = vec4(color * (power * lit * shade * past(p) * fall * (0.12 + 0.88 * facing)), 1.0);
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
  float sum = 0.0, before = 0.0;
  for (int i = 0; i < ${STEPS}; i++) {
    float k = (float(i) + jitter) / ${STEPS.toFixed(1)};
    float reach = z * k * k;
    float stride = (reach - before) * long_;
    before = reach;
    vec3 p = eye + r * reach;
    vec3 way = p - at;
    float far = max(length(way), 0.15);
    float lit = shape(way / far);
    if (lit <= 0.0) continue;
    sum += lit * seen(p, 0.08) * past(p) * dust(p) * stride / (0.6 + far * far * 0.05);
  }
  gl_FragColor = vec4(color * (fog * sum), 1.0);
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

  /** Photographs how far every surface is from each place the eye can be, once. `skip` is whatever should throw no shadow. */
  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    readonly places: readonly THREE.Vector3[],
    skip: (mesh: THREE.Mesh) => boolean = () => false,
  ) {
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
      cone: { value: new THREE.Vector2(0.97, 0.94) },
      power: { value: 0 },
      fog: { value: 0 },
      time: { value: 0 },
      sheets: { value: 0 },
      sheetAt: { value: Array.from({ length: SHEETS }, () => new THREE.Vector3()) },
      sheetAlong: { value: Array.from({ length: SHEETS }, () => new THREE.Vector3(1, 0, 0)) },
      sheetSize: { value: Array.from({ length: SHEETS }, () => new THREE.Vector2()) },
    };
    for (const [i, at] of places.entries()) this.measure(renderer, scene, at, this.ranges[i], skip);

    const over = { vertexShader: SCREEN, depthTest: false, depthWrite: false, transparent: true };
    this.wash = new THREE.ShaderMaterial({ ...over, uniforms: this.uniforms, fragmentShader: WASH, blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.OneFactor });
    this.haze = new THREE.ShaderMaterial({ ...over, uniforms: this.uniforms, fragmentShader: HAZE, blending: THREE.NoBlending });
    const plane = new THREE.PlaneGeometry(2, 2);
    const surfaces = new THREE.Mesh(plane, this.wash);
    const dust = new THREE.Mesh(
      plane,
      new THREE.ShaderMaterial({
        ...over,
        uniforms: { map: { value: this.air.texture } },
        fragmentShader: 'uniform sampler2D map; varying vec2 vUv; void main() { gl_FragColor = vec4(texture2D(map, vUv).rgb, 1.0); }',
        blending: THREE.AdditiveBlending,
      }),
    );
    for (const [i, mesh] of [surfaces, dust].entries()) {
      mesh.frustumCulled = false;
      mesh.renderOrder = 50 + i;
    }
    surfaces.onBeforeRender = (r, _scene, camera) => this.look(r, camera as THREE.PerspectiveCamera);
    this.group.add(surfaces, dust);
  }

  private measure(renderer: THREE.WebGLRenderer, scene: THREE.Scene, at: THREE.Vector3, into: THREE.WebGLCubeRenderTarget, skip: (mesh: THREE.Mesh) => boolean) {
    const hidden: THREE.Object3D[] = [];
    scene.traverseVisible((node) => {
      if (node instanceof THREE.Points || node instanceof THREE.Line || node instanceof THREE.Sprite) hidden.push(node);
      else if (node instanceof THREE.Mesh && ([node.material].flat().every((m: THREE.Material) => m.transparent || !m.depthWrite) || skip(node))) hidden.push(node);
    });
    const range = new THREE.ShaderMaterial({
      uniforms: { at: { value: at } },
      vertexShader: RANGE_VERTEX,
      fragmentShader: 'uniform vec3 at; varying vec3 vWorld; void main() { gl_FragColor = vec4(distance(vWorld, at), 0.0, 0.0, 1.0); }',
      side: THREE.DoubleSide,
      blending: THREE.NoBlending,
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
      range.dispose();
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
    this.quad.material = this.haze;
    renderer.setRenderTarget(this.air);
    this.quad.render(renderer);
    renderer.setRenderTarget(plate);
  }

  /** `power` lights what is there and `fog` the dust in between. `narrow` 0 is a wide sweep and 1 a stare. `feet` is where the owner stands, or null to leave them out of it. */
  show(o: { place: number; aim: THREE.Vector3; narrow: number; power: number; fog: number; time: number; feet: THREE.Vector3 | null; sheets?: readonly Sheet[]; color?: THREE.Color }) {
    const u = this.uniforms;
    this.group.visible = o.power > 0.001;
    if (!this.group.visible) return;
    u.tRange.value = this.ranges[o.place].texture;
    u.at.value.copy(this.places[o.place]);
    u.aim.value.copy(o.aim).normalize();
    const half = THREE.MathUtils.lerp(0.25, 0.1, o.narrow);
    u.cone.value.set(Math.cos(half * 0.9), Math.cos(half));
    u.power.value = o.power;
    u.fog.value = o.fog;
    u.time.value = o.time;
    if (o.feet) u.feet.value.copy(o.feet);
    else u.feet.value.set(0, -99, 0);
    if (o.color) u.color.value.copy(o.color);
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
