import * as THREE from 'three';
import { seeded } from '../../whitepill/stage/kit';
import type { Pose, Troupe } from '../../whitepill/monuments/troupe';
import type { Cue } from '../score';
import { B } from './fall';
import { Fitout, furniture, roomPaint } from './fitout';
import { buildPanes, type PaneLight } from './index';
import { HALL } from './shaft';
import { breathe } from '../../concert/turns';

/** A whole floor of an office, lying across the canyon on its back: its window is the way in, and the one in its far wall the way out. */
const SIZE = { width: 31, height: 14.5, depth: HALL.top - HALL.bottom } as const;
/** Four long benches with people down both sides. */
const BENCHES = [-10.4, -4.1, 4.1, 10.4] as const;
const PLACES = 6;
const APART = 3.6;
const SEAT = 1.02;
/** What everybody falls past down the middle: a rug each for the beanbags, the table tennis and the jukebox, and who is there. */
const RUGS = [-5.6, -13.4, -21.4] as const;
const IDLERS = [
  { x: -1.5, z: RUGS[0] + 1.3, turn: 2.3 },
  { x: 1.55, z: RUGS[0] - 0.9, turn: -1.2 },
  { x: 2, z: RUGS[1] + 0.2, turn: -Math.PI / 2 },
  { x: -2, z: RUGS[1] - 0.2, turn: Math.PI / 2 },
  { x: -1.65, z: RUGS[2] + 0.5, turn: 2.6 },
  { x: 1.7, z: RUGS[2] + 0.9, turn: -2.5 },
  { x: -1.7, z: RUGS[2] - 1.6, turn: 1.4 },
] as const;
const SITTERS = BENCHES.length * PLACES * 2;
export const STAFF = SITTERS + IDLERS.length;
const { smoothstep } = THREE.MathUtils;

const SITTING: Pose = { lift: -0.436, thighL: [-1.45, 0, 0], thighR: [-1.45, 0, 0], shinL: [1.45, 0, 0], shinR: [1.45, 0, 0], armL: [-0.65, 0, 0], armR: [-0.65, 0, 0], forearmL: [-0.98, 0, 0.38], forearmR: [-0.98, 0, -0.38] };

