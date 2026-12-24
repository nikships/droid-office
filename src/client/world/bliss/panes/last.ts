import * as THREE from 'three';
import type { Pose, Troupe } from '../../whitepill/monuments/troupe';
import { type Cue, sung, timeOfBar } from '../score';
import { B, LAND } from './fall';
import { Fitout, furniture, roomPaint } from './fitout';
import { buildPanes, type PaneLight } from './index';
import { lettering } from './rooms';
import { TRIM } from './shape';

/** The last window there is, as big as the sky, and how far from where the owner lands it stands. */
export const LAST = { width: 92, height: 56, away: 31, unit: 2.4 } as const;
/** It takes three hops on its title bar to loosen it. The fourth, on the word, sends it home. */
export const HOPS = [timeOfBar(25), timeOfBar(25.25), timeOfBar(25.5)] as const;
const LOOSER = [0.13, 0.14, 0.15] as const;
export const SHUT = sung('Close all your windows', 'windows', 1);
/** How much each pull of the owner's brings it down, and when it is too late for one. */
const PULL = 0.032;
const DROP = 0.17;
/** The meeting in it is held by people ten times the size of anybody. */
const GIANT = 10;
const CHAIRS = 4;
export const SITTERS = CHAIRS * 2 + 1;

const { clamp, lerp, smoothstep } = THREE.MathUtils;
/** Down with its own weight, and one short bounce off whatever stopped it. */
const falls = (age: number, takes = DROP) => {
  if (age <= 0) return 0;
  if (age < takes) return (age / takes) ** 2;
  const x = (age - takes) / 0.2;
  return 1 - 0.13 * Math.exp(-3 * x) * Math.abs(Math.sin(x * 5));
};
/** How far down the title bar is, 0 to 1, and how far the bar itself has snapped shut. */
export function shutter(time: number, pulls: readonly number[]): { down: number; snapped: number } {
  let down = 0;
  HOPS.forEach((hop, i) => (down += LOOSER[i] * falls(time - hop)));
  for (const pull of pulls) down += PULL * falls(time - pull, 0.12);
  down = Math.min(down, 0.72);
  return { down: lerp(down, 1, falls(time - SHUT + 0.2, 0.2)), snapped: clamp((time - SHUT - 0.16) / 0.3, 0, 1) };
}
/** Metres from its foot to the top of its title bar. */
const tall = (down: number) => lerp(LAST.height, 2.5 * LAST.unit, down);
/** From the bottom of the opening to the top of it. */
const open = (down: number) => tall(down) - (TRIM.border + TRIM.title) * LAST.unit;

const SEATED: Pose = { lift: -0.436, thighL: [-1.45, 0, 0], thighR: [-1.45, 0, 0], shinL: [1.45, 0, 0], shinR: [1.45, 0, 0] };

/** What is on the big screen. */
function agenda() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 576;
  const c = canvas.getContext('2d')!;
  const wash = c.createLinearGradient(0, 0, 0, 576);
  wash.addColorStop(0, '#0b2f94');
  wash.addColorStop(1, '#2b74e4');
  c.fillStyle = wash;
  c.fillRect(0, 0, 1024, 576);
  c.fillStyle = '#ffffff';
  lettering(c, 66, 700);
  c.fillText('Agenda', 70, 96);
  c.fillStyle = '#b4e33f';
  c.fillRect(70, 140, 220, 9);
  c.fillStyle = '#dcecff';
  lettering(c, 46, 600);
  ['1  This meeting', '2  The next meeting', '3  Why we have so many meetings', '4  Any other meetings'].forEach((line, i) => c.fillText(line, 70, 224 + i * 82));
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}

