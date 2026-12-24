import * as THREE from 'three';
import { FLOOR, LOFT, WALL_HEIGHT } from '../../../../shared/layout';
import { toonUnique } from '../../toon';
import { ramp } from '../score';
import { HEAVEN, type SkyDome } from './clouds';

const WIDTH = FLOOR.maxX - FLOOR.minX;
const DEPTH = FLOOR.maxZ - FLOOR.minZ;
/** Steel joists cross at these depths, and beams stand every six metres from -15. */
const JOISTS = [-13, -8.67, -4.33, 0, 4.33, 8.67, 13];
const BAYS = [-18, -15, -9, -3, 3, 9, 15, 18];
const LEAVES = 4;
const RIBS = 4;

/** Corrugated like the deck it stands in for, a metre square. */
function leaf() {
  const profile: [number, number][] = [];
  for (let i = 0; i < RIBS; i++)
    for (const [z, y] of [
      [0, 0],
      [0.42, 0],
      [0.55, 0.055],
      [0.87, 0.055],
    ] as const)
      profile.push([(i + z) / RIBS, y]);
  profile.push([1, 0]);
  const position: number[] = [];
  for (let i = 0; i < profile.length - 1; i++) {
    const [z0, y0] = profile[i];
    const [z1, y1] = profile[i + 1];
    position.push(-0.5, y0, z0, 0.5, y0, z0, 0.5, y1, z1, -0.5, y0, z0, 0.5, y1, z1, -0.5, y1, z1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geo.computeVertexNormals();
  return geo;
}

/** The deck between the beams becomes louvres, and behind them there is no building: only sky. */
export class Roof {
  readonly group = new THREE.Group();
  private readonly sky: THREE.Mesh;
  private readonly leaves: THREE.InstancedMesh;
  private readonly at: { x: number; z: number; w: number; d: number }[] = [];

  constructor(dome: SkyDome) {
    this.sky = new THREE.Mesh(
      new THREE.PlaneGeometry(WIDTH, DEPTH).rotateX(Math.PI / 2),
      new THREE.ShaderMaterial({
        uniforms: dome,
        vertexShader: 'varying vec3 vAt; void main() { vec4 at = modelMatrix * vec4(position, 1.0); vAt = at.xyz; gl_Position = projectionMatrix * viewMatrix * at; }',
        fragmentShader: `varying vec3 vAt;\nuniform float hole;\n${HEAVEN}\nvoid main() { gl_FragColor = vec4(heaven(cameraPosition, normalize(vAt - cameraPosition)), 1.0 - hole); }`,
      }),
    );
    this.sky.position.set((FLOOR.minX + FLOOR.maxX) / 2, WALL_HEIGHT - 0.004, (FLOOR.minZ + FLOOR.maxZ) / 2);
    for (let b = 0; b < BAYS.length - 1; b++)
      for (let j = 0; j < JOISTS.length - 1; j++) {
        const d = (JOISTS[j + 1] - JOISTS[j]) / LEAVES;
        for (let k = 0; k < LEAVES; k++) this.at.push({ x: (BAYS[b] + BAYS[b + 1]) / 2, z: JOISTS[j] + k * d, w: BAYS[b + 1] - BAYS[b], d });
      }
    const steel = toonUnique('#74838c', 'satin');
    steel.side = THREE.DoubleSide;
    this.leaves = new THREE.InstancedMesh(leaf(), steel, this.at.length);
    this.leaves.frustumCulled = false;
    this.leaves.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.sky, this.leaves);
  }

  private readonly m = new THREE.Matrix4();
  private readonly turn = new THREE.Matrix4();
  /** `opened` answers when, in seconds since, the louvre at (x, z) began to open. */
  show(opened: (x: number, z: number) => number) {
    let n = 0;
    let open = false;
    for (const { x, z, w, d } of this.at) {
      const age = opened(x, z + d / 2);
      const swing = age <= 0 ? 0 : 1 - Math.exp(-7 * age) * Math.cos(age * 11);
      const away = ramp(age, 0.45, 0.95);
      open ||= age > 0;
      if (away >= 1) continue;
      this.m.makeScale(w, 1, d * (1 - away));
      this.turn.makeRotationX(swing * Math.PI * 0.5).setPosition(x, WALL_HEIGHT - 0.075, z);
      this.leaves.setMatrixAt(n++, this.m.premultiply(this.turn));
    }
    this.sky.visible = open;
    this.leaves.visible = n > 0 && open;
    this.leaves.count = n;
    this.leaves.instanceMatrix.needsUpdate = true;
  }
}

/** Sun through the open roof: the beams, the loft and the passing clouds all throw their shadows on the floor. */
export class Sunfall {
  readonly mesh: THREE.Mesh;
  private readonly uniforms: SkyDome & { power: { value: number }; warmth: { value: THREE.Color }; front: { value: THREE.Vector3 } };

  constructor(dome: SkyDome) {
    this.uniforms = { ...dome, power: { value: 0 }, warmth: { value: new THREE.Color(1, 0.95, 0.84) }, front: { value: new THREE.Vector3() } };
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(WIDTH, DEPTH).rotateX(-Math.PI / 2),
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        transparent: true,
        depthWrite: false,
        // Light multiplies what it falls on.
        blending: THREE.CustomBlending,
        blendSrc: THREE.DstColorFactor,
        blendDst: THREE.OneFactor,
        vertexShader: 'varying vec3 vAt; void main() { vec4 at = modelMatrix * vec4(position, 1.0); vAt = at.xyz; gl_Position = projectionMatrix * viewMatrix * at; }',
        fragmentShader: /* glsl */ `
          varying vec3 vAt;
          uniform sampler2D layer;
          uniform float time, power;
          uniform vec3 sunAt, warmth, front;
          float bar(float x, float at, float half_, float soft) { return smoothstep(half_ - soft, half_ + soft, abs(x - at)); }
          float inside(vec2 p, vec2 lo, vec2 hi, float soft) {
            vec2 a = smoothstep(lo - soft, lo + soft, p) * (1.0 - smoothstep(hi - soft, hi + soft, p));
            return a.x * a.y;
          }
          void main() {
            vec2 slant = sunAt.xz / sunAt.y;
            vec2 q = vAt.xz + slant * ${(WALL_HEIGHT - 0.2).toFixed(2)};
            float lit = inside(q, vec2(${FLOOR.minX.toFixed(1)}, ${FLOOR.minZ.toFixed(1)}), vec2(${FLOOR.maxX.toFixed(1)}, ${FLOOR.maxZ.toFixed(1)}), 0.07);
            float bay = mod(q.x + 3.0, 6.0) - 3.0;
            lit *= bar(bay, 0.0, 0.13 + abs(slant.x) * 0.2, 0.05);
            float purlin = mod(q.y + 2.165, 4.33) - 2.165;
            lit *= bar(purlin, 0.0, 0.06 + abs(slant.y) * 0.08, 0.04);
            vec2 loft = vAt.xz + slant * ${(LOFT.y + LOFT.height).toFixed(1)};
            vec2 deck = vAt.xz + slant * ${LOFT.y.toFixed(1)};
            vec2 lo = vec2(${LOFT.minX.toFixed(1)}, ${LOFT.minZ.toFixed(1)}), hi = vec2(${(FLOOR.maxX + 9).toFixed(1)}, ${(FLOOR.maxZ + 9).toFixed(1)});
            lit *= (1.0 - inside(loft, lo, hi, 0.06)) * (1.0 - inside(deck, lo, hi, 0.04));
            float cloud = texture2D(layer, q / 46.0 + vec2(time * 0.0065, time * 0.0022), 3.0).a;
            lit *= 1.0 - 0.72 * smoothstep(0.25, 0.8, cloud);
            lit *= smoothstep(0.0, 2.5, front.z - distance(q, front.xy));
            gl_FragColor = vec4(warmth * lit * power, 1.0);
          }`,
      }),
    );
    this.mesh.position.set((FLOOR.minX + FLOOR.maxX) / 2, 0.034, (FLOOR.minZ + FLOOR.maxZ) / 2);
    this.mesh.renderOrder = 1;
  }

  /** Lit only as far from a point as the roof has opened. */
  show(power: number, from: THREE.Vector3, reach: number) {
    this.mesh.visible = power > 0;
    this.uniforms.power.value = power;
    this.uniforms.front.value.set(from.x, from.z, reach);
  }
}
