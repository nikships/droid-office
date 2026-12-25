import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Owner } from '../../../concert/owner';
import { FINISHES, painted, type PaintBox } from '../../abundance/paint';
import { dust } from '../../monuments/dust';
import { ease } from '../../monuments/motion';
import type { Move, Performer } from '../../performer';
import type { Cue } from '../../score';
import { clamp01, mix, pop } from '../../stage/kit';
import { ON } from '../times';
import { closed, lowered, RITE, stance, type Stance } from './rite';
import { buildShadow } from './shadow';

const { sin, cos, PI, abs, exp, max, min } = Math;
const TAU = PI * 2;
const POINTS = 8;
/** How high the band of the crown is between its points and at them, where it is one across the middle to its rim. */
const [LOW, HIGH] = [0.4, 1.02];
/** On a head: metres across the middle to the rim, over the eyes, and in front of them. */
const WORN = { radius: 0.215, up: 0.112, ahead: 0.02 };

/** An open ring of gold with its points turned out a little, and pills for jewels. Its foot is at 0, and nothing closes it over whoever is inside. */
function goldsmith(): THREE.BufferGeometry {
  const top = (angle: number) => {
    const to = abs((((angle / TAU) * POINTS) % 1) - 0.5) * 2;
    return LOW + (HIGH - LOW) * to ** 1.7;
  };
  const around = POINTS * 20;
  const rows = 7;
  const wall = (radius: number, out: 1 | -1) => {
    const position: number[] = [];
    const index: number[] = [];
    for (let i = 0; i <= around; i++) {
      const angle = (i / around) * TAU;
      for (let row = 0; row <= rows; row++) {
        const y = top(angle) * (row / rows);
        const r = radius + 0.1 * y * y;
        position.push(sin(angle) * r, y, cos(angle) * r);
        if (i === around || row === rows) continue;
        const a = i * (rows + 1) + row;
        const [b, c, d] = [a + 1, a + rows + 1, a + rows + 2];
        index.push(...(out > 0 ? [a, c, b, b, c, d] : [a, b, c, b, d, c]));
      }
    }
    return { position, index };
  };
  const [outside, inside] = [wall(1, 1), wall(0.93, -1)];
  const count = outside.position.length / 3;
  const index = [...outside.index, ...inside.index.map((i) => i + count)];
  // The cut edge along the top, and the foot.
  for (let i = 0; i < around; i++)
    for (const row of [0, rows]) {
      const [a, b] = [i * (rows + 1) + row, (i + 1) * (rows + 1) + row];
      index.push(...(row ? [a, b, a + count, b, b + count, a + count] : [a, a + count, b, b, a + count, b + count]));
    }
  const band = new THREE.BufferGeometry();
  band.setAttribute('position', new THREE.Float32BufferAttribute([...outside.position, ...inside.position], 3));
  band.setIndex(index);
  band.computeVertexNormals();

  const gold = PILLS.gold;
  const parts = [painted(band, gold)];
  const add = (geometry: THREE.BufferGeometry, finish: Parameters<typeof painted>[1]) => {
    parts.push(painted(geometry, finish, 1));
    geometry.dispose();
  };
  // A roll of gold round the foot, which is all they see of it once it is on their head, a cord over the lining, and one round the outside.
  for (const [radius, y, thick] of [
    [0.965, 0.0, 0.062],
    [0.925, 0.35, 0.026],
    [1.012, 0.35, 0.03],
  ])
    add(new THREE.TorusGeometry(radius, thick, 10, 144).rotateX(PI / 2).translate(0, y, 0), gold);
  const lining = new THREE.CylinderGeometry(0.922, 0.918, 0.35, 96, 1, true).translate(0, 0.175, 0);
  lining.index!.array.reverse();
  lining.attributes.normal.array.forEach((n, i, all) => void (all[i] = -n));
  add(lining, FINISHES.Velvet);
  const jewels = [PILLS.red, PILLS.white, PILLS.blue, PILLS.white];
  for (let i = 0; i < POINTS; i++) {
    const point = (i / POINTS) * TAU;
    const r = 1 + 0.1 * HIGH * HIGH - 0.03;
    add(new THREE.SphereGeometry(0.082, 18, 12).translate(sin(point) * r, HIGH + 0.05, cos(point) * r), FINISHES.White);
    // Each jewel is half a colour and half white, and lies in the band under its point, seen from both sides.
    for (const half of [0, 1]) {
      const capsule = new THREE.SphereGeometry(0.075, 16, 12, 0, TAU, 0, PI / 2);
      const barrel = new THREE.CylinderGeometry(0.075, 0.075, 0.09, 16, 1, true).translate(0, -0.045, 0);
      for (const piece of [capsule, barrel])
        add(
          piece
            .translate(0, 0.09, 0)
            .rotateZ(half ? PI / 2 : -PI / 2)
            .translate(0, 0.18, 0.985)
            .rotateY(point),
          half ? PILLS.white : jewels[i % jewels.length],
        );
    }
    const between = point + PI / POINTS;
    add(new THREE.SphereGeometry(0.05, 14, 10).translate(sin(between) * 1.0, 0.18, cos(between) * 1.0), gold);
  }
  band.dispose();
  const whole = mergeGeometries(parts)!;
  for (const part of parts) part.dispose();
  return whole;
}
const PILLS = { gold: ['#ffb93e', 0.2, 1, 0, 0], red: ['#d8201c', 0.16, 0, 0, 0], blue: ['#2468c8', 0.16, 0, 0, 0], white: ['#fff6e6', 0.16, 0, 0, 0] } as const;

