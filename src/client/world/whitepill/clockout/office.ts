import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PALETTE } from '../act';
import type { Assets } from '../monuments/assets';
import { after, ease, max, PI, ring, sin } from '../monuments/motion';
import { cheer, jog, Troupe, type Pose } from '../monuments/troupe';
import type { Cue } from '../score';
import { clamp01, mix, painted, pop, seeded } from '../stage/kit';
import { buildBalloons } from './balloons';
import { AT, drift } from './times';

const SIZE = 2;
const DESKS = [10, 18.5, 27].flatMap((z, row) => [-24, -16.6, -9.2, 9.2, 16.6, 24].map((x) => ({ x: x + (row % 2) * Math.sign(x) * 1.4, z, row })));
const PANIC = 5;
const BUNCH = 64;
const FAR = 150;
const TINTS: Record<string, string> = { Felt: '#6f8f94', Alloy: '#a59d92', Oak: '#a8713c', Screen: '#9fe0ea', Paint: '#d8482f', Plant: '#4f8a45', Note: '#f0b93c', Paper: '#d9cfb8', Dark: '#241c26', Seat: '#c9552c' };

/** One of the office's props as a single painted solid, so a whole floor of them is one draw. */
function bake(assets: Assets, name: string): THREE.BufferGeometry {
  const paints = Object.fromEntries(Object.entries(TINTS).map(([key, color]) => [key, new THREE.MeshBasicMaterial({ color })]));
  const root = assets.model('office', paints).getObjectByName(name)!;
  root.position.set(0, 0, 0);
  root.updateMatrixWorld(true);
  const pieces: THREE.BufferGeometry[] = [];
  root.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    const { color } = node.material as THREE.MeshBasicMaterial;
    const { position, normal, color: baked } = node.geometry.attributes;
    const piece = new THREE.BufferGeometry();
    piece.setIndex(node.geometry.index);
    piece.setAttribute('position', position.clone());
    piece.setAttribute('normal', normal.clone());
    const painted = new Float32Array(position.count * 3);
    for (let i = 0; i < position.count; i++) {
      const shade = mix(0.35, 1, clamp01(baked.getX(i))) * (1 + 0.3 * baked.getY(i));
      painted.set([color.r * shade, color.g * shade, color.b * shade], i * 3);
    }
    piece.setAttribute('color', new THREE.BufferAttribute(painted, 3));
    pieces.push(piece);
  });
  for (const paint of Object.values(paints)) paint.dispose();
  return mergeGeometries(pieces)!;
}

function necktie() {
  const outline = new THREE.Shape(
    [
      [-0.035, 0],
      [0.035, 0],
      [0.022, -0.05],
      [0.055, -0.27],
      [0, -0.34],
      [-0.055, -0.27],
      [-0.022, -0.05],
    ].map(([x, y]) => new THREE.Vector2(x, y)),
  );
  return new THREE.ExtrudeGeometry(outline, { depth: 0.012, bevelEnabled: true, bevelSize: 0.006, bevelThickness: 0.006, bevelSegments: 1 });
}

const placard = (lines: readonly string[], ink: string, paper: string) =>
  painted(1024, 700, (c) => {
    c.fillStyle = paper;
    c.fillRect(0, 0, 1024, 700);
    c.strokeStyle = ink;
    c.lineWidth = 22;
    c.strokeRect(30, 30, 964, 640);
    c.fillStyle = ink;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = '900 176px "Avenir Next Condensed", "Arial Narrow", Impact, sans-serif';
    for (const [i, line] of lines.entries()) c.fillText(line, 512, 700 * ((i + 0.72) / (lines.length + 0.44)), 880);
  });

