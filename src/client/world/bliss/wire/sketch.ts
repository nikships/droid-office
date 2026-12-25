import * as THREE from 'three';
import { Line } from '../../concert/rides';
import { sung, timeOfBar } from '../score';

/** Everything the line draws while it takes the owner outside, how it carries them, and when. Metres; they come in at the origin and go along -z. */

const ASK = "It looks like you're trying to go outside";
const HELP = 'Would you like help';
export const T = {
  comes: timeOfBar(16) + 0.4,
  /** Nose to nose. */
  sees: timeOfBar(17) + 0.12,
  taps: timeOfBar(17.25),
  desk: sung(ASK, 'It'),
  /** Round behind them and under their feet. */
  scoops: sung(ASK, 'looks') - 0.1,
  on: sung(ASK, 'like') - 0.13,
  room: sung(ASK, "you're") - 0.08,
  door: sung(ASK, 'trying'),
  over: sung(ASK, 'to') - 0.06,
  out: sung(ASK, 'outside'),
  climbs: timeOfBar(19) + 0.24,
  top: timeOfBar(20) - 0.22,
  silence: timeOfBar(20),
  would: sung(HELP, 'Would'),
  you: sung(HELP, 'you'),
  like: sung(HELP, 'like'),
  help: sung(HELP, 'help'),
  leaps: timeOfBar(20.75) - 0.84,
  press: timeOfBar(20.75),
  breaks: timeOfBar(20.75) + 0.05,
} as const;

/** Half the thickness of the line they ride, and of the ones it draws with. */
export const THICK = { rail: 0.3, figure: 0.2, word: 0.27 } as const;
export const DOOR = { z: -36, half: 2.4, high: 8.6 } as const;
export const SUN = { at: new THREE.Vector3(9, 19, -150), r: 13 } as const;
/** Each as big as a house. They stand on the page and go down by `travel` when somebody lands on one. */
export const BUTTONS = { width: 12.4, long: 13, high: 6.4, apart: 14.2, z: -84, travel: 3 } as const;
/** A box of paper round the desk, that folds up out of the page and falls open again. */
export const ROOM = { half: 11, high: 14, front: 9 } as const;

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const { rail: R } = THICK;
/** Nose to nose with whoever came in; under their feet; between the face and the screen; through the door; the foot, the top and the end of the question mark. */
const MARKS = { looks: v(-0.35, 2.35, -2.05), on: v(0.5, R, -0.2), over: v(0.9, 5.4, -17), out: v(0, 1.5, DOOR.z), foot: v(0, 1.3, -51.6), top: v(-0.7, 13.1, -53.4) } as const;
export const rail = new Line([
  v(-30, R, -44),
  v(-19, R, -29),
  v(-9, R, -19),
  v(-5.2, R, -10),
  v(-3.6, 0.75, -6),
  v(-2.5, 2.3, -4.2),
  v(-1.3, 3, -2.9),
  MARKS.looks,
  v(-1.5, 1.5, -0.9),
  v(-2.1, 0.7, 0.8),
  v(-1.5, 0.42, 2.4),
  v(-0.2, 0.36, 2.9),
  v(0.6, R, 1.5),
  MARKS.on,
  v(0.9, 0.42, -2.6),
  v(1.5, 1.3, -6.4),
  v(1.5, 3.5, -11.4),
  MARKS.over,
  v(1.1, 4.4, -22),
  v(0.8, 2, -28),
  MARKS.out,
  v(-1.2, 1.1, -42),
  v(-0.7, 0.8, -47.6),
  MARKS.foot,
  v(0, 4, -52.6),
  v(0.1, 6.1, -52.8),
  v(1.5, 7.5, -52.9),
  v(3.1, 9, -53),
  v(3.2, 11, -53.2),
  v(1.7, 12.8, -53.3),
  MARKS.top,
  // On from the top it is a neck, with its head up in front of whoever stands there.
  v(-2, 12.7, -53.9),
  v(-2.9, 12.3, -54.9),
  v(-3, 12.9, -56.3),
  v(-2.2, 14.2, -57),
  v(-1.3, 15, -56.9),
  v(-0.9, 15.15, -56.2),
]);
/** How far along the line each of those is. */
export const S = Object.fromEntries(Object.entries(MARKS).map(([name, at]) => [name, rail.nearest(at)])) as Record<keyof typeof MARKS, number>;

