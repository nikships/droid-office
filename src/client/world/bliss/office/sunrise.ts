import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BALCONY_DOOR, FLOOR, LOFT, WINDOWS } from '../../../../shared/layout';

/** Windows the morning can come in by: everything facing south or east. */
const OPEN = [...WINDOWS, BALCONY_DOOR].filter((w) => w.wall === 'south' || w.wall === 'east');
const f = (n: number) => n.toFixed(3);

/** Asks of a point in the room whether it can see the sun through a window. */
const SEEN = /* glsl */ `
float pane(vec2 hit, vec4 r, float soft) {
  vec2 a = smoothstep(r.xy - soft, r.xy + soft, hit) * (1.0 - smoothstep(r.zw - soft, r.zw + soft, hit));
  float bar = smoothstep(0.02, 0.02 + soft, abs(hit.x - (r.x + r.z) * 0.5));
  return a.x * a.y * mix(0.35, 1.0, bar);
}
float sunlit(vec3 p, vec3 s) {
  float lit = 0.0, away;
  vec3 h;
  ${OPEN.map((w) => {
    const [axis, wall, u] = w.wall === 'south' ? ['z', FLOOR.maxZ, 'x'] : ['x', FLOOR.maxX, 'z'];
    return `away = (${f(wall)} - p.${axis}) / max(s.${axis}, 0.001); h = p + s * away; lit += pane(vec2(h.${u}, h.y), vec4(${f(w.u - w.width / 2)}, ${f(w.y0)}, ${f(w.u + w.width / 2)}, ${f(w.y1)}), 0.02 + away * 0.008);`;
  }).join('\n  ')}
  return min(lit, 1.0);
}`;

const flat = (w: number, d: number, x: number, y: number, z: number) => new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2).translate(x, y, z);

const UPSTAIRS = OPEN.filter((w) => w.y0 > LOFT.y);
/** Radians from east to south, and the slope, between which the sun travels upstairs: past the edge of the east window, over the owner's desk. */
const SWING = { from: -0.55, to: 0.3, low: 0.03, high: 0.3 } as const;

/**
 * The first sun of the day: where it lands on the floors and the owner's desk, and the dust it finds on the way. It
 * comes into the hall from further round than into the loft, or it would never reach the desk.
 */
export class Sunrise {
  readonly group = new THREE.Group();
  /** The way to it from the loft. */
  readonly toward = new THREE.Vector3(1, 0.1, 0).normalize();
  /** And from the hall. */
  readonly hall = new THREE.Vector3(0.7, 0.2, 0.62).normalize();
  private readonly uniforms = { power: { value: 0 }, warmth: { value: new THREE.Color(1, 0.62, 0.3) }, time: { value: 0 } };

  constructor() {
    this.build(
      this.hall,
      [flat(FLOOR.maxX - FLOOR.minX, FLOOR.maxZ - FLOOR.minZ, 0, 0.034, 0)],
      OPEN.filter((w) => !UPSTAIRS.includes(w)),
    );
    this.build(
      this.toward,
      [flat(LOFT.maxX - LOFT.minX, LOFT.maxZ - LOFT.minZ, (LOFT.minX + LOFT.maxX) / 2, LOFT.y + 0.022, (LOFT.minZ + LOFT.maxZ) / 2), flat(2.56, 1.16, (LOFT.minX + LOFT.maxX) / 2 + 0.5, LOFT.y + 0.834, (LOFT.minZ + LOFT.maxZ) / 2 - 0.3)],
      UPSTAIRS,
    );
  }

