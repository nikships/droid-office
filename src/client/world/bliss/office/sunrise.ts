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

/** The first sun of the day: where it lands on the floors and the owner's desk, and the dust it finds on the way. */
export class Sunrise {
  readonly group = new THREE.Group();
  readonly toward = new THREE.Vector3(0.7, 0.2, 0.62).normalize();
  private readonly uniforms = { sun: { value: this.toward }, power: { value: 0 }, warmth: { value: new THREE.Color(1, 0.62, 0.3) }, time: { value: 0 } };

  constructor() {
    const lands = mergeGeometries([
      flat(FLOOR.maxX - FLOOR.minX, FLOOR.maxZ - FLOOR.minZ, 0, 0.034, 0),
      flat(LOFT.maxX - LOFT.minX, LOFT.maxZ - LOFT.minZ, (LOFT.minX + LOFT.maxX) / 2, LOFT.y + 0.022, (LOFT.minZ + LOFT.maxZ) / 2),
      flat(2.56, 1.16, (LOFT.minX + LOFT.maxX) / 2 + 0.5, LOFT.y + 0.834, (LOFT.minZ + LOFT.maxZ) / 2 - 0.3),
    ]);
    const patches = new THREE.Mesh(
      lands,
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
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
    for (const w of OPEN) {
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
        uniforms: this.uniforms,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        vertexShader: /* glsl */ `
          attribute float along, across;
          uniform vec3 sun;
          varying float vAlong, vAcross, vNear;
          varying vec3 vAt;
          void main() {
            vAlong = along;
            vAcross = across;
            vAt = position - sun * along * 17.0;
            vec4 view = viewMatrix * vec4(vAt, 1.0);
            vNear = -view.z;
            gl_Position = projectionMatrix * view;
          }`,
        fragmentShader: /* glsl */ `
          uniform vec3 warmth;
          uniform float power, time;
          varying float vAlong, vAcross, vNear;
          varying vec3 vAt;
          void main() {
            float edge = smoothstep(0.0, 0.3, vAcross) * smoothstep(1.0, 0.7, vAcross);
            float motes = 0.75 + 0.25 * sin(vAt.x * 2.1 + time * 0.6) * sin(vAt.y * 4.0 + vAt.z * 2.6 - time * 0.4);
            gl_FragColor = vec4(warmth * edge * motes * pow(1.0 - vAlong, 2.0) * smoothstep(0.4, 2.4, vNear) * power * 0.055, 1.0);
          }`,
      }),
    );
    dust.frustumCulled = false;
    dust.renderOrder = 5;
    this.group.add(patches, dust);
  }

  /** `up` runs from the first ray to full morning. */
  show(time: number, up: number) {
    this.group.visible = up > 0;
    // It clears the horizon and swings a little, so the light visibly crosses the room.
    this.toward.set(0.78 - 0.16 * up, 0.05 + 0.24 * up, 0.56 + 0.1 * up).normalize();
    this.uniforms.power.value = THREE.MathUtils.smoothstep(up, 0, 0.35) * 0.95;
    this.uniforms.warmth.value.setRGB(1, 0.5 + 0.24 * up, 0.2 + 0.28 * up);
    this.uniforms.time.value = time;
  }
}

const JOINTS = 28;
export const TALL = 0.27;
/** One blade of grass, come up between two keys, with a drop of dew on it. */
export class Blade {
  readonly group = new THREE.Group();
  private readonly geo = new THREE.BufferGeometry();
  private readonly uniforms = { sun: { value: new THREE.Vector3(1, 0, 0) }, morning: { value: 0 }, glint: { value: 0 } };
  private readonly dew: THREE.Mesh;
  private readonly star: THREE.Mesh;

