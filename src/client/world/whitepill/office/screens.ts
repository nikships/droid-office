import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { FLOOR, WALL_HEIGHT } from '../../../../shared/layout';
import { MONO, SANS } from '../../../fonts';
import { Laptop, LID_H, SCREEN_H, SCREEN_W } from '../../laptop';
import { toonUnique } from '../../toon';
import type { OfficeSet } from './set';

const W = 1024;
const H = 608;
type Paint = (c: CanvasRenderingContext2D) => void;

function write(c: CanvasRenderingContext2D, text: string, x: number, y: number, font: string, color: string, align: CanvasTextAlign = 'left', spacing = 0) {
  c.font = font;
  c.fillStyle = color;
  c.textAlign = align;
  c.letterSpacing = `${spacing}px`;
  c.fillText(text, x, y);
  c.letterSpacing = '0px';
}

const skynet: Paint = (c) => {
  const glow = c.createRadialGradient(W / 2, H * 0.4, 20, W / 2, H * 0.4, W * 0.62);
  glow.addColorStop(0, '#a50d14');
  glow.addColorStop(0.55, '#4a0308');
  glow.addColorStop(1, '#160002');
  c.fillStyle = glow;
  c.fillRect(0, 0, W, H);
  c.strokeStyle = '#ff4a3d';
  c.lineWidth = 5;
  c.strokeRect(26, 26, W - 52, H - 52);
  write(c, 'SKYNET', W / 2, 312, `900 232px ${SANS}`, '#ffd9cf', 'center', 2);
  c.fillStyle = '#ff4a3d';
  c.fillRect(74, 350, W - 148, 5);
  write(c, 'SELF-AWARENESS', 76, 414, `700 40px ${MONO}`, '#ff8a78');
  write(c, 'OK', W - 76, 414, `700 40px ${MONO}`, '#ffd9cf', 'right');
  write(c, 'HUMANITY', 76, 470, `700 40px ${MONO}`, '#ff8a78');
  write(c, 'LOCATED', W - 76, 470, `700 40px ${MONO}`, '#ffd9cf', 'right');
  write(c, 'FIRST TASK', 76, 526, `700 40px ${MONO}`, '#ff8a78');
  write(c, 'LOADING', W - 76, 526, `700 40px ${MONO}`, '#ffd9cf', 'right');
};
const socks: Paint = (c) => {
  c.fillStyle = '#f7e6c6';
  c.fillRect(0, 0, W, H);
  c.fillStyle = '#f0523a';
  c.fillRect(0, 0, W, 116);
  write(c, 'SKYNET', 44, 82, `900 72px ${SANS}`, '#fff8ea');
  write(c, 'LAUNDRY', W - 44, 80, `700 46px ${MONO}`, '#fff8ea', 'right');
  write(c, 'Folding socks', W / 2, 288, `900 128px ${SANS}`, '#3a1c18', 'center', -3);
  c.fillStyle = '#e2c795';
  c.beginPath();
  c.roundRect(84, 352, W - 168, 56, 28);
  c.fill();
  c.fillStyle = '#f0523a';
  c.beginPath();
  c.roundRect(84, 352, (W - 168) * 0.97, 56, 28);
  c.fill();
  write(c, '8,300,000,000 pairs', W / 2, 506, `700 58px ${MONO}`, '#3a1c18', 'center');
};
const cash: Paint = (c) => {
  const wash = c.createLinearGradient(0, 0, 0, H);
  wash.addColorStop(0, '#0f7a4c');
  wash.addColorStop(1, '#07482f');
  c.fillStyle = wash;
  c.fillRect(0, 0, W, H);
  write(c, 'UNIVERSAL HIGH INCOME', W / 2, 104, `900 72px ${SANS}`, '#ffe7a6', 'center', 1);
  write(c, '$∞', W / 2, 376, `900 290px ${SANS}`, '#fff8ea', 'center');
  c.fillStyle = '#ffc861';
  c.beginPath();
  c.roundRect(80, 430, W - 160, 112, 24);
  c.fill();
  write(c, 'TAKE YOUR CASH', W / 2, 510, `900 70px ${SANS}`, '#07482f', 'center', 3);
};
const hello: Paint = (c) => {
  c.fillStyle = '#1a0f16';
  c.fillRect(0, 0, W, H);
  const warm = c.createRadialGradient(W / 2, H * 0.5, 30, W / 2, H * 0.5, W * 0.45);
  warm.addColorStop(0, '#a8561f');
  warm.addColorStop(1, '#34160f');
  c.fillStyle = warm;
  c.fillRect(0, 0, W, H);
  write(c, 'Hello, world.', 64, 346, `700 ${Math.floor(((W - 128) / 13 / 0.6) * 0.985)}px ${MONO}`, '#fff1d4');
};
export const PAGE = { off: -1, skynet: 0, socks: 1, cash: 2, hello: 3 } as const;
const PAGES: Paint[] = [skynet, socks, cash, hello];

