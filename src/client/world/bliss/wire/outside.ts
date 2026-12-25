import type { Drawing } from './bend';
import { FLOOR as F, Pen, type Spot } from './pen';
import { breathe } from '../../concert/turns';

/** Everything the wire draws while it asks whether you are trying to go outside. */

/** Which way the light travels per metre it falls. Shadows come towards the camera, so each drawing is there twice. */
export const FALL = { x: 0.34, z: 0.72 } as const;
export const BUTTONS = { width: 2.62, height: 3.0, apart: 3.05, face: -0.1, depth: 0.62, travel: 1.15 } as const;

/** The room is drawn round whoever is standing at (0, 1.4), at their own scale. */
export const ROOM = { left: -2.9, right: 2.7, top: 2.75, front: 3.5, back: -1.7 } as const;
export const DOOR = { left: 0.95, right: 2.05, top: 2.2 } as const;
export const SUN = { x: 1.5, y: 2.75, z: -7.5, r: 1.15 } as const;

/** A neck of wire, up off the floor and bent over to see who came in. */
function peek(pen: Pen) {
  pen.curve([-0.5, 0.06, 0], [-0.2, 0.3, 0], [-0.12, 0.8, -0.05], [-0.1, 1.22, 0], [-0.02, 1.46, 0.22]);
  pen.curve([0.12, 1.5, 0.42], [0.2, 1.36, 0.52], [0.12, 1.24, 0.5], [0.0, 1.32, 0.36], [0.06, 1.42, 0.16]);
  pen.curve([0.12, 1.16, -0.02], [0.1, 0.8, -0.05], [0.2, 0.3, 0], [0.5, 0.06, 0]);
  return pen;
}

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

/** Every edge of a room, some of them twice, because the wire is never lifted. */
function room(pen: Pen) {
  const { left, right, top, front, back } = ROOM;
  const by = 2.2 * F;
  pen.line([left, F, front], [left, top, front], [right, top, front], [right, F, front], [right, F, back], [right, top, back]);
  pen.line([right, top, front - by], [right - by, top, front - by], [right - by, top, back], [left, top, back]);
  pen.line([left, top, front - by], [left + by, top, front - by], [left + by, top, back + by], [left, top, back + by], [left, F, back]);
  return pen;
}

function doorway(pen: Pen) {
  pen.line([DOOR.left, F, ROOM.back], [DOOR.left, DOOR.top, ROOM.back], [DOOR.right, DOOR.top, ROOM.back], [DOOR.right, F, ROOM.back]);
  return pen;
}

function sun(pen: Pen) {
  const { x, y, z, r } = SUN;
  const spokes = 9;
  const at = (a: number, d: number): Spot => [x + Math.cos(a) * d, y + Math.sin(a) * d, z];
  const from = -Math.PI / 2;
  pen.curve([x - 0.9, 0.5, z], at(from, r * 1.02)).mark();
  pen.round([x, y, z], r, -90, 270);
  for (let i = 0; i < spokes; i++) {
    const a = from + ((i + 0.5) / spokes) * Math.PI * 2;
    const b = from + ((i + 1) / spokes) * Math.PI * 2;
    pen.curve(at(a, r * 1.2), at((a + b) / 2, r * 1.72), at(b, r * 1.2));
  }
  return pen.mark().curve([x + 0.9, 0.5, z]);
}

/** Up from the desk and off, one hand out to the door. Starts at the back foot. */
function leaving(pen: Pen) {
  pen.curve([-0.28, F, -0.6], [-0.12, 0.05, -0.6]);
  pen.curve([-0.2, 0.14, -0.6], [0.0, 0.52, -0.62], [0.16, 0.92, -0.65], [0.13, 1.2, -0.65], [0.2, 1.46, -0.65], [0.27, 1.54, -0.65]);
  pen.round([0.36, 1.76, -0.65], [0.18, 0.215], 238, -92);
  pen.curve([0.33, 1.48, -0.63], [0.32, 1.4, -0.6], [0.52, 1.22, -0.8], [0.7, 1.2, -1.1], [0.84, 1.3, -1.4], [0.72, 1.16, -1.1], [0.5, 1.13, -0.8], [0.37, 1.16, -0.62]);
  pen.curve([0.33, 0.94, -0.62], [0.52, 0.52, -0.6], [0.5, 0.12, -0.6], [0.54, F, -0.6], [0.74, F, -0.62]);
  return pen;
}

