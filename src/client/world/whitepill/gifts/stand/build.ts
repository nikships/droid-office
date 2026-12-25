import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Owner } from '../../../concert/owner';
import { inFlight } from '../../../concert/thrown';
import { atOnce, breathe, inTurns } from '../../../concert/turns';
import { FINISHES, painted, type PaintBox } from '../../abundance/paint';
import { buildRack } from '../../abundance/rack';
import { ease, ring } from '../../monuments/motion';
import type { Cue } from '../../score';
import { clamp01, mix, painted as canvas } from '../../stage/kit';
import { TAU } from '../people';
import { CLOCK, ON } from '../times';
import { BASE, BOOK, CORD, deskAt, GLASS, jolt, knobAt, lampAt, PILL, SHADE, STAND, THROUGH } from './shape';

const { sin, cos, PI, exp, max, hypot } = Math;
type Finish = Parameters<typeof painted>[1];
type Part = readonly [THREE.BufferGeometry, Finish];

function* join(parts: readonly Part[]): Generator<void, THREE.BufferGeometry> {
  const made: THREE.BufferGeometry[] = [];
  for (const [geometry, finish] of parts) {
    yield;
    made.push(painted(geometry.index ? geometry.toNonIndexed() : geometry, finish, 1));
    geometry.dispose();
  }
  const all = mergeGeometries(made)!;
  for (const part of made) part.dispose();
  return all;
}

const joined = (parts: readonly Part[]) => atOnce(join(parts));
const slab = (w: number, h: number, d: number, round: number) => new RoundedBoxGeometry(w, h, d, 4, round);

/** Walnut, with two drawers towards the foot of the bed and a panel towards the pillows, and a mat to land on. */
async function table(): Promise<THREE.BufferGeometry> {
  const { wide, deep } = STAND;
  const parts: Part[] = [
    [slab(2 * wide + 0.7, 0.8, 2 * deep + 0.7, 0.32).translate(0, -0.4, 0), FINISHES.Walnut],
    [slab(2 * wide + 0.4, 0.22, 2 * deep + 0.4, 0.1).translate(0, -0.9, 0), FINISHES.Gold],
    [slab(2 * wide - 0.5, 14, 2 * deep - 0.5, 0.3).translate(0, -7.9, 0), FINISHES.Walnut],
  ];
  // The same front on every side, so that it has none it would rather not show.
  for (const [turn, half, out] of [
    [0, wide, deep],
    [-PI / 2, deep, wide],
    [PI, wide, deep],
    [PI / 2, deep, wide],
  ])
    for (const y of [-3.05, -7.05]) {
      await breathe();
      parts.push([
        slab(2 * half - 1.8, 3.5, 0.6, 0.22)
          .translate(0, y, out - 0.2)
          .rotateY(turn),
        FINISHES.Oak,
      ]);
      parts.push([
        slab(2 * half - 2.9, 2.5, 0.2, 0.09)
          .translate(0, y, out + 0.12)
          .rotateY(turn),
        FINISHES.Walnut,
      ]);
      for (const x of [-0.42 * half, 0.42 * half]) {
        parts.push([
          new THREE.CylinderGeometry(0.72, 0.72, 0.16, 32)
            .rotateX(PI / 2)
            .translate(x, y, out + 0.24)
            .rotateY(turn),
          FINISHES.Gold,
        ]);
        parts.push([new THREE.SphereGeometry(0.52, 28, 18).translate(x, y, out + 0.68).rotateY(turn), FINISHES.Gold]);
      }
    }
  parts.push([new THREE.CylinderGeometry(2.85, 2.95, 0.06, 64), ['#c98d55', 0.95, 0, 0, 0.8]]);
  for (const [i, radius] of [2.55, 1.95, 1.35, 0.7].entries()) parts.push([new THREE.CylinderGeometry(radius, radius, 0.02, 64).translate(0, 0.035 + i * 0.012, 0), [i % 2 ? '#d9c7a6' : '#c9402f', 0.95, 0, 0, 0.9]]);
  return inTurns(join(parts));
}

