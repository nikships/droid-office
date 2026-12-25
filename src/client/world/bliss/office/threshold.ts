import * as THREE from 'three';
import { BALCONY_DOOR, FLOOR, WALL_T } from '../../../../shared/layout';
import type { Footprint } from '../../concert/owner';
import { DARKENS } from '../../concert/squad/figures';

/** Where the day stands behind the balcony door, and how far into the room it could get. */
const FROM = new THREE.Vector3(BALCONY_DOOR.u + 1.6, 5.4, FLOOR.maxZ + 9);
const DEEP = 12;
const WIDE = 24;
/** What it makes of a floor it does not get to, and of one it does, near the door and deep in the room, where the lamp hardly gets. */
const NIGHT = 'vec3(0.2, 0.23, 0.34)';
const NEAR = 'vec3(1.15, 1.05, 0.9)';
const FAR = 'vec3(5.2, 4.3, 3.0)';

/**
 * A lamp by the door lights the whole floor. This makes a doorway of it: the light lies on the floor in the shape of the
 * door, with whoever has just come in standing dark in it, and there is night on either side.
 */
export class Threshold {
  readonly mesh: THREE.Mesh;
  private readonly uniforms = { amount: { value: 0 }, feet: { value: new THREE.Vector4() }, turned: { value: new THREE.Vector2(0, -1) }, stride: { value: 0 } };

  constructor() {
    const material = new THREE.ShaderMaterial({
      ...DARKENS,
      uniforms: this.uniforms,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      vertexShader: 'varying vec3 vAt; void main() { vec4 at = modelMatrix * vec4(position, 1.0); vAt = at.xyz; gl_Position = projectionMatrix * viewMatrix * at; }',
      fragmentShader: /* glsl */ `
        uniform float amount, stride;
        uniform vec4 feet; // and their size
        uniform vec2 turned;
        varying vec3 vAt;
        const vec3 from = vec3(${FROM.toArray()
          .map((n) => n.toFixed(3))
          .join(', ')});
        // How dark a limb from a to b makes the floor, softer the further it is above it.
        float limb(vec3 a, vec3 b, float r) {
          a = vec3(turned.y * -a.x + turned.x * a.z, a.y, turned.x * a.x + turned.y * a.z) * feet.w + feet.xyz;
          b = vec3(turned.y * -b.x + turned.x * b.z, b.y, turned.x * b.x + turned.y * b.z) * feet.w + feet.xyz;
          vec3 u = from - vAt, v = b - a, w = vAt - a;
          float uu = dot(u, u), uv = dot(u, v), vv = max(dot(v, v), 1e-4), uw = dot(u, w), vw = dot(v, w);
          float s = clamp((uv * vw - vv * uw) / max(uu * vv - uv * uv, 1e-4), 0.0, 1.0);
          float t = clamp((uv * s + vw) / vv, 0.0, 1.0);
          s = clamp((uv * t - uw) / uu, 0.0, 1.0);
          float soft = 0.015 + 0.022 * s * sqrt(uu);
          return smoothstep(r * feet.w + soft, r * feet.w - soft, length(w + u * s - v * t));
        }
        void main() {
          float k = (from.z - ${(FLOOR.maxZ + WALL_T / 2).toFixed(3)}) / max(from.z - vAt.z, 0.01);
          float across = abs(mix(from.x, vAt.x, k) - ${BALCONY_DOOR.u.toFixed(3)});
          float soft = 0.015 + 0.16 * (1.0 - k);
          float lit = smoothstep(${(BALCONY_DOOR.width / 2).toFixed(3)} + soft, ${(BALCONY_DOOR.width / 2).toFixed(3)} - soft, across);
          float step_ = 0.24 * sin(stride);
          float dark = limb(vec3(-0.1, 0.05, step_), vec3(-0.09, 0.85, 0.0), 0.075);
          dark = max(dark, limb(vec3(0.1, 0.05, -step_), vec3(0.09, 0.85, 0.0), 0.075));
          dark = max(dark, limb(vec3(0.0, 0.92, 0.0), vec3(0.0, 1.22, 0.0), 0.2));
          dark = max(dark, limb(vec3(-0.27, 1.26, 0.0), vec3(-0.3, 0.92, 0.12 - step_ * 0.6), 0.055));
          dark = max(dark, limb(vec3(0.27, 1.26, 0.0), vec3(0.3, 0.92, 0.12 + step_ * 0.6), 0.055));
          dark = max(dark, limb(vec3(-0.05, 1.56, 0.0), vec3(0.05, 1.56, 0.0), 0.17));
          float high = from.y * (1.0 - k);
          lit *= smoothstep(${BALCONY_DOOR.y1.toFixed(3)} + soft, ${BALCONY_DOOR.y1.toFixed(3)} - soft, high) * (1.0 - 0.94 * dark);
          float far = length(vAt.xz - vec2(${BALCONY_DOOR.u.toFixed(3)}, ${FLOOR.maxZ.toFixed(3)}));
          float here = amount * smoothstep(${DEEP.toFixed(1)}, ${(DEEP * 0.6).toFixed(1)}, far);
          vec3 day = mix(${NEAR}, ${FAR}, smoothstep(1.0, 7.5, far));
          gl_FragColor = vec4(mix(vec3(1.0), mix(${NIGHT}, day, lit), here), 1.0);
        }`,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(WIDE, DEEP + WALL_T).rotateX(-Math.PI / 2), material);
    this.mesh.position.set(BALCONY_DOOR.u, 0.012, FLOOR.maxZ + WALL_T - (DEEP + WALL_T) / 2);
    this.mesh.renderOrder = -8;
    this.mesh.visible = false;
  }

  /** `amount` is how much of the light on the floor is the day's. */
  show(amount: number, { at, yaw, size, stride }: Footprint) {
    this.mesh.visible = amount > 0;
    const u = this.uniforms;
    u.amount.value = amount;
    u.feet.value.set(at.x, at.y, at.z, size);
    u.turned.value.set(-Math.sin(yaw), -Math.cos(yaw));
    u.stride.value = stride;
  }
}