type Key = readonly [time: number, value: number];
/** Runs through some values without ever overshooting one, and rests at both ends. */
export function through(keys: readonly Key[]) {
  const n = keys.length;
  const steep = keys.slice(1).map(([t, y], i) => (y - keys[i][1]) / (t - keys[i][0]));
  const slope = keys.map((_, i) => (i === 0 || i === n - 1 || steep[i - 1] * steep[i] <= 0 ? 0 : (2 * steep[i - 1] * steep[i]) / (steep[i - 1] + steep[i])));
  return (time: number) => {
    if (time <= keys[0][0]) return keys[0][1];
    if (time >= keys[n - 1][0]) return keys[n - 1][1];
    let i = 0;
    while (time > keys[i + 1][0]) i++;
    const long = keys[i + 1][0] - keys[i][0];
    const k = (time - keys[i][0]) / long;
    const [a, b] = [keys[i][1], keys[i + 1][1]];
    return a + (b - a) * k * k * (3 - 2 * k) + long * k * (1 - k) * (slope[i] * (1 - k) - slope[i + 1] * k);
  };
}
/** How far along the line they are, in metres. */
export const rideAt = through([
  [T.on, S.on],
  [T.over, S.over],
  [T.out, S.out],
  [T.climbs, S.foot],
  [T.top, S.top],
]);
/** It runs ahead of them. Up the question mark it is only a neck ahead, held out where they can see it. */
const lead = through([
  [T.on - 0.05, 0.6],
  [T.on + 0.4, 8],
  [T.climbs - 0.45, 9],
  [T.climbs + 0.06, 5],
  [T.top - 0.2, 5],
  [T.silence + 0.05, rail.length - S.top],
]);
const nears = through([
  [T.comes, 2],
  [T.sees, S.looks],
  [T.scoops, S.looks + 0.02],
  [T.on - 0.05, S.on + 0.6],
]);
/** How much of the start of the line has been taken up again, so that it is a thing that goes somewhere and not a road. */
export const startAt = through([
  [T.scoops, 0],
  [T.on, S.on - 13],
  [T.over, S.over - 12],
  [T.out, S.out - 12],
  [T.climbs, S.foot - 10],
  [T.silence - 0.1, S.foot - 1],
]);
/** Where the end of the line has got to, in metres. */
export const tipAt = (time: number) => (time < T.on - 0.05 ? nears(time) : rideAt(time) + lead(time));

export type Paint = { color: string /** 0 for polished, 1 for paint, 2 for light. */; kind: 1 | 2 };
/** One line, drawn from its first point to its last. */
export type Stroke = {
  path: readonly THREE.Vector3[];
  thick: number;
  from: number;
  to: number;
  paint?: Paint;
  /** Written on a button, 0 or 1, and goes where it goes. */
  on?: 0 | 1;
};

const curve = (points: readonly THREE.Vector3[], closed = false) => new THREE.CatmullRomCurve3([...points], closed, 'centripetal').getSpacedPoints(Math.max(24, points.length * 14));
const straight = (...points: THREE.Vector3[]) => {
  // Corners are bent and not cut.
  const out: THREE.Vector3[] = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const [a, b, c] = [points[i - 1], points[i], points[i + 1]];
    const room = Math.min(0.55, a.distanceTo(b) * 0.4, b.distanceTo(c) * 0.4);
    const [p, q] = [a.clone().sub(b).setLength(room).add(b), c.clone().sub(b).setLength(room).add(b)];
    for (let k = 0; k <= 6; k++) out.push(new THREE.QuadraticBezierCurve3(p, b, q).getPoint(k / 6));
  }
  out.push(points[points.length - 1]);
  return out;
};
const round = (x: number, y: number, z: number, rx: number, ry: number, from: number, to: number) =>
  Array.from({ length: 49 }, (_, i) => {
    const a = THREE.MathUtils.degToRad(from + ((to - from) * i) / 48);
    return v(x + Math.cos(a) * rx, y + Math.sin(a) * ry, z);
  });

