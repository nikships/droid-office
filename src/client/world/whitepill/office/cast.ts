import * as THREE from 'three';
import { carrying, Droids, droidsReady } from '../../concert/office/droids';
import { flare } from '../../concert/office/light';
import type { Gaze } from '../../concert/office/shift';
import { basketMesh, loadProps, Socks } from './wardrobe';

const at = new THREE.Vector3();
const m = new THREE.Matrix4();

/** The droid with the laundry basket, and the red eye it is mistaken for. */
export class Launderer {
  readonly group = new THREE.Group();
  private readonly droid = new Droids(1, carrying, ['#f4efe4']);
  private readonly basket: THREE.Mesh;
  private readonly load: Socks;
  private readonly visor: THREE.Mesh;
  private readonly cheeks: THREE.Mesh;
  private readonly scan = { x: { value: 0 }, power: { value: 1 } };
  private readonly blush = { power: { value: 0 } };
  readonly lens = flare('#ff1a0c');
  readonly body = new THREE.Matrix4();
  private readonly head = new THREE.Matrix4();

  constructor(props: Awaited<ReturnType<typeof loadProps>>) {
    this.basket = basketMesh(props.Basket);
    this.load = new Socks(props.Sock, 11);
    for (let i = 0; i < 11; i++) {
      const a = i * 2.4;
      const r = 0.05 + (i % 4) * 0.05;
      this.load.place(i, Math.cos(a) * r * 1.3, 0.2 + (i % 3) * 0.035, Math.sin(a) * r * 0.8, a * 1.7, 0.5, i % 3 ? 1 : 0.4, 0.72, (i % 5) * 0.4 - 0.7);
    }
    const facing = 'varying vec2 p; void main() { p = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
    this.visor = new THREE.Mesh(
      new THREE.PlaneGeometry(0.34, 0.075),
      new THREE.ShaderMaterial({
        uniforms: this.scan,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexShader: facing,
        fragmentShader: /* glsl */ `
          uniform float x, power;
          varying vec2 p;
          void main() {
            float d = abs(p.x - x * 0.125);
            float bar = smoothstep(0.036, 0.012, abs(p.y)) * smoothstep(0.17, 0.14, abs(p.x));
            vec3 c = vec3(1.0, 0.05, 0.02) * (exp(-d * 24.0) * 5.0 + 0.16) + vec3(1.0, 0.7, 0.5) * exp(-d * d * 3400.0) * 5.0;
            gl_FragColor = vec4(c * bar * power, 1.0);
          }`,
      }),
    );
    this.cheeks = new THREE.Mesh(
      new THREE.PlaneGeometry(0.36, 0.09),
      new THREE.ShaderMaterial({
        uniforms: this.blush,
        transparent: true,
        depthWrite: false,
        vertexShader: facing,
        fragmentShader: /* glsl */ `
          uniform float power;
          varying vec2 p;
          void main() {
            float d = length((vec2(abs(p.x) - 0.128, p.y)) / vec2(0.04, 0.026));
            gl_FragColor = vec4(1.0, 0.24, 0.3, smoothstep(1.0, 0.35, d) * power * 0.85);
          }`,
      }),
    );
    for (const plate of [this.visor, this.cheeks]) {
      plate.matrixAutoUpdate = false;
      plate.frustumCulled = false;
      plate.renderOrder = 3;
    }
    this.basket.add(this.load.mesh);
    this.group.add(this.droid.group, this.basket, this.visor, this.cheeks, this.lens.mesh);
  }

  /** World position of the scanning point. */
  readonly eye = new THREE.Vector3();
  show(o: { x: number; z: number; y?: number; heading: number; scale?: number; gaze: Gaze; lid: number; eyes: THREE.Color; scan: number; red: number; blush: number; sway?: number }) {
    const s = o.scale ?? 1;
    this.body
      .makeRotationY(o.heading)
      .scale(at.set(s, s, s))
      .setPosition(o.x, o.y ?? 0, o.z);
    this.droid.place(0, this.body, o.gaze, o.lid, o.eyes);
    this.droid.headAt(this.body, o.gaze, this.head);
    this.scan.x.value = o.scan;
    this.scan.power.value = o.red;
    this.visor.visible = this.lens.mesh.visible = o.red > 0.001;
    this.visor.matrix.copy(this.head).multiply(m.makeTranslation(0, 0.128, 0.192));
    this.cheeks.visible = o.blush > 0.001;
    this.blush.power.value = o.blush;
    this.cheeks.matrix.copy(this.head).multiply(m.makeTranslation(0, 0.072, 0.186));
    this.eye.set(o.scan * 0.125, 0.128, 0.24).applyMatrix4(this.head);
    this.lens.mesh.position.copy(this.eye);
    this.basket.position.set(0, 0.5, 0.37).applyMatrix4(this.body);
    this.basket.rotation.set(0, o.heading, (o.sway ?? 0) * 0.5);
    this.basket.scale.setScalar(0.86 * s);
  }
}

export async function castReady() {
  await droidsReady();
  return loadProps();
}
