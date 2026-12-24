import * as THREE from 'three';
import { PALETTE } from '../act';
import { sung, type Cue } from '../score';
import { clamp01, mix, seeded } from '../stage/kit';
import type { Assets } from '../monuments/assets';
import { football } from './ball';
import { flurry } from '../monuments/flurry';
import { splice } from '../monuments/materials';
import { after, cos, ease, exp, PI, ring, sin } from '../monuments/motion';
import type { Monument } from '../monuments/monument';
import { cheer, Troupe, type Pose } from '../monuments/troupe';

const LINE = 'You watched';
const FANS = 16;
const BALL = new THREE.Vector3(0, 16.6, -8);
const BOARD = { y: 4.75, z: 5, width: 9.8, height: 5.95 };
const KITS = ['#ee6018', '#4d7cff', '#ffc861', '#c4141c', '#9fd65a', '#35c6e6', '#ff6399', '#e8e4da'];

/** 'You watched the World Cup, my sister did the math': the whole crowd is looking the other way. */
export function buildMaths(assets: Assets) {
  const { quarry, prints, droid, shape } = assets;
  const group = new THREE.Group();
  group.name = 'maths';
  const ball = football(assets, 8.2);
  const oak = quarry.paint({ color: '#a8713c', roughness: 0.55 });
  const easel = new THREE.Mesh(shape('conjecture', 'Easel'), oak);
  easel.position.set(0, 1.75, BOARD.z);
  const stool = new THREE.Mesh(shape('conjecture', 'Stool'), oak);
  stool.position.set(3.2, 0, BOARD.z + 1.9);
  const written = { value: 0 };
  const slate = splice(
    quarry.keep(new THREE.MeshStandardMaterial({ map: prints.blackboard, roughness: 0.92, emissive: '#ffffff', emissiveIntensity: 0.12, emissiveMap: prints.blackboard })),
    'slate',
    { uWritten: written },
    {
      head: 'uniform float uWritten;',
      color: /* glsl */ `
      vec4 chalk = texture2D(map, vMapUv);
      float row = floor((1.0 - vMapUv.y) * 7.0);
      float done = step((row + vMapUv.x) / 7.0, uWritten);
      vec3 bare = vec3(0.014, 0.046, 0.036) * (0.9 + 0.35 * sin(vMapUv.x * 9.0 + vMapUv.y * 4.0) * sin(vMapUv.y * 7.0));
      diffuseColor.rgb = mix(bare, chalk.rgb, done);`,
      emissive: 'totalEmissiveRadiance *= done;',
    },
  );
  const board = new THREE.Mesh(new THREE.PlaneGeometry(BOARD.width, BOARD.height), slate);
  board.position.set(0, BOARD.y, BOARD.z + 0.02);
  for (const mesh of [easel, stool, board]) mesh.castShadow = mesh.receiveShadow = true;
  const troupe = new Troupe(FANS + 1, droid, quarry);
  const chalk = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.26, 10), quarry.paint({ color: PALETTE.white, roughness: 0.9, baked: false }));
  chalk.matrixAutoUpdate = false;
  const scarf = new THREE.InstancedMesh(new THREE.TorusGeometry(0.17, 0.055, 8, 22).rotateX(PI / 2).scale(1, 1.25, 1), quarry.paint({ roughness: 0.9, baked: false }), FANS);
  scarf.frustumCulled = false;
  const random = seeded(48);
  const fans = Array.from({ length: FANS }, (_, i) => {
    const side = i % 2 ? 1 : -1;
    const n = Math.floor(i / 2);
    const row = n % 2;
    return { x: side * (7.1 + Math.floor(n / 2) * 2.1 + row * 1.05 + random() * 0.3), z: 9.4 + row * 2.2 + Math.floor(n / 2) * -0.7, step: random() * 0.3, size: 1.66 + random() * 0.2 };
  });
  for (let i = 0; i < FANS; i++) scarf.setColorAt(i, new THREE.Color(KITS[(i + 3) % KITS.length]));
  const paper = flurry(quarry, { shape: 'paper', count: 240, colors: [PALETTE.red, PALETTE.white, PALETTE.gold, PALETTE.blue], box: [40, 3, 5], size: 0.3, throw: [3, 7], fall: 2.3, over: 0.5, seed: 14 });
  paper.mesh.position.set(0, 3, 8);
  group.add(ball.mesh, easel, stool, board, troupe.mesh, scarf, chalk, paper.mesh);

  const at = { watched: sung(LINE, 'watched'), world: sung(LINE, 'World'), cup: sung(LINE, 'Cup'), sister: sung(LINE, 'sister'), math: sung(LINE, 'math') };
  const worn = new THREE.Matrix4();
  const pinned = new THREE.Matrix4().makeTranslation(0, 0.965, 0.01);
  const tip = new THREE.Matrix4().makeRotationX(1.2).setPosition(0.245, 0.49, 0.1);
  const turnTo = (a: Pose, b: Pose, k: number): Pose => {
    const out: Pose = { ...a };
    for (const joint of ['armL', 'armR', 'forearmL', 'forearmR', 'neck', 'body'] as const) {
      const [p, q] = [a[joint] ?? [0, 0, 0], b[joint] ?? [0, 0, 0]];
      out[joint] = [mix(p[0], q[0], k), mix(p[1], q[1], k), mix(p[2], q[2], k)];
    }
    return out;
  };

  function show(cue: Cue, come: number, spin: number, wrote: number, worked: number, noticed: number, roar: number) {
    // Kicked in from over our shoulders.
    ball.mesh.position.set(BALL.x - 26 * (1 - come), BALL.y + 34 * (1 - come) * come * 2 + 0.45 * sin(cue.time * 1.6) + 12 * (1 - come), BALL.z + 62 * (1 - come));
    ball.mesh.rotation.set(0.3 - spin * 2.2, spin * 1.4, 0);
    ball.set(worked);
    written.value = wrote;
    const row = Math.floor(wrote * 7);
    const across = wrote * 7 - row;
    const busy = wrote > 0 && wrote < 1 ? 1 : 0;
    troupe.set(
      FANS,
      { x: 3.2 - (1 - across) * 0.5 * busy, y: 1.15, z: BOARD.z + 1.75, turn: PI + 0.25 - noticed * PI * 0.95, size: 1.9, color: '#ff6399' },
      turnTo(
        { armR: [-1.95 - 0.7 * (1 - row / 7) + 0.1 * sin(cue.time * 21) * busy, 0, -0.5 + 0.9 * across], forearmR: [-0.35, 0, 0], armL: [0.1, 0, -0.35], forearmL: [-0.9, 0, 0.5], neck: [-0.18, 0, 0.05] },
        { armL: [0.2, 0, -0.75], forearmL: [-0.6, 0, 1.3], armR: [-2.6, 0, 0.2], forearmR: [-0.2, 0, 0], neck: [-0.05, 0, 0.08 * sin(cue.beat * PI)] },
        noticed,
      ),
    );
    chalk.matrix.copy(troupe.joint(FANS, 'forearmR', worn).multiply(tip));
    for (const [i, fan] of fans.entries()) {
      const side = fan.x < 0 ? -1 : 1;
      const lookBall: Pose = { neck: [-0.42, 0, 0], armL: [-0.2, 0, -0.2], armR: [-0.2, 0, 0.2] };
      const up = cheer(cue.beat + fan.step, roar);
      const pose = turnTo(turnTo(lookBall, up, roar), { neck: [-0.1, 0, 0], armL: [0.3, 0, -0.5], armR: [-1.6, 0, 0.1], forearmR: [-1.2, 0, -0.5], forearmL: [-0.8, 0, 0.6] }, noticed);
      pose.lift = (up.lift ?? 0) * (1 - noticed);
      const wait = clamp01(noticed * 1.6 - (i % 5) * 0.12);
      troupe.set(i, { x: fan.x, y: 0, z: fan.z, turn: PI + side * (0.12 + 0.72 * wait), size: fan.size, color: KITS[i % KITS.length] }, pose);
      scarf.setMatrixAt(i, troupe.joint(i, 'body', worn).multiply(pinned));
    }
    troupe.commit();
    scarf.instanceMatrix.needsUpdate = true;
  }

  return {
    group,
    play(cue: Cue) {
      const { time } = cue;
      const come = after(time, at.watched - 0.5, at.world - at.watched + 0.62);
      const arrived = 1 - (1 - come) ** 2.2 + 0.03 * ring(time, at.world + 0.1, 8, 3);
      // Whole turns left to go, so it comes to rest with one panel square to us.
      const spin = cue.soft ? 0 : exp(-3.2 * Math.max(0, time - at.world)) * 1.6 + (1 - come) * 4;
      paper.set(time - at.world);
      show(
        cue,
        arrived,
        time > at.math - 0.3 ? spin * (1 - ease(time, at.math - 0.3, 0.3)) : spin,
        after(time, at.watched - 0.6, at.math - at.watched + 0.45),
        after(time, at.math - 0.08, 0.95),
        ease(time, at.math, 0.4),
        ease(time, at.world, 0.2) * (1 - ease(time, at.sister, 0.5)),
      );
    },
    pose(k: number, cue: Cue) {
      paper.set(-1);
      show(cue, 1, 0.12 * cos(cue.beat * PI * 0.5) * k, k, k, ease(k, 0.6, 0.4), 1 - k);
    },
    dispose() {
      troupe.dispose();
    },
  } satisfies Monument & Record<string, unknown>;
}
