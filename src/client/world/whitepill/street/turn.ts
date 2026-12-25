import * as THREE from 'three';
import { footprint, lately, type Owner } from '../../concert/owner';
import { buildBalloons } from '../clockout/balloons';
import { buildClock, buildReply, HOME } from '../clockout/clock';
import { buildOffice } from '../clockout/office';
import { AT, drift } from '../clockout/times';
import type { Assets } from '../monuments/assets';
import { flurry } from '../monuments/flurry';
import { after, ease, sin } from '../monuments/motion';
import { PALETTE } from '../act';
import { timeOfBar, type Cue } from '../score';
import { pop } from '../stage/kit';
import { local, world, type Frame } from './plan';
import { aimOf, BUBBLE, CLOCK_Z, OFFICE_Z, type Street } from './shape';
import { breathe } from '../../concert/turns';

/** The balloons the owner hangs from, about the knot their strings meet in, in metres. */
const BUNCH = [
  { at: [0, 5.6, -0.3], full: 1.25 },
  { at: [-1.35, 4.6, -0.5], full: 1 },
  { at: [1.4, 4.4, -0.2], full: 1.05 },
  { at: [-0.5, 4, 0.9], full: 0.85 },
  { at: [0.55, 6.9, 0.4], full: 0.95 },
] as const;
/** Where each friend hangs, seen from the owner. */
export const BERTHS = [
  [-3.1, -4.2, -0.5],
  [3.3, -5, 0.4],
  [-5.6, -9, 1.6],
  [5.4, -10.5, -1.4],
] as const;
const EACH = 2;
/** Of the bar the owner holds, above the eyes and ahead of them, and of the knot above that. */
const BAR = { up: 0.31, ahead: 0.5, half: 0.4, knot: 1.15 };
/** Where the bar is. It turns with whoever hangs from it. */
export const barAt = ({ eye, yaw }: Owner, out: THREE.Vector3) => out.set(eye.x - BAR.ahead * Math.sin(yaw), eye.y + BAR.up, eye.z - BAR.ahead * Math.cos(yaw));

