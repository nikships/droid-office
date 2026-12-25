import * as THREE from 'three';
import type { Screen } from '../../concert/office/screens';
import { release } from '../act';
import { GREETED } from '../office/screens';
import { ramp } from '../score';
import { mix } from '../stage/kit';

/** How often a screen says it, and the seconds between two of them. */
const TIMES = 5;
const AGAIN = 0.24;
/** Seconds they take to the rim of the funnel, by the metre, and from there down into the pill. */
const PACE = 0.11;
const WHIRLS = 1.15;
const SHORTEST = 0.35;
/** The rim. It is all in front of the screens behind the pill. */
const RIM = { wide: 1.2, deep: 0.6, up: 0.62, turns: 1.4 } as const;

const scattered = (n: number) => (n * 0.61803) % 1;

const at = new THREE.Vector3();
const rim = new THREE.Vector3();
const flat = new THREE.Vector3(1, 0.25, 1);
const facing = new THREE.Quaternion();
const from = new THREE.Quaternion();
const m = new THREE.Matrix4();
const size = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

/**
 * What the screens say comes off them, over everybody's heads, and goes down into the pill in a whirl. How many are
 * under way, and where, follows from when each screen said it.
 */
export class Hails {
  readonly mesh: THREE.InstancedMesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly state: THREE.InstancedBufferAttribute;

  constructor(
    private readonly screens: readonly Screen[],
    private readonly says: (i: number) => number,
    private readonly pill: THREE.Vector3,
    rows: THREE.Texture,
  ) {
    const plane = new THREE.PlaneGeometry(1, 1);
    const many = screens.length * TIMES;
    this.state = new THREE.InstancedBufferAttribute(new Float32Array(many * 2), 2).setUsage(THREE.DynamicDrawUsage);
    plane.setAttribute('state', this.state);
    this.mesh = new THREE.InstancedMesh(
      plane,
      new THREE.ShaderMaterial({
        uniforms: { rows: { value: rows } },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        vertexShader: /* glsl */ `
          attribute vec2 state;
          varying vec2 vUv;
          varying float vWhich, vPower;
          void main() {
            vUv = uv;
            vWhich = state.x;
            vec4 view = viewMatrix * instanceMatrix * vec4(position, 1.0);
            vec3 front = normalize((viewMatrix * instanceMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz);
            // None of them flies in anybody's face, and nobody reads one from behind.
            vPower = state.y * smoothstep(0.4, 0.85, length(view.xyz)) * smoothstep(0.1, 0.45, dot(front, -normalize(view.xyz)));
            gl_Position = projectionMatrix * view;
          }`,
        fragmentShader: /* glsl */ `
          ${GREETED}
          varying vec2 vUv;
          varying float vWhich, vPower;
          void main() {
            vec2 dx = dFdx(vUv), dy = dFdy(vUv);
            float ink = greeted(floor(vWhich + 0.5), vUv, dx, dy);
            float haze = greeted(floor(vWhich + 0.5), vUv, dx + vec2(0.03, 0.0), dy + vec2(0.0, 0.12));
            gl_FragColor = vec4((vec3(1.3, 1.06, 0.74) * ink + vec3(1.0, 0.45, 0.14) * haze * 0.3) * vPower, ink * vPower);
          }`,
      }),
      many,
    );
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.renderOrder = 7;
  }

  /** `said` is when each screen has said it for the first time, and by `end` everything is in the pill. Returns how much of all they have to say has gone in, and how lately. */
  show(time: number, said: readonly number[], eye: THREE.Vector3, end: number): { full: number; fresh: number } {
    let n = 0;
    let full = 0;
    let fresh = 0;
    for (const [i, screen] of this.screens.entries()) {
      const comes = 0.35 + screen.at.distanceTo(this.pill) * PACE;
      const side = Math.atan2(screen.at.z - this.pill.z, screen.at.x - this.pill.x);
      for (let k = 0; k < TIMES; k++) {
        const starts = said[i] + k * AGAIN;
        if (starts > end - SHORTEST) break;
        const long = Math.min(comes + WHIRLS, end - starts);
        const x = (time - starts) / long;
        if (x <= 0) break;
        if (x >= 1) {
          full++;
          fresh += Math.exp(-5 * (x - 1) * long);
          continue;
        }
        // Faster and faster, the nearer it gets.
        const down = ramp(x, 0.1, 1) ** 1.5;
        const wide = (1 - down) ** 0.75;
        const turn = side + RIM.turns * Math.PI * 2 * down + (scattered(i + k * 5) - 0.5) * 3.4;
        rim.set(this.pill.x + Math.cos(turn) * RIM.wide * wide, this.pill.y + 0.02 + (RIM.up + 0.26 * scattered(i * 3 + k * 7)) * wide, this.pill.z + Math.sin(turn) * RIM.deep * wide);
        const joins = ramp(x, 0, (0.75 * comes) / (comes + WHIRLS));
        at.copy(screen.at)
          .addScaledVector(screen.facing, 0.06 + 0.5 * x)
          .lerp(rim, joins);
        at.y += 0.5 * Math.sin(Math.PI * joins);
        m.lookAt(eye, at, UP);
        facing.setFromRotationMatrix(m);
        from.setFromRotationMatrix(m.extractRotation(screen.matrix)).slerp(facing, ramp(joins, 0, 0.6));
        size.copy(flat).multiplyScalar(mix(screen.width * (screen.desk < 0 ? 0.6 : 0.85), 0.07 + 0.85 * wide, joins));
        this.mesh.setMatrixAt(n, m.compose(at, from, size));
        this.state.setXY(n++, this.says(i), ramp(x, 0, 0.1));
      }
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = this.state.needsUpdate = true;
    return { full: full / (this.screens.length * TIMES), fresh };
  }

  dispose() {
    release(this.mesh);
  }
}
