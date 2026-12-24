import * as THREE from 'three';
import { seeded } from '../../whitepill/stage/kit';
import { PALETTE } from '../act';
import type { Cue } from '../score';
import { B, height, LAND } from './fall';
import { buildPanes, CARD, EVERY_WAY, type PaneLight, type Panes, type PaneSpec, ROOMS, roomLight } from './index';
import { LAST } from './last';

/** The light down there: deep blue overhead, and daylight a long way underneath. */
export const depths = (): PaneLight => ({
  sun: new THREE.Vector3(0.16, -0.86, -0.48).normalize(),
  sunColor: new THREE.Color('#ffe9bd').multiplyScalar(1.25),
  zenith: new THREE.Color(PALETTE.sky).multiplyScalar(0.3),
  horizon: new THREE.Color(PALETTE.haze).multiplyScalar(0.42),
  ground: new THREE.Color('#cfe6ff').multiplyScalar(0.9),
  haze: new THREE.Color('#2e6fdc').multiplyScalar(0.62),
  fog: 0.0052,
  glow: 1.12,
  hazeSun: 0.42,
});

/** Half as wide as the canyon is, above the hall and in the cavern under it. */
const NARROW = 19;
const WIDE = 37;
/** Where the hall lies across it, in metres above the ground. */
export const HALL = { top: height(B(4)), bottom: height(B(5)) } as const;
/** The last floor of windows. */
const FLOOR = 16;
/** How far left and right the walls go before they have bent out of sight. */
const REACH = 100;
const BAND = 15;
const TAKES = 0.5;
/** Metres a second the shock of the landing runs. */
const SHOCK = 185;

const { smoothstep } = THREE.MathUtils;
/** The canyon runs left and right of the fall, and each end bends away behind its own wall. */
const middle = (x: number) => Math.sign(x) * 0.0095 * Math.max(0, Math.abs(x) - 16) ** 2;
const lean = (x: number) => 0.019 * Math.max(0, Math.abs(x) - 16);
const wide = (up: number) => NARROW + (WIDE - NARROW) * smoothstep(HALL.bottom + 9 - up, 0, 22);

type Placed = { spec: PaneSpec; at: THREE.Vector3; yaw: number; tip: number; roll: number; goes: number; level: number; part: string };