/** 'End of the world? You're absolutely right': everybody runs, the answer lands, and it is only home time. */
export async function buildTurn(assets: Assets, colors: readonly string[]) {
  const { quarry } = assets;
  const group = new THREE.Group();
  const tower = new THREE.Group();
  const floor = new THREE.Group();
  const sky = new THREE.Group();
  const clock = await buildClock(assets);
  await breathe();
  const reply = buildReply(assets);
  await breathe();
  const office = buildOffice(assets, colors);
  clock.group.position.z = CLOCK_Z - HOME.z;
  reply.group.position.z = BUBBLE.z - 11;
  office.heralds.position.z = CLOCK_Z - 5;
  office.group.position.z = OFFICE_Z;
  tower.add(clock.group, reply.group, office.heralds);
  floor.add(office.group);
  await breathe();
  const balloons = buildBalloons(quarry, BUNCH.length + BERTHS.length * EACH);
  const swinging = new THREE.Group();
  const wood = new THREE.Mesh(new THREE.CapsuleGeometry(0.022, BAR.half * 2, 6, 14).rotateZ(Math.PI / 2), quarry.paint({ color: '#b9733a', roughness: 0.45, clearcoat: 0.5, baked: false }));
  const cord = quarry.paint({ color: '#e9d5b0', roughness: 0.9, baked: false });
  swinging.add(wood);
  for (const side of [-1, 1]) {
    const length = Math.hypot(BAR.half * 0.92, BAR.knot);
    const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, length, 6).translate(0, length / 2, 0), cord);
    rope.position.x = side * BAR.half * 0.92;
    rope.rotation.z = side * Math.atan2(BAR.half * 0.92, BAR.knot);
    const whipping = new THREE.Mesh(new THREE.TorusGeometry(0.024, 0.009, 8, 16).rotateY(Math.PI / 2), cord);
    whipping.position.x = rope.position.x;
    swinging.add(rope, whipping);
  }
  sky.add(...balloons.meshes, swinging);
  await breathe();
  const embers = flurry(quarry, { shape: 'spark', count: 420, colors: ['#ff5a1c', '#ff2a10', '#ffb04a'], box: [70, 3, 60], size: 0.11, throw: [1.5, 2], fall: -3.4, over: 5, loop: 5, seed: 1159 });
  const cards = flurry(quarry, { shape: 'paper', count: 300, colors: ['#e8dcc0', '#d9c9a4', PALETTE.wheat], box: [46, 3, 24], size: 0.5, throw: [5, 16], fall: 1.4, over: 0.8, seed: 17 });
  floor.add(cards.mesh);
  tower.add(embers.mesh);
  embers.mesh.position.set(0, 0, -8);
  cards.mesh.position.set(0, 1, 0);
  group.add(tower, floor, sky);

  const crown = new THREE.Vector3();
  const tie = new THREE.Vector3();
  const at = new THREE.Vector3();
  const swing = new THREE.Vector3();
  const step = footprint();
  const put = (on: THREE.Object3D, { x, z, yaw }: Frame) => {
    on.position.set(x, 0, z);
    on.rotation.y = yaw;
  };

  return {
    group,
    show(cue: Cue, owner: Owner, street: Street, doom: number, night: number) {
      const { time, soft } = cue;
      const site = street.find('clock');
      group.visible = Boolean(site);
      if (!site || !street.office) return;
      put(tower, site);
      put(floor, street.office);
      const up = ease(time, site.since, 0.75);
      clock.group.position.y = -34 * (1 - up);
      clock.update(cue, doom, night, aimOf(street));
      reply.update(cue);
      office.heralds.visible = time > site.since + 0.2;
      office.heralds.position.y = -3 * (1 - ease(time, site.since + 0.2, 0.4));
      // The clock's own balloons are drawn with the desks', so they need its crown in their metres.
      world(site, clock.crown(time, crown).setZ(crown.z + clock.group.position.z));
      local(street.office, crown).z -= OFFICE_Z;
      office.update(cue, night, crown);
      embers.set(time - timeOfBar(28), doom);
      cards.set(time - AT.tonight);

      sky.visible = time > AT.tonight - 1.1;
      if (!sky.visible) return;
      // A bunch goes where it is pulled a moment late, and swings.
      swing.set(0, 0, 0);
      lately(time, 0.7, (when, weight) => {
        const { x, z } = (owner.trail.seen(when, step) ?? owner).at;
        swing.x += (x - owner.at.x) * weight;
        swing.z += (z - owner.at.z) * weight;
      });
      swing.clampLength(0, 2.4);
      // Off the end of the ride it stays where they were last seen here.
      const off = street.dropped ?? (time > AT.end ? owner.trail.steps.at(-1) : undefined);
      const gone = off ? drift(time - off.time, 9, 1.2) : 0;
      const [s, c] = [sin(site.yaw), Math.cos(site.yaw)];
      // It comes down to them as it fills, and goes on without them when they let go.
      if (off) tie.copy(off.at).add(at.set(0, owner.eye.y - owner.at.y + BAR.up, 0));
      else barAt(owner, tie);
      tie.y += gone + 3 * (1 - ease(time, AT.tonight - 0.9, 0.8));
      swinging.position.copy(tie);
      swinging.rotation.set(swing.z * 0.12, off ? 0 : owner.yaw, -swing.x * 0.12, 'YXZ');
      tie.y += BAR.knot;
      for (const [
        i,
        {
          at: [x, y, z],
          full,
        },
      ] of BUNCH.entries()) {
        const blown = soft ? ease(time, AT.tonight - 0.8 + i * 0.1, 0.6) : pop(after(time, AT.tonight - 0.8 + i * 0.1, 0.45));
        at.set(tie.x + (x * c + z * s) * blown + swing.x, tie.y + 0.6 + (y - 0.6) * blown + 0.12 * sin(time * 1.6 + i * 2), tie.z + (z * c - x * s) * blown + swing.z);
        balloons.set(i, tie, at, full * blown);
      }
      for (const [i, [x, z, y]] of BERTHS.entries())
        for (let n = 0; n < EACH; n++) {
          const slot = BUNCH.length + i * EACH + n;
          const blown = i < owner.friends.length ? pop(after(time, AT.tonight - 0.6 + i * 0.12 + n * 0.1, 0.45)) : 0;
          tie.set(owner.at.x + x + swing.x * 0.6, owner.at.y + y + 1.75, owner.at.z + z + swing.z * 0.6);
          at.copy(tie).add(swing);
          at.x += (n - 0.5) * 1.5;
          at.y += 3.4 + n * 0.9 + 0.12 * sin(time * 1.5 + i + n);
          balloons.set(slot, tie, at, 0.95 * blown);
        }
      balloons.commit(night, true);
    },
    dispose: () => office.dispose(),
  };
}