  constructor(at: THREE.Vector3) {
    const index: number[] = [];
    for (let i = 0; i < JOINTS; i++) for (const k of [0, 1]) index.push(i * 3 + k, i * 3 + k + 1, i * 3 + k + 3, i * 3 + k + 1, i * 3 + k + 4, i * 3 + k + 3);
    this.geo.setIndex(index);
    this.geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((JOINTS + 1) * 9), 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array((JOINTS + 1) * 9), 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('uv', new THREE.Float32BufferAttribute(Array.from({ length: JOINTS + 1 }, (_, i) => [0, i / JOINTS, 0.5, i / JOINTS, 1, i / JOINTS]).flat(), 2));
    const vertexShader = /* glsl */ `
      varying vec2 vUv;
      varying vec3 vN, vEye;
      void main() {
        vUv = uv;
        vN = normalize(mat3(modelMatrix) * normal);
        vec4 at = modelMatrix * vec4(position, 1.0);
        vEye = cameraPosition - at.xyz;
        gl_Position = projectionMatrix * viewMatrix * at;
      }`;
    const leaf = new THREE.Mesh(
      this.geo,
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        side: THREE.DoubleSide,
        vertexShader,
        fragmentShader: /* glsl */ `
          uniform vec3 sun;
          uniform float morning;
          varying vec2 vUv;
          varying vec3 vN, vEye;
          void main() {
            vec3 e = normalize(vEye), n = normalize(vN);
            if (dot(n, e) < 0.0) n = -n;
            float vein = 0.9 + 0.1 * cos(vUv.x * 62.0);
            float rib = exp(-pow((vUv.x - 0.5) * 16.0, 2.0));
            vec3 green = mix(vec3(0.05, 0.22, 0.015), vec3(0.3, 0.62, 0.05), vUv.y) * vein;
            float face = max(dot(n, sun), 0.0), through = max(dot(-n, sun), 0.0);
            vec3 c = green * (0.3 + 0.3 * n.y * n.y);
            c += green * vec3(1.6, 1.25, 0.7) * face * morning * 1.5;
            c += vec3(0.62, 0.95, 0.08) * vUv.y * (0.25 + through) * morning * 1.25;
            c += vec3(1.0, 0.85, 0.5) * pow(max(dot(reflect(-e, n), sun), 0.0), 26.0) * morning * 0.8;
            c = mix(c, c * 1.35 + 0.02, rib);
            gl_FragColor = vec4(c, 1.0);
          }`,
      }),
    );
    this.dew = new THREE.Mesh(
      new THREE.SphereGeometry(0.0075, 32, 20),
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader,
        fragmentShader: /* glsl */ `
          uniform vec3 sun;
          uniform float morning, glint;
          varying vec2 vUv;
          varying vec3 vN, vEye;
          void main() {
            vec3 e = normalize(vEye), n = normalize(vN);
            float face = max(dot(n, e), 0.0), rim = pow(1.0 - face, 3.0);
            // A drop holds the room upside down: the bright floor on top, the dark roof below.
            float down = smoothstep(-0.55, 0.6, n.y);
            vec3 c = mix(vec3(0.05, 0.075, 0.05), vec3(1.0, 0.72, 0.36) * (0.25 + 0.75 * morning), down);
            c = mix(c, vec3(0.3, 0.55, 0.05), 0.45 * smoothstep(0.75, 1.0, face));
            c += vec3(0.75, 0.85, 1.0) * rim * 0.8;
            c += vec3(1.0, 0.8, 0.45) * pow(max(dot(-n, sun), 0.0), 3.0) * (morning * 1.2 + glint * 3.0);
            c += vec3(6.0, 5.4, 4.4) * smoothstep(0.93, 0.97, dot(n, normalize(sun + e))) * (0.15 + morning);
            c += vec3(3.0, 2.4, 1.5) * glint * face;
            gl_FragColor = vec4(c, 1.0);
          }`,
      }),
    );
    this.star = new THREE.Mesh(
      new THREE.PlaneGeometry(0.3, 0.3),
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        // Turned to the lens, and drawn a little in front of the drop so that the drop does not cut it in half.
        vertexShader: /* glsl */ `
          varying vec2 vAt;
          void main() {
            vAt = uv * 2.0 - 1.0;
            vec4 at = viewMatrix * modelMatrix * vec4(0.0, 0.0, 0.0, 1.0);
            at.xyz -= normalize(at.xyz) * 0.012;
            at.xy += position.xy;
            gl_Position = projectionMatrix * at;
          }`,
        fragmentShader: /* glsl */ `
          uniform float glint;
          varying vec2 vAt;
          float ray(vec2 p, float a, float wide) {
            vec2 q = vec2(cos(a) * p.x + sin(a) * p.y, cos(a) * p.y - sin(a) * p.x);
            return exp(-abs(q.y) / (wide * (1.0 - 0.8 * min(abs(q.x), 1.0)))) * exp(-abs(q.x) * 4.5);
          }
          void main() {
            float r = length(vAt);
            float c = 0.9 * exp(-r * r * 260.0) + 0.16 * exp(-r * 9.0);
            c += ray(vAt, 0.22, 0.012) + 0.8 * ray(vAt, 1.79, 0.012) + 0.35 * ray(vAt, 0.95, 0.008) + 0.35 * ray(vAt, 2.6, 0.008);
            c *= glint * smoothstep(1.0, 0.6, r);
            gl_FragColor = vec4(mix(vec3(1.0, 0.62, 0.26), vec3(1.0, 0.95, 0.84), min(c, 1.0)) * c * 1.9, 1.0);
          }`,
      }),
    );
    leaf.frustumCulled = this.star.frustumCulled = false;
    this.group.position.copy(at);
    this.group.rotation.y = 0.8;
    this.group.add(leaf, this.dew, this.star);
  }

  private readonly p = new THREE.Vector3();
  private readonly n = new THREE.Vector3();
  /** `glint` is how brightly the drop of dew throws the sun at the lens. */
  show(grown: number, time: number, sun: THREE.Vector3, morning: number, glint: number) {
    this.group.visible = grown > 0;
    this.star.visible = glint > 0;
    this.uniforms.glint.value = glint;
    this.uniforms.sun.value.copy(sun);
    this.uniforms.morning.value = morning;
    const at = this.geo.getAttribute('position') as THREE.BufferAttribute;
    const normal = this.geo.getAttribute('normal') as THREE.BufferAttribute;
    let [x, y] = [0, -0.012];
    const step = (TALL * grown) / JOINTS;
    const sway = 0.05 * Math.sin(time * 1.4) + 0.025 * Math.sin(time * 2.3 + 1);
    for (let i = 0; i <= JOINTS; i++) {
      const s = i / JOINTS;
      // It unbends as it grows, and bows only at the tip.
      const lean = -0.1 + (0.35 + 0.85 * s) * s * (0.55 + 0.45 * grown) + (sway + 0.7 * (1 - grown)) * s * s;
      const half = 0.0115 * (0.45 + 0.55 * grown) * Math.sqrt(Math.max(0, 1 - s ** 2.6)) * (0.72 + 0.6 * s * (1 - s) * 2);
      const twist = 0.35 + s * 0.5;
      for (const k of [-1, 0, 1]) {
        const o = i * 3 + k + 1;
        const fold = Math.abs(k) * half * 0.42;
        at.setXYZ(o, x + k * half * Math.sin(twist) * 0.5 + fold * Math.cos(lean), y + fold * Math.sin(lean) * 0.4, k * half * Math.cos(twist) + fold * 0.3);
        this.n
          .set(-Math.cos(lean) * 0.5, Math.sin(lean) * 0.6, 1)
          .addScaledVector(this.p.set(1, 0, 0), k * 0.75)
          .normalize();
        normal.setXYZ(o, this.n.x, this.n.y, this.n.z);
      }
      if (i === Math.floor(JOINTS * 0.74)) this.dew.position.set(x, y, 0.004);
      x += Math.sin(lean) * step;
      y += Math.cos(lean) * step;
    }
    at.needsUpdate = normal.needsUpdate = true;
    this.star.position.copy(this.dew.position);
    this.dew.scale.set(1, 1.15, 1).multiplyScalar(Math.max(0.001, THREE.MathUtils.smoothstep(grown, 0.75, 1)));
  }
}