/** Thousands of windows on two walls with a hundred and eighty metres of air between them, standing on `foot`. */
export async function buildShaft(foot: THREE.Vector3, light: PaneLight, soft: boolean) {
  const random = seeded(2001);
  const top = height(B(0), soft) + 3;
  const wall: Placed[] = [];
  const beats = Array.from({ length: 6 }, (_, i) => ({ at: B(i + 1), up: height(B(i + 1), soft) }));
  const landing = foot.clone();
  for (const side of [-1, 1])
    for (const layer of [0, 1])
      for (let up = -5; up < top; ) {
        const deep = 0.74 + 0.3 * smoothstep(up, 20, top);
        const tall = (3.4 + random() * 2.9) * deep * (layer ? 1.35 : 1);
        for (let x = -REACH - random() * 5; x < REACH; ) {
          const off = Math.max(0, Math.abs(x) - 34) / 60;
          const big = random() < 0.1 ? 1.55 : 1;
          const high = tall * big * (0.84 + 0.26 * random()) * (1 + 0.7 * off);
          const width = high * (1.2 + 0.5 * random());
          const slope = lean(x);
          const out = wide(up + tall / 2) + layer * 6.5 + random() * 3.6 - (big > 1 ? 2.2 : 0) + 2.4 * Math.sin(up * 0.071 + x * 0.05 + side);
          const cos = 1 / Math.hypot(1, slope);
          // Out from the line down the middle, square to it.
          const z = middle(x) + (side * out) / cos;
          const step = width * (layer ? 0.95 : 0.7 + 0.16 * random()) * cos;
          // The last window has the bottom of the far wall to itself.
          const behindLast = side < 0 && up < LAST.height + 6 && Math.abs(x) < LAST.width / 2 + 5 && z < -LAST.away + 7;
          const inHall = up + tall > HALL.bottom - 3 && up < HALL.top + 3 && Math.abs(x) < 21 && Math.abs(z) < 14;
          if (!behindLast && !inHall && !(soft && layer)) {
            const at = new THREE.Vector3(foot.x + x, foot.y + up + tall / 2 + (random() - 0.5) * 0.9, foot.z + z);
            const level = up + tall / 2;
            // Some go with each beat, from whoever is falling outwards. The rest wait for the landing.
            let goes = LAND + at.distanceTo(landing) / SHOCK;
            const beat = beats[Math.floor(random() * 26)];
            if (beat && Math.abs(beat.up - 6 - level) < 34) goes = beat.at + 0.04 + Math.hypot(x, z, level - beat.up) / 110;
            wall.push({
              spec: { width, height: high, room: ROOMS[Math.floor(random() * ROOMS.length)], way: EVERY_WAY[Math.floor(random() * EVERY_WAY.length)], seed: random(), glow: 0.4 + 1.05 * random() ** 0.7 },
              at,
              yaw: (side < 0 ? 0 : Math.PI) + Math.atan(slope) * -1 + (random() - 0.5) * 0.34,
              // Every one leans out a little to be looked into from above.
              tip: -0.1 - 0.16 * random(),
              roll: (random() - 0.5) * 0.06,
              goes,
              level,
              part: Math.abs(x) < 38 ? `${side}${x < 0 ? 'l' : 'r'}` : x < 0 ? 'left' : 'right',
            });
          }
          x += step;
        }
        up += tall * 0.93;
      }

  // The last floor: flat on their backs, tiled right across, and they go from the middle outwards.
  const tiles: Placed[] = [];
  for (let z = -LAST.away + 4; z < WIDE + 6; ) {
    const deep = 6.2 + 2.2 * random();
    for (let x = -58 - 5 * random(); x < 58; ) {
      const across = deep * (1.15 + 0.4 * random());
      const at = new THREE.Vector3(foot.x + x + across / 2, foot.y + FLOOR + (random() - 0.5) * 1.6, foot.z + z + deep / 2);
      tiles.push({
        spec: { width: across - 0.25, height: deep - 0.2, room: ROOMS[Math.floor(random() * ROOMS.length)], way: EVERY_WAY[Math.floor(random() * EVERY_WAY.length)], seed: random(), glow: 1.1 },
        at,
        yaw: 0,
        tip: -Math.PI / 2 + (random() - 0.5) * 0.12,
        roll: (random() - 0.5) * 0.1,
        goes: B(6) - 0.12 + Math.max(0, Math.hypot(at.x - foot.x, at.z - foot.z) - 5) / 62,
        level: FLOOR,
        part: 'floor',
      });
      x += across;
    }
    z += deep;
  }

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const turn = new THREE.Euler();
  const one = new THREE.Vector3(1, 1, 1);
  const tone = new THREE.Color();
  const sum = new THREE.Color();
  const all = [...wall, ...tiles];
  /** What hangs near what, so that rooms can light their neighbours' frames without everyone asking everyone. */
  const cells = new Map<string, Placed[]>();
  const CELL = 9;
  const cell = ({ x, y, z }: THREE.Vector3, dx = 0, dy = 0, dz = 0) => `${Math.floor(x / CELL) + dx},${Math.floor(y / CELL) + dy},${Math.floor(z / CELL) + dz}`;
  for (const pane of all) {
    const key = cell(pane.at);
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key)!.push(pane);
  }
  const lit = (pane: Placed) => {
    sum.setScalar(0);
    for (let i = 0; i < 27; i++)
      for (const other of cells.get(cell(pane.at, (i % 3) - 1, (Math.floor(i / 3) % 3) - 1, Math.floor(i / 9) - 1)) ?? []) {
        const d = other.at.distanceTo(pane.at);
        if (other !== pane && d < 9) sum.add(tone.set(roomLight(other.spec.room)).multiplyScalar(0.9 / (2 + d)));
      }
    return sum.add(tone.set(roomLight(pane.spec.room)).multiplyScalar(0.4));
  };

  const buckets = new Map<string, Placed[]>();
  for (const pane of all) {
    const key = `${pane.part}:${Math.floor(pane.level / BAND)}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key)!.push(pane);
  }
  const box = new THREE.Box3();
  const groups = await Promise.all(
    [...buckets.values()].map(async (placed) => {
      const close = placed.some(({ at }) => Math.hypot(at.x - foot.x, at.z - foot.z) < 46);
      const forms = await Promise.all(
        (close ? (['mid', 'far'] as const) : (['far'] as const)).map(async (detail) => {
          const panes = await buildPanes(
            placed.map((pane) => pane.spec),
            detail,
          );
          panes.schedule(
            placed.map((pane) => pane.goes),
            TAKES,
          );
          placed.forEach((pane, i) => {
            panes.place(i, m.compose(pane.at, q.setFromEuler(turn.set(pane.tip, pane.yaw, pane.roll, 'YXZ')), one));
            panes.spill(i, lit(pane));
          });
          return { detail, panes, cards: detail === 'far' ? panes.asCards() : null };
        }),
      );
      box.setFromPoints(placed.map(({ at }) => at)).expandByScalar(8);
      const around = box.clone();
      const sphere = around.getBoundingSphere(new THREE.Sphere());
      for (const { panes, cards } of forms)
        for (const mesh of [panes.mesh, cards]) {
          if (!mesh) continue;
          mesh.boundingSphere = sphere;
          mesh.frustumCulled = true;
        }
      return { placed, forms, around, flat: CARD.far * Math.max(...placed.map(({ spec }) => spec.height)) };
    }),
  );
  const group = new THREE.Group();
  for (const { forms } of groups) for (const { panes, cards } of forms) group.add(panes.mesh, ...(cards ? [cards] : []));
  const every = groups.flatMap(({ forms }) => forms.map(({ panes }) => panes));
  for (const panes of every) panes.light(light);

  /** Each time the owner closes one, those round it go too. Worked out again only when they have closed another. */
  let closed = '';
  function hurry(taken: readonly { id: number; at: THREE.Vector3; time: number }[]) {
    const key = taken.map(({ id }) => id).join();
    if (key === closed) return;
    closed = key;
    for (const { placed, forms } of groups) {
      const starts = placed.map((pane) => {
        let goes = pane.goes;
        for (const { at, time } of taken) {
          const d = at.distanceTo(pane.at);
          if (d < 9) goes = Math.min(goes, time + d * 0.022);
        }
        return goes;
      });
      for (const { panes } of forms) panes.schedule(starts, TAKES);
    }
  }

  const to = new THREE.Vector3();
  return {
    group,
    every: every as readonly Panes[],
    /** The window on the walls somebody at `eye` is looking at. */
    aim(eye: THREE.Vector3, ahead: THREE.Vector3, time: number): THREE.Vector3 | null {
      let best = 0.985;
      let found: Placed | null = null;
      for (const pane of all) {
        if (pane.goes < time) continue;
        to.subVectors(pane.at, eye);
        const d = to.length();
        const on = to.dot(ahead) / d - d * 0.00012;
        if (on > best) [best, found] = [on, pane];
      }
      return found?.at ?? null;
    },
    update(cue: Cue, eye: THREE.Vector3, taken: readonly { id: number; at: THREE.Vector3; time: number }[], gusts: readonly { at: THREE.Vector3; age: number }[]) {
      hurry(taken);
      for (const { placed, forms, around, flat } of groups) {
        const away = around.distanceToPoint(eye);
        const over = cue.time > LAND + 1.6 || placed.every(({ goes }) => goes + TAKES < cue.time);
        const wanted = forms.length > 1 && away < 30 ? 'mid' : 'far';
        for (const { detail, panes, cards } of forms) {
          const shown = !over && detail === wanted;
          const plain = !!cards && away > flat;
          panes.mesh.visible = shown && !plain;
          // What is near hides most of what is far, so it is drawn first.
          panes.mesh.renderOrder = -20 + Math.min(18, Math.floor(away / 12));
          if (cards) {
            cards.visible = shown && plain;
            cards.renderOrder = panes.mesh.renderOrder;
          }
          if (!shown) continue;
          panes.gusts(gusts);
          panes.update(cue);
        }
      }
    },
    dispose() {
      for (const panes of every) panes.dispose();
      group.clear();
    },
  };
}