  private build(sun: THREE.Vector3, floors: THREE.BufferGeometry[], open: typeof OPEN) {
    const uniforms = { ...this.uniforms, sun: { value: sun } };
    const lands = mergeGeometries(floors);
    const patches = new THREE.Mesh(
      lands,
      new THREE.ShaderMaterial({
        uniforms,
        transparent: true,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendSrc: THREE.DstColorFactor,
        blendDst: THREE.OneFactor,
        vertexShader: 'varying vec3 vAt; void main() { vAt = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: `varying vec3 vAt;\nuniform vec3 sun, warmth;\nuniform float power;\n${SEEN}\nvoid main() { gl_FragColor = vec4(warmth * sunlit(vAt, sun) * power, 1.0); }`,
      }),
    );
    patches.renderOrder = 1;

    const position: number[] = [];
    const along: number[] = [];
    const across: number[] = [];
    const index: number[] = [];
    for (const w of open) {
      const point = (a: number, y: number) => (w.wall === 'south' ? [w.u + (a - 0.5) * w.width, y, FLOOR.maxZ] : [FLOOR.maxX, y, w.u + (a - 0.5) * w.width]);
      for (let s = 0; s <= 8; s++)
        for (const upright of [true, false]) {
          const k = s / 8;
          const base = position.length / 3;
          for (const [a, far] of [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
          ]) {
            position.push(...(upright ? point(k, w.y0 + a * (w.y1 - w.y0)) : point(a, w.y0 + k * (w.y1 - w.y0))));
            along.push(far);
            across.push(a);
          }
          index.push(base, base + 1, base + 2, base, base + 2, base + 3);
        }
    }
    const beams = new THREE.BufferGeometry();
    beams.setIndex(index);
    beams.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    beams.setAttribute('along', new THREE.Float32BufferAttribute(along, 1));
    beams.setAttribute('across', new THREE.Float32BufferAttribute(across, 1));
    const dust = new THREE.Mesh(
      beams,
      new THREE.ShaderMaterial({
        uniforms,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        vertexShader: /* glsl */ `
          attribute float along, across;
          uniform vec3 sun;
          varying float vAlong, vAcross, vNear, vClose;
          varying vec3 vAt;
          void main() {
            vAlong = along;
            // Whoever looks out of a south window has their nose to this, and would see it in slices.
            vClose = position.z > ${f(FLOOR.maxZ - 0.01)} ? 1.2 : 0.4;
            vAcross = across;
            vAt = position - sun * along * 17.0;
            vec4 view = viewMatrix * vec4(vAt, 1.0);
            vNear = -view.z;
            gl_Position = projectionMatrix * view;
          }`,
        fragmentShader: /* glsl */ `
          uniform vec3 warmth;
          uniform float power, time;
          varying float vAlong, vAcross, vNear, vClose;
          varying vec3 vAt;
          void main() {
            float edge = smoothstep(0.0, 0.3, vAcross) * smoothstep(1.0, 0.7, vAcross);
            float motes = 0.75 + 0.25 * sin(vAt.x * 2.1 + time * 0.6) * sin(vAt.y * 4.0 + vAt.z * 2.6 - time * 0.4);
            gl_FragColor = vec4(warmth * edge * motes * pow(1.0 - vAlong, 2.0) * smoothstep(vClose, vClose + 2.0, vNear) * power * 0.055, 1.0);
          }`,
      }),
    );
    dust.frustumCulled = false;
    dust.renderOrder = 5;
    this.group.add(patches, dust);
  }

  /** `up` runs from the first ray to full morning, and `power` takes it away again. */
  show(time: number, up: number, power = 1) {
    this.group.visible = up > 0 && power > 0;
    // It clears the horizon and swings a little, so the light visibly crosses the room.
    this.hall.set(0.78 - 0.16 * up, 0.05 + 0.24 * up, 0.56 + 0.1 * up).normalize();
    const round = THREE.MathUtils.lerp(SWING.from, SWING.to, up);
    this.toward.set(Math.cos(round), THREE.MathUtils.lerp(SWING.low, SWING.high, up), Math.sin(round)).normalize();
    this.uniforms.power.value = THREE.MathUtils.smoothstep(up, 0, 0.35) * 0.95 * power;
    this.uniforms.warmth.value.setRGB(1, 0.5 + 0.24 * up, 0.2 + 0.28 * up);
    this.uniforms.time.value = time;
  }

  /** How much of the sun a point in the loft can see through the east window. */
  finds(at: THREE.Vector3) {
    const w = UPSTAIRS.find(({ wall }) => wall === 'east')!;
    const away = (FLOOR.maxX - at.x) / Math.max(0.001, this.toward.x);
    const within = (v: number, middle: number, half: number) => THREE.MathUtils.smoothstep(half - Math.abs(v - middle), -0.12, 0.12);
    return within(at.z + this.toward.z * away, w.u, w.width / 2) * within(at.y + this.toward.y * away, (w.y0 + w.y1) / 2, (w.y1 - w.y0) / 2);
  }
}