/** Somebody at a desk, five times as big as anybody. The way past goes between their face and their screen. */
function working(): Stroke[] {
  const k = 5.2;
  const at = (x: number, y: number, z = 0) => v(2 + x * k, Math.max(THICK.figure, y * k), -17 + z * k);
  const chair = [
    ...straight(at(-1.36, 0, -0.24), at(-1.22, 0.47, -0.24)),
    ...curve([at(-1.27, 0.75, -0.24), at(-1.38, 1.02, -0.2), at(-1.4, 1.1, -0.08), at(-1.37, 1, 0.06), at(-1.26, 0.72, 0.1), at(-1.2, 0.47, 0.24)]),
    ...straight(at(-1.15, 0.47, 0.24), at(-0.74, 0.47, 0.24), at(-0.68, 0, 0.24)),
  ];
  const head = round(2 - 0.8 * k, 1.41 * k, -17, 0.18 * k, 0.215 * k, 238, -122);
  const body = [
    ...curve([
      at(0.2, 0, 0.02),
      at(-0.16, 0.02, 0.05),
      at(-0.42, 0.06, 0.05),
      at(-0.44, 0.3, 0.05),
      at(-0.42, 0.54, 0.05),
      at(-0.62, 0.63, 0.05),
      at(-1, 0.56, 0.05),
      at(-1.12, 0.72, 0),
      at(-1.11, 0.94, 0),
      at(-0.98, 1.12, 0),
      at(-0.91, 1.21, 0),
    ]),
    ...head,
  ];
  const arms = curve([at(-0.9, 1.12, 0.02), at(-0.94, 1.0, 0.1), at(-0.86, 0.84, 0.2), at(-0.68, 0.8, 0.21), at(-0.5, 0.85, 0.18), at(-0.36, 0.87, 0.15)]);
  const table = straight(at(-0.5, 0.82, -0.12), at(-0.06, 0.82, -0.12), at(0.13, 1.24, -0.1), at(-0.04, 0.8, -0.1), at(-0.56, 0.76, -0.12), at(0.62, 0.76, -0.12), at(0.62, 0, -0.12));
  const { figure: thick } = THICK;
  return [
    { path: chair, thick, from: T.desk - 0.1, to: T.desk + 0.35 },
    { path: body, thick, from: T.desk, to: T.desk + 0.6 },
    { path: arms, thick, from: T.desk + 0.55, to: T.desk + 0.75 },
    { path: table, thick, from: T.desk + 0.2, to: T.desk + 0.75 },
  ];
}

const YELLOW = { color: '#ffc21a', kind: 2 } as const;
function sun(): Stroke[] {
  const { at, r } = SUN;
  const rays = 11;
  return [
    { path: round(at.x, at.y, at.z, r, r, -90, 270), thick: 0.95, from: T.door - 0.2, to: T.door + 0.2, paint: YELLOW },
    ...Array.from({ length: rays }, (_, i): Stroke => {
      const a = ((i + 0.5) / rays) * Math.PI * 2 - Math.PI / 2;
      const long = i % 2 ? 7.5 : 11;
      return {
        path: [0, 0.5, 1].map((k) => v(at.x + Math.cos(a) * (r * 1.22 + long * k), at.y + Math.sin(a) * (r * 1.22 + long * k), at.z)),
        thick: 0.95,
        from: T.door + 0.15 + 0.04 * (i % 4),
        to: T.door + 0.4 + 0.04 * (i % 4),
        paint: YELLOW,
      };
    }),
  ];
}

const PETALS = ['#ff5d8f', '#4f7dff', '#ffb01f', '#b45cf0', '#ff6f59', '#19b5c9'] as const;
/** Taller than anybody, on both sides of the way to the question mark. They shoot up as the paint gets to them. */
const BLOOMS = [
  [-5.6, -40.5, 5.2],
  [5.2, -43, 6.8],
  [-9.5, -47, 8.2],
  [8.8, -50, 5.4],
  [-6.2, -54.5, 4.6],
  [13.5, -56, 8.8],
  [-14.5, -57, 7],
  [-17.5, -66, 6.6],
  [18.5, -68, 7.4],
  [-24, -78, 11.5],
  [24.5, -82, 10.4],
  [-17, -99, 8.4],
  [16, -103, 9.6],
  [21, -45, 9.6],
  [-22, -43, 8],
  // These two race whoever goes up the question mark, and open at the top of it.
  [-9.6, -64, 16.5],
  [9.2, -63, 15.2],
] as const;
function flowers(): Stroke[] {
  return BLOOMS.flatMap(([x, z, high], i): Stroke[] => {
    const races = high > 12;
    const from = races ? T.climbs + 0.1 : T.out + 0.1 + Math.max(0, (-z - 38) / 62);
    // A tall one takes as long as the climb does.
    const grown = (seconds: number) => from + seconds * (races ? 2.5 : 1);
    const lean = (i % 3) * 0.35 - 0.35;
    const r = high * 0.15;
    const petals = 6;
    const head = v(x + lean, high, z);
    const outline = Array.from({ length: petals * 8 + 1 }, (_, j) => {
      const a = (j / (petals * 8)) * Math.PI * 2;
      const d = r * (0.62 + 0.62 * Math.abs(Math.sin((a * petals) / 2)));
      return v(head.x + Math.cos(a) * d, head.y + Math.sin(a) * d, z + 0.15 * r);
    });
    return [
      { path: curve([v(x - 0.2, 0.05, z), v(x - lean * 0.6, high * 0.4, z), v(x + lean, high - r * 0.62, z)]), thick: races ? 0.26 : 0.13, from, to: grown(0.3), paint: { color: '#2f9e2a', kind: 1 } },
      {
        path: curve([v(x - lean * 0.6, high * 0.36, z), v(x + r, high * 0.44, z + 0.3), v(x + r * 2, high * 0.62, z + 0.4), v(x + r * 1.2, high * 0.52, z + 0.2), v(x - lean * 0.55, high * 0.38, z)]),
        thick: races ? 0.2 : 0.1,
        from: grown(0.12),
        to: grown(0.34),
        paint: { color: '#4fbf33', kind: 1 },
      },
      { path: outline, thick: races ? 0.34 : 0.17, from: grown(0.24), to: grown(0.55), paint: { color: PETALS[i % PETALS.length], kind: 1 } },
      { path: round(head.x, head.y, z + 0.1 * r, r * 0.36, r * 0.36, 0, 360), thick: races ? 0.34 : 0.17, from: grown(0.4), to: grown(0.55), paint: { color: '#ffc21a', kind: 1 } },
    ];
  });
}