/*
 * Out of doors is drawn on a long strip, and the strip is bent into a ring: whatever is further than STRAIGHT to either
 * side of the drawing's middle ends up behind whoever is looking at it.
 */
function tree(pen: Pen, x: number, high: number) {
  pen.curve([x - 0.1, high * 0.2], [x - 0.08, high * 0.55]);
  const r = high * 0.3;
  const y = high * 0.72;
  for (let i = 0; i <= 5; i++) {
    const a = -Math.PI * 0.62 - (i / 5) * Math.PI * 1.76;
    pen.round([x + Math.cos(a) * r * 0.7, y + Math.sin(a) * r * 0.72], r * 0.5, (a * 180) / Math.PI + 80, (a * 180) / Math.PI - 80);
  }
  return pen.curve([x + 0.08, high * 0.5], [x + 0.12, high * 0.2]);
}
function flower(pen: Pen, x: number, high: number) {
  pen.curve([x - 0.05, high * 0.5], [x, high - 0.2]);
  for (let i = 0; i <= 6; i++) {
    const a = (-90 - i * 60) * (Math.PI / 180);
    const b = a - Math.PI / 6;
    pen.curve([x + Math.cos(b) * 0.3, high + Math.sin(b) * 0.3], [x + Math.cos(b - 0.5) * 0.12, high + Math.sin(b - 0.5) * 0.12]);
  }
  return pen.curve([x + 0.06, high * 0.5]);
}
function kite(pen: Pen, x: number, high: number) {
  pen.curve([x + 0.5, high * 0.4], [x + 0.2, high * 0.75], [x, high - 0.75]);
  pen.line([x - 0.5, high], [x, high + 0.55], [x + 0.5, high], [x, high - 0.72], [x, high + 0.5], [x - 0.42, high], [x + 0.42, high], [x + 0.04, high - 0.74]);
  return pen.curve([x + 0.26, high * 0.74], [x + 0.58, high * 0.4]);
}

function hillsLeft() {
  const pen = new Pen([-30.5, F, 0]);
  pen.curve([-29, 0.7], [-27.4, 1.25], [-26, 0.95], [-24.9, 0.55]);
  tree(pen, -24.2, 2.6).curve([-23.4, 0.35], [-22, 0.2]);
  pen.curve([-20.4, 0.9], [-19, 1.5], [-17.6, 1.1], [-16.6, 0.5]);
  flower(pen, -16, 1.35).curve([-15.6, 0.14], [-15.2, 0.12]);
  pen.curve([-14.2, 0.1], [-13, 0.4], [-11.6, 0.95], [-10.4, 0.7], [-9.7, 0.4]);
  tree(pen, -9.1, 2.2).curve([-8.2, 0.12], [-7, F], [-3.4, F, -1.2]);
  return pen;
}
function hillsRight(pen: Pen) {
  pen.curve([6.2, F, -3], [7.4, 0.5, 0], [8.8, 0.95], [10.2, 0.6], [11, 0.3]);
  flower(pen, 11.5, 1.25).curve([12, 0.12], [13, 0.3], [14.4, 0.8], [15.4, 0.5]);
  kite(pen, 16.6, 3.9).curve([17.4, 0.4], [18.4, 0.7], [20, 1.45], [21.6, 1.1], [22.6, 0.6]);
  tree(pen, 23.4, 2.4).curve([24.2, 0.3], [25, 0.14]);
  pen.curve([26.2, 0.2], [27.6, 0.9], [29, 1.2], [30.4, F]);
  return pen;
}

