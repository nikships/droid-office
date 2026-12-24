import { type Drawing, LENGTH } from './bend';
import { FLOOR as F, Pen, type Spot } from './pen';

/** Everything the wire draws while it asks whether you are trying to go outside. */

/** Which way the light travels per metre it falls. Shadows come towards the camera, so each drawing is there twice. */
export const FALL = { x: 0.34, z: 0.72 } as const;
export const BUTTONS = { width: 2.62, height: 3.0, apart: 3.05, face: -0.1, depth: 0.62, travel: 1.15 } as const;

const ROOM = { left: -2.75, right: 2.55, top: 2.75, front: 0.95, back: -1.7 } as const;
const DOOR = { left: 0.98, right: 1.98, top: 2.12 } as const;
const SUN = { x: 1.08, y: 1.36, z: -5.6, r: 0.46 } as const;

/** Somebody at a desk, in profile, starting at the chair's back foot and ending at its front one. */
function working(pen: Pen) {
  pen.line([-1.36, F, -0.24], [-1.22, 0.47, -0.24]);
  pen.curve([-1.27, 0.75, -0.24], [-1.38, 1.02, -0.2], [-1.4, 1.1, -0.08], [-1.37, 1.0, 0.06], [-1.26, 0.72, 0.1], [-1.2, 0.5, 0.06]);
  pen.curve([-1.06, 0.53, 0], [-1.13, 0.72, 0], [-1.11, 0.94, 0], [-0.98, 1.12, 0], [-0.9, 1.2, 0]);
  pen.round([-0.8, 1.41, 0], [0.18, 0.215], 238, -92);
  pen.curve([-0.86, 1.13, 0.02], [-0.92, 1.03, 0.08], [-0.88, 0.82, 0.18], [-0.72, 0.76, 0.2], [-0.5, 0.86, 0.17], [-0.34, 0.88, 0.14]);
  pen.line([-0.08, 0.84, 0.1], [0.13, 1.24, 0.02], [-0.08, 0.83, -0.12], [-0.52, 0.82, -0.12], [-0.52, 0.76, -0.12], [0.62, 0.76, -0.16], [0.62, F, -0.16]);
  pen.curve([0.2, F, 0.02], [-0.16, F, 0.05]);
  pen.curve([-0.24, 0.09, 0.05], [-0.42, 0.1, 0.05], [-0.44, 0.3, 0.05], [-0.4, 0.56, 0.05], [-0.62, 0.64, 0.06], [-1.0, 0.55, 0.1]);
  pen.line([-1.18, 0.47, 0.24], [-0.74, 0.47, 0.24], [-0.68, F, 0.24]);
  return pen;
}

function room(pen: Pen) {
  const { left, right, top, front, back } = ROOM;
  pen.line([left, F, front], [left, top, front], [right, top, front], [right, F, front], [right, F, back], [right, top, back], [left, top, back], [left, F, back]);
  return pen;
}
const enter = () => new Pen([ROOM.left - 0.5, F, ROOM.front]);

function doorway(pen: Pen) {
  pen.line([DOOR.left, F, ROOM.back], [DOOR.left, DOOR.top, ROOM.back], [DOOR.right, DOOR.top, ROOM.back], [DOOR.right, F, ROOM.back]);
  return pen;
}

function sun(pen: Pen) {
  const { x, y, z, r } = SUN;
  const spokes = 11;
  const at = (a: number, d: number): Spot => [x + Math.cos(a) * d, y + Math.sin(a) * d, z];
  const from = -Math.PI / 2;
  pen.curve([x - 1.6, F, z], [x - 0.5, F + 0.05, z], at(from, r * 1.05));
  pen.round([x, y, z], r, -90, 270);
  for (let i = 0; i < spokes; i++) {
    const a = from + ((i + 0.5) / spokes) * Math.PI * 2;
    const b = from + ((i + 1) / spokes) * Math.PI * 2;
    pen.curve(at(a, r * 1.28), at((a + b) / 2, r * 1.95), at(b, r * 1.28));
  }
  pen.curve([x + 0.5, F + 0.05, z], [x + 1.6, F, z]);
  return pen;
}

/** Up from the desk, one hand out to the door. Starts at the back foot. */
function leaving(pen: Pen) {
  pen.curve([-0.28, F, -0.6], [-0.12, 0.05, -0.6]);
  pen.curve([-0.2, 0.14, -0.6], [0.0, 0.52, -0.62], [0.16, 0.92, -0.65], [0.13, 1.2, -0.65], [0.2, 1.46, -0.65], [0.27, 1.54, -0.65]);
  pen.round([0.36, 1.76, -0.65], [0.18, 0.215], 238, -92);
  pen.curve([0.33, 1.48, -0.63], [0.32, 1.4, -0.6], [0.52, 1.22, -0.8], [0.78, 1.2, -1.1], [0.96, 1.3, -1.4], [0.8, 1.16, -1.1], [0.5, 1.13, -0.8], [0.37, 1.16, -0.62]);
  pen.curve([0.33, 0.94, -0.62], [0.52, 0.52, -0.6], [0.5, 0.12, -0.6], [0.54, F, -0.6], [0.74, F, -0.62]);
  return pen;
}