const [BX, BZ] = (() => {
  const far = hypot(BASE.x, BASE.z);
  return [(BASE.x / far) * 1.9, (BASE.z / far) * 1.9];
})();
/** The bulb hangs a little to one side, so that there is room to drop past it. */
const BULB = new THREE.Vector3(BX, 6.1, BZ);
const across = (y: number) => mix(SHADE.wide, SHADE.narrow, (y - SHADE.low) / (SHADE.high - SHADE.low));

function stem(): THREE.BufferGeometry {
  const profile = [
    [0, 0],
    [1.35, 0],
    [1.4, 0.16],
    [1.1, 0.3],
    [0.62, 0.5],
    [0.95, 0.9],
    [0.9, 1.3],
    [0.36, 1.6],
    [0.2, 1.8],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(BASE.x, 1.6, BASE.z),
    new THREE.Vector3(BASE.x, 3.2, BASE.z),
    new THREE.Vector3(BASE.x * 0.93, 4.4, BASE.z * 0.93),
    new THREE.Vector3(BASE.x * 0.62, 4.95, BASE.z * 0.62),
    new THREE.Vector3(BX, 5.1, BZ),
    new THREE.Vector3(BX, 5.6, BZ),
  ]);
  const parts: Part[] = [
    [new THREE.LatheGeometry(profile, 48).translate(BASE.x, 0, BASE.z), ['#7fc9b0', 0.22, 0, 0, 0.02]],
    [new THREE.TorusGeometry(0.98, 0.09, 12, 48).rotateX(PI / 2).translate(BASE.x, 0.98, BASE.z), FINISHES.Gold],
    [new THREE.TubeGeometry(curve, 60, 0.17, 14), FINISHES.Brass],
    [new THREE.CylinderGeometry(0.36, 0.3, 0.5, 28).translate(BX, 5.55, BZ), FINISHES.Brass],
    // What the shade sits on, and what the cord runs round on.
    [new THREE.TorusGeometry(CORD.round, 0.05, 10, 64).rotateX(PI / 2).translate(0, CORD.top, 0), FINISHES.Brass],
  ];
  const from = new THREE.Vector3(BX, 5.72, BZ);
  for (let i = 0; i < 3; i++) {
    const angle = Math.atan2(BZ, BX) + (i - 1) * 1.15;
    const to = new THREE.Vector3(cos(angle) * across(5.9), 5.9, sin(angle) * across(5.9));
    parts.push([new THREE.TubeGeometry(new THREE.LineCurve3(from, to), 1, 0.05, 8), FINISHES.Brass]);
  }
  return joined(parts);
}

