import * as THREE from 'three';
import { Body } from '../../concert/body';
import { newOwner, type Owner, watch } from '../../concert/owner';
import type { Kit } from '../act';
import { before } from '../pill/nesting';
import { DESK, openRooms } from '../pill/rooms';
import { cueAt, ramp } from '../score';
import { mix } from '../stage/kit';
import { GIANT } from './lead';
import { F } from './when';

/** What the picture takes in, as slopes from straight ahead: as much as the widest window shows of it. */
const VIEW = { left: -1.7, right: 1.7, bottom: -1.6, top: 0.9 } as const;
const WIDE = 3072;
/** The pill and the clock under it, as the slope down to between them, and how far to either side they reach. */
const THINGS = { down: -0.36, half: 0.3 } as const;
/** Half of one of the headliner's eyes at its own size, in metres. */
const EYE = { x: 0.0165, y: 0.039 } as const;

/** The glass clears, they fall in, and from `there` on it is the very picture they wake up to. */
export const GLIMPSE = { clears: F.still + 0.22, falls: F.still + 0.42, there: F.end - 0.06 } as const;
export const fallen = (time: number) => ramp(time, GLIMPSE.falls, GLIMPSE.there);

/**
 * The office at 2:13, in the headliner's eye. It is photographed from where the owner stands when the next place
 * begins and shown along their own line of sight, so when the eye is all there is the show can cut and nothing moves.
 */
export async function buildGlimpse(kit: Kit) {
  const { host, performer } = kit;
  const { rooms, close } = await openRooms(kit);
  const { set } = rooms;
  const [w, h] = [VIEW.right - VIEW.left, VIEW.top - VIEW.bottom];
  const target = new THREE.WebGLRenderTarget(WIDE, Math.round((WIDE * h) / w), { type: THREE.HalfFloatType });
  const camera = new THREE.PerspectiveCamera();
  const near = 0.05;
  camera.projectionMatrix.makePerspective(VIEW.left * near, VIEW.right * near, VIEW.top * near, VIEW.bottom * near, near, 200, camera.coordinateSystem);
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  const body = new Body(false);
  before(DESK, body.pos);
  body.yaw = DESK.yaw;
  const sleeper = newOwner(body);
  watch(sleeper, body);
  camera.position.copy(sleeper.eye);
  camera.rotation.y = DESK.yaw;
  camera.updateMatrixWorld();
  await host.picture(() => {
    const { renderer } = host;
    const was = renderer.getRenderTarget();
    set.begin();
    set.guard(() => {
      rooms.show(0, cueAt(F.end, false), sleeper, null, 0);
      renderer.setRenderTarget(target);
      renderer.clear();
      renderer.render(set.scene, camera);
    });
    renderer.setRenderTarget(was);
    set.end();
  });

  const uniforms = {
    map: { value: target.texture },
    uEye: { value: new THREE.Vector3() },
    uYaw: { value: 0 },
    uClear: { value: 0 },
    uFall: { value: 0 },
    uShut: { value: 0 },
  };
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      vertexShader: /* glsl */ `
uniform vec3 uEye;
uniform float uYaw, uFall;
varying vec3 vRay;
flat varying vec4 vHole;
flat varying float vZoom;
vec3 turned(vec3 v) {
  float s = sin(uYaw), c = cos(uYaw);
  return vec3(v.x * c - v.z * s, v.y, v.x * s + v.z * c);
}
void main() {
  vec4 far = inverse(projectionMatrix) * vec4(position.xy, 1.0, 1.0);
  vRay = turned(transpose(mat3(viewMatrix)) * (far.xyz / far.w));
  vec3 eye = turned(uEye - cameraPosition);
  // Whoever has their back to it has it open in front of them all the same.
  bool seen = eye.z < -4.0 && abs(eye.x) < -1.2 * eye.z;
  vec2 at = seen ? eye.xy / -eye.z : vec2(0.0, -0.1);
  vec2 size = vec2(${(EYE.x * GIANT).toFixed(3)}, ${(EYE.y * GIANT).toFixed(3)}) / (seen ? -eye.z : 30.0);
  // Straight at one point in it, faster and faster.
  float from = size.x / ${THINGS.half.toFixed(2)};
  vZoom = pow(from, 1.0 - uFall);
  vec2 things = vec2(0.0, ${THINGS.down.toFixed(2)});
  vHole = vec4(things + (at - things) * (1.0 - vZoom) / (1.0 - from), size * vZoom / from * (1.0 + 9.0 * uFall * uFall * uFall));
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`,
      fragmentShader: /* glsl */ `
uniform sampler2D map;
uniform float uClear, uFall, uShut;
varying vec3 vRay;
flat varying vec4 vHole;
flat varying float vZoom;
void main() {
  bool ahead = vRay.z < -0.02;
  vec2 q = ahead ? vRay.xy / -vRay.z : vec2(0.0, 60.0);
  vec2 off = abs(q - vHole.xy);
  float d = length(vec2(off.x, max(0.0, off.y - vHole.w + vHole.z))) - vHole.z;
  float edge = max(fwidth(d), 1e-5);
  float hole = 1.0 - smoothstep(-edge, edge, ahead ? d : 1.0);
  vec2 thing = vec2(0.0, ${THINGS.down.toFixed(2)}) + (q - vHole.xy) / vZoom;
  vec2 uv = (thing - vec2(${VIEW.left.toFixed(2)}, ${VIEW.bottom.toFixed(2)})) / vec2(${w.toFixed(2)}, ${h.toFixed(2)});
  vec2 rim = smoothstep(vec2(0.0), vec2(0.04), uv) * smoothstep(vec2(0.0), vec2(0.04), 1.0 - uv);
  vec3 room = texture2D(map, uv).rgb * rim.x * rim.y;
  // What is left of the amber is in the edge of the glass.
  float wide = vHole.z * 0.16;
  vec3 amber = vec3(1.5, 0.3, 0.02) * (exp(-abs(d) / wide) * hole + 0.5 * exp(-max(d, 0.0) / (wide * 1.4)) * (1.0 - hole)) * (1.0 - smoothstep(0.55, 1.0, uFall));
  float dark = max(hole, uShut) * uClear;
  gl_FragColor = vec4((room * hole + amber) * uClear, dark);
}`,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
    }),
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = 90;

  return {
    mesh,
    /** After the headliner has been posed. */
    update(time: number, owner: Owner) {
      mesh.visible = time > GLIMPSE.clears;
      if (!mesh.visible) return;
      performer.eye(uniforms.uEye.value);
      const fall = fallen(time);
      uniforms.uYaw.value = owner.yaw;
      uniforms.uClear.value = ramp(time, GLIMPSE.clears, GLIMPSE.falls + 0.05);
      uniforms.uFall.value = fall;
      uniforms.uShut.value = mix(0, 1, ramp(fall, 0.35, 0.9));
    },
    dispose() {
      target.dispose();
      close();
    },
  };
}