/** Everyone who works under the clock, everything they work at, and what carries it all away. */
export function buildOffice(assets: Assets, colors: readonly string[]) {
  const { quarry } = assets;
  const group = new THREE.Group();
  const random = seeded(905);
  const cloth = quarry.keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, envMap: quarry.sky, envMapIntensity: 0.35 }));
  const [walls, chairs] = ['Cubicle', 'Chair'].map((name) => {
    const mesh = new THREE.InstancedMesh(bake(assets, name), cloth, DESKS.length);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    return mesh;
  });
  const people = DESKS.length + PANIC;
  const clerks = new Troupe(DESKS.length, assets.droid, quarry);
  // At their desks they sit in shade already.
  clerks.mesh.castShadow = false;
  const doomed = new Troupe(PANIC, assets.droid, quarry);
  const silk = quarry.keep(new THREE.MeshStandardMaterial({ roughness: 0.5, envMap: quarry.sky, envMapIntensity: 0.4 }));
  const ties = new THREE.InstancedMesh(necktie(), silk, people);
  ties.castShadow = true;
  ties.frustumCulled = false;
  const color = new THREE.Color();
  for (let i = 0; i < people; i++) ties.setColorAt(i, color.set([PALETTE.red, PALETTE.blue, PALETTE.gold, '#2b7f73'][i % 4]));
  const balloons = buildBalloons(quarry, DESKS.length * 4 + BUNCH + FAR);
  group.add(walls, chairs, clerks.mesh, doomed.mesh, ties, ...balloons.meshes);

  const desks = DESKS.map((desk) => ({
    ...desk,
    rise: 0.12 * desk.row + 0.3 * random(),
    // Chairs go first, light as they are, and the walls follow.
    chairAt: AT.tonight - 0.05 + 0.7 * random(),
    wallAt: AT.tonight + 0.35 + 1.1 * random(),
    lean: (random() - 0.5) * 0.5,
    spin: (random() - 0.5) * 1.6,
    seed: random(),
  }));
  const bunch = Array.from({ length: BUNCH }, (_, i) => {
    const y = 1 - ((i + 0.5) / BUNCH) * 1.75;
    const r = Math.sqrt(max(0, 1 - y * y));
    const a = i * 2.39996;
    return { at: new THREE.Vector3(Math.cos(a) * r * 9.4, 13.5 + y * 7.6, Math.sin(a) * r * 9.4), full: 2.5 + 0.9 * random(), when: AT.tonight - 0.3 + 0.75 * (1 - i / BUNCH) + 0.12 * random() };
  });
  const far = Array.from({ length: FAR }, () => ({ x: (random() - 0.5) * 330, z: -30 - 330 * random() ** 1.3, when: AT.tonight + 0.4 + 2.6 * random(), speed: 7 + 8 * random(), full: 1.1 + 1.2 * random(), seed: random() }));

  const sign = new THREE.Group();
  const board = new THREE.PlaneGeometry(3.3, 2.26);
  const faces = [placard(['THE END', 'IS NEAR'], '#8f1015', '#d8c6a0'), placard(['THE WEEKEND', 'IS NEAR'], '#17594e', '#f0dfb4')].map((map, i) => {
    const face = new THREE.Mesh(board, quarry.paint({ baked: false, map: quarry.keepTexture(map), roughness: 0.85 }));
    face.rotation.y = i * PI;
    face.position.set(0, 1.9, i ? -0.03 : 0.03);
    return face;
  });
  const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.6, 8).translate(0, 0.1, 0), quarry.paint({ baked: false, color: '#9a6a38', roughness: 0.8 }));
  sign.add(...faces, stick);
  for (const mesh of [...faces, stick]) mesh.castShadow = true;
  group.add(sign);

  const matrix = new THREE.Matrix4();
  const inner = new THREE.Matrix4();
  const spin = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const [at, tie, size] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const worn = new THREE.Matrix4().makeTranslation(0, 0.86, 0.2);

  return {
    group,
    skins: [
      cloth,
      silk,
      balloons.material,
      clerks.mesh.material as THREE.MeshPhysicalMaterial,
      doomed.mesh.material as THREE.MeshPhysicalMaterial,
      ...faces.map((f) => f.material as THREE.MeshPhysicalMaterial),
      stick.material as THREE.MeshPhysicalMaterial,
    ],
    update(cue: Cue, night: number, crown: THREE.Vector3) {
      const { time, beat, soft } = cue;
      const open = time > AT.office - 0.5;
      walls.visible = chairs.visible = clerks.mesh.visible = open;
      chairs.castShadow = time < AT.tonight;
      walls.castShadow = doomed.mesh.castShadow = time < AT.tonight + 1.6;
      const joy = ease(time, AT.five, 0.3);
      let slot = 0;
      for (const [i, desk] of desks.entries()) {
        const up = soft ? ease(time, AT.office - 0.2 + desk.rise, 0.5) : pop(after(time, AT.office - 0.2 + desk.rise, 0.5));
        const sunk = mix(-4.4, 0, up);
        const sway = (k: number) => sin((time + desk.seed * 9) * k);
        // A cubicle, tugged by its balloons before it lets go.
        const flown = time - desk.wallAt;
        const tug = ease(time, desk.wallAt - 0.35, 0.35) * 0.12;
        const high = drift(flown, 17 + 4 * desk.seed, 0.9);
        const loose = ease(time, desk.wallAt, 1.4);
        at.set(desk.x + 0.9 * sway(0.8) * loose, sunk + high, desk.z);
        spin.setFromEuler(euler.set(desk.lean * loose * 0.6 - tug, desk.spin * loose * 0.35 * max(0, flown), desk.lean * loose + 0.05 * sway(1.4) * loose));
        walls.setMatrixAt(i, matrix.compose(at, spin, size.setScalar(SIZE)));
        for (let b = 0; b < 3; b++) {
          const full = pop(after(time, desk.wallAt - 0.75 + b * 0.14, 0.4)) * (1.25 + 0.2 * b);
          tie.set((b - 1) * 1.45, 1.65, b === 1 ? -0.75 : 0.7).applyMatrix4(matrix);
          at.set(desk.x + (b - 1) * 1.7 + 0.9 * sway(0.8) * loose + 0.3 * sway(1.7 + b), sunk + high + 6.6 + (b % 2) * 1.7 + full * 0.4, desk.z + (b - 1) * 0.6);
          balloons.set(slot++, tie, at, full);
        }

        const off = time - desk.chairAt;
        const away = drift(off, 9 + 5 * desk.seed, 1.4);
        const free = ease(time, desk.chairAt, 0.9);
        at.set(desk.x + 1.2 * sway(1.1) * free, sunk + away, desk.z + 1.55 + free * 1.8);
        spin.setFromEuler(euler.set(0.3 * free * sway(1.3), PI + desk.spin * max(0, off) * 1.4, 0.35 * free * sway(1.7)));
        chairs.setMatrixAt(i, matrix.compose(at, spin, size.setScalar(SIZE)));
        const full = pop(after(time, desk.chairAt - 0.45, 0.35)) * 0.95;
        tie.set(0, 1.25, -0.33).applyMatrix4(matrix);
        at.copy(tie).add(size.set(0.4 * sway(2), 3.3, 0));
        balloons.set(slot++, tie, at, full);

        // They work until five; then they are up, and by dark they are the front of the crowd.
        const risen = clamp01(joy * 1.4 - 0.4 * desk.seed);
        const run = max(0, time - AT.tonight - 0.7 - 0.5 * desk.seed);
        const going = ease(time, AT.tonight + 0.5 + 0.5 * desk.seed, 0.5);
        const typing = (k: number) => 0.1 * Math.abs(sin(beat * PI * 2 + k + i));
        const jump = cheer(beat + desk.seed * 0.3, risen);
        const legs = going > 0 ? jog(beat * 1.5 + desk.seed * 2, going) : null;
        const pose: Pose = {
          lift: (jump.lift ?? 0) * 2.2 * risen,
          body: [mix(0.1, 0, risen), 0, risen * 0.08 * sin(beat * PI + i)],
          neck: [mix(0.2, -0.2, risen), 0, 0.05 * sin(beat * PI * 0.5 + i)],
          armL: [mix(-0.62 - typing(0), -2.75, risen), 0, mix(0.12, -0.32 + 0.2 * sin(beat * PI * 2), risen)],
          armR: [mix(-0.62 - typing(1.6), -2.75, risen), 0, mix(-0.12, 0.32 + 0.2 * sin(beat * PI * 2), risen)],
          forearmL: [mix(-0.98 + typing(0), -0.3, risen), 0, 0.1],
          forearmR: [mix(-0.98 + typing(1.6), -0.3, risen), 0, -0.1],
          thighL: legs?.thighL ?? [mix(-1.5, 0, risen), 0, -0.08],
          thighR: legs?.thighR ?? [mix(-1.5, 0, risen), 0, 0.08],
          shinL: legs?.shinL ?? [mix(1.42, 0, risen), 0, 0],
          shinR: legs?.shinR ?? [mix(1.42, 0, risen), 0, 0],
        };
        const turn = PI + going * PI * (desk.x < 0 ? 1 : -1) * 0.92;
        clerks.set(
          i,
          { x: desk.x, y: sunk - 0.05 + 0.5 * SIZE * max(0, sin(PI * risen)) * 0.4, z: Math.min(47 - 6 * desk.seed, desk.z + 1.5 + run * 9), turn, size: mix(0.86 * SIZE, 1.1, ease(run, 0.2, 1.8)), color: colors[i % colors.length] },
          pose,
        );
      }

      const calm = ease(time, AT.right, 0.4);
      const glad = ease(time, AT.right, 0.5);
      for (let k = 0; k < PANIC; k++) {
        const i = k;
        const leave = max(0, time - AT.tonight - 0.4);
        const grown = mix(SIZE, 1.1, ease(leave, 0.3, 2));
        const skin = colors[(k * 3 + 2) % colors.length];
        const bob = cheer(beat + k * 0.2, glad);
        if (k === 0) {
          // The prophet. Same sign, other side.
          doomed.set(
            i,
            { x: -8 - 4.6 * leave, y: 0, z: 28 + 3 * ease(time, AT.right + 0.2, 0.7) + Math.min(12, leave * 3.6), turn: 0.12, size: mix(SIZE, 1.35, ease(leave, 0.3, 2)), color: skin },
            { ...bob, neck: [-0.05, 0.15 * sin(beat * PI * 0.5), 0], armL: [0.1, 0, -0.25], armR: [-1.9 - 0.12 * sin(beat * PI), 0, 0.2], forearmL: [-0.4, 0, 0], forearmR: [-0.5, 0, 0] },
          );
          doomed.joint(i, 'forearmR', inner);
          sign.position.setFromMatrixPosition(inner).add(size.set(-0.45, 0.55, 0.35));
          sign.scale.setScalar(mix(1, 0.7, ease(leave, 0.3, 2)));
          sign.rotation.set(0, 0.12 + PI * (soft ? ease(time, AT.right + 0.35, 0.5) : pop(after(time, AT.right + 0.35, 0.5))), 0.07 * sin(beat * PI));
          continue;
        }
        // The others run in circles until they are told there's no need.
        const lap = time * (1.5 + 0.16 * k) + k * 1.7;
        const [cx, cz, r] = [
          [5.2, 24, 2.7],
          [5.6, 24.6, 2.4],
          [-9.5, 19, 2.2],
          [11.5, 18, 2],
        ][k - 1];
        const stop = AT.right + 0.1 * k;
        const held = Math.min(time, stop) * (1.5 + 0.16 * k) + k * 1.7;
        const swing = time < stop ? lap : held;
        const step = jog(beat * 2 + k * 0.6);
        const turn = -swing;
        doomed.set(
          i,
          { x: cx + Math.cos(swing) * r, y: 0, z: Math.min(46 - k, cz + Math.sin(swing) * r + leave * 8), turn: mix(turn, Math.round(turn / (2 * PI)) * 2 * PI, calm), size: grown, color: skin },
          calm > 0.5 ? bob : { ...step, armL: [-2.7 + 0.3 * sin(beat * PI * 4), 0, -0.3], armR: [-2.7 - 0.3 * sin(beat * PI * 4), 0, 0.3], forearmL: [-0.4, 0, 0], forearmR: [-0.4, 0, 0] },
        );
      }

      for (let i = 0; i < people; i++) {
        if (i < desks.length) clerks.joint(i, 'body', matrix).multiply(worn);
        else doomed.joint(i - desks.length, 'body', matrix).multiply(worn);
        if (i < desks.length && !open) matrix.makeScale(0, 0, 0);
        const seed = (i * 0.37) % 1;
        const off = time - AT.tonight - 0.1 - 0.5 * seed;
        if (off > 0) {
          matrix.decompose(at, spin, size);
          const slow = (1 - Math.exp(-1.6 * off)) / 1.6;
          at.x += (seed - 0.5) * 9 * slow;
          at.y += 15 * slow + 1.5 * off;
          at.z += 3 * slow - run(i) * 9;
          spin.setFromEuler(euler.set(off * (2 + 3 * seed), off * 2.4, off * (4 - 6 * seed)));
          matrix.compose(at, spin, size.multiplyScalar(1.15));
        }
        ties.setMatrixAt(i, matrix);
      }
      function run(i: number) {
        return i < desks.length ? max(0, time - AT.tonight - 0.7 - 0.5 * desks[i].seed) : 0;
      }

      for (const [i, { at: spot, full, when }] of bunch.entries()) {
        const grown = (soft ? ease(time, when, 0.5) : pop(after(time, when, 0.45))) * full;
        const k = clamp01(grown / full);
        at.copy(spot)
          .multiplyScalar(mix(0.25, 1, k))
          .add(crown);
        at.x += 0.35 * sin(time * 1.1 + i);
        at.y += 0.25 * sin(time * 1.4 + i * 2) + 0.6 * ring(time, when, 12, 4);
        tie.copy(crown);
        balloons.set(slot++, tie, at, grown);
      }
      for (const b of far) {
        const since = time - b.when;
        at.set(b.x + 3 * sin(time * 0.4 + b.seed * 20), 1 + drift(since, b.speed, 0.8), b.z);
        balloons.set(slot++, null, at, ease(time, b.when, 0.7) * b.full);
      }
      balloons.commit(night, time > AT.tonight - 0.8);
      clerks.commit();
      doomed.commit();
      for (const mesh of [walls, chairs, ties]) mesh.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      clerks.dispose();
      doomed.dispose();
    },
  };
}