/** Pleated cloth with a braid round both ends and a fringe. */
function shade(box: PaintBox) {
  const { low, high, wide, narrow } = SHADE;
  const cloth = new THREE.CylinderGeometry(narrow, wide, high - low, 288, 4, true);
  const { position } = cloth.attributes;
  for (let i = 0; i < position.count; i++) {
    const [x, z] = [position.getX(i), position.getZ(i)];
    const pleat = 1 + 0.014 * cos(Math.atan2(x, z) * 72);
    position.setXYZ(i, x * pleat, position.getY(i) + (low + high) / 2, z * pleat);
  }
  cloth.computeVertexNormals();
  const paint = (glow: boolean) =>
    canvas(64, 512, (c) => {
      const light = c.createLinearGradient(0, 0, 0, 512);
      for (const [at, color] of glow
        ? ([
            [0, '#7a3a10'],
            [0.45, '#e08a34'],
            [0.72, '#ffc56e'],
            [1, '#c06a24'],
          ] as const)
        : ([
            [0, '#f6d9a4'],
            [1, '#fbe6bd'],
          ] as const))
        light.addColorStop(at, color);
      c.fillStyle = light;
      c.fillRect(0, 0, 64, 512);
      c.fillStyle = glow ? '#8a2c12' : '#ef6a57';
      for (const [y, h] of [
        [34, 26],
        [440, 38],
      ])
        c.fillRect(0, y, 64, h);
    });
  const material = new THREE.MeshStandardMaterial({ map: paint(false), emissiveMap: paint(true), emissive: '#ffffff', emissiveIntensity: 0, side: THREE.DoubleSide, roughness: 0.92, envMap: box.room.texture, envMapIntensity: 0.4 });
  const fringe: Part[] = [
    [new THREE.TorusGeometry(wide, 0.1, 10, 96).rotateX(PI / 2).translate(0, low, 0), FINISHES.Gold],
    [new THREE.TorusGeometry(narrow, 0.09, 10, 96).rotateX(PI / 2).translate(0, high, 0), FINISHES.Gold],
  ];
  for (let i = 0; i < 84; i++) {
    const angle = (i / 84) * TAU;
    fringe.push([new THREE.CapsuleGeometry(0.045, 0.3, 3, 7).translate(sin(angle) * wide, low - 0.26, cos(angle) * wide), i % 2 ? FINISHES.Gold : ['#ef6a57', 0.9, 0, 0, 0.3]]);
  }
  const mesh = new THREE.Mesh(cloth, material);
  mesh.add(new THREE.Mesh(joined(fringe), box.paint()));
  return { mesh, material };
}

function pill(): THREE.BufferGeometry {
  const body = painted(new THREE.CapsuleGeometry(PILL.round, 2 * PILL.long, 16, 48), ['#ef5a45', 0.16, 0, 0, 0], 1);
  const { aPaint, position } = body.attributes;
  const white = new THREE.Color('#fff8ec');
  for (let i = 0; i < position.count; i++) if (position.getY(i) > 0.01) aPaint.setXYZ(i, white.r, white.g, white.b);
  return body.rotateZ(PI / 2).translate(0, PILL.round, 0);
}

function book(box: PaintBox) {
  const [w, d] = BOOK.half;
  const { high } = BOOK;
  const cover: Finish = ['#27477f', 0.62, 0, 0, 0.45];
  const parts: Part[] = [
    [slab(2 * w, 0.12, 2 * d, 0.05).translate(0, 0.06, 0), cover],
    [slab(2 * w, 0.12, 2 * d, 0.05).translate(0, high - 0.06, 0), cover],
    [slab(0.22, high, 2 * d, 0.1).translate(-w + 0.05, high / 2, 0), cover],
    [new THREE.BoxGeometry(0.42, 0.03, 0.9).translate(w - 1.1, 0.5, d - 0.1), ['#ef5a45', 0.8, 0, 0, 0.2]],
  ];
  for (let i = 0; i < 9; i++) parts.push([new THREE.BoxGeometry(2 * w - 0.22 - 0.03 * (i % 2), 0.07, 2 * d - 0.2 - 0.03 * ((i * 2) % 3)).translate(-0.02, 0.155 + i * 0.079, 0), ['#fff3dc', 0.95, 0, 0, 0.15]]);
  const group = new THREE.Group().add(new THREE.Mesh(joined(parts), box.paint()));
  const title = new THREE.Mesh(
    new THREE.PlaneGeometry(2 * w - 0.5, 2 * d - 0.4).rotateX(-PI / 2).translate(0.1, high + 0.004, 0),
    new THREE.MeshStandardMaterial({
      roughness: 0.6,
      envMap: box.room.texture,
      envMapIntensity: 0.5,
      map: canvas(1024, 748, (c) => {
        c.fillStyle = '#27477f';
        c.fillRect(0, 0, 1024, 748);
        c.strokeStyle = c.fillStyle = '#ffcf6b';
        c.lineWidth = 9;
        c.strokeRect(36, 36, 952, 676);
        c.lineWidth = 3;
        c.strokeRect(56, 56, 912, 636);
        c.textAlign = 'center';
        c.font = '700 128px Georgia, "Times New Roman", serif';
        c.fillText('Nine to Five', 512, 330);
        c.font = 'italic 600 58px Georgia, serif';
        c.fillText('and other bedtime stories', 512, 430);
        c.beginPath();
        c.arc(512, 556, 52, 0.6, TAU - 0.6);
        c.arc(540, 556, 34, TAU - 0.9, 0.9, true);
        c.fill();
      }),
    }),
  );
  group.add(title);
  return group;
}

