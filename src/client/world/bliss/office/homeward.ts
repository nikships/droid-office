import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Droids, type Pose } from '../../concert/office/droids';
import { seeded } from '../../whitepill/stage/kit';

const COATS = ['#2b3f78', '#3f6b46', '#7a3350', '#c9a24a', '#4b4660', '#8a9ab0'];
const SCARVES = ['#e8ecf4', '#d8456b', '#7fe3f5', '#ffd23e', '#b4e33f'];
const strolling: Pose = (rig) => {
  rig.armL.rotation.set(-0.3, 0, -0.18);
  rig.armR.rotation.set(0.25, 0, 0.18);
  rig.forearmL.rotation.set(-0.5, 0, 0);
  rig.forearmR.rotation.set(-0.35, 0, 0);
};

/** A coat down to the ankles, which is what lets a droid waddle home without a walk cycle. */
function coat() {
  const points = [
    [0.36, 0.1],
    [0.375, 0.12],
    [0.33, 0.35],
    [0.275, 0.62],
    [0.285, 0.82],
    [0.27, 0.94],
    [0.17, 1.0],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  const body = new THREE.LatheGeometry(new THREE.SplineCurve(points).getPoints(26), 40);
  const at = body.getAttribute('position');
  for (let i = 0; i < at.count; i++) {
    const a = Math.atan2(at.getX(i), at.getZ(i));
    const fold = 1 + 0.045 * Math.sin(a * 9) * (1 - at.getY(i));
    at.setXYZ(i, at.getX(i) * fold, at.getY(i), at.getZ(i) * fold * 0.86);
  }
  body.computeVertexNormals();
  const parts = [body as THREE.BufferGeometry];
  for (const side of [-1, 1]) {
    parts.push(
      new THREE.CapsuleGeometry(0.085, 0.34, 6, 16)
        .rotateX(side * 0.3)
        .rotateZ(side * 0.2)
        .translate(side * 0.33, 0.72, side * -0.06),
    );
    parts.push(new THREE.BoxGeometry(0.1, 0.26, 0.025).rotateZ(side * -0.28).translate(side * 0.07, 0.86, 0.235));
  }
  for (let i = 0; i < 3; i++) parts.push(new THREE.SphereGeometry(0.02, 10, 8).translate(0.035, 0.68 - i * 0.14, 0.262 + i * 0.012));
  const plain = parts.map((p) => {
    const geo = p.index ? p.toNonIndexed() : p;
    geo.deleteAttribute('uv');
    return geo;
  });
  return mergeGeometries(plain);
}
function scarf() {
  const wrap = new THREE.TorusGeometry(0.17, 0.062, 12, 32)
    .rotateX(Math.PI / 2)
    .scale(1, 0.85, 1)
    .translate(0, 1.0, 0)
    .toNonIndexed();
  const tail = new THREE.CapsuleGeometry(0.05, 0.26, 4, 12).scale(1.1, 1, 0.45).rotateZ(0.12).translate(0.1, 0.84, 0.27).toNonIndexed();
  return mergeGeometries([wrap, tail]);
}

/** Everybody the headliner sent home, passing the long window with their coats on. */
export class Homeward {
  readonly group = new THREE.Group();
  private readonly droids: Droids;
  private readonly coats: THREE.InstancedMesh;
  private readonly scarves: THREE.InstancedMesh;
  private readonly people: { from: number; lane: number; pace: number; size: number }[];
  private readonly eyes = new THREE.Color(0.9, 1, 1.15);

  /** They walk along z in front of x = `x`, between `near` and `far`. */
  constructor(
    count: number,
    colors: readonly string[],
    private readonly x: number,
    private readonly span: readonly [far: number, near: number],
  ) {
    const next = seeded(17);
    this.people = Array.from({ length: count }, (_, i) => ({ from: (i + 0.7 * next()) / count, lane: next() * 1.5, pace: 0.95 + 0.25 * next(), size: 0.92 + 0.2 * next() }));
    this.droids = new Droids(count, strolling, colors);
    this.droids.count = count;
    const wool = () => new THREE.MeshStandardMaterial({ color: new THREE.Color(2.4, 2.4, 2.4), roughness: 0.9 });
    this.coats = new THREE.InstancedMesh(coat(), wool(), count);
    this.scarves = new THREE.InstancedMesh(scarf(), wool(), count);
    const tint = new THREE.Color();
    for (let i = 0; i < count; i++) {
      this.coats.setColorAt(i, tint.set(COATS[i % COATS.length]));
      this.scarves.setColorAt(i, tint.set(SCARVES[(i * 3) % SCARVES.length]));
    }
    this.coats.frustumCulled = this.scarves.frustumCulled = false;
    this.group.add(this.droids.group, this.coats, this.scarves);
  }

  private readonly m = new THREE.Matrix4();
  private readonly at = new THREE.Vector3();
  private readonly turn = new THREE.Euler();
  private readonly q = new THREE.Quaternion();
  private readonly s = new THREE.Vector3();
  /** `wave` turns their heads to look in at the window. */
  show(time: number, wave: number) {
    const [far, near] = this.span;
    const long = near - far;
    for (const [i, { from, lane, pace, size }] of this.people.entries()) {
      const z = far + ((((from * long + time * pace) % long) + long) % long);
      const step = z * 3.4 + i;
      this.q.setFromEuler(this.turn.set(0.05, 0.05 * Math.sin(step), 0.075 * Math.sin(step)));
      this.m.compose(this.at.set(this.x + lane, 0.03 * Math.abs(Math.cos(step)), z), this.q, this.s.setScalar(size));
      this.droids.place(i, this.m, { yaw: -1.05 * wave * (i % 3 ? 1 : 0.4), pitch: 0.04 }, 1, this.eyes);
      this.coats.setMatrixAt(i, this.m);
      this.scarves.setMatrixAt(i, this.m);
    }
    this.coats.instanceMatrix.needsUpdate = this.scarves.instanceMatrix.needsUpdate = true;
  }
}
