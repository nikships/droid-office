import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { WALL_HEIGHT } from '../../../../shared/layout';
import { MONO, SANS } from '../../../fonts';
import { beveledBox, toonUnique } from '../../toon';
import type { Stand } from './places';

export const CARD = { width: 5, height: 3.1, depth: 0.2 } as const;

function face() {
  const canvas = document.createElement('canvas');
  const W = (canvas.width = 2048);
  const H = (canvas.height = 1270);
  const c = canvas.getContext('2d')!;
  const sky = c.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#2f78c4');
  sky.addColorStop(0.42, '#8fd0ea');
  sky.addColorStop(0.68, '#ffe1a0');
  sky.addColorStop(1, '#f6a94a');
  c.fillStyle = sky;
  c.fillRect(0, 0, W, H);
  // A sunburst behind the title, as every good ending has.
  c.save();
  c.translate(W / 2, H * 0.62);
  c.fillStyle = 'rgba(255, 255, 255, 0.17)';
  for (let i = 0; i < 18; i++) {
    c.rotate((Math.PI * 2) / 18);
    c.beginPath();
    c.moveTo(0, 0);
    c.lineTo(1700, -150);
    c.lineTo(1700, 150);
    c.fill();
  }
  c.restore();
  c.fillStyle = '#e2a94b';
  c.beginPath();
  c.moveTo(0, H);
  for (let x = 0; x <= W; x += 32) c.lineTo(x, H * 0.84 + Math.sin(x / 210) * 34 + Math.sin(x / 87) * 9);
  c.lineTo(W, H);
  c.fill();
  c.fillStyle = '#c4141c';
  c.beginPath();
  c.moveTo(0, H);
  for (let x = 0; x <= W; x += 32) c.lineTo(x, H * 0.92 + Math.sin(x / 260 + 2) * 26);
  c.lineTo(W, H);
  c.fill();
  c.textAlign = 'center';
  c.lineJoin = 'round';
  const punch = (text: string, y: number, size: number, fill: string, edge: string, width: number, spacing: number) => {
    c.font = `900 ${size}px ${SANS}`;
    c.letterSpacing = `${spacing}px`;
    c.strokeStyle = edge;
    c.lineWidth = width;
    c.strokeText(text, W / 2, y + width * 0.28);
    c.fillStyle = fill;
    c.fillText(text, W / 2, y);
    c.letterSpacing = '0px';
  };
  punch('NEW', 520, 400, '#fff8ea', '#12325f', 64, 26);
  punch('ENDING', 890, 420, '#ffd257', '#a3161a', 64, 6);
  c.fillStyle = '#12325f';
  c.beginPath();
  c.roundRect(W / 2 - 560, 86, 1120, 104, 52);
  c.fill();
  c.fillStyle = '#fff8ea';
  c.font = `700 56px ${MONO}`;
  c.letterSpacing = '6px';
  c.fillText('GOOD ENDING UNLOCKED', W / 2 + 3, 158);
  c.letterSpacing = '0px';
  c.fillStyle = '#fff8ea';
  c.font = `700 54px ${MONO}`;
  c.fillText('PRESS ANY PILL TO CONTINUE', W / 2, 1190);
  for (const side of [-1, 1])
    for (let s = 0; s < 3; s++) {
      c.save();
      c.translate(W / 2 + side * (760 - s * 8), 300 + s * 150);
      c.rotate(side * 0.2);
      c.fillStyle = '#ffd257';
      c.strokeStyle = '#a3161a';
      c.lineWidth = 16;
      c.beginPath();
      for (let k = 0; k < 10; k++) {
        const a = (k * Math.PI) / 5 - Math.PI / 2;
        c.lineTo(Math.cos(a) * (k % 2 ? 28 : 62), Math.sin(a) * (k % 2 ? 28 : 62));
      }
      c.closePath();
      c.stroke();
      c.fill();
      c.restore();
    }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

const LACQUER_VERTEX = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vN, vWorld;
  void main() {
    vUv = uv;
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    vN = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * world;
  }`;

const hash = (i: number, k: number) => {
  const v = Math.sin(i * 91.7 + k * 47.3) * 24634.6345;
  return v - Math.floor(v);
};
const CHUNKS = 90;
const TEARS = 30;

/** The NEW ENDING card, the hole it makes in the ceiling and what comes down with it. */
export class EndingCard {
  readonly group = new THREE.Group();
  readonly card = new THREE.Group();
  private readonly gloss = { map: { value: face() }, sweep: { value: -1 }, light: { value: new THREE.Color(1, 1, 1) } };
  private readonly hole: THREE.Mesh;
  private readonly strips: THREE.Mesh;
  private readonly rubble: THREE.InstancedMesh;
  private readonly dust: THREE.Mesh;
  private readonly struts: THREE.Mesh;
  private readonly puff = { age: { value: -1 }, light: { value: new THREE.Color(1, 0.8, 0.6) } };

  /** `beyond` is the picture of what is over the roof. */
  constructor(beyond: THREE.CubeTexture) {
    const front = new THREE.Mesh(
      new THREE.PlaneGeometry(CARD.width - 0.22, CARD.height - 0.22),
      new THREE.ShaderMaterial({
        uniforms: this.gloss,
        vertexShader: LACQUER_VERTEX,
        fragmentShader: /* glsl */ `
          uniform sampler2D map;
          uniform float sweep;
          uniform vec3 light;
          varying vec2 vUv;
          varying vec3 vN, vWorld;
          void main() {
            vec3 v = normalize(cameraPosition - vWorld);
            float fresnel = pow(1.0 - max(dot(normalize(vN), v), 0.0), 4.0);
            float band = vUv.x + vUv.y * 0.35 - sweep;
            float shine = exp(-band * band * 70.0) + 0.45 * exp(-(band + 0.17) * (band + 0.17) * 900.0);
            // Reflections of the ceiling lamps, fixed in the lacquer.
            float lamp = smoothstep(0.02, 0.0, abs(vUv.y - 0.93 + (vUv.x - 0.5) * 0.05)) * 0.12;
            vec3 c = texture2D(map, vUv).rgb * light + (shine * 0.38 + lamp + fresnel * 0.5) * vec3(1.0, 0.95, 0.85);
            gl_FragColor = vec4(c, 1.0);
          }`,
      }),
    );
    front.position.set(0, CARD.height / 2, CARD.depth / 2 + 0.012);
    const gold = new THREE.ShaderMaterial({
      uniforms: { light: this.gloss.light },
      vertexShader: LACQUER_VERTEX,
      fragmentShader: /* glsl */ `
        uniform vec3 light;
        varying vec3 vN, vWorld;
        void main() {
          vec3 n = normalize(vN), v = normalize(cameraPosition - vWorld);
          vec3 r = reflect(-v, n);
          float sky = smoothstep(-0.3, 0.9, r.y) + 0.6 * smoothstep(0.85, 1.0, sin(r.y * 9.0 + r.z * 4.0));
          vec3 c = mix(vec3(0.42, 0.18, 0.03), vec3(1.5, 0.98, 0.36), sky);
          gl_FragColor = vec4(c * light, 1.0);
        }`,
    });
    const frame = new THREE.Mesh(beveledBox(CARD.width, CARD.height, CARD.depth, 0.06), gold);
    frame.position.y = CARD.height / 2;
    // Two legs hang down its back, and catch it when it goes over.
    const long = 0.66;
    this.struts = new THREE.Mesh(mergeGeometries([-1.3, 1.3].map((x) => beveledBox(0.16, long, 0.07, 0.02).translate(x, -long / 2, 0))), gold);
    this.struts.position.set(0, CARD.height * 0.76, -CARD.depth / 2 - 0.05);
    this.card.add(frame, front, this.struts);
    this.card.rotation.y = Math.PI / 2;

    // Out of true all the way round, as sheet metal tears.
    const rim = Array.from({ length: TEARS }, (_, i) => {
      const a = ((i + (hash(i, 7) - 0.5) * 0.7) / TEARS) * Math.PI * 2;
      const r = 0.94 + (hash(i, 2) - 0.5) * 0.2;
      return new THREE.Vector2(Math.cos(a) * r * 1.15, Math.sin(a) * r * 2.95);
    });
    const jag = new THREE.Shape(rim);
    // What was in the way hangs down all round it, each strip still joined at the edge.
    const strips: number[] = [];
    for (let i = 0; i < TEARS; i++) {
      const [p, q] = [rim[i], rim[(i + 1) % TEARS]];
      const [mx, mz] = [(p.x + q.x) / 2, (p.y + q.y) / 2];
      const long = 0.35 + hash(i, 8) * 0.85;
      const lean = 0.82 + hash(i, 9) * 0.3;
      const twist = (hash(i, 10) - 0.5) * 0.35;
      const knee = [mx * 0.95 + twist * 0.3, -long * 0.55, mz * 0.97 + twist * 0.3] as const;
      const tip = [mx * lean + twist, -long, mz * lean + twist] as const;
      strips.push(p.x, 0, p.y, q.x, 0, q.y, ...knee, p.x * 0.99, -long * 0.3, p.y * 0.99, ...knee, ...tip, q.x * 0.99, -long * 0.25, q.y * 0.99, ...tip, ...knee);
    }
    const torn = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(strips, 3));
    torn.computeVertexNormals();
    const steel = toonUnique('#707783', 'metal');
    steel.side = THREE.DoubleSide;
    this.strips = new THREE.Mesh(torn, steel);
    this.strips.position.y = WALL_HEIGHT - 0.72;
    this.hole = new THREE.Mesh(
      new THREE.ShapeGeometry(jag).rotateX(Math.PI / 2),
      new THREE.ShaderMaterial({
        side: THREE.DoubleSide,
        uniforms: { map: { value: beyond } },
        vertexShader:
          'varying vec3 p, vWorld; varying mat3 toWorld; void main() { p = position; toWorld = mat3(modelMatrix); vec4 at = modelMatrix * vec4(position, 1.0); vWorld = at.xyz; gl_Position = projectionMatrix * viewMatrix * at; }',
        fragmentShader: /* glsl */ `
          uniform samplerCube map;
          varying vec3 p, vWorld;
          varying mat3 toWorld;
          float torn(vec2 q, float grain) {
            float a = atan(q.y, q.x);
            return length(q) + 0.07 * sin(a * 13.0 + grain) + 0.05 * sin(a * 29.0 - grain * 2.0) + 0.03 * sin(a * 61.0);
          }
          void main() {
            vec3 way = normalize(vWorld - cameraPosition);
            vec2 q = p.xz / vec2(1.2, 3.1);
            vec2 turned = (inverse(mat3(toWorld)) * vec3(way.x, 0.0, way.z)).xz / max(way.y, 0.25);
            // The roof is thick: its top edge slides against its underside as whoever looks up walks past.
            vec2 above = (p.xz + turned * 0.34) / vec2(1.2, 3.1);
            float open = smoothstep(0.86, 0.83, max(torn(above, 1.0), torn(q, 4.0)));
            vec3 sky = textureCube(map, vec3(-way.z, way.y, way.x)).rgb * 0.95 + vec3(0.05, 0.04, 0.02);
            float layer = torn(q, 2.0);
            vec3 torn_ = mix(vec3(0.42, 0.34, 0.27), vec3(0.11, 0.09, 0.09), smoothstep(0.84, 1.0, layer)) * (0.75 + 0.25 * sin(layer * 60.0));
            gl_FragColor = vec4(mix(torn_, sky, open), 1.0);
          }`,
      }),
    );
    this.hole.position.y = WALL_HEIGHT - 0.75;

    this.rubble = new THREE.InstancedMesh(new THREE.TetrahedronGeometry(1, 0), new THREE.MeshToonMaterial({ color: '#c4c9d4' }), CHUNKS);
    this.rubble.frustumCulled = false;
    const cloud = new THREE.InstancedBufferGeometry();
    const quad = new THREE.PlaneGeometry(1, 1);
    cloud.index = quad.index;
    cloud.attributes = { ...quad.attributes };
    cloud.instanceCount = 64;
    const seeds = new Float32Array(64 * 4);
    for (let i = 0; i < 64; i++) seeds.set([hash(i, 1), hash(i, 2), hash(i, 3), hash(i, 4)], i * 4);
    cloud.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds, 4));
    this.dust = new THREE.Mesh(
      cloud,
      new THREE.ShaderMaterial({
        uniforms: this.puff,
        transparent: true,
        depthWrite: false,
        vertexShader: /* glsl */ `
          attribute vec4 seed;
          uniform float age;
          varying vec2 vUv;
          varying float vFade;
          void main() {
            vUv = uv;
            float t = max(age, 0.0);
            float a = seed.x * 6.283;
            float out1 = 1.0 - exp(-3.2 * t);
            bool above = seed.w > 0.7;
            vec3 p = above ? vec3(cos(a) * 1.2, ${(WALL_HEIGHT - 1).toFixed(1)} - t * (0.8 + seed.y), sin(a) * 2.8) : vec3(cos(a) * (0.7 + 3.0 * seed.y) * out1 - 0.4, 0.2 + seed.z * 0.7 * out1, sin(a) * (2.2 + 3.0 * seed.y) * out1);
            vFade = smoothstep(0.0, 0.05, age) * exp(-t * (2.6 + seed.z)) * 0.34;
            vec4 view = modelViewMatrix * vec4(p, 1.0);
            view.xy += position.xy * (0.7 + 2.3 * out1 * (0.5 + seed.z));
            gl_Position = projectionMatrix * view;
          }`,
        fragmentShader: /* glsl */ `
          uniform vec3 light;
          varying vec2 vUv;
          varying float vFade;
          void main() {
            float d = length(vUv - 0.5) * 2.0;
            gl_FragColor = vec4(light * (0.75 + 0.35 * vUv.y), smoothstep(1.0, 0.1, d) * vFade);
          }`,
      }),
    );
    this.dust.frustumCulled = false;
    this.dust.renderOrder = 4;
    this.group.add(this.card, this.hole, this.strips, this.rubble, this.dust);
  }

  private readonly pose = new THREE.Object3D();
  /** `since` seconds from the instant it touches the floor at `spot`; negative while it falls. `lift` is how far the floor has risen there, `roofed` whether there is still a ceiling to have a hole in, and `lean` how far it has been pushed over. */
  show(since: number, spot: Stand, light: THREE.Color, lift: number, roofed: boolean, lean = 0) {
    this.group.position.set(spot.x, 0, spot.z);
    // Built facing +x.
    this.group.rotation.y = spot.yaw - Math.PI / 2;
    const fall = 0.17;
    this.group.visible = since > -fall;
    if (!this.group.visible) return;
    const t = Math.max(0, since);
    const drop = Math.max(0, -since / fall);
    // Lands on a corner, rocks once and settles.
    const rock = Math.exp(-6.5 * t) * Math.cos(t * 19);
    this.hole.visible = this.strips.visible = roofed;
    this.card.position.y = drop * WALL_HEIGHT + lift;
    this.card.rotation.set(0, Math.PI / 2, rock * 0.055 + 0.012, 'YXZ');
    this.card.rotateX(-lean + (lean ? 0 : -0.05 + Math.exp(-5 * t) * Math.sin(t * 14) * 0.06));
    this.struts.rotation.x = Math.max(0, lean);
    const squash = Math.exp(-9 * t) * Math.sin(t * 34) * 0.05 * Number(since > 0);
    this.card.scale.set(1 + squash, 1 - squash, 1);
    this.gloss.sweep.value = -0.4 + ((since - 0.18) / 0.75) * 2.2;
    this.gloss.light.value.copy(light);
    this.puff.age.value = since;
    const early = since + fall * 0.4;
    for (let i = 0; i < CHUNKS; i++) {
      const a = Math.max(0, early);
      const x = (hash(i, 1) - 0.5) * 2;
      const z = (hash(i, 2) - 0.5) * 6;
      const down = WALL_HEIGHT - 0.9 - (1.5 + hash(i, 3) * 4) * a - 4.9 * a * a;
      const ground = 0.05;
      const rest = down < ground;
      const size = early > 0 ? 0.05 + hash(i, 6) ** 3 * 0.2 : 0;
      this.pose.position.set(x * (1 + a * 1.6) + (x < 0 ? -0.5 : 0.5), Math.max(ground, down), z * (0.7 + 0.3 * Math.min(1, a)));
      const spin = rest ? 0 : a * (4 + hash(i, 4) * 9);
      this.pose.rotation.set(hash(i, 5) * 6 + spin, hash(i, 7) * 6, spin * 0.7);
      this.pose.scale.set(size, size * 0.5, size * 0.8);
      this.pose.updateMatrix();
      this.rubble.setMatrixAt(i, this.pose.matrix);
    }
    this.rubble.instanceMatrix.needsUpdate = true;
  }
}