/** The night table: a lamp to drop through, a clock, and the droid with the nine-to-five. */
export async function buildStand(box: PaintBox) {
  const group = new THREE.Group();
  group.position.set(STAND.x, STAND.top, STAND.z);
  const top = new THREE.Mesh(await table(), box.paint(undefined, true));
  await breathe();
  const lamp = new THREE.Mesh(stem(), box.paint());
  await breathe();
  const hat = shade(box);
  await breathe();
  const glow = new THREE.MeshBasicMaterial({ color: '#fff' });
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.52, 32, 22).scale(1, 1.15, 1), glow);
  bulb.position.copy(BULB);
  const light = new THREE.PointLight('#ffb765', 0, 70, 1.4);
  light.position.copy(BULB);

  const cord = new THREE.Group();
  const long = CORD.top - CORD.knob;
  const string = new THREE.Mesh(joined([[new THREE.CylinderGeometry(0.013, 0.013, long, 8).translate(0, -long / 2, 0), FINISHES.Gold]]), box.paint());
  const knob = new THREE.Mesh(
    joined([
      [new THREE.SphereGeometry(0.095, 28, 20), ['#ef4b3c', 0.2, 0, 0.12, 0]],
      [new THREE.CylinderGeometry(0.02, 0.045, 0.08, 16).translate(0, 0.115, 0), FINISHES.Gold],
    ]),
    box.paint(),
  );
  cord.add(string, knob);

  const capsule = new THREE.Mesh(pill(), box.paint(undefined, true));
  capsule.position.set(PILL.x, 0, PILL.z);
  capsule.rotation.y = PILL.yaw;
  const novel = book(box);
  novel.position.set(BOOK.x, 0, BOOK.z);
  novel.rotation.y = BOOK.yaw;
  const tumbler = new THREE.Group();
  tumbler.position.set(GLASS.x, 0, GLASS.z);
  const { round, high } = GLASS;
  const wall = [
    [0, 0.02],
    [round * 0.86, 0.02],
    [round * 0.9, 0.12],
    [round, high],
    [round - 0.1, high],
    [round * 0.8, 0.34],
    [0, 0.3],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  const glass = new THREE.Mesh(new THREE.LatheGeometry(wall, 56), box.glass);
  glass.renderOrder = 2;
  const water = new THREE.Mesh(new THREE.CylinderGeometry(round * 0.93, round * 0.8, 2.5, 48).translate(0, 1.6, 0), box.water);
  const rim = new THREE.Mesh(joined([[new THREE.TorusGeometry(round - 0.05, 0.05, 10, 64).rotateX(PI / 2).translate(0, high, 0), ['#eefaff', 0.08, 0, 0.12, 0]]]), box.paint());
  tumbler.add(water, glass, rim);

  const rack = await buildRack(box);
  const office = new THREE.Group().add(rack.group);
  group.add(top, lamp, hat.mesh, bulb, light, cord, capsule, novel, tumbler, office);
  group.traverse((node) => {
    if (node instanceof THREE.Mesh && node.material !== box.glass && node !== bulb) node.castShadow = node.receiveShadow = true;
  });
  // It is lit from inside, and its shadow would be all over the table.
  hat.mesh.traverse((node) => (node.castShadow = false));
  const knobIs = new THREE.Vector3();
  const [on, off] = [new THREE.Color(3.2, 2.2, 1.15), new THREE.Color(0.32, 0.28, 0.24)];

  return {
    group,
    show(cue: Cue, owner: Owner) {
      const { time, beat } = cue;
      group.visible = time > ON.leap;
      if (!group.visible) return;
      const shaken = (late: number) => jolt(owner, time, late);
      for (const [thing, late] of [
        [capsule, 0.09],
        [novel, 0.12],
        [tumbler, 0.15],
      ] as const)
        thing.position.y = 0.55 * shaken(late);
      capsule.rotation.x = 0.35 * ring(time, ON.table + 0.09, 7, 2.2);
      water.rotation.z = 0.05 * ring(time, ON.table + 0.12, 11, 1.4);
      water.rotation.x = 0.04 * ring(time, ON.table + 0.12, 9, 1.4);

      // They came through it.
      const swung = ring(time, THROUGH, 10, 2.4);
      hat.mesh.rotation.set(0.05 * swung, 0, 0.07 * swung);
      hat.mesh.scale.set(1 + 0.05 * swung, 1 - 0.03 * swung, 1 + 0.05 * swung);

      const { lit, claps, gone } = lampAt(owner, time);
      const warm = ease(time, ON.being - 1.2, 1.4);
      light.intensity = lit ? 90 * warm : 0;
      hat.material.emissiveIntensity = lit ? mix(0.12, 0.95, warm) : 0;
      glow.color.copy(off).lerp(on, lit ? warm : 0);

      const desk = deskAt(owner, time);
      const pull = owner.deeds.last('cord');
      cord.visible = true;
      knobAt(desk ?? { at: STAND_AT, yaw: 0 }, knobIs);
      cord.position.set(knobIs.x - STAND.x, CORD.top, knobIs.z - STAND.z);
      const tugged = pull ? exp(-(((time - pull.time - 0.07) / 0.06) ** 2)) : 0;
      const sway = (pull ? 0.12 * ring(time, pull.time + 0.12, 7, 1.6) : 0) + 0.16 * ring(time, ON.table, 6, 1.2);
      cord.rotation.set(sway, 0, 0.6 * sway + 0.012 * sin(time * 1.9));
      string.scale.y = 1 + (0.34 * tugged) / long;
      knob.position.y = -long - 0.34 * tugged;

      office.visible = Boolean(desk);
      if (!desk) return;
      office.position.set(desk.at.x - STAND.x, 0, desk.at.z - STAND.z);
      office.rotation.y = desk.yaw;
      // Whatever hits it makes it hop.
      const hit = inFlight(owner.deeds, cue)
        .flatMap(({ at, hits }) => hits.filter((one) => one.at.distanceTo(desk.at) < 2.8).map(({ after }) => time - at - after))
        .find((age) => age >= 0 && age < 0.5);
      office.position.y = 0.4 * shaken(0.05) + (hit === undefined ? 0 : 0.35 * sin((hit / 0.5) * PI));
      const punch = clamp01(0.5 + (time - ON.punch) / 1.3);
      const beats = claps === null ? 0 : claps === ON.cord ? 2 : 1;
      const meet = (at: number) => exp(-(((time - at) / 0.075) ** 2));
      const half = ON.wink - ON.punch;
      rack.pose(1, cue, {
        arrive: ease(time, CLOCK + 0.1, 1.5),
        punch: time < ON.punch - 0.65 ? 0 : punch,
        proud: ease(time, ON.punch + 0.55, 0.4),
        wink: time > ON.wink && time < ON.wink + 0.6 ? 1 : 0,
        clap: claps === null ? 0 : ease(time, claps - (beats === 2 ? 0.62 : 0.24), 0.2) * (1 - ease(time, claps + 0.12, 0.2)),
        meet: claps === null ? 0 : max(meet(claps), beats === 2 ? meet(claps - half / 3) : 0),
      });
      if (time > gone) rack.group.scale.setScalar(1);
      office.rotation.z = 0.02 * sin(beat * PI) * ease(time, ON.wink, 0.3);
    },
    dispose: () => rack.dispose(),
  };
}
const STAND_AT = new THREE.Vector3(STAND.x, STAND.top, STAND.z);
