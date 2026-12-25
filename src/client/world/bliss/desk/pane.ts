import * as THREE from 'three';
import { footprint, type Owner, wrap } from '../../concert/owner';
import { ramp, timeOfBeat } from '../score';
import { MONITOR } from './place';

/** The window with the reply in it, at the size it has on the monitor: half its width and half its height. */
const HALF = { x: 2.55, y: 1.62 } as const;
/** Where it hangs on the screen. */
const HOME = new THREE.Vector3(MONITOR.x + 1.6, 5.1, MONITOR.z + 2.6);
/** It comes off the screen, is in front of them, and has gone over them on the bar line. */
/** When the way out begins to open, when the window leaves the screen, and so on until it has shut behind them. */
export const SENT = { opens: timeOfBeat(61), off: timeOfBeat(62), near: timeOfBeat(62.9), over: timeOfBeat(64), shut: timeOfBeat(64.9) } as const;
const FAR = 5.2;
const RIM = 0.16;
const BAR = 0.46;

const print = footprint();
export type Held = { at: THREE.Vector3; yaw: number; half: THREE.Vector2 };
/** Where it is at a moment. It keeps to whoever it was sent to, so wherever they run or fall they come out through it. */
export function paneAt(time: number, owner: Owner, out: Held): Held {
  const yaw = owner.trail.when(SENT.off, print)?.yaw ?? owner.yaw;
  const k = ramp(time, SENT.off, SENT.near);
  const away = time < SENT.over ? FAR * (1 - ramp(time, SENT.near - 0.2, SENT.over + 0.12) ** 1.5) : FAR * (1 - ramp(SENT.over, SENT.near - 0.2, SENT.over + 0.12) ** 1.5) - 5 * (time - SENT.over);
  out.yaw = wrap(yaw) * k;
  out.at.set(owner.at.x - Math.sin(yaw) * away, owner.at.y + HALF.y - 0.35, owner.at.z - Math.cos(yaw) * away);
  out.at.lerpVectors(HOME, out.at, k).y += 1.6 * 4 * k * (1 - k);
  out.half.set(HALF.x, HALF.y).multiplyScalar(1 - ramp(time, SENT.over + 0.12, SENT.shut));
  return out;
}

function outline(shape: THREE.Shape | THREE.Path, x0: number, y0: number, x1: number, y1: number, r: number) {
  shape
    .moveTo(x0 + r, y0)
    .lineTo(x1 - r, y0)
    .quadraticCurveTo(x1, y0, x1, y0 + r)
    .lineTo(x1, y1 - r)
    .quadraticCurveTo(x1, y1, x1 - r, y1)
    .lineTo(x0 + r, y1)
    .quadraticCurveTo(x0, y1, x0, y1 - r)
    .lineTo(x0, y0 + r)
    .quadraticCurveTo(x0, y0, x0 + r, y0);
  return shape;
}

/** The frame of it: a blue moulding with a bar along the top and a button to shut it, thick enough to see from the side. */
export function buildPane() {
  const group = new THREE.Group();
  const { x, y } = HALF;
  const shape = outline(new THREE.Shape(), -x - RIM, -y - RIM, x + RIM, y + BAR, 0.24) as THREE.Shape;
  shape.holes.push(outline(new THREE.Path(), -x, -y, x, y, 0.05));
  const blue = new THREE.MeshPhysicalMaterial({ color: '#1b4fd0', roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.08, emissive: '#0b2f9c', emissiveIntensity: 0.5 });
  const frame = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 0.16, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 4, curveSegments: 8 }).translate(0, 0, -0.08), blue);
  const white = new THREE.MeshPhysicalMaterial({ color: '#ffffff', roughness: 0.3, clearcoat: 1, emissive: '#ffffff', emissiveIntensity: 0.25 });
  const button = new THREE.Mesh(new THREE.ExtrudeGeometry(outline(new THREE.Shape(), -0.13, -0.12, 0.13, 0.12, 0.06) as THREE.Shape, { depth: 0.05, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 3 }), white);
  button.position.set(x - 0.16, y + 0.22, 0.12);
  group.add(frame, button);
  frame.castShadow = true;
  const held: Held = { at: new THREE.Vector3(), yaw: 0, half: new THREE.Vector2() };
  return {
    group,
    show(time: number, owner: Owner) {
      group.visible = time >= SENT.off;
      if (!group.visible) return;
      const { at, yaw, half } = paneAt(time, owner, held);
      group.position.copy(at);
      group.rotation.y = yaw;
      group.scale.setScalar(Math.max(0.001, half.x / HALF.x));
    },
  };
}