export async function buildHall(foot: THREE.Vector3, light: PaneLight, troupe: Troupe, colors: readonly string[]) {
  const random = seeded(12);
  await furniture(['task-chair', 'droid-computer', 'bookshelf', 'rooftop-planter', 'lounge-table', 'jukebox']);
  const whole = new THREE.Group();
  whole.position.set(foot.x, foot.y + HALL.top, foot.z);
  // On its back, with the floor ahead of whoever falls in: they go down past everybody's desk, and everybody looks up.
  const group = new THREE.Group();
  group.position.z = -SIZE.height / 2;
  group.rotation.set(-Math.PI / 2, Math.PI, 0, 'YXZ');
  // The windows it is seen through still have their names the right way up.
  const framed = new THREE.Group();
  framed.position.z = SIZE.height / 2;
  framed.rotation.x = -Math.PI / 2;
  whole.add(group, framed);
  const shell = new Fitout();
  const wall = { color: '#c9d9ee', gloss: 0.1 };
  shell.box([SIZE.width, 0.3, SIZE.depth], [0, -0.15, -SIZE.depth / 2], { color: '#3a78cf', gloss: 0.05 }, 0.02);
  shell.box([SIZE.width, 0.3, SIZE.depth], [0, SIZE.height + 0.15, -SIZE.depth / 2], { color: '#e8f1fb', gloss: 0.1 }, 0.02);
  for (const side of [-1, 1]) {
    shell.box([0.3, SIZE.height, SIZE.depth], [side * (SIZE.width / 2 + 0.15), SIZE.height / 2, -SIZE.depth / 2], wall, 0.02);
    for (let i = 0; i < 4; i++) {
      await breathe();
      shell.prop('bookshelf', [side * (SIZE.width / 2 - 0.3), 0, -4.5 - i * 6.4], -side * (Math.PI / 2), 1.7);
    }
    for (let i = 0; i < 3; i++) shell.prop('rooftop-planter', [side * (SIZE.width / 2 - 1), 0, -7.7 - i * 6.4], Math.PI / 2, 1.2);
  }
  await breathe();
  const [lounge, tennis, music] = RUGS;
  shell.prop('lounge-table', [0, 0.02, lounge], 0.3, 0.8);
  for (const [x, z, color] of [
    [-1.45, -0.7, '#ff5d73'],
    [1.4, 0.85, '#1fb5c4'],
    [-0.35, 1.75, '#fdf3df'],
  ] as const) {
    shell.add(new THREE.SphereGeometry(0.66, 28, 18).scale(1, 0.56, 1), [x, 0.33, lounge + z], { color, gloss: 0.15 });
    shell.add(new THREE.SphereGeometry(0.42, 24, 16).scale(1, 0.8, 0.8), [x * 1.16, 0.62, lounge + z * 1.16], { color, gloss: 0.15 });
  }
  shell.box([2.74, 0.07, 1.52], [0, 0.78, tennis], { color: '#12925f', gloss: 0.5 }, 0.02);
  for (const z of [-0.73, 0, 0.73]) shell.box([2.74, 0.006, z ? 0.04 : 0.02], [0, 0.818, tennis + z], { color: '#ffffff' }, 0.002);
  shell.box([0.02, 0.17, 1.8], [0, 0.9, tennis], { color: '#f4f8ff' }, 0.005);
  for (const x of [-1.1, 1.1]) for (const z of [-0.62, 0.62]) shell.box([0.07, 0.76, 0.07], [x, 0.38, tennis + z], { color: '#33496f', gloss: 0.4 }, 0.02);
  shell.add(new THREE.SphereGeometry(0.07, 16, 12), [0.55, 1.4, tennis + 0.2], { color: '#fff6c8', glow: 0.8 });
  shell.prop('jukebox', [0, 0.02, music - 0.6], 0, 1.25, 0.6);
  // Rows of light, hung a little way down from the ceiling.
  for (const x of [-12.4, -7.3, 0, 7.3, 12.4])
    for (let i = 0; i < 4; i++) {
      shell.box([1.1, 0.2, 5.4], [x, SIZE.height - 1.1, -3.6 - i * 7], { color: '#f3f8ff', glow: 2.6 }, 0.1);
      for (const z of [-2, 2]) shell.box([0.04, 1, 0.04], [x, SIZE.height - 0.5, -3.6 - i * 7 + z], { color: '#7f93b4' }, 0.01);
    }
  for (const x of BENCHES) {
    await breathe();
    const long = PLACES * APART;
    shell.box([1.9, 0.08, long], [x, 0.76, -SIZE.depth / 2], { color: '#f2ead9', gloss: 0.55 }, 0.04);
    shell.box([0.06, 0.42, long], [x, 1.02, -SIZE.depth / 2], { color: '#5cab27', gloss: 0.3 }, 0.02);
    for (let i = 0; i <= PLACES; i++) shell.box([1.6, 0.74, 0.08], [x, 0.37, -SIZE.depth / 2 - long / 2 + i * APART * 0.985 + 0.2], { color: '#33496f', gloss: 0.4 }, 0.03);
  }
  await breathe();
  const box = new THREE.Vector3(SIZE.width, SIZE.height, SIZE.depth);
  const awake = { value: 0 };
  const paint = roomPaint(
    { width: box.x, height: box.y, depth: box.z },
    { lamp: new THREE.Color('#fff0d6').multiplyScalar(0.95), bounce: new THREE.Color('#a8c4ef').multiplyScalar(0.34), day: new THREE.Color('#9cc7ff').multiplyScalar(0.35) },
    light,
    { awake },
    'uniform float awake;',
    /* glsl */ `
  if (p.y < 0.02 && n.y > 0.5) {
    // Carpet tiles, and the dark under every bench.
    vec2 q = p.xz / 1.2;
    float side = abs(p.x);
    c = mix(c, vec3(0.3, 0.62, 0.95), 0.55 * smoothstep(1.3, 1.2, abs(side - 7.25)));
    c *= 0.82 + 0.22 * mod(floor(q.x) + floor(q.y), 2.0) + 0.12 * noise(p.xz * 14.0);
    // Arrows down the middle aisle, to the window everybody leaves by.
    float arrow = 0.0;
    for (int i = 0; i < 4; i++) {
      float to = p.z - side * 0.75 - (i == 0 ? -1.6 : i == 1 ? -9.3 : i == 2 ? -17.2 : ${(3.2 - SIZE.depth).toFixed(2)});
      arrow += smoothstep(0.2, 0.16, abs(to)) + smoothstep(0.2, 0.16, abs(to + 0.85));
    }
    arrow = min(1.0, arrow * smoothstep(1.25, 1.2, side) + smoothstep(0.06, 0.03, abs(side - 2.3)));
    c = mix(c, vec3(0.95, 0.97, 1.0), arrow);
    for (int i = 0; i < 3; i++) {
      float d = length((p.xz - vec2(0.0, i == 0 ? ${RUGS[0].toFixed(1)} : i == 1 ? ${RUGS[1].toFixed(1)} : ${RUGS[2].toFixed(1)})) * vec2(1.0, 0.72));
      vec3 rug = i == 0 ? vec3(1.0, 0.66, 0.08) : i == 1 ? vec3(0.62, 0.9, 0.3) : vec3(0.93, 0.2, 0.42);
      rug = mix(rug, vec3(1.0, 0.95, 0.86), smoothstep(0.03, 0.0, abs(d - 1.75) - 0.08));
      c = mix(c, rug * (0.86 + 0.2 * noise(p.xz * 30.0)), smoothstep(2.16, 2.12, d));
    }
    // Daylight comes a long way in from the far end.
    c *= 1.35 + 1.5 * exp(-(p.z + ${SIZE.depth.toFixed(2)}) * 0.16) + 0.5 * exp(p.z * 0.3);
    for (int i = 0; i < 4; i++) shade *= 1.0 - 0.62 * under(p.xz, vec2(float(i) < 2.0 ? -10.4 + 6.3 * float(i) : 4.1 + 6.3 * float(i - 2), ${(-SIZE.depth / 2).toFixed(2)}), vec2(1.5, ${((PLACES * APART) / 2).toFixed(2)}), 0.9);
  }
  if (glow > 1.0 && glow < 2.0) glow *= 0.5 + awake;`,
  );
  await breathe();
  const room = new THREE.Mesh(shell.merge(), paint);
  room.frustumCulled = false;

  await breathe();
  const place = new Fitout()
    .prop('droid-computer', [0, 0.8, 0], Math.PI / 2, 1.35)
    .box([0.02, 0.42, 0.44], [0.2, 1.12, 0], { color: '#7fd2ff', glow: 1.6 }, 0.01)
    .prop('task-chair', [SEAT + 0.32, 0, 0], Math.PI / 2, 1)
    .tube(0.05, 0.045, 0.13, [0.5, 0.87, 0.62], { color: '#f6f8fb', gloss: 0.7 });
  for (let i = 0; i < 5; i++) place.box([0.21, 0.008, 0.3], [0.46 + 0.02 * i, 0.81 + i * 0.009, -0.66], { color: '#fbfdff' }, 0.003, [0, (random() - 0.5) * 0.5, 0]);
  const places = new THREE.InstancedMesh(place.merge(), paint, STAFF);
  places.frustumCulled = false;
  const seats: { x: number; z: number; side: number }[] = [];
  const m = new THREE.Matrix4();
  for (const x of BENCHES)
    for (let i = 0; i < PLACES; i++)
      for (const side of [-1, 1]) {
        const z = -SIZE.depth / 2 + (i - (PLACES - 1) / 2) * APART;
        places.setMatrixAt(seats.length, m.makeRotationY(side < 0 ? Math.PI : 0).setPosition(x + side * 0.12, 0, z));
        seats.push({ x: x + side * (0.12 + SEAT + 0.22), z, side });
      }

  await breathe();
  const frames = await buildPanes(
    [
      { width: SIZE.width + 3, height: SIZE.height + 6, room: 'open', named: 'cubicles', unit: 1.5, seed: 0.9 },
      { width: SIZE.width + 1, height: SIZE.height + 3.4, room: 'open', named: 'hourglass', unit: 1, seed: 0.1 },
    ],
    'hero',
  );
  frames.light(light);
  const [front, back] = [frames.opening(0), frames.opening(1)];
  frames.place(0, m.makeTranslation(0, SIZE.height / 2 - front.y, 0.4));
  frames.place(1, m.makeTranslation(0, SIZE.height / 2 - back.y, -SIZE.depth));
  group.add(room, places);
  framed.add(frames.mesh);

  const local = new THREE.Vector3();
  return {
    group: whole,
    update(cue: Cue, eye: THREE.Vector3) {
      const { time } = cue;
      whole.visible = time < B(6);
      if (!whole.visible) return;
      const hit = time - B(4);
      // From any higher up, nobody could tell a chair from a spot on the carpet.
      places.visible = troupe.mesh.visible = time > B(1.6);
      awake.value = smoothstep(hit, -0.02, 0.05) + 0.4 * cue.kick;
      // Once everybody is out it claps shut behind them.
      const shut = smoothstep(time, B(5) + 0.1, B(5) + 0.36);
      whole.scale.set(1, 1, Math.max(0.001, 1 - shut * shut));
      frames.update(cue);
      whole.updateMatrixWorld();
      group.worldToLocal(local.copy(eye));
      if (!places.visible || time > B(5) + 0.4) return;
      troupe.mesh.position.set(0, 0, 0);
      seats.forEach(({ x, z, side }, i) => {
        const dice = (i * 0.618034) % 1;
        // Somebody has just come through the window. Heads first, then everybody is on their feet with their hands up.
        const seen = smoothstep(time, B(2) + dice * 0.5, B(2) + 0.3 + dice * 0.5);
        const up = smoothstep(hit, -0.06 + dice * 0.1, 0.12 + dice * 0.16);
        const turn = side > 0 ? -Math.PI / 2 : Math.PI / 2;
        const toward = Math.atan2(local.x - x, local.z - z);
        const yaw = THREE.MathUtils.clamp(Math.atan2(Math.sin(toward - turn), Math.cos(toward - turn)), -1.2, 1.2);
        const type = 0.09 * Math.sin(time * 17 + i * 3) * (1 - seen);
        const s = 1 - up;
        troupe.set(
          i,
          { x: x + side * 0.35 * up, y: 0.06 + 0.5 * Math.max(0, Math.sin(Math.max(0, hit) * 9)) * up, z, turn: turn + yaw * 0.6 * up, size: 1.18, color: colors[i % colors.length] },
          {
            lift: SITTING.lift! * s,
            body: [-0.12 * up, 0, 0],
            neck: [-0.15 * seen - 0.2 * up, yaw * seen * (1 - 0.5 * up), 0],
            thighL: [-1.45 * s, 0, 0],
            thighR: [-1.45 * s, 0, 0],
            shinL: [1.45 * s, 0, 0],
            shinR: [1.45 * s, 0, 0],
            armL: [-0.65 * s - 2.8 * up + type, 0, -0.35 * up],
            armR: [-0.65 * s - 2.8 * up - type, 0, 0.35 * up],
            forearmL: [-0.98 * s - 0.25 * up, 0, 0.38 * s],
            forearmR: [-0.98 * s - 0.25 * up, 0, -0.38 * s],
          },
        );
      });
      IDLERS.forEach(({ x, z, turn }, i) => {
        const dice = (i * 0.618034 + 0.3) % 1;
        const up = smoothstep(hit, -0.06 + dice * 0.08, 0.1 + dice * 0.12);
        const toward = Math.atan2(local.x - x, local.z - z);
        const yaw = THREE.MathUtils.clamp(Math.atan2(Math.sin(toward - turn), Math.cos(toward - turn)), -1.4, 1.4);
        const sway = Math.sin(time * 13.6 + i * 2) * (1 - up);
        troupe.set(
          SITTERS + i,
          { x, y: 0.04 + 0.9 * Math.abs(Math.sin(Math.max(0, hit) * 7 + dice)) * up + 0.05 * Math.abs(sway), z, turn: turn + yaw * 0.8 * up, size: 1.18, color: colors[(i * 5 + 2) % colors.length] },
          {
            body: [-0.15 * up, 0, 0.08 * sway],
            neck: [-0.3 * up, yaw * 0.4 * up, 0],
            thighL: [-0.5 * up, 0, 0],
            thighR: [0.12 * up, 0, 0],
            shinL: [0.8 * up, 0, 0],
            armL: [-0.5 - 2.3 * up + 0.3 * sway, 0, -0.4 * up],
            armR: [-0.5 - 2.3 * up - 0.3 * sway, 0, 0.4 * up],
            forearmL: [-0.9 * (1 - up), 0, 0],
            forearmR: [-0.9 * (1 - up), 0, 0],
          },
        );
      });
      troupe.commit();
      troupe.mesh.scale.setScalar(1);
      group.add(troupe.mesh);
    },
    dispose() {
      room.geometry.dispose();
      places.geometry.dispose();
      places.dispose();
      paint.dispose();
      frames.dispose();
      troupe.mesh.removeFromParent();
      whole.clear();
    },
  };
}
