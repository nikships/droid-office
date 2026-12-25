import * as THREE from 'three';
import { toonUnique } from '../../toon';

/** In the gap over the space bar of the owner's laptop, where the headliner danced this morning. */
export const SPROUT = new THREE.Vector3(13.98, 3.89, 10.155);
/** It faces the chair a little from the side. */
const FACES = 0.8;

const JOINTS = 28;
export const TALL = 0.27;
const SIDES = JOINTS * 12;
const DEW = new THREE.SphereGeometry(0.0075, 32, 20);
/** The joint the drop of dew hangs at. */
const HANGS = Math.floor(JOINTS * 0.74);

function leafGeometry() {
  const geo = new THREE.BufferGeometry();
  const index: number[] = [];
  for (let i = 0; i < JOINTS; i++) for (const k of [0, 1]) index.push(i * 3 + k, i * 3 + k + 1, i * 3 + k + 3, i * 3 + k + 1, i * 3 + k + 4, i * 3 + k + 3);
  geo.setIndex(index);
  for (const name of ['position', 'normal']) geo.setAttribute(name, new THREE.BufferAttribute(new Float32Array((JOINTS + 1) * 9), 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(Array.from({ length: JOINTS + 1 }, (_, i) => [0, i / JOINTS, 0.5, i / JOINTS, 1, i / JOINTS]).flat(), 2));
  return geo;
}

const p = new THREE.Vector3();
const n = new THREE.Vector3();
/** Stand a leaf up. `sway` moves its tip, `bend` is how far somebody has pushed it over, and `drop` is told where the dew hangs. */
function shape(geo: THREE.BufferGeometry, grown: number, sway: number, bend: number, drop: THREE.Vector3) {
  const at = geo.getAttribute('position') as THREE.BufferAttribute;
  const normal = geo.getAttribute('normal') as THREE.BufferAttribute;
  let [x, y] = [0, -0.012];
  const step = (TALL * grown) / JOINTS;
  for (let i = 0; i <= JOINTS; i++) {
    const s = i / JOINTS;
    // It unbends as it grows, and bows only at the tip.
    const lean = -0.1 + (0.35 + 0.85 * s) * s * (0.55 + 0.45 * grown) + (sway + 0.7 * (1 - grown)) * s * s + bend * s * (0.4 + 0.6 * s);
    const half = 0.0115 * (0.45 + 0.55 * grown) * Math.sqrt(Math.max(0, 1 - s ** 2.6)) * (0.72 + 0.6 * s * (1 - s) * 2);
    const twist = 0.35 + s * 0.5;
    for (const k of [-1, 0, 1]) {
      const o = i * 3 + k + 1;
      const fold = Math.abs(k) * half * 0.42;
      at.setXYZ(o, x + k * half * Math.sin(twist) * 0.5 + fold * Math.cos(lean), y + fold * Math.sin(lean) * 0.4, k * half * Math.cos(twist) + fold * 0.3);
      n.set(-Math.cos(lean) * 0.5, Math.sin(lean) * 0.6, 1)
        .addScaledVector(p.set(1, 0, 0), k * 0.75)
        .normalize();
      normal.setXYZ(o, n.x, n.y, n.z);
    }
    if (i === HANGS) drop.set(x, y, 0.004);
    x += Math.sin(lean) * step;
    y += Math.cos(lean) * step;
  }
  at.needsUpdate = normal.needsUpdate = true;
}

/** The blade as the office itself draws it, in the light of the room it stands in. */
export class RealBlade {
  readonly group = new THREE.Group();
  readonly geo = leafGeometry();
  readonly drop = new THREE.Vector3();
  private readonly dew: THREE.Mesh;

  constructor() {
    const green = toonUnique('#5fae22', 'paint');
    green.emissive.set('#1c4a08');
    green.side = THREE.DoubleSide;
    const water = toonUnique('#dfeccb', 'paint');
    water.emissive.set('#4c5a3c');
    const leaf = new THREE.Mesh(this.geo, green);
    leaf.frustumCulled = false;
    this.dew = new THREE.Mesh(DEW, water);
    this.group.position.copy(SPROUT);
    this.group.rotation.y = FACES;
    this.group.add(leaf, this.dew);
    this.stand(1, 0, 0);
  }

  /** `share` of it is there, from the root up. */
  stand(share: number, sway: number, bend: number) {
    shape(this.geo, 1, sway, bend, this.drop);
    this.geo.setDrawRange(0, Math.round(JOINTS * share) * 12);
    this.dew.visible = share * JOINTS > HANGS;
    this.dew.position.copy(this.drop);
    this.dew.scale.set(1, 1.15, 1);
  }
}
/** One blade of grass, come up between two keys, with a drop of dew on it. The same one on every desk it is asked for. */
export class Blade {
  readonly group = new THREE.Group();
  private readonly geo = leafGeometry();
  private readonly uniforms = { sun: { value: new THREE.Vector3(1, 0, 0) }, morning: { value: 0 }, glint: { value: 0 } };
  private readonly dews: THREE.Mesh[];
  private readonly stars: THREE.Mesh[];

  constructor(places: readonly { at: THREE.Vector3; yaw: number }[]) {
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
    const dew = new THREE.Mesh(
      DEW,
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
    const star = new THREE.Mesh(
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
    leaf.frustumCulled = star.frustumCulled = false;
    this.dews = places.map(() => dew.clone());
    this.stars = places.map(() => star.clone());
    for (const [i, { at, yaw }] of places.entries()) {
      const stand = new THREE.Group();
      stand.position.copy(at);
      stand.rotation.y = yaw + FACES;
      this.group.add(stand.add(leaf.clone(), this.dews[i], this.stars[i]));
    }
  }

  private readonly drop = new THREE.Vector3();
  /**
   * `glint` is how brightly the drop of dew throws the sun at the lens, and `bend` how far somebody has pushed it over.
   * `gone` is the share of it, from the root up, that is no longer the show's to draw.
   */
  show(grown: number, sway: number, sun: THREE.Vector3, morning: number, glint: number, bend = 0, gone = 0) {
    this.group.visible = grown > 0 && gone < 1;
    this.uniforms.glint.value = glint;
    this.uniforms.sun.value.copy(sun);
    this.uniforms.morning.value = morning;
    shape(this.geo, grown, sway, bend, this.drop);
    const from = Math.round(JOINTS * gone) * 12;
    this.geo.setDrawRange(from, SIDES - from);
    const full = Math.max(0.001, THREE.MathUtils.smoothstep(grown, 0.75, 1));
    for (const [i, dew] of this.dews.entries()) {
      dew.visible = gone * JOINTS <= HANGS;
      dew.position.copy(this.drop);
      dew.scale.set(1, 1.15, 1).multiplyScalar(full);
      this.stars[i].position.copy(this.drop);
      this.stars[i].visible = glint > 0;
    }
  }
}
