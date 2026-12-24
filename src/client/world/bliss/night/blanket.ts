import * as THREE from 'three';

const ALONG = 64;
const ACROSS = 42;
/** Of the cloth itself, from its foot to its hem and to either side of the middle. */
const LONG = 1.24;
const HALF = 0.68;
/** The sleeper's feet, from the middle of the bed, and where the hem is before and after. */
const FOOT = -0.8;
const HEM = [-0.12, 0.36] as const;
/** How high it is thrown on the way, so that air gets under it. */
const THROWN = 0.56;
const { smoothstep, lerp } = THREE.MathUtils;

/** How far up the bed the hem has come, and how high it is held, for a pull that is `k` done. */
export function hemOf(k: number): { x: number; y: number } {
  return { x: lerp(...HEM, smoothstep(k, 0.05, 0.8)), y: 0.36 + THROWN * Math.sin(Math.PI * smoothstep(k, 0, 1)) };
}

/** Whoever holds a corner, in the metres of the bed, and how firmly from 0 to 1. */
export type Held = { at: THREE.Vector3; firm: number };

/** A quilt over somebody asleep, with its foot tucked in. Two people can take the corners of its hem. */
export class Blanket {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhysicalMaterial>;
  private shown = '';

  constructor() {
    const geometry = new THREE.BufferGeometry();
    const index: number[] = [];
    for (let i = 0; i < ALONG; i++)
      for (let j = 0; j < ACROSS; j++) {
        const p = i * (ACROSS + 1) + j;
        index.push(p, p + 1, p + ACROSS + 1, p + 1, p + ACROSS + 2, p + ACROSS + 1);
      }
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array((ALONG + 1) * (ACROSS + 1) * 3), 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array((ALONG + 1) * (ACROSS + 1) * 3), 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setIndex(index);
    this.mesh = new THREE.Mesh(geometry, new THREE.MeshPhysicalMaterial({ color: '#2f5fb8', roughness: 0.66, sheen: 1, sheenColor: new THREE.Color('#9fc4ff'), sheenRoughness: 0.5, side: THREE.DoubleSide }));
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
  }

  show(k: number, near: Held, far: Held, breath: number) {
    const key = [k, breath, near.firm, far.firm, ...(near.firm ? near.at : []), ...(far.firm ? far.at : [])].map((n) => n.toFixed(4)).join();
    if (key === this.shown) return;
    this.shown = key;
    const { x: hem, y: high } = hemOf(k);
    const raised = high - 0.36;
    const position = this.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    // Whatever of it is not up the bed yet lies in folds.
    const slack = Math.max(0, 1 - (hem - FOOT) / LONG);
    for (let i = 0; i <= ALONG; i++) {
      const u = i / ALONG;
      const x = lerp(FOOT, hem, u);
      const chest = smoothstep(x, -0.75, -0.1);
      // Toes up at one end, arms down the sides at the other.
      const toes = Math.exp(-(((x + 0.62) / 0.16) ** 2));
      const wide = 0.2 + 0.18 * chest;
      const tall = (0.2 + 0.13 * chest + 0.15 * toes) * smoothstep(u, -0.06, 0.05) * (1 + 0.05 * breath * chest);
      const lift = raised * smoothstep(u, 0.25, 1) ** 1.4;
      const loose = Math.min(1, lift * 3);
      const fold = slack * 0.17 * smoothstep(u, 0.3, 0.8) * (0.5 + 0.5 * Math.cos(u * 40)) * (1 - loose);
      // Air under it runs down to the foot after the hem has gone up.
      const billow = 0.16 * Math.sin(Math.PI * Math.min(1, k * 1.1)) * Math.sin(Math.PI * u) * (1 + 0.35 * Math.sin(u * 9 - k * 14));
      for (let j = 0; j <= ACROSS; j++) {
        const v = (j / ACROSS) * 2 - 1;
        const s = Math.abs(v) * HALF;
        const over = Math.min(1, s / wide);
        const hangs = Math.max(0, s - wide);
        // Over the top, down the side, and what is left spreads out over the mat.
        const drop = Math.min(hangs, tall * 0.8);
        const spread = hangs - drop;
        let y = Math.max(0.035, tall * (1 - 0.22 * over * over) - drop + 0.03);
        let z = Math.min(s, wide) + 0.1 * Math.min(1, drop * 5) + spread;
        // Stitched through every hand's breadth, fat in between, and rolled over at the hem.
        const quilt = Math.sqrt(Math.abs(Math.sin((u * LONG * Math.PI) / 0.155) * Math.sin((v * HALF * Math.PI) / 0.2 + Math.PI / 2)));
        y += 0.026 * quilt + 0.02 * smoothstep(u, 0.955, 0.985) + fold;
        y += lift + billow * (1 - 0.5 * v * v);
        z = lerp(z, s * 1.02, loose);
        // A free corner hangs back from the hem.
        y -= lift * 0.35 * Math.abs(v) ** 3;
        const p = i * (ACROSS + 1) + j;
        const held = v > 0 ? near : far;
        const pull = held.firm * u ** 5 * smoothstep(Math.abs(v), 0.1, 0.95);
        const side = Math.sign(v) * z;
        position.setXYZ(p, lerp(x, held.at.x + (u - 1) * 0.3, pull), lerp(y, held.at.y + 0.02 * quilt, pull), lerp(side, held.at.z, pull));
      }
    }
    position.needsUpdate = true;
    this.smooth();
  }

  /** The normals of a grid, from each point's four neighbours. */
  private smooth() {
    const { position, normal } = this.mesh.geometry.attributes as Record<string, THREE.BufferAttribute>;
    const [at, out] = [position.array, normal.array];
    const row = ACROSS + 1;
    for (let i = 0; i <= ALONG; i++)
      for (let j = 0; j <= ACROSS; j++) {
        const p = (i * row + j) * 3;
        const a = (Math.min(i + 1, ALONG) * row + j) * 3;
        const b = (Math.max(i - 1, 0) * row + j) * 3;
        const c = (i * row + Math.min(j + 1, ACROSS)) * 3;
        const d = (i * row + Math.max(j - 1, 0)) * 3;
        const ux = at[a] - at[b];
        const uy = at[a + 1] - at[b + 1];
        const uz = at[a + 2] - at[b + 2];
        const vx = at[c] - at[d];
        const vy = at[c + 1] - at[d + 1];
        const vz = at[c + 2] - at[d + 2];
        const x = vy * uz - vz * uy;
        const y = vz * ux - vx * uz;
        const z = vx * uy - vy * ux;
        const size = Math.sqrt(x * x + y * y + z * z) || 1;
        out[p] = x / size;
        out[p + 1] = y / size;
        out[p + 2] = z / size;
      }
    normal.needsUpdate = true;
  }
}
