import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Deed } from '../../concert/owner';
import { toonUnique } from '../../toon';
import { DESK_SIZE } from '../../../../shared/layout';
import { HELD, PILL } from './nesting';

/** Radians a flick sends it round, and how fast that dies down each second. */
const FLICK = 7.5;
const DRAG = 1.5;
/** How far a pill has been spun by the clicks so far. A flick against the way it goes slows it down first. */
export function spun(flicks: readonly Deed[], time: number): number {
  let turn = 0;
  for (const { time: at, strength } of flicks) if (time > at) turn += Math.sign(strength) * FLICK * (1 - Math.exp(-DRAG * (time - at)));
  return turn;
}

/** A brass stand like a desk globe's, with the pill lying in two hoops on a swivel. Its origin is the middle of the pill. A low one is only a foot, for the top of something. */
export class Holder {
  readonly group = new THREE.Group();
  private readonly swivel: THREE.Mesh;

  constructor(readonly tall = HELD.up - DESK_SIZE.height) {
    const brass = toonUnique('#c99a45', 'brass');
    const low = -PILL.radius - 0.052;
    const post = tall + low;
    const foot = [
      [0, 0.062],
      [0.003, 0.065],
      [0.006, 0.06],
      [0.008, 0.02],
      [Math.max(0.01, post), 0.013],
      [Math.max(0.01, post), 0],
    ];
    const column = [
      [0, 0.125],
      [0.006, 0.13],
      [0.016, 0.126],
      [0.022, 0.104],
      [0.03, 0.06],
      [0.05, 0.024],
      [0.075, 0.013],
      [0.12, 0.0105],
      [0.135, 0.021],
      [0.15, 0.0105],
      [post - 0.03, 0.009],
      [post - 0.02, 0.019],
      [post, 0.012],
      [post, 0],
    ];
    const line = (post < 0.18 ? foot : column).map(([y, r]) => new THREE.Vector2(r, y - tall));
    const base = new THREE.Mesh(new THREE.LatheGeometry(line, 48), brass);
    const reach = PILL.half * 0.72;
    const hoop = (x: number) =>
      new THREE.TorusGeometry(PILL.radius + 0.005, 0.0055, 10, 48, Math.PI * 1.12)
        .rotateZ(-Math.PI * 1.06)
        .rotateY(Math.PI / 2)
        .translate(x, 0, 0);
    const bar = new THREE.CapsuleGeometry(0.0075, reach * 2, 4, 12).rotateZ(Math.PI / 2).translate(0, -PILL.radius - 0.006, 0);
    const pin = new THREE.CylinderGeometry(0.008, 0.011, 0.05, 16).translate(0, -PILL.radius - 0.03, 0);
    const parts = [hoop(-reach), hoop(reach), bar, pin].map((part) => part.toNonIndexed());
    this.swivel = new THREE.Mesh(mergeGeometries(parts), brass);
    for (const part of parts) part.dispose();
    this.group.add(base, this.swivel);
  }

  show(turn: number) {
    this.swivel.rotation.y = turn;
  }
}

/** The white pill as a thing: what is on every stand until somebody grows out of it, and after they have gone on. Lies along x. */
export class Porcelain {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;

  constructor() {
    this.mesh = new THREE.Mesh(
      new THREE.CapsuleGeometry(PILL.radius, PILL.half * 2, 16, 56).rotateZ(Math.PI / 2),
      new THREE.ShaderMaterial({
        uniforms: { glow: { value: 1 } },
        vertexShader: /* glsl */ `
          varying vec3 vN, vV, vP;
          void main() {
            vP = position;
            vec4 world = modelMatrix * vec4(position, 1.0);
            vN = normalize(mat3(modelMatrix) * normal);
            vV = cameraPosition - world.xyz;
            gl_Position = projectionMatrix * viewMatrix * world;
          }`,
        fragmentShader: /* glsl */ `
          uniform float glow;
          varying vec3 vN, vV, vP;
          void main() {
            vec3 n = normalize(vN), v = normalize(vV);
            float facing = max(dot(n, v), 0.0), rim = pow(1.0 - facing, 3.0);
            vec3 c = vec3(1.0, 0.98, 0.94) * (0.30 + 0.34 * max(n.y + 0.55, 0.0) + 0.22 * facing);
            // Lit from within above the gilded line, solid below it.
            c += vec3(1.0, 0.93, 0.80) * smoothstep(0.0, 0.003, vP.y) * 0.22;
            c = mix(c, vec3(1.0, 0.72, 0.36) * (0.35 + 0.9 * facing * facing * facing), smoothstep(0.0022, 0.0014, abs(vP.y)));
            vec3 r = reflect(-v, n);
            c += smoothstep(0.60, 0.68, r.y) * (1.0 - smoothstep(0.86, 0.92, r.y)) * 0.35 + rim * vec3(0.6, 0.7, 0.8) * 0.4;
            gl_FragColor = vec4(c * glow, 1.0);
          }`,
      }),
    );
  }

  show(glow: number) {
    this.mesh.material.uniforms.glow.value = glow;
  }
}
