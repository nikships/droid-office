import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { SANS } from '../../../fonts';
import { toonUnique } from '../../toon';
import url from './props.glb?url';

type Props = Record<'Sock' | 'Basket' | 'Clock', THREE.BufferGeometry>;
let loading: Promise<Props> | null = null;
/** Modelled by tools/whitepill/office-props.py. */
export const loadProps = (): Promise<Props> =>
  (loading ??= new GLTFLoader().loadAsync(url).then(({ scene }) => {
    const found: Partial<Props> = {};
    scene.traverse((node) => {
      if (node instanceof THREE.Mesh) found[node.name as keyof Props] = node.geometry;
    });
    return found as Props;
  }));

const YARN = ['#e8452f', '#2f6fb8', '#f0a526', '#2c8f6b', '#8a4bb0', '#e86a92', '#1f9fb0'];

/** Paired socks. Each pair steps like the legs of someone who isn't there. */
export class Socks {
  readonly mesh: THREE.InstancedMesh;
  private readonly fold: THREE.InstancedBufferAttribute;

  constructor(
    sock: THREE.BufferGeometry,
    readonly pairs: number,
  ) {
    const geo = sock.clone();
    const yarn = new Float32Array(pairs * 6);
    this.fold = new THREE.InstancedBufferAttribute(new Float32Array(pairs * 2), 1).setUsage(THREE.DynamicDrawUsage);
    const tint = new THREE.Color();
    for (let i = 0; i < pairs * 2; i++) tint.set(YARN[(i >> 1) % YARN.length]).toArray(yarn, i * 3);
    geo.setAttribute('yarn', new THREE.InstancedBufferAttribute(yarn, 3));
    geo.setAttribute('fold', this.fold);
    const wool = toonUnique('#ffffff');
    wool.vertexColors = true;
    wool.onBeforeCompile = function (shader, renderer) {
      THREE.Material.prototype.onBeforeCompile.call(this, shader, renderer);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec3 yarn;\nattribute float fold;\nattribute vec4 color_1;')
        .replace('#include <color_vertex>', '#include <color_vertex>\nvColor.rgb *= mix(vec3(1.0), yarn, color_1.r);')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
{
  // Unfolded, the leg lies flat behind the foot. Folding stands it up at the heel.
  float bend = smoothstep(0.05, 0.16, position.y) * (1.0 - fold) * -1.5;
  vec2 heel = vec2(0.055, -0.03);
  vec2 leg = transformed.yz - heel;
  transformed.yz = heel + mat2(cos(bend), sin(bend), -sin(bend), cos(bend)) * leg;
}`,
        );
    };
    this.mesh = new THREE.InstancedMesh(geo, wool, pairs * 2);
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  }

  private readonly at = new THREE.Matrix4();
  private readonly step = new THREE.Matrix4();
  private readonly turn = new THREE.Euler();
  /** `stride` in half steps, `fold` 0 flat to 1 standing, `squash` from being landed on. */
  place(pair: number, x: number, y: number, z: number, heading: number, stride: number, fold: number, scale: number, tumble = 0, squash = 0) {
    for (const side of [0, 1]) {
      const phase = stride * Math.PI + side * Math.PI;
      const lift = Math.max(0, Math.sin(phase)) * 0.1;
      const reach = Math.cos(phase) * 0.08;
      const i = pair * 2 + side;
      this.at.makeRotationFromEuler(this.turn.set(0, heading, 0)).setPosition(x, y, z);
      this.step.makeRotationFromEuler(this.turn.set(Math.max(0, Math.sin(phase)) * 0.35 + tumble, 0, tumble * 0.6));
      this.step.scale(new THREE.Vector3(scale * (1 + squash * 0.5), scale * (1 - squash * 0.93), scale * (1 + squash * 0.5)));
      this.step.setPosition((side ? 0.072 : -0.072) * scale, lift * scale, reach * scale);
      this.mesh.setMatrixAt(i, this.at.multiply(this.step));
      this.fold.setX(i, fold);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.fold.needsUpdate = true;
  }
}

/** The basket, in the paint of the props file. */
export function basketMesh(geo: THREE.BufferGeometry) {
  const plastic = toonUnique('#6fc3e6', 'paint');
  plastic.vertexColors = true;
  plastic.side = THREE.DoubleSide;
  return new THREE.Mesh(geo, plastic);
}

type Hour = readonly [hour: string, minute: string];
/** A flip clock with one more leaf to fall on each side. Faces +z. */
export class FlipClock {
  readonly group = new THREE.Group();
  private readonly leaves: { leaf: THREE.Mesh; after: THREE.Mesh }[] = [];

  constructor(shell: THREE.BufferGeometry, before: Hour = ['2', '13'], then: Hour = ['2', '14']) {
    const enamel = toonUnique('#ffffff', 'paint');
    enamel.vertexColors = true;
    this.group.add(new THREE.Mesh(shell, enamel));
    const w = 0.19;
    const h = 0.16;
    const half = (text: string, top: boolean) => {
      const canvas = document.createElement('canvas');
      canvas.width = 608;
      canvas.height = 256;
      const c = canvas.getContext('2d')!;
      const wash = c.createLinearGradient(0, 0, 0, 256);
      wash.addColorStop(0, top ? '#2c2630' : '#1d181f');
      wash.addColorStop(1, top ? '#221c26' : '#262029');
      c.fillStyle = wash;
      c.fillRect(0, 0, 608, 256);
      c.fillStyle = '#fff3dc';
      c.font = `800 470px ${SANS}`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.letterSpacing = '-14px';
      c.fillText(text, 297, top ? 272 : 16);
      c.fillStyle = 'rgba(0, 0, 0, 0.55)';
      if (top) c.fillRect(0, 251, 608, 5);
      else c.fillRect(0, 0, 608, 4);
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 8;
      const geo = new THREE.PlaneGeometry(w, h / 2);
      geo.translate(0, top ? h / 4 : -h / 4, 0);
      const mat = toonUnique('#ffffff');
      mat.map = texture;
      mat.emissive.set('#ffffff');
      mat.emissiveMap = texture;
      mat.emissiveIntensity = 0.85;
      return new THREE.Mesh(geo, mat);
    };
    for (const i of [0, 1] as const) {
      const place = (mesh: THREE.Mesh, z: number) => {
        mesh.position.set(i ? 0.106 : -0.106, 0.129, z);
        this.group.add(mesh);
        return mesh;
      };
      place(half(then[i], true), 0.04);
      place(half(before[i], false), 0.04);
      if (before[i] !== then[i]) this.leaves.push({ leaf: place(half(before[i], true), 0.0415), after: place(half(then[i], false), 0.0415) });
    }
  }

  /** `turn` goes from 0, the time before, to 1, the time after. */
  show(turn: number) {
    for (const { leaf, after } of this.leaves) {
      leaf.rotation.x = Math.min(1, turn * 2) * (Math.PI / 2);
      after.rotation.x = -(1 - Math.max(0, turn * 2 - 1)) * (Math.PI / 2);
      leaf.visible = turn < 0.5;
      after.visible = turn >= 0.5;
    }
  }
}

/** The capsule the whole show is about. Lies on its side, 1 unit long. */
export function whitePill() {
  const geo = new THREE.CapsuleGeometry(0.21, 0.58, 12, 40).rotateZ(Math.PI / 2);
  const mat = new THREE.ShaderMaterial({
    uniforms: { glow: { value: 1 }, warm: { value: new THREE.Color('#fff1d8') } },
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
      uniform vec3 warm;
      varying vec3 vN, vV, vP;
      void main() {
        vec3 n = normalize(vN), v = normalize(vV);
        float rim = pow(1.0 - max(dot(n, v), 0.0), 2.5);
        vec3 half1 = normalize(v + normalize(vec3(0.5, 1.0, 0.3)));
        float shine = pow(max(dot(n, half1), 0.0), 90.0);
        float seam = smoothstep(0.004, 0.009, abs(vP.x - 0.01));
        vec3 c = mix(vec3(0.6, 0.57, 0.62), vec3(1.0, 0.985, 0.95), 0.5 + 0.5 * n.y);
        c = c * mix(0.72, 1.0, seam) + warm * rim * 0.55 + shine * 1.6;
        gl_FragColor = vec4(c * glow, 1.0);
      }`,
  });
  return new THREE.Mesh(geo, mat);
}