/** How high it jumps on its way round the castle, against its own size. */
const LEAP = 0.42;

/** What it does and since when. */
const PART: readonly (readonly [from: number, move: Move, over: number])[] = [
  [0, 'bear', 1],
  [RITE.lowers, 'crown', RITE.on - RITE.lowers],
  [RITE.bows, 'homage', 0.45],
  [RITE.rises, 'astride', 0.8],
];

/** The headliner comes up behind the wall as tall as a tower, takes off its crown and puts it on whoever stands in the castle. */
export function buildCoronation(box: PaintBox, performer: Performer) {
  const group = new THREE.Group();
  const crown = new THREE.Mesh(goldsmith(), box.paint(undefined, true));
  crown.castShadow = true;
  const earth = dust({ keep: (material) => (box.shared.add(material), material), sky: box.room.texture }, 1, 1, 60, 71, 2.6, '#e6c07a');
  const shadow = buildShadow(box);
  group.add(crown, earth.mesh, shadow.mesh);
  const giant = performer.group;
  const bones = ['handL', 'middle0L', 'handR', 'middle0R'].map((name) => giant.getObjectByName(name)!);
  const at: Stance = { x: 0, z: 0, yaw: 0, scale: 1, gate: false, air: 0, landed: 0 };
  const [left, right, spare, held, worn, off] = Array.from({ length: 6 }, () => new THREE.Vector3());
  const [facing, turned] = [new THREE.Quaternion(), new THREE.Quaternion()];
  const view = new THREE.Euler(0, 0, 0, 'YXZ');
  const palm = (hand: THREE.Object3D, knuckle: THREE.Object3D, out: THREE.Vector3) => hand.getWorldPosition(out).lerp(knuckle.getWorldPosition(spare), 0.7);

  return {
    group,
    /** Where to look: up at its face while it is about them, or null. */
    face(owner: Owner, time: number, out: THREE.Vector3): THREE.Vector3 | null {
      if (time < RITE.comes || time > ON.drive) return null;
      stance(owner, time, at);
      return out.set(at.x + sin(at.yaw) * 0.2 * at.scale, owner.eye.y + mix(0.17, 0.1, ease(time, RITE.bows, 0.5)) * at.scale, at.z + cos(at.yaw) * 0.2 * at.scale);
    },
    /** When it last came down on its feet outside the wall. */
    landed: (owner: Owner, time: number) => stance(owner, time, at).landed,
    show(cue: Cue, owner: Owner, scene: THREE.Scene, floor: number, sun: THREE.DirectionalLight) {
      const { time } = cue;
      shadow.show(owner, time, floor, sun);
      const here = time > RITE.comes && time < RITE.done;
      if (here !== (giant.parent === scene)) {
        if (here) scene.add(giant);
        else if (giant.parent === scene) scene.remove(giant);
      }
      crown.visible = time > RITE.comes;
      earth.set(-1);
      if (here) {
        stance(owner, time, at);
        const stands = ease(time, RITE.rises, 0.9);
        const over = pop(clamp01((time - RITE.comes) / 0.95));
        // Back a little and down, to see how it looks on them.
        const admires = ease(time, RITE.on + 0.04, 0.4) * (1 - ease(time, RITE.bows, 0.45)) * at.scale;
        giant.scale.setScalar(at.scale);
        giant.rotation.set(0, at.yaw, 0);
        giant.position.set(at.x - sin(at.yaw) * 0.2 * admires, mix(owner.eye.y - 0.9 * at.scale * (1 - over) - 0.17 * admires, 0, stands), at.z - cos(at.yaw) * 0.2 * admires);
        giant.position.y += LEAP * at.scale * at.air;
        let n = PART.length - 1;
        while (time < PART[n][0]) n--;
        const [from, move, takes] = PART[n];
        performer.update(cue, { move, was: PART[max(0, n - 1)][1], blend: clamp01((time - from) / takes), energy: 0.7, sing: true, gaze: owner.eye });
        giant.updateMatrixWorld();
        palm(bones[0], bones[1], left);
        palm(bones[2], bones[3], right);
        held.addVectors(left, right).multiplyScalar(0.5);
        const wide = left.distanceTo(right) / 2 - 0.026 * at.scale;
        // Whatever the pose makes of it, its hands come down exactly on both sides of their head, and draw back from there.
        const holds = lowered(time) * (1 - ease(time, RITE.on + 0.05, 0.6));
        if (holds > 0) {
          off
            .set(owner.eye.x, owner.eye.y + 0.34 * wide, owner.eye.z)
            .sub(held)
            .multiplyScalar(holds);
          giant.position.add(off);
          giant.updateMatrixWorld();
          held.add(off);
        }
        crown.scale.setScalar(wide);
        crown.position.copy(held).y -= 0.3 * wide;
        crown.rotation.set(0, at.yaw, 0);
        earth.set(time - at.landed - 0.05);
        earth.mesh.position.set(at.x, 0, at.z);
        earth.mesh.scale.setScalar(0.55 * at.scale);
      }
      const on = 1 - closed(time);
      if (on <= 0) return;
      // It lands over their eyes, and they push it back up.
      const since = max(0, time - RITE.on);
      const slips = 0.15 * exp(-since * 5) * (1 - 0.25 * sin(min(since * 9, PI)));
      const falling = clamp01(-owner.velocity.y / 14) * 0.05;
      view.set(owner.pitch, owner.yaw, 0);
      facing.setFromEuler(view);
      worn
        .set(0, WORN.up - slips + falling, WORN.ahead)
        .applyQuaternion(facing)
        .add(owner.eye);
      if (on >= 1) {
        crown.position.copy(worn);
        crown.quaternion.copy(facing);
        crown.scale.setScalar(WORN.radius);
        return;
      }
      turned.setFromEuler(crown.rotation);
      crown.position.lerp(worn, on);
      crown.quaternion.copy(turned.slerp(facing, on));
      crown.scale.setScalar(mix(crown.scale.x, WORN.radius, on));
    },
    dispose() {
      if (giant.parent) giant.removeFromParent();
      giant.scale.setScalar(1);
    },
  };
}
export type Coronation = ReturnType<typeof buildCoronation>;