/** The desk with nobody at it, as they left it. */
function empty(pen: Pen) {
  pen.line([-1.66, F, -0.24], [-1.52, 0.47, -0.24]);
  pen.curve([-1.57, 0.75, -0.24], [-1.68, 1.02, -0.2], [-1.7, 1.1, -0.08], [-1.67, 1.0, 0.06], [-1.56, 0.72, 0.1], [-1.5, 0.48, 0.1]);
  pen.line([-1.04, 0.47, 0.2], [-0.98, F, 0.2], [-0.5, F, 0.1], [-0.52, 0.76, 0.1], [-0.52, 0.82, 0.08], [-0.3, 0.83, 0.05], [-0.09, 1.22, 0], [-0.3, 0.82, -0.1], [0.62, 0.8, -0.16], [0.62, F, -0.16]);
  return pen;
}

/** A question mark on the floor, as the camera sees it, and any height you like above it: along the light everything casts the same shadow. */
function thinking() {
  const mark: Spot[] = [];
  const size = 1.02;
  const put = (x: number, y: number) => mark.push([x * size, y * size]);
  for (let i = 0; i <= 40; i++) {
    const a = ((165 - (255 * i) / 40) * Math.PI) / 180;
    put(Math.cos(a) * 0.78, 0.62 + Math.sin(a) * 0.72);
  }
  for (let i = 1; i <= 24; i++) {
    const k = i / 24;
    put(0.0 - 0.02 * Math.sin(k * 3), -0.1 - 0.62 * k);
  }
  for (let i = 1; i <= 24; i++) {
    const a = ((90 - (380 * i) / 24) * Math.PI) / 180;
    put(-0.02 + Math.cos(a) * 0.13, -0.98 + Math.sin(a) * 0.13);
  }
  const run = [0];
  for (let i = 1; i < mark.length; i++) run.push(run[i - 1] + Math.hypot(mark[i][0] - mark[i - 1][0], mark[i][1] - mark[i - 1][1]));
  const total = run[run.length - 1];
  const along = (d: number): readonly [number, number] => {
    const at = Math.max(0, Math.min(total, d));
    let j = 1;
    while (j < run.length - 1 && run[j] < at) j++;
    const k = (at - run[j - 1]) / (run[j] - run[j - 1] || 1);
    return [mark[j - 1][0] + (mark[j][0] - mark[j - 1][0]) * k, mark[j - 1][1] + (mark[j][1] - mark[j - 1][1]) * k];
  };
  // Loops wander back and forth along the mark while they climb and fall, and lengthen until the wire runs out.
  const spots = (size: number) => {
    const list: Spot[] = [];
    const steps = 2600;
    for (let i = 0; i <= steps; i++) {
      const k = i / steps;
      const hold = Math.min(1, k * 14, (1 - k) * 14);
      const swing = k * Math.PI * 2;
      const [u, v] = along(total * k + hold * size * (0.62 * Math.sin(swing * 13) + 0.3 * Math.sin(swing * 5 + 1.3)));
      const high = 1.72 + hold * size * (0.74 * Math.cos(swing * 13 + 0.4) + 0.34 * Math.sin(swing * 7.5));
      const y = Math.max(0.5, high);
      // The floor is seen at a slant, so the mark is drawn longer than it is wide.
      list.push([u - FALL.x * y + 0.62, y, -v * 1.75 + 1.25 - FALL.z * y]);
    }
    return list;
  };
  return { spots };
}

function fitted(make: (size: number) => Spot[], length: number): Spot[] {
  let low = 0.05;
  let high = 3;
  for (let i = 0; i < 22; i++) {
    const mid = (low + high) / 2;
    const spots = make(mid);
    let sum = 0;
    for (let j = 1; j < spots.length; j++) sum += Math.hypot(spots[j][0] - spots[j - 1][0], spots[j][1] - spots[j - 1][1], (spots[j][2] ?? 0) - (spots[j - 1][2] ?? 0));
    if (sum < length) low = mid;
    else high = mid;
  }
  return make(low);
}

export type Outside = Record<'line' | 'working' | 'room' | 'outside' | 'knot' | 'answers' | 'pressed', Drawing>;

