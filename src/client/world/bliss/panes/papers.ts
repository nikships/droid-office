import * as THREE from 'three';
import { seeded } from '../../whitepill/stage/kit';

/** Pages of his own size out of the headliner's hands, and pages of everybody else's off the table. */
const BIG = 16;
const SMALL = 170;
const PAGE = [0.21, 0.297] as const;
const SCALE = { big: 11, small: 1.9 } as const;

const { lerp, smoothstep } = THREE.MathUtils;

/** What the meeting was about. */
function agenda() {
  const [w, h] = [512, 724];
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#fdfdf8';
  c.fillRect(0, 0, w, h);
  c.fillStyle = '#1d2b52';
  c.font = '800 74px "Helvetica Neue", Arial, sans-serif';
  c.fillText('Agenda', 52, 116);
  c.fillStyle = '#2f6bff';
  c.fillRect(52, 142, 408, 9);
  c.fillStyle = '#26355f';
  c.font = '600 35px "Helvetica Neue", Arial, sans-serif';
  for (const [i, line] of ['1. The agenda', '2. Any other agenda', '3. The next meeting', '4. Windows'].entries()) c.fillText(line, 52, 222 + i * 62);
  c.fillStyle = '#b9c3da';
  for (let i = 0; i < 6; i++) c.fillRect(52, 478 + i * 32, [408, 370, 396, 330, 402, 210][i], 11);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

type Sheet = { from: THREE.Vector3; speed: THREE.Vector3; time: number; scale: number; dice: number };
/** `hands` is where and when he lets go of his, and `table` the same for theirs.*/
export function buildPapers(hands: readonly { at: THREE.Vector3; time: number }[], table: { at: THREE.Vector3; time: number }, heightAt: (x: number, z: number) => number, soft: boolean) {
  const random = seeded(404);
  const map = agenda();
  const shape = new THREE.PlaneGeometry(PAGE[0], PAGE[1], 2, 5);
  const place = shape.getAttribute('position');
  // Nothing that falls through the air is flat.
  for (let i = 0; i < place.count; i++) place.setZ(i, 0.9 * place.getY(i) ** 2 + 0.5 * place.getX(i) * place.getY(i));
  shape.computeVertexNormals();
  const material = new THREE.MeshStandardMaterial({ map, roughness: 0.85, side: THREE.DoubleSide, emissive: '#fff', emissiveMap: map, emissiveIntensity: 0.34 });
  const mesh = new THREE.InstancedMesh(shape, material, BIG + SMALL);
  mesh.frustumCulled = false;
  mesh.castShadow = true;

  const sheets: Sheet[] = Array.from({ length: BIG + SMALL }, (_, i) => {
    const dice = (i * 0.618034 + 0.17) % 1;
    const calm = soft ? 0.7 : 1;
    if (i < BIG) {
      const { at, time } = hands[i % hands.length];
      const side = (i % 4 < 2 ? -1 : 1) * (0.25 + dice);
      return {
        from: at.clone().add(new THREE.Vector3(side * 5, 0, 0)),
        speed: new THREE.Vector3(side * 15, 7 + 8 * random(), 12 + 30 * random()).multiplyScalar(calm),
        time: time + 0.05 * random(),
        scale: SCALE.big * lerp(0.8, 1.15, random()),
        dice,
      };
    }
    const round = random() * Math.PI * 2;
    const out = 4 + 18 * random();
    return {
      from: table.at.clone().add(new THREE.Vector3((random() - 0.5) * 8, 0, (random() - 0.5) * 1.2)),
      speed: new THREE.Vector3(Math.sin(round) * out, 15 + 21 * random(), Math.cos(round) * out + 20 * random()).multiplyScalar(calm),
      time: table.time + 0.08 * random(),
      scale: SCALE.small * lerp(0.85, 1.2, random()),
      dice,
    };
  });

  const m = new THREE.Matrix4();
  const at = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const size = new THREE.Vector3();
  const none = new THREE.Matrix4().makeScale(0, 0, 0);
  return {
    mesh,
    update(time: number) {
      mesh.visible = time > hands[0].time;
      if (!mesh.visible) return;
      sheets.forEach(({ from, speed, time: goes, scale, dice }, i) => {
        const age = time - goes;
        if (age <= 0) return mesh.setMatrixAt(i, none);
        const big = i < BIG;
        // The air stops a page almost at once, and then it only sails.
        const drag = big ? 1 : 1.5;
        const sinks = big ? 7 : 2.1;
        const spent = (1 - Math.exp(-drag * age)) / drag;
        const phase = dice * 40;
        const rate = big ? 1.5 : 2.6 + dice;
        const swing = Math.sin(age * rate + phase) * smoothstep(age, 0.4, 1.4) * (big ? 2.2 : 0.7);
        at.set(from.x + speed.x * spent + swing * Math.cos(phase), from.y + speed.y * spent - sinks * (age - spent), from.z + speed.z * spent + swing * Math.sin(phase));
        const ground = heightAt(at.x, at.z) + (big ? 0.3 : 0.1);
        const free = smoothstep(at.y - ground, 0, big ? 2.4 : 0.9);
        at.y = Math.max(at.y, ground);
        const tumble = (4 + 5 * dice) * Math.exp(-1.6 * age);
        q.setFromEuler(e.set(-Math.PI / 2 + free * (0.75 * Math.cos(age * rate + phase) + tumble), 0.0, phase + free * (0.5 * age * (dice - 0.5) + 0.4 * tumble), 'YXZ'));
        mesh.setMatrixAt(i, m.compose(at, q, size.setScalar(scale * smoothstep(age, 0, 0.16))));
      });
      mesh.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      for (const thing of [map, shape, material, mesh]) thing.dispose();
    },
  };
}
