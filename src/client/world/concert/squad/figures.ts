import * as THREE from 'three';
import { textSprite } from '../../toon';
import { release } from '../act';
import { droidWhole } from '../crowd/droid';
import type { Friend } from '../owner';
import { ramp } from '../score';
import { BONES, ROWS } from './moves';

/** What the squad has worked out for one friend, ready to draw. */
export type Figure = {
  friend: Friend;
  /** Height of whatever is under them, for their shadow. -Infinity over nothing. */
  floor: number;
  /** Top of the head. */
  crown: number;
  /** How much of their name shows. */
  named: number;
};

const TAG = { bg: 'rgba(10, 10, 10, .75)', color: '#ffffff', size: 30, border: 'rgba(0, 0, 0, 0)', weight: 500 } as const;
/** A name is solid from here, or it is grey on white in a bright place, and gone before it is in the owner's face. */
const READ = 2.1;
const GONE = 1.5;

/** How a droid and the owner's own legs are lit: by what falls on the owner's hands, from the side of the brightest thing about. */
export const SHELL = /* glsl */ `
uniform vec3 uLight, uFrom;
varying vec3 vPaint, vGlow, vNormalW, vAt;
varying float vGloss, vDeep, vSolid;
// Every other dot, and then fewer: nothing has to be sorted, and nobody shows their own insides.
float weave(vec2 at) { return fract(52.9829189 * fract(dot(floor(at), vec2(0.06711056, 0.00583715)))); }
void main() {
  if (vSolid < 0.999 && weave(gl_FragCoord.xy) >= vSolid) discard;
  vec3 n = normalize(vNormalW), eye = normalize(cameraPosition - vAt), from = normalize(uFrom);
  float facing = clamp(dot(n, eye), 0.0, 1.0);
  float day = smoothstep(-0.35, 0.85, dot(n, from));
  // Two soft steps, the way the office's own shading falls off.
  day = mix(day, smoothstep(0.32, 0.46, day) * 0.62 + smoothstep(0.62, 0.78, day) * 0.38, 0.45);
  float sky = 0.5 + 0.5 * n.y;
  vec3 light = uLight * (mix(0.2, 0.46, sky) + 0.72 * day) * vDeep;
  vec3 r = reflect(-eye, n);
  // What a glazed shell shows of a room: a bright band above, a dark one at the horizon, a little floor.
  float room = smoothstep(0.05, 0.75, r.y) + 0.16 * smoothstep(-0.05, -0.8, r.y);
  float fresnel = 0.035 + 0.6 * pow(1.0 - facing, 4.0);
  vec3 halfway = normalize(from + eye);
  float glint = pow(max(dot(n, halfway), 0.0), mix(26.0, 150.0, vGloss)) * mix(0.12, 0.85, vGloss);
  vec3 c = vPaint * light + uLight * vDeep * (room * fresnel * mix(0.35, 1.0, vGloss) + glint);
  c += uLight * pow(1.0 - facing, 2.6) * 0.2 * (0.35 + 0.65 * sky) + vGlow;
  gl_FragColor = vec4(c, 1.0);
}`;

/** Lies on the ground by darkening it, so that it is never lighter than a dark floor. */
export const DARKENS = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor } as const;

/**
 * Draws the friends: one call for all of them, one for their shadows and one for each name in reach. They bring their
 * own light, taken from what falls on the owner's hands, because a place may be lit by nothing three.js knows about.
 */