/** A question mark on the floor, as the camera sees it, and any height you like above it: along the light everything casts the same shadow. */
function thinking() {
  const mark: Spot[] = [];
  const size = 1.25;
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
    const steps = 4200;
    for (let i = 0; i <= steps; i++) {
      const k = i / steps;
      const hold = Math.min(1, k * 14, (1 - k) * 14);
      const swing = k * Math.PI * 2;
      const [u, v] = along(total * k + hold * size * (0.62 * Math.sin(swing * 19) + 0.3 * Math.sin(swing * 7 + 1.3)));
      const high = 3.15 + hold * size * (0.62 * Math.cos(swing * 19 + 0.4) + 0.3 * Math.sin(swing * 10.5));
      // The floor is seen at a slant, so the mark is drawn longer than it is wide.
      list.push([u - FALL.x * high + 0.62, high, -v * 1.9 - 0.1 - FALL.z * high]);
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

/** A question mark standing on the floor at `x`, there and back in one stroke. */
function wonders(pen: Pen, x: number, high: number) {
  const at = (u: number, v: number): Spot => [x + u * high, v * high, 0];
  return pen.curve(at(-0.3, 0.03), at(-0.04, 0.06), at(0, 0.4), at(0.2, 0.62), at(0.2, 0.88), at(-0.02, 1), at(-0.24, 0.84), at(-0.02, 0.985), at(0.19, 0.87), at(0.17, 0.62), at(-0.03, 0.4), at(0.03, 0.05), at(0.3, 0.03));
}
/** The same answer, written along the strip. */
function agrees(pen: Pen, x: number, size: number) {
  const at = (u: number, v: number): Spot => [x + u * size, 0.62 * size + v * size, 0];
  pen.curve(at(-1.1, -0.45), at(-0.98, 0.1), at(-0.93, 0.62), at(-0.78, 0.7), at(-0.7, 0.42), at(-0.56, 0.2), at(-0.36, 0.34), at(-0.2, 0.72));
  pen.curve(at(-0.28, 0.3), at(-0.42, -0.22), at(-0.62, -0.5), at(-0.72, -0.34), at(-0.46, -0.08), at(-0.1, 0.08));
  pen.curve(at(0.12, 0.2), at(0.16, 0.36), at(0.02, 0.4), at(-0.06, 0.2), at(0.04, 0.02), at(0.26, 0.06), at(0.5, 0.3));
  return pen.curve(at(0.58, 0.42), at(0.6, 0.28), at(0.72, 0.12), at(0.62, 0), at(0.46, 0.05), at(0.72, 0), at(0.98, 0.1));
}

export type Outside = Record<'line' | 'peek' | 'working' | 'room' | 'outside' | 'knot' | 'answers' | 'leaning', Drawing & { marks?: number[] }>;

/**
 * "Yes", then "Also yes", in one hand, each on the face of its own button. What is left between them is wound into a
 * spring of a given size, or, without one, reaches out in front of the first button to press it.
 */
function written(spring: number | null) {
  const z = BUTTONS.face + F;
  const [a, b] = [-BUTTONS.apart / 2, BUTTONS.apart / 2];
  const at =
    (x: number, y: number, size: number, face = z) =>
    (...spots: (readonly [number, number])[]): Spot[] =>
      spots.map(([u, v]) => [x + u * size, y + v * size, face]);
  const pen = new Pen([-25, F, 0]);
  for (const x of [-22.6, -18, -13.4, -8.8]) agrees(pen, x, 1.3);
  pen.curve([a - 3.6, F, 0.1], [a - 1.9, F, 0.3]);
  pen.curve([a - 1.42, F, 0.12], [a - 1.16, 0.4, z]);
  const yes = at(a - 0.02, 1.52, 1.06, z);
  pen.curve(...yes([-0.98, 0.1], [-0.93, 0.62], [-0.78, 0.7], [-0.7, 0.42], [-0.56, 0.2], [-0.36, 0.34], [-0.2, 0.72]));
  pen.curve(...yes([-0.28, 0.3], [-0.42, -0.22], [-0.62, -0.5], [-0.72, -0.34], [-0.46, -0.08], [-0.1, 0.08]));
  pen.curve(...yes([0.12, 0.2], [0.16, 0.36], [0.02, 0.4], [-0.06, 0.2], [0.04, 0.02], [0.26, 0.06], [0.5, 0.3]));
  pen.curve(...yes([0.58, 0.42], [0.6, 0.28], [0.72, 0.12], [0.62, 0.0], [0.46, 0.05], [0.72, 0.0], [0.98, 0.1]));
  if (spring === null) pen.curve([a + 1.45, 1.55, 0.7], [a + 1.1, 1.75, 1.35], [a + 0.5, 1.7, 1.4], [a + 0.12, 1.62, 1.0], [a, 1.42, 0.62], [a + 0.2, 1.24, 0.66], [a + 0.7, 1.2, 1.2], [a + 1.3, 1.1, 1.1], [0.1, 1.2, 0.4]);
  else {
    const turns = 4;
    const loops: Spot[] = [];
    for (let i = 0; i <= turns * 12; i++) {
      const turn = (i / 12) * Math.PI * 2;
      loops.push([-0.15 + (0.3 * i) / (turns * 12), 0.95 - Math.cos(turn) * spring, 0.3 + Math.sin(turn) * spring]);
    }
    pen.curve([a + 1.42, 1.1, z + 0.2], ...loops);
  }
  pen.curve([b - 1.4, 1.3, z + 0.03], [b - 1.1, 1.9, z]);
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
  pen.curve([b + 1.12, 0.5, z], [b + 1.42, F, 0.12], [b + 1.9, F, 0.3], [b + 3.6, F, 0.1]);
  for (const x of [8.8, 13.4, 18, 22.6]) agrees(pen, x, 1.3);
  pen.curve([25, F, 0]);
  return pen;
}
/** Wound up, and leaning on the button. Both take the same length of wire, so not a letter moves between them. */
async function answers() {
  const leaning = written(null);
  let low = 0.05;
  let high = 1;
  for (let i = 0; i < 24; i++) {
    await breathe();
    const middle = (low + high) / 2;
    if (written(middle).length < leaning.length) low = middle;
    else high = middle;
  }
  await breathe();
  const wound = written(low).done({ radius: 0.022 });
  await breathe();
  return { answers: wound, leaning: leaning.done({ radius: 0.022 }) };
}

export async function outside(): Promise<Outside> {
  const start = () => new Pen([-2.4, F, 0]);
  const knot = thinking();
  const spots = fitted(knot.spots, 66);
  const wound = new Pen([-27, F, 0]);
  for (const x of [-23.8, -18.4, -12.9, -7.6]) wonders(wound, x, 1.5 + 0.5 * Math.sin(x * 3));
  wound.curve([-4.4, F, 0], [-1.6, 1.2, -1.6], spots[0]).line(...spots.slice(1));
  wound.curve([2, 1.2, -1.6], [4.6, F, 0]);
  for (const x of [7.8, 13.2, 18.5, 24]) wonders(wound, x, 1.5 + 0.5 * Math.sin(x * 3));
  const entering = () => new Pen([ROOM.left - 0.5, F, ROOM.front]);
  const pens = {
    line: new Pen([-1, F, 0]).line([1, F, 0]),
    peek: peek(new Pen([-1.2, F, 0])).line([1.2, F, 0]),
    working: working(start()).line([0.4, F, 0.3]),
    room: doorway(working(room(entering())).line([0.6, F, -0.4])).line([ROOM.right + 0.6, F, ROOM.back]),
    outside: hillsRight(sun(doorway(leaving(hillsLeft())).line([DOOR.right + 0.2, F, ROOM.back - 0.4]))),
  };
  const drawn = {} as Record<keyof typeof pens, ReturnType<Pen['done']>>;
  for (const name of Object.keys(pens) as (keyof typeof pens)[]) {
    await breathe();
    drawn[name] = pens[name].done();
  }
  await breathe();
  return { ...drawn, knot: wound.done({ radius: 0.05 }), ...(await answers()) };
}
