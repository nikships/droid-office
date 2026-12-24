import * as THREE from 'three';
import { FLOOR, LOFT } from '../../../../shared/layout';
import type { Cue } from '../score';
import type { Deed, Owner } from '../../concert/owner';

const KEPT = 14;
/** Whatever has come down on the floor, a foot or a drum. */
export type Tread = Pick<Deed, 'id' | 'kind' | 'time' | 'at' | 'strength'>;
/** Metres a second the first light runs across the floor. */
export const RUSH = 21;
/** How fast the ring from a foot spreads. */
const RIPPLE = 7.5;
const COLOURS = ['#2f7dff', '#5ad12c', '#ffc21f', '#ff5a3c'].map((hex) => new THREE.Color(hex));
/** The colour a step lights the floor in. They take turns. */
export const colourOf = (deed: Pick<Deed, 'id'>) => COLOURS[deed.id % COLOURS.length];

const vertexShader = 'varying vec3 vAt; void main() { vec4 at = modelMatrix * vec4(position, 1.0); vAt = at.xyz; gl_Position = projectionMatrix * viewMatrix * at; }';
const fragmentShader = /* glsl */ `
varying vec3 vAt;
uniform vec4 feet[${KEPT}];   // x, z, seconds since, strength
uniform vec3 paint[${KEPT}];
uniform vec3 rush;            // where the first light started, and how far it has got
uniform float day;
float tile(vec2 p) {
  vec2 q = abs(fract(p) - 0.5);
  float side = max(q.x, q.y);
  float w = fwidth(p.x) + fwidth(p.y);
  return smoothstep(0.47 + w, 0.45, side) * (0.72 + 0.6 * smoothstep(0.30, 0.45, side));
}
void main() {
  vec2 p = vAt.xz / 0.72;
  vec2 cell = (floor(p) + 0.5) * 0.72;
  float pad = tile(p);
  vec3 c = vec3(0.0);
  float away = distance(cell, rush.xy);
  float behind = rush.z - away;
  // One white edge with the blue it leaves behind it, square by square.
  c += (vec3(0.55, 0.85, 1.4) * exp(-pow(behind / 0.55, 2.0)) * 1.5 + vec3(0.02, 0.16, 0.85) * step(0.0, behind) * exp(-behind * 0.24)) * pad * step(0.01, rush.z);
  for (int i = 0; i < ${KEPT}; i++) {
    vec4 f = feet[i];
    if (f.w <= 0.0) continue;
    float d = distance(cell, f.xy);
    float under = smoothstep(0.62, 0.25, d) * exp(-f.z * 2.1);
    float reach = f.z * ${RIPPLE.toFixed(1)};
    float ring = exp(-pow((d - reach) / (0.34 + 0.1 * reach), 2.0)) * exp(-reach * 0.62 / max(f.w, 0.4)) * step(0.02, f.z);
    c += paint[i] * (under * 1.5 + ring * 0.9) * min(f.w, 1.6) * pad;
  }
  gl_FragColor = vec4(c * mix(1.0, 0.8, day), 1.0);
}`;

/** The floor of the office, which answers whoever walks on it: a square under each step, and a ring out from it. */
export class Steps {
  readonly group = new THREE.Group();
  private readonly storeys: { y: number; mesh: THREE.Mesh; feet: THREE.Vector4[]; paint: THREE.Color[] }[];
  private readonly rush = { value: new THREE.Vector3() };
  private readonly day = { value: 0 };

  constructor() {
    this.storeys = [
      { y: 0, box: FLOOR, lift: 0.036 },
      { y: LOFT.y, box: LOFT, lift: 0.02 },
    ].map(({ y, box, lift }) => {
      const feet = Array.from({ length: KEPT }, () => new THREE.Vector4());
      const paint = Array.from({ length: KEPT }, () => new THREE.Color());
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(box.maxX - box.minX, box.maxZ - box.minZ).rotateX(-Math.PI / 2),
        new THREE.ShaderMaterial({ uniforms: { feet: { value: feet }, paint: { value: paint }, rush: this.rush, day: this.day }, vertexShader, fragmentShader, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
      );
      mesh.position.set((box.minX + box.maxX) / 2, y + lift, (box.minZ + box.maxZ) / 2);
      mesh.renderOrder = 2;
      this.group.add(mesh);
      return { y, mesh, feet, paint };
    });
  }

  /** `drums` go under the owner's own steps. */
  show(cue: Cue, owner: Owner, from: THREE.Vector3, rushed: number, day: number, drums: readonly Tread[]) {
    this.rush.value.set(from.x, from.z, rushed);
    this.day.value = day;
    const trod = owner.deeds.log.filter((deed) => (deed.kind === 'step' || deed.kind === 'land' || deed.kind === 'jump') && cue.time - deed.time < 2.4 && cue.time >= deed.time);
    const recent: Tread[] = [...drums, ...trod.slice(drums.length - KEPT)];
    for (const { y, feet, paint } of this.storeys)
      for (let i = 0; i < KEPT; i++) {
        const deed = recent[i];
        const here = deed && Math.abs(deed.at.y - y) < 0.5;
        const strength = !here ? 0 : deed.kind === 'land' ? 1 + Math.min(1.6, deed.strength / 6) : deed.kind === 'jump' ? 0.9 : 0.7 + 0.5 * deed.strength;
        feet[i].set(deed?.at.x ?? 0, deed?.at.z ?? 0, deed ? cue.time - deed.time : 0, strength);
        if (deed) paint[i].copy(colourOf(deed));
      }
  }

  /** How much whatever stands at a point is being shaken by somebody landing, 0 to 1. */
  static stir(cue: Cue, owner: Owner, x: number, z: number): number {
    let most = 0;
    for (const deed of owner.deeds.log) {
      const age = cue.time - deed.time;
      if (deed.kind !== 'land' || age < 0 || age > 2.5 || deed.strength < 3) continue;
      const off = Math.hypot(x - deed.at.x, z - deed.at.z) - age * RIPPLE * 1.4;
      most = Math.max(most, Math.exp(-((off / 0.8) ** 2)) * Math.exp(-age * 0.7));
    }
    return most;
  }
}
