import * as THREE from 'three';
import { beveledBox, toonUnique } from '../../toon';
import { HANGING } from './beam';
import { Socks } from './wardrobe';

/** Metres up the lid of the washing machine is, for somebody to stand on. */
export const LID = 1.24;
export const WASHER = 0.58;
const TOP = 3.2;

/** Two points joined by a rod. */
function rod(from: THREE.Vector3, to: THREE.Vector3, thick: number) {
  const way = to.clone().sub(from);
  const geo = new THREE.CylinderGeometry(thick, thick, way.length(), 8);
  geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), way.normalize()));
  return geo.translate((from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2);
}

/**
 * A washing machine that swings round like a gun turret, with a clothes line turning over it. The socks on the line
 * march between the lamp and the room, so what lands on the walls is boots taller than a man.
 */
export class Rotary {
  readonly group = new THREE.Group();
  private readonly turret = new THREE.Group();
  private readonly line = new THREE.Group();
  private readonly arms: THREE.Group[] = [];
  private readonly socks: Socks;
  private readonly drum: THREE.ShaderMaterial;

  constructor(sock: THREE.BufferGeometry) {
    const enamel = toonUnique('#d9d2c4', 'paint');
    const steel = toonUnique('#8b8f96', 'metal');
    const dark = toonUnique('#2a2624', 'paint');
    const part = (geo: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0) => {
      const mesh = new THREE.Mesh(geo, material);
      mesh.position.set(x, y, z);
      return mesh;
    };
    this.drum = new THREE.ShaderMaterial({
      uniforms: { turn: { value: 0 }, glow: { value: new THREE.Color() } },
      vertexShader: 'varying vec2 p; void main() { p = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
        uniform float turn;
        uniform vec3 glow;
        varying vec2 p;
        void main() {
          float r = length(p), a = atan(p.y, p.x) + turn;
          float cloth = 0.5 + 0.5 * sin(a * 3.0 + r * 7.0 + sin(a * 2.0) * 1.3);
          float holes = smoothstep(0.32, 0.22, length(fract(vec2(a * 5.1, r * 7.0)) - 0.5));
          float shine = smoothstep(0.1, 0.0, abs(length(p - vec2(-0.12, 0.1)) - 0.72)) * step(0.0, p.y - p.x);
          vec3 c = glow * (0.16 + 0.75 * cloth * smoothstep(1.0, 0.3, r) + 0.12 * holes) + vec3(0.05) * shine;
          gl_FragColor = vec4(c, 1.0);
        }`,
    });
    const back = -0.36;
    this.turret.add(
      part(beveledBox(0.98, LID - 0.1, 0.86, 0.05), enamel, 0, (LID - 0.1) / 2 + 0.06, 0),
      part(beveledBox(1.04, 0.05, 0.92, 0.02), steel, 0, LID - 0.025, 0),
      part(new THREE.CylinderGeometry(0.44, 0.5, 0.08, 28), dark, 0, 0.04, 0),
      part(new THREE.TorusGeometry(0.29, 0.045, 12, 40), steel, 0, 0.56, 0.435),
      part(new THREE.CircleGeometry(0.28, 40), this.drum, 0, 0.56, 0.437),
      part(beveledBox(0.86, 0.16, 0.03, 0.01), dark, 0, 1.03, 0.43),
      ...[-0.32, -0.2, -0.08].map((x) => part(new THREE.CylinderGeometry(0.038, 0.042, 0.05, 20).rotateX(Math.PI / 2), steel, x, 1.03, 0.46)),
      // Up behind whoever is standing there, and over their head.
      part(rod(new THREE.Vector3(0, LID, back), new THREE.Vector3(0, TOP - 0.35, back), 0.032), steel),
      part(rod(new THREE.Vector3(0, TOP - 0.36, back), new THREE.Vector3(0, TOP, 0), 0.032), steel),
    );
    const { radius, cord } = HANGING;
    for (let i = 0; i < 6; i++) {
      const arm = new THREE.Group();
      arm.rotation.y = (i / 6) * Math.PI * 2;
      const swing = new THREE.Group();
      swing.position.y = TOP;
      swing.add(part(rod(new THREE.Vector3(0, 0, 0), new THREE.Vector3(radius + 0.06, cord - TOP, 0), 0.016), steel));
      arm.add(swing);
      this.arms.push(swing);
      this.line.add(arm);
    }
    const rope = new THREE.MeshBasicMaterial({ color: '#2b2521' });
    for (const [r, y] of [
      [radius, cord],
      [radius * 0.72, TOP + (cord - TOP) * 0.72],
      [radius * 0.44, TOP + (cord - TOP) * 0.44],
    ])
      this.line.add(part(new THREE.TorusGeometry(r, 0.006, 5, 72).rotateX(Math.PI / 2), rope, 0, y, 0));
    this.line.add(part(new THREE.CylinderGeometry(0.07, 0.09, 0.14, 20), dark, 0, TOP, 0));
    this.socks = new Socks(sock, HANGING.pairs);
    this.group.add(this.turret, this.line, this.socks.mesh);
  }

  /** `heading` is where it points and `pace` how many steps the socks have marched. `fallen` is seconds since they were shaken off the line. */
  show(o: { at: THREE.Vector3; heading: number; pace: number; phase: number; time: number; glow: THREE.Color; fallen: number }) {
    const { radius, cord, pairs, height } = HANGING;
    this.group.position.set(o.at.x, 0, o.at.z);
    this.turret.rotation.y = o.heading;
    const spin = HANGING.spin(o.pace) + o.phase;
    // Angles here run from x towards z, and a turn about y runs the other way.
    this.line.rotation.y = -spin;
    this.drum.uniforms.turn.value = o.time * 5;
    (this.drum.uniforms.glow.value as THREE.Color).copy(o.glow);
    for (let i = 0; i < pairs; i++) {
      const a = (i / pairs) * Math.PI * 2 + spin;
      const t = Math.max(0, o.fallen - ((i * 7) % pairs) * 0.006);
      const y = Math.max(0, cord - height - 4.9 * t * t);
      const out = radius + Math.min(t, 0.7) * 1.1 * Math.sin(i * 4.7);
      this.socks.place(i, Math.cos(a) * out, y, Math.sin(a) * out, -a, t > 0 ? 0.5 : o.pace, t > 0 ? 1 - 0.8 * Math.min(1, t * 2) : 1, 1, y > 0 ? t * 6 * Math.sin(i * 2.3) : 0);
    }
  }
}