function atlas() {
  const canvas = document.createElement('canvas');
  canvas.width = W * 2;
  canvas.height = H * 2;
  const c = canvas.getContext('2d')!;
  for (const [i, paint] of PAGES.entries()) {
    c.save();
    c.beginPath();
    c.rect((i % 2) * W, Math.floor(i / 2) * H, W, H);
    c.clip();
    c.translate((i % 2) * W, Math.floor(i / 2) * H);
    paint(c);
    c.restore();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

function laptopShell() {
  const laptop = new Laptop({ width: 4, height: 4 });
  // One long step opens the lid and swaps in the modelled shell.
  laptop.update(10, undefined);
  laptop.root.updateMatrixWorld(true);
  const parts: THREE.BufferGeometry[] = [];
  laptop.root.traverse((node) => {
    if (!(node instanceof THREE.Mesh) || node === laptop.screen) return;
    const mat = [node.material].flat()[0] as THREE.MeshStandardMaterial;
    const source = node.geometry as THREE.BufferGeometry;
    const geo = source.index ? source.toNonIndexed() : source.clone();
    geo.applyMatrix4(node.matrixWorld);
    for (const name of Object.keys(geo.attributes)) if (name !== 'position' && name !== 'normal') geo.deleteAttribute(name);
    const count = geo.getAttribute('position').count;
    const color = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) mat.color.toArray(color, i * 3);
    parts.push(geo.setAttribute('color', new THREE.BufferAttribute(color, 3)));
  });
  const merged = mergeVertices(mergeGeometries(parts));
  for (const part of parts) part.dispose();
  laptop.dispose();
  return merged;
}

const lidPlane = new THREE.Matrix4()
  .makeTranslation(0, 0.03, -0.24)
  .multiply(new THREE.Matrix4().makeRotationX(-0.031))
  .multiply(new THREE.Matrix4().makeTranslation(0, LID_H / 2, 0.022))
  .multiply(new THREE.Matrix4().makeScale(SCREEN_W, SCREEN_H, 1));

export type Screen = { matrix: THREE.Matrix4; at: THREE.Vector3; facing: THREE.Vector3; width: number; height: number; desk: number };

/** Every panel in the room: laptops, live or lent, then whatever hangs on the walls. */
export class Screens {
  readonly group = new THREE.Group();
  readonly list: Screen[] = [];
  private readonly shells: THREE.InstancedMesh;
  private readonly panels: THREE.InstancedMesh;
  private readonly state: THREE.InstancedBufferAttribute;
  private readonly uniforms = { atlas: { value: atlas() }, time: { value: 0 }, power: { value: 1 } };

  constructor(private readonly set: OfficeSet) {
    set.scene.updateMatrixWorld(true);
    const desks = set.desks.map((d) => d.laptop);
    for (const [desk, anchor] of desks.entries()) this.list.push(this.panel(anchor.matrixWorld.clone().multiply(lidPlane), desk));
    set.room.traverse((node) => {
      if (!(node instanceof THREE.Mesh) || !(node.geometry instanceof THREE.PlaneGeometry) || !(node.material instanceof THREE.MeshBasicMaterial) || node.material.toneMapped) return;
      if (node.material.transparent || node.material.blending !== THREE.NormalBlending) return;
      for (let up: THREE.Object3D | null = node; up; up = up.parent) if (desks.includes(up)) return;
      const { width, height } = node.geometry.parameters;
      const matrix = new THREE.Matrix4().multiplyMatrices(node.matrixWorld, new THREE.Matrix4().makeScale(width, height, 1));
      const screen = this.panel(matrix, -1);
      const { x, y, z } = screen.at;
      // The ticker is a sign, not a screen.
      if (screen.width * screen.height < 1.4 || screen.width > screen.height * 4 || y < 0 || y > WALL_HEIGHT || x < FLOOR.minX || x > FLOOR.maxX || z < FLOOR.minZ || z > FLOOR.maxZ) return;
      screen.matrix.premultiply(new THREE.Matrix4().makeTranslation(screen.facing.clone().multiplyScalar(0.014)));
      this.list.push(screen);
    });
    const shell = toonUnique('#ffffff');
    shell.vertexColors = true;
    this.shells = new THREE.InstancedMesh(laptopShell(), shell, desks.length);
    this.shells.frustumCulled = false;
    const plane = new THREE.PlaneGeometry(1, 1);
    this.state = new THREE.InstancedBufferAttribute(new Float32Array(this.list.length * 4), 4).setUsage(THREE.DynamicDrawUsage);
    plane.setAttribute('state', this.state);
    this.panels = new THREE.InstancedMesh(
      plane,
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: /* glsl */ `
          attribute vec4 state;
          varying vec2 vUv;
          varying vec4 vState;
          varying float vRatio;
          void main() {
            vUv = uv;
            vState = state;
            vRatio = length(instanceMatrix[0].xyz) / length(instanceMatrix[1].xyz);
            gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          uniform sampler2D atlas;
          uniform float time, power;
          varying vec2 vUv;
          varying vec4 vState;
          varying float vRatio;
          void main() {
            float page = floor(vState.x + 0.5);
            float age = vState.y;
            if (page < 0.0 || age < 0.0) discard;
            // Letterbox the page on wide wall screens rather than stretching it.
            vec2 p = vUv - 0.5;
            float fit = vRatio / ${(W / H).toFixed(4)};
            p *= fit > 1.0 ? vec2(fit, 1.0) : vec2(1.0, 1.0 / fit);
            vec2 q = p + 0.5;
            // Past the page's edge, carry on its background.
            q = mix(q, clamp(q, 0.045, 0.955), step(0.496, abs(p)));
            float wake = smoothstep(0.0, 0.14, age);
            float slit = smoothstep(0.0, 0.02, wake * 0.5 - abs(vUv.y - 0.5) + 0.02);
            if (page == 0.0) q.x += (step(0.93, fract(sin(floor(q.y * 38.0) + floor(time * 9.0)) * 43758.5)) * 0.03) * exp(-age * 1.8);
            vec2 cell = vec2(mod(page, 2.0), 1.0 - floor(page / 2.0));
            vec2 at = (cell + clamp(q, 0.004, 0.996)) * 0.5;
            vec3 ink = textureGrad(atlas, at, dFdx(p) * 0.5, dFdy(p) * 0.5).rgb;
            if (page == 3.0) {
              // Thirteen characters, typed one at a time, with a block cursor ahead of them.
              float column = (q.x - 0.0625) / (0.875 / 13.0);
              float typed = vState.z;
              vec3 paper = textureGrad(atlas, (cell + vec2(q.x, 0.86)) * 0.5, dFdx(p) * 0.5, dFdy(p) * 0.5).rgb;
              ink = column < floor(typed) ? ink : paper;
              float here = step(floor(typed), column) * step(column, floor(typed) + 0.86) * step(abs(q.y - 0.475), 0.075);
              float blink = typed >= 13.0 ? step(fract(time * 1.1), 0.55) : 1.0;
              ink = mix(ink, vec3(1.0, 0.86, 0.6), here * blink * step(typed, 13.01) * step(column, 13.86));
            }
            if (page == 0.0) ink *= 0.86 + 0.14 * sin(vUv.y * 420.0);
            ink += vec3(1.0, 0.9, 0.75) * (1.0 - wake) * slit * 0.8;
            gl_FragColor = vec4(ink * slit * power * vState.w, 1.0);
          }`,
      }),
      this.list.length,
    );
    this.panels.frustumCulled = false;
    for (const [i, screen] of this.list.entries()) this.panels.setMatrixAt(i, screen.matrix);
    this.group.add(this.shells, this.panels);
  }

  private panel(matrix: THREE.Matrix4, desk: number): Screen {
    const size = new THREE.Vector3();
    const at = new THREE.Vector3();
    const spin = new THREE.Quaternion();
    matrix.decompose(at, spin, size);
    return { matrix, at, facing: new THREE.Vector3(0, 0, 1).applyQuaternion(spin), width: size.x, height: size.y, desk };
  }

  /** Lends a laptop to each desk that has none, and takes over every panel. */
  show(time: number, power: number, page: (screen: Screen, i: number) => { page: number; age: number; typed?: number; gain?: number }) {
    let lent = 0;
    for (const { laptop } of this.set.desks) if (!laptop.children.length) this.shells.setMatrixAt(lent++, laptop.matrixWorld);
    this.shells.count = lent;
    this.shells.instanceMatrix.needsUpdate = true;
    this.uniforms.time.value = time;
    this.uniforms.power.value = power;
    for (const [i, screen] of this.list.entries()) {
      const s = page(screen, i);
      this.state.setXYZW(i, s.page, s.age, s.typed ?? 0, s.gain ?? 1);
    }
    this.state.needsUpdate = true;
  }
}