export function buildFigures(friends: readonly Friend[], bones: Float32Array, trim: THREE.ColorRepresentation) {
  const count = friends.length;
  const group = new THREE.Group();
  group.matrixAutoUpdate = false;
  const uniforms = {
    uBones: { value: bones },
    uSkin: { value: friends.map(({ color }) => new THREE.Color(color)) },
    /** Where each shadow lies, and how dark it is. */
    uPrint: { value: friends.map(() => new THREE.Vector4()) },
    uWide: { value: friends.map(() => 1) },
    uSolid: { value: friends.map(() => 1) },
    uTrim: { value: new THREE.Color(trim) },
    uLight: { value: new THREE.Color(1, 1, 1) },
    /** Towards the brightest thing about. */
    uFrom: { value: new THREE.Vector3(0.3, 0.8, 0.5) },
    uKick: { value: 0 },
  };

  const body = new THREE.InstancedBufferGeometry();
  const whole = droidWhole();
  body.index = whole.index;
  for (const [name, attribute] of Object.entries(whole.attributes)) body.setAttribute(name, attribute);
  body.instanceCount = count;
  const shell = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
uniform vec4 uBones[${count * BONES * ROWS}];
uniform vec3 uSkin[${count}], uTrim;
uniform float uKick, uSolid[${count}];
attribute vec4 aPaint, aJoint;
varying vec3 vPaint, vGlow, vNormalW, vAt;
varying float vGloss, vDeep, vSolid;
void main() {
  vSolid = uSolid[gl_InstanceID];
  int bone = (gl_InstanceID * ${BONES} + int(aJoint.x + 0.5)) * ${ROWS};
  vec4 a = uBones[bone], b = uBones[bone + 1], c = uBones[bone + 2];
  vec4 p = vec4(position, 1.0);
  vec4 world = modelMatrix * vec4(dot(a, p), dot(b, p), dot(c, p), 1.0);
  vNormalW = mat3(modelMatrix) * vec3(dot(a.xyz, normal), dot(b.xyz, normal), dot(c.xyz, normal));
  vec3 own = aPaint.rgb / 255.0; own *= own;
  int kind = int(aPaint.a + 0.5);
  vec3 skin = uSkin[gl_InstanceID];
  vPaint = kind == 1 || kind == 4 ? skin * own : kind == 2 ? uTrim : own;
  vGlow = kind == 2 ? uTrim * (0.35 + 0.9 * uKick) : kind == 3 ? vec3(0.62, 0.85, 1.0) * 0.9 : kind == 4 ? skin * (0.5 + 2.2 * uKick) : vec3(0.0);
  // The visor and the pupils are the darkest paint there is, and glass.
  vGloss = kind == 1 ? 0.55 : max(own.r, own.g) < 0.02 ? 1.0 : 0.3;
  // Under the arms and between the legs less gets in.
  float tucked = (1.0 - smoothstep(0.02, 0.2, abs(position.x))) * (1.0 - smoothstep(0.5, 0.72, position.y));
  vDeep = 1.0 - 0.4 * tucked - 0.22 * (1.0 - smoothstep(0.05, 0.5, position.y)) - 0.25 * exp(-pow((position.y - 0.985) / 0.03, 2.0));
  vAt = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}`,
    fragmentShader: SHELL,
  });
  const droids = new THREE.Mesh(body, shell);
  droids.frustumCulled = false;

  const quad = new THREE.PlaneGeometry(1, 1);
  const print = new THREE.InstancedBufferGeometry();
  print.index = quad.index;
  print.setAttribute('position', quad.attributes.position);
  print.instanceCount = count;
  const shade = new THREE.ShaderMaterial({
    ...DARKENS,
    uniforms,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    vertexShader: /* glsl */ `
uniform vec4 uPrint[${count}];
uniform float uWide[${count}];
varying vec2 vAt; varying float vDark;
void main() {
  vec4 at = uPrint[gl_InstanceID];
  vAt = position.xy * 2.0;
  vDark = at.w;
  vec3 p = at.xyz + vec3(position.x, 0.02, -position.y) * uWide[gl_InstanceID];
  gl_Position = vDark <= 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`,
    fragmentShader: /* glsl */ `varying vec2 vAt; varying float vDark;
void main() { float d = 1.0 - dot(vAt, vAt); if (d <= 0.0) discard; gl_FragColor = vec4(1.0 - d * d * vDark * vec3(0.98, 0.98, 0.95), 1.0); }`,
  });
  const shadows = new THREE.Mesh(print, shade);
  shadows.frustumCulled = false;
  shadows.renderOrder = 1;
  group.add(droids, shadows);

  const names = new THREE.Scene();
  const view = new THREE.Frustum();
  const label = new THREE.Box3();
  const depth = { value: null as THREE.DepthTexture | null };
  const portion = { value: new THREE.Vector2() };
  const tags = friends.map(({ name }) => {
    const tag = name ? textSprite(name, TAG) : null;
    if (tag) {
      // Stood on its lower edge, so it clears the head from above as well.
      tag.center.set(0.5, 0);
      // Names live in native pixels, but a wall in the smaller plate still hides them.
      tag.material.depthTest = false;
      tag.material.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, { plateDepth: depth, platePortion: portion });
        shader.vertexShader = `varying vec2 screenUv;\n${shader.vertexShader}`.replace('#include <logdepthbuf_vertex>', 'screenUv = gl_Position.xy / gl_Position.w * 0.5 + 0.5;');
        shader.fragmentShader = `varying vec2 screenUv; uniform sampler2D plateDepth; uniform vec2 platePortion;\n${shader.fragmentShader}`.replace(
          '#include <logdepthbuf_fragment>',
          'if (gl_FragCoord.z > texture2D(plateDepth, screenUv * platePortion).r) discard;',
        );
      };
      names.add(tag);
    }
    return { tag, wide: tag?.scale.clone() ?? new THREE.Vector3() };
  });

  return {
    group,
    names,
    /** Three's sphere includes the unused z scale. A name just off screen can keep a whole hidden plate alive. */
    needsDepth(camera: THREE.PerspectiveCamera | null) {
      if (camera) view.setFromProjectionMatrix(camera.projectionMatrix);
      return tags.some(({ tag }) => {
        if (!tag?.visible) return false;
        if (!camera) return true;
        // Names face the camera and stand on the middle of their bottom edge.
        label.min.copy(tag.position).applyMatrix4(camera.matrixWorldInverse);
        label.min.x -= tag.scale.x / 2;
        label.max.copy(label.min);
        label.max.x += tag.scale.x;
        label.max.y += tag.scale.y;
        return view.intersectsBox(label.expandByScalar(0.001 * tag.scale.z));
      });
    },
    drawNames(renderer: THREE.WebGLRenderer, camera: THREE.Camera, plate: THREE.WebGLRenderTarget) {
      if (!names.children.some((tag) => tag.visible)) return;
      depth.value = plate.depthTexture;
      portion.value.set(plate.viewport.z / plate.width, plate.viewport.w / plate.height);
      const clear = renderer.autoClear;
      renderer.autoClear = false;
      try {
        renderer.render(names, camera);
      } finally {
        renderer.autoClear = clear;
      }
    },
    /** Puts everything where it was worked out to be. `eye` is in the same metres as the friends. */
    show(figures: readonly Figure[], eye: THREE.Vector3, light: THREE.Color, from: THREE.Vector3, kick: number) {
      uniforms.uLight.value.copy(light);
      uniforms.uFrom.value.copy(from).transformDirection(group.matrix);
      uniforms.uKick.value = kick;
      figures.forEach(({ friend, floor, crown, named }, i) => {
        const { at, size, present, solid } = friend;
        uniforms.uSolid.value[i] = solid;
        const up = (at.y - floor) / size;
        const dark = Number.isFinite(floor) ? (0.6 * present * solid) / (1 + 2.2 * Math.max(0, up)) : 0;
        uniforms.uPrint.value[i].set(at.x, floor, at.z, dark < 0.02 ? 0 : dark);
        uniforms.uWide.value[i] = size * present * (0.95 + 0.3 * Math.min(4, Math.max(0, up)));
        const { tag, wide } = tags[i];
        if (!tag) return;
        const far = Math.hypot(at.x - eye.x, crown - eye.y, at.z - eye.z) / size;
        tag.position.set(at.x, crown + (0.03 + 0.12 * (1 - ramp(far, 1.8, 4.5))) * size, at.z);
        // A little smaller on the glass with every step away, and fainter: a name is for whoever is close.
        tag.scale.copy(wide).multiplyScalar(size * Math.min(0.62, 0.3 + far / 12));
        const shown = ramp(far, GONE, READ) * (1 - 0.5 * ramp(far, 4, 9)) * present * solid * named;
        tag.material.opacity = shown;
        tag.visible = shown > 0.01;
      });
    },
    dispose() {
      group.removeFromParent();
      whole.dispose();
      quad.dispose();
      release(names);
      release(group);
    },
  };
}