export async function buildLast(foot: THREE.Vector3, light: PaneLight, troupe: Troupe) {
  await furniture(['conference-table', 'task-chair', 'macbook-base', 'macbook-lid', 'bookshelf', 'rooftop-planter']);
  const group = new THREE.Group();
  const low = foot.y - 1;
  const z = foot.z - LAST.away;
  const frame = await buildPanes([{ width: LAST.width, height: LAST.height, room: 'open', named: 'meeting', unit: LAST.unit, seed: 0.8, way: 'slam' }], 'hero');
  frame.light(light);
  const m = new THREE.Matrix4();
  frame.place(0, m.makeTranslation(foot.x, low + LAST.height / 2, z));
  frame.mesh.renderOrder = -26;

  const size = { width: (LAST.width - 2 * TRIM.border * LAST.unit) / GIANT, height: open(0) / GIANT, depth: 7.4 };
  const room = new THREE.Group();
  room.position.set(foot.x, low + TRIM.border * LAST.unit, z);
  const fit = new Fitout();
  const back = -size.depth;
  fit.box([size.width, 0.1, size.depth], [0, -0.05, back / 2], { color: '#33508f', gloss: 0.04 }, 0.005);
  fit.box([size.width, 0.1, size.depth], [0, size.height + 0.05, back / 2], { color: '#eef4fb' }, 0.005);
  fit.box([size.width, size.height, 0.1], [0, size.height / 2, back - 0.05], { color: '#dfe6ee' }, 0.005);
  // Wood on the wall the screen hangs on, and a rail of light over it.
  fit.box([5.6, 3.5, 0.06], [0, 2.35, back + 0.03], { color: '#9a6a3c', gloss: 0.4 }, 0.02);
  for (let i = 0; i < 23; i++) fit.box([0.05, 3.5, 0.05], [-2.7 + i * 0.2455, 2.35, back + 0.08], { color: '#b98350', gloss: 0.35 }, 0.02);
  fit.box([4.36, 2.5, 0.07], [0, 2.5, back + 0.16], { color: '#0c1220', gloss: 0.8 }, 0.03);
  for (const side of [-1, 1]) {
    fit.box([0.1, size.height, size.depth], [side * (size.width / 2 + 0.05), size.height / 2, back / 2], { color: '#cfdcf0' }, 0.005);
    fit.box([0.05, 0.14, size.depth], [side * (size.width / 2 - 0.02), 0.07, back / 2], { color: '#8fa6cc', gloss: 0.3 }, 0.01);
    for (let i = 0; i < 2; i++) fit.prop('bookshelf', [side * (size.width / 2 - 0.26), 0, -2.6 - i * 2.4], -side * (Math.PI / 2), 1.15);
    fit.prop('rooftop-planter', [side * 3.5, 0, back + 0.55], 0, 0.62);
    // Blinds that nobody has opened since the building was finished.
    fit.box([0.05, 2.3, 1.5], [side * (size.width / 2 - 0.04), 2.2, -1.05], { color: '#eaf3ff', glow: 0.55 }, 0.02);
    for (let i = 0; i < 15; i++) fit.box([0.09, 0.012, 1.56], [side * (size.width / 2 - 0.1), 1.12 + i * 0.155, -1.05], { color: '#ffffff', gloss: 0.4 }, 0.004, [0, 0, side * 0.6]);
  }
  for (const x of [-3.1, -1.05, 1.05, 3.1]) for (let i = 0; i < 3; i++) fit.box([1.05, 0.06, 1.5], [x, size.height - 0.02, -1.4 - i * 2.35], { color: '#fbfdff', glow: 2.1 }, 0.02);
  const long = 1.42;
  const middle = -3.7;
  fit.prop('conference-table', [0, 0, middle], Math.PI / 2, long, 0.8);
  // One long lamp over the table.
  fit.box([0.2, 0.07, 4.4], [0, 3.25, middle], { color: '#fffaf0', glow: 2.8 }, 0.03);
  for (const dz of [-1.7, 1.7]) fit.box([0.012, 1.7, 0.012], [0, 4.1, middle + dz], { color: '#20304e' }, 0.004);
  const seats: { x: number; z: number; turn: number }[] = [];
  for (let i = 0; i < CHAIRS; i++) for (const side of [-1, 1]) seats.push({ x: side * 1.36, z: middle + (i - (CHAIRS - 1) / 2) * 1.22, turn: -side * (Math.PI / 2) });
  seats.push({ x: 0, z: middle - 3.25, turn: 0 });
  const high = 0.76 * long;
  seats.forEach(({ x, z: at, turn }, i) => {
    const [dx, dz] = [Math.sin(turn), Math.cos(turn)];
    fit.prop('task-chair', [x - dx * 0.12, 0, at - dz * 0.12], turn + Math.PI, 1.16);
    const [lx, lz] = [x + dx * 0.74, at + dz * 0.74];
    // Their backs to the people whose they are, as laptops are.
    fit.prop('macbook-base', [lx, high, lz], turn + Math.PI, 0.62, 0.8);
    fit.box([0.47, 0.3, 0.006], [lx + dx * 0.2, high + 0.17, lz + dz * 0.2], { color: '#cfd8e4', gloss: 0.9 }, 0.003, [0.26, turn + Math.PI, 0]);
    fit.box([0.44, 0.27, 0.006], [lx + dx * 0.196, high + 0.17, lz + dz * 0.196], { color: '#6fb8ff', glow: 1.4 }, 0.003, [0.26, turn + Math.PI, 0]);
    if (i % 3 !== 1) fit.tube(0.055, 0.047, 0.13, [lx - dz * 0.36, high + 0.065, lz + dx * 0.36], { color: ['#f6f8fb', '#5cab27', '#ffd23e'][i % 3], gloss: 0.8 });
    if (i % 2) for (let k = 0; k < 3; k++) fit.box([0.21, 0.005, 0.29], [lx + dz * 0.36, high + 0.005 + k * 0.006, lz - dx * 0.36], { color: '#ffffff' }, 0.002, [0, turn + 0.2 * k, 0]);
  });
  // Whoever sat nearest the window left in a hurry.
  fit.add(new THREE.TorusGeometry(0.1, 0.02, 8, 24), [0.9, 0.02, -0.7], { color: '#7fe3f5' }, [Math.PI / 2, 0, 0]);
  const paint = roomPaint(
    size,
    { lamp: new THREE.Color('#fff1d8').multiplyScalar(0.92), bounce: new THREE.Color('#b8c9e6').multiplyScalar(0.36), day: new THREE.Color('#cfe4ff').multiplyScalar(0.3) },
    light,
    {},
    '',
    /* glsl */ `
  if (p.y < 0.002 && n.y > 0.5) {
    c *= 0.86 + 0.16 * noise(p.xz * 60.0) + 0.14 * noise(p.xz * vec2(9.0, 170.0));
    shade *= 1.0 - 0.72 * under(p.xz, vec2(0.0, ${middle.toFixed(2)}), vec2(0.72, 2.45), 0.42);
    for (int i = 0; i < 4; i++) shade *= 1.0 - 0.5 * under(vec2(abs(p.x), p.z), vec2(1.45, ${(middle - 1.83).toFixed(2)} + 1.22 * float(i)), vec2(0.2), 0.34);
  }`,
  );
  const inside = new THREE.Mesh(fit.merge(), paint);
  inside.frustumCulled = false;
  const picture = agenda();
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 2.36), new THREE.MeshBasicMaterial({ map: picture }));
  screen.position.set(0, 2.5, back + 0.2);
  // Everything in the room is drawn before the world outside it, and then the opening is sealed, so the hill it stands in front of can't stick up through its floor.
  const seal = new THREE.Mesh(new THREE.PlaneGeometry(size.width, size.height).translate(0, size.height / 2, 0), new THREE.MeshBasicMaterial({ colorWrite: false }));
  inside.renderOrder = screen.renderOrder = -30;
  seal.renderOrder = -28;
  room.add(inside, screen, seal);
  group.add(room, frame.mesh);

  const local = new THREE.Vector3();
  return {
    group,
    /** Where the top of its title bar is. */
    top: (time: number, pulls: readonly number[]) => low + tall(shutter(time, pulls).down),
    z,
    low,
    update(cue: Cue, eye: THREE.Vector3, pulls: readonly number[]) {
      const { time } = cue;
      group.visible = time > B(4) && time < SHUT + 0.5;
      if (!group.visible) return;
      const { down, snapped } = shutter(time, pulls);
      const pressed = Math.max(0, ...[...HOPS, ...pulls, SHUT - 0.02].map((at) => smoothstep(time, at - 0.05, at) * (1 - smoothstep(time, at + 0.08, at + 0.3))));
      frame.close(0, snapped > 0 ? lerp(0.62, 1, snapped) : 0.72 * 0.7 * Math.sqrt(Math.min(down, 1)), pressed);
      frame.update(cue);
      // The ceiling comes down with the bar, and the meeting with it.
      const squash = clamp(open(down) / open(0), 0.001, 1);
      room.visible = down < 0.985;
      room.scale.set(GIANT, GIANT * squash, GIANT);
      if (!room.visible || time < B(5) + 0.4) return;
      room.updateMatrixWorld();
      room.worldToLocal(local.copy(eye));
      const seen = smoothstep(time, LAND + 0.35, LAND + 0.95);
      const bump = Math.max(0, ...HOPS.map((hop) => Math.exp(-6 * Math.max(0, time - hop - DROP)) * Number(time > hop + DROP)));
      const worried = smoothstep(time, HOPS[0], HOPS[0] + 0.3);
      for (let i = 0; i < troupe.count; i++) {
        const seat = seats[i];
        if (!seat) {
          troupe.hide(i);
          continue;
        }
        const dice = (i * 0.618034) % 1;
        const toward = Math.atan2(local.x - seat.x, local.z - seat.z);
        const yaw = clamp(Math.atan2(Math.sin(toward - seat.turn), Math.cos(toward - seat.turn)), -1.35, 1.35);
        // Nine heads turn, a little after one another, and look down at whoever has landed on their carpet.
        const look = smoothstep(time, LAND + 0.3 + dice * 0.35, LAND + 0.75 + dice * 0.35);
        const nod = 0.08 * Math.sin(cue.beat * Math.PI * 0.5 + i) * (1 - seen);
        const cower = clamp(worried * 0.4 + down * 1.1, 0, 1) * smoothstep(time, HOPS[0] + 0.1 * dice, HOPS[0] + 0.3 + 0.1 * dice);
        const blink = Math.abs(((time * 0.6 + 0.04 * i) % 1) - 0.5) < 0.03 ? 0.1 : 1;
        troupe.set(
          i,
          { x: seat.x, y: 0.1 - 0.12 * cower + 0.05 * bump, z: seat.z, turn: seat.turn + yaw * 0.22 * look, size: 1.12, color: ['#8d9bb3', '#5f7fb8', '#a7b4c8', '#6c8a7a', '#7b86a8'][i % 5] },
          {
            ...SEATED,
            eyes: blink,
            body: [0.05 + 0.3 * cower, 0, 0],
            neck: [nod + 0.3 * look * (1 - cower) - 0.35 * cower * (1 - bump), yaw * 0.85 * look * (1 - 0.6 * cower), 0.05 * Math.sin(time * 0.9 + i * 2)],
            armL: [lerp(-0.72, -2.5, cower) + 0.05 * Math.sin(time * 9 + i) * (1 - seen), 0, lerp(0, 0.3, cower)],
            armR: [lerp(-0.72, -2.5, cower) - 0.05 * Math.sin(time * 9 + i) * (1 - seen), 0, lerp(0, -0.3, cower)],
            forearmL: [lerp(-0.9, -1.7, cower), 0, 0.38],
            forearmR: [lerp(-0.9, -1.7, cower), 0, -0.38],
          },
        );
      }
      troupe.commit();
      troupe.mesh.visible = true;
      troupe.mesh.renderOrder = -29;
      room.add(troupe.mesh);
    },
    dispose() {
      frame.dispose();
      for (const mesh of [inside, screen, seal]) {
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
      }
      picture.dispose();
      troupe.mesh.removeFromParent();
      group.clear();
    },
  };
}
