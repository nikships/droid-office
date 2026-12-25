import * as THREE from 'three';
import type { Owner } from '../../../concert/owner';
import type { PaintBox } from '../../abundance/paint';
import { ease } from '../../monuments/motion';
import { ON } from '../times';
import { RITE, stance, type Stance } from './rite';

const { sin, cos, PI } = Math;

/** Up the line to the sun, over the towers and under the light. */
const HIGH = 70;
/** Against the size of whoever it belongs to: how much bigger it is, how far past the middle of the court its shoulders reach, and how far back it slides to be off it. */
const [GROWN, OVER, OFF] = [1.35, 0.72, 3.2];

/** The outline of somebody in a cape with both hands to the crown on their head, lying on its back with its head towards +z and its shoulders at about -0.5. */
function outline(): THREE.BufferGeometry {
  const cape = new THREE.Shape();
  cape.moveTo(-0.3, -0.36);
  cape.quadraticCurveTo(-0.52, -0.42, -0.56, -0.7);
  cape.quadraticCurveTo(-0.7, -1.2, -1.05, -1.8);
  for (const [i, x] of [-0.7, -0.35, 0, 0.35, 0.7, 1.05].entries()) cape.quadraticCurveTo(x - 0.17, -1.68 - 0.05 * (i % 2), x, -1.8);
  cape.quadraticCurveTo(0.7, -1.2, 0.56, -0.7);
  cape.quadraticCurveTo(0.52, -0.42, 0.3, -0.36);
  cape.closePath();

  const head = new THREE.Shape();
  head.moveTo(-0.24, -0.3);
  head.lineTo(-0.24, -0.06);
  head.absarc(0, -0.06, 0.24, PI, 0, true);
  head.lineTo(0.24, -0.3);
  head.absarc(0, -0.3, 0.24, 0, PI, true);

  const crown = new THREE.Shape();
  crown.moveTo(-0.29, 0.08);
  crown.lineTo(-0.36, 0.44);
  const points = 5;
  for (let i = 0; i < points; i++) {
    const [a, b] = [-0.36 + (0.72 * (i + 0.5)) / points, -0.36 + (0.72 * (i + 1)) / points];
    crown.lineTo(a, 0.24);
    crown.lineTo(b, 0.44 + (i === 1 || i === 2 ? 0.04 : 0));
  }
  crown.lineTo(0.29, 0.08);
  crown.closePath();

  const arms = [-1, 1].flatMap((side) => {
    const bar = (ax: number, ay: number, bx: number, by: number, wide: number) => {
      const long = Math.hypot(bx - ax, by - ay);
      const [nx, ny] = [(-(by - ay) / long) * wide, ((bx - ax) / long) * wide];
      return new THREE.Shape([new THREE.Vector2(side * (ax + nx), ay + ny), new THREE.Vector2(side * (bx + nx), by + ny), new THREE.Vector2(side * (bx - nx), by - ny), new THREE.Vector2(side * (ax - nx), ay - ny)]);
    };
    const hand = new THREE.Shape();
    hand.absarc(side * 0.36, 0.17, 0.085, 0, 2 * PI, false);
    const elbow = new THREE.Shape();
    elbow.absarc(side * 0.72, -0.2, 0.075, 0, 2 * PI, false);
    return [bar(0.42, -0.5, 0.72, -0.2, 0.08), bar(0.72, -0.2, 0.36, 0.17, 0.065), hand, elbow];
  });
  return new THREE.ShapeGeometry([cape, head, crown, ...arms], 14).rotateX(PI / 2);
}

/** How much of the sun it has: 0 before it comes, and again as the crown lands. */
export const covered = (time: number) => ease(time, ON.start - 0.05, RITE.comes + 0.5 - ON.start) * (1 - ease(time, RITE.on - 0.06, 0.45));

/**
 * What falls over the court before anybody comes up behind the wall. Nothing is there to be seen but what it keeps the sun off:
 * something flat and level throws a shadow of its own shape on level ground, wherever the sun is.
 */
export function buildShadow(box: PaintBox) {
  const nothing = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide });
  box.shared.add(nothing);
  const mesh = new THREE.Mesh(outline(), nothing);
  mesh.castShadow = true;
  mesh.frustumCulled = false;
  const at: Stance = { x: 0, z: 0, yaw: 0, scale: 1, gate: false, air: 0, landed: 0 };
  const toSun = new THREE.Vector3();
  return {
    mesh,
    show(owner: Owner, time: number, floor: number, sun: THREE.DirectionalLight) {
      const off = 1 - covered(time);
      mesh.visible = off < 1;
      if (!mesh.visible) return;
      stance(owner, time, at);
      toSun.subVectors(sun.position, sun.target.position).normalize();
      const over = (OVER - OFF * off + 0.03 * sin(time * 2.1)) * at.scale;
      mesh.scale.setScalar(GROWN * at.scale);
      mesh.rotation.y = at.yaw;
      mesh.position.set(sin(at.yaw) * over, floor, cos(at.yaw) * over).addScaledVector(toSun, HIGH);
    },
  };
}