/** "Yes", then "Also yes", in one hand, each on the face of its own button. `down` is how far the first is pushed in. */
function answers(down = 0) {
  const z = BUTTONS.face + F;
  const deep = z - down * BUTTONS.travel;
  const [a, b] = [-BUTTONS.apart / 2, BUTTONS.apart / 2];
  const at =
    (x: number, y: number, size: number, face = z) =>
    (...spots: (readonly [number, number])[]): Spot[] =>
      spots.map(([u, v]) => [x + u * size, y + v * size, face]);
  const pen = new Pen([a - 1.9, F, 0.3]);
  pen.curve([a - 1.42, F, 0.12], [a - 1.16, 0.4, deep]);
  const yes = at(a - 0.02, 1.52, 1.06, deep);
  pen.curve(...yes([-0.98, 0.1], [-0.93, 0.62], [-0.78, 0.7], [-0.7, 0.42], [-0.56, 0.2], [-0.36, 0.34], [-0.2, 0.72]));
  pen.curve(...yes([-0.28, 0.3], [-0.42, -0.22], [-0.62, -0.5], [-0.72, -0.34], [-0.46, -0.08], [-0.1, 0.08]));
  pen.curve(...yes([0.12, 0.2], [0.16, 0.36], [0.02, 0.4], [-0.06, 0.2], [0.04, 0.02], [0.26, 0.06], [0.5, 0.3]));
  pen.curve(...yes([0.58, 0.42], [0.6, 0.28], [0.72, 0.12], [0.62, 0.0], [0.46, 0.05], [0.72, 0.0], [0.98, 0.1]));
  pen.curve([a + 1.42, 1.1, z + 0.06], [0, 0.62, z + 0.12], [b - 1.4, 1.3, z + 0.03], [b - 1.1, 1.9, z]);
  const also = at(b - 0.02, 1.96, 0.8);
  pen.curve(...also([-1.12, 0.04], [-0.86, 0.42], [-0.72, 0.72], [-0.68, 0.4], [-0.62, 0.02], [-0.74, 0.24], [-0.98, 0.26], [-0.7, 0.2], [-0.46, 0.1]));
  pen.curve(...also([-0.24, 0.46], [-0.24, 0.74], [-0.36, 0.7], [-0.36, 0.3], [-0.26, 0.02], [-0.08, 0.1], [0.12, 0.36]));
  pen.curve(...also([0.2, 0.44], [0.22, 0.3], [0.34, 0.12], [0.24, 0.0], [0.1, 0.04], [0.34, 0.01], [0.56, 0.16], [0.66, 0.34]));
  pen.curve(...also([0.8, 0.4], [0.64, 0.38], [0.6, 0.12], [0.78, 0.0], [0.96, 0.18], [0.86, 0.38], [0.78, 0.34], [0.94, 0.28], [1.18, 0.36]));
  const last = at(b - 0.02, 0.98, 0.8);
  pen.curve([b + 1.12, 1.96, z + 0.01], [b + 0.8, 1.6, z + 0.03], [b - 0.76, 1.58, z + 0.03]);
  pen.curve(...last([-1.2, 0.5], [-1.14, 0.16], [-0.92, 0.08], [-0.74, 0.36], [-0.72, 0.44]));
  pen.curve(...last([-0.74, 0.1], [-0.84, -0.4], [-1.02, -0.48], [-1.02, -0.26], [-0.72, 0.0], [-0.4, 0.14]));
  pen.curve(...last([-0.2, 0.26], [-0.18, 0.4], [-0.32, 0.42], [-0.38, 0.2], [-0.26, 0.02], [-0.06, 0.06], [0.16, 0.3]));
  pen.curve(...last([0.26, 0.44], [0.3, 0.28], [0.42, 0.12], [0.32, 0.0], [0.16, 0.05], [0.42, 0.0], [0.7, 0.04], [1.02, 0.06]));
  pen.curve([b + 1.12, 0.5, z], [b + 1.42, F, 0.12], [b + 1.9, F, 0.3]);
  return pen.done({ radius: 0.022 });
}

export function outside(): Outside {
  const start = () => new Pen([-2.4, F, 0]);
  const knot = thinking();
  const spots = fitted(knot.spots, LENGTH - 0.1);
  const wound = new Pen(spots[0]);
  wound.line(...spots.slice(1));
  return {
    line: new Pen([-1, F, 0]).line([1, F, 0]).done(),
    working: working(start()).line([0.4, F, 0.3]).done(),
    room: doorway(working(room(enter())).line([0.6, F, -0.4]))
      .line([ROOM.right + 0.6, F, ROOM.back])
      .done({ left: 0.3 }),
    outside: sun(doorway(leaving(empty(room(enter())))).line([DOOR.right + 0.2, F, ROOM.back - 0.4])).done({ left: 0.3 }),
    knot: wound.done({ radius: 0.05 }),
    answers: answers(),
    pressed: answers(1),
  };
}