export const sideOf = (which: number) => (which ? 0.5 : -0.5) * BUTTONS.apart;
/** In one hand, on top of the buttons, to be read by whoever comes from the question mark. */
function words(): Stroke[] {
  const k = BUTTONS.width / 2.62;
  // Stretched away from whoever reads it at a slant, like writing on a road.
  const long = (BUTTONS.long / 2.62) * 1.12;
  type Point = readonly [number, number];
  const on = (which: 0 | 1, x: number, y: number, size: number, from: number, to: number, points: readonly Point[]): Stroke => ({
    path: curve(points.map(([u, w]) => v(sideOf(which) + (x + u * size) * k, BUTTONS.high + THICK.word * 0.55, BUTTONS.z - (y + w * size) * long))),
    thick: THICK.word,
    from,
    to,
    paint: { color: '#ffffff', kind: 1 },
    on: which,
  });
  const yes: Point[] = [
    [-0.98, 0.1],
    [-0.93, 0.62],
    [-0.78, 0.7],
    [-0.7, 0.42],
    [-0.56, 0.2],
    [-0.36, 0.34],
    [-0.2, 0.72],
    [-0.28, 0.3],
    [-0.42, -0.22],
    [-0.62, -0.5],
    [-0.72, -0.34],
    [-0.46, -0.08],
    [-0.1, 0.08],
    [0.12, 0.2],
    [0.16, 0.36],
    [0.02, 0.4],
    [-0.06, 0.2],
    [0.04, 0.02],
    [0.26, 0.06],
    [0.5, 0.3],
    [0.58, 0.42],
    [0.6, 0.28],
    [0.72, 0.12],
    [0.62, 0],
    [0.46, 0.05],
    [0.72, 0],
    [0.98, 0.1],
  ];
  const also: Point[] = [
    [-1.12, 0.04],
    [-0.86, 0.42],
    [-0.72, 0.72],
    [-0.68, 0.4],
    [-0.62, 0.02],
    [-0.74, 0.24],
    [-0.98, 0.26],
    [-0.7, 0.2],
    [-0.46, 0.1],
    [-0.24, 0.46],
    [-0.24, 0.74],
    [-0.36, 0.7],
    [-0.36, 0.3],
    [-0.26, 0.02],
    [-0.08, 0.1],
    [0.12, 0.36],
    [0.2, 0.44],
    [0.22, 0.3],
    [0.34, 0.12],
    [0.24, 0],
    [0.1, 0.04],
    [0.34, 0.01],
    [0.56, 0.16],
    [0.66, 0.34],
    [0.8, 0.4],
    [0.64, 0.38],
    [0.6, 0.12],
    [0.78, 0],
    [0.96, 0.18],
    [0.86, 0.38],
    [0.78, 0.34],
    [0.94, 0.28],
    [1.18, 0.36],
  ];
  return [on(0, 0, -0.1, 1.1, T.would + 0.12, T.like + 0.1, yes), on(1, 0, 0.34, 0.92, T.you + 0.12, T.like + 0.22, also), on(1, 0.05, -0.78, 0.92, T.like + 0.12, T.help, yes)];
}

/** The line they ride comes first, and `tipAt` draws it. The rest draw themselves. */
export const strokes = (): Stroke[] => [{ path: Array.from({ length: Math.ceil(rail.length / 0.12) + 1 }, (_, i) => rail.at(i * 0.12, v(0, 0, 0))), thick: R, from: 0, to: 0 }, ...working(), ...sun(), ...flowers(), ...words()];
