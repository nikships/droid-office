import * as THREE from 'three';
import type { Handle, Spot } from '../../concert/act';
import { bearing, footprint, type Owner } from '../../concert/owner';
import { inFlight, whereabouts } from '../../concert/thrown';
import type { Solid, Venue } from '../../concert/venue';
import { look, release, type MakeAct } from '../act';
import { BASKET, buildFleet, buildOwn, risen } from '../paper/balloons';
import { buildCards } from '../paper/cards';
import { buildCranes } from '../paper/cranes';
import { CIPHER, PLAIN } from '../paper/enigma';
import { CLOUD, lettering, SHIRT, SOCK, STAR } from '../paper/glyphs';
import { buildGround } from '../paper/ground';
import { buildLaundry } from '../paper/laundry';
import { paperLight, skyChunk, STAINS } from '../paper/light';
import { DAY, days, FOLDS, FORM, type FormName, gone, LANDINGS, Page, THROWN, toWorld, type Anchor } from '../paper/page';
import { buildProps } from '../paper/props';
import { buildProtein } from '../paper/protein';
import { buildRange } from '../paper/range';
import { buildRotor, ROTOR, turned } from '../paper/rotor';
import { washi } from '../paper/washi';
import { TICK, TICKS, W } from '../paper/when';
import type { Move } from '../performer';
import { beatAt, envelope, ramp, type Cue } from '../score';
import { clamp01, mix, pop, reflections, seeded } from '../stage/kit';

const TONES = {
  cream: new THREE.Color('#e9d9b8'),
  straw: new THREE.Color('#cdb48a'),
  red: new THREE.Color('#a8121a'),
  blue: new THREE.Color('#17336a'),
  gold: new THREE.Color('#d99a35'),
  sky: new THREE.Color('#2f7d96'),
  ink: new THREE.Color('#16121a'),
};
const TINTS = [
  [TONES.cream, TONES.red],
  [TONES.blue, TONES.cream],
  [TONES.gold, TONES.red],
  [TONES.cream, TONES.sky],
  [TONES.red, TONES.cream],
  [TONES.sky, TONES.gold],
] as const;

/** The half of the town that stands up and falls on them: metres wide and tall, and how far in front of them it is hinged. The middle letter is a door. */
const LEAF = { wide: 58, tall: 38, away: 26, letters: [23, 12, 23], tallest: [34, 46, 34] } as const;
const WORD = 'KID';
/** Panels round the rotor. */
const PANELS = { count: 26, radius: 21, wide: 4.1, tall: 6.4 };
/** Pixels of a forty-two, and how far ahead it is. */
const PIXELS = ['1010111', '1010001', '1110111', '0010100', '0010111'];
const SCREEN = { across: 11, down: 7, away: 30, size: 2.5 };
/** The headliner, who folds it all: how big it is, and where from the middle of a fold. */
const GIANT = { size: 25, u: 40, v: 60 };
/** It leans in over the end of the week. */
const WEEKEND = { u: 17, v: 74 };
/** Where the pencil is drawing. */
const POINT = { u: -34, v: 78 };
const PUT_DOWN = { u: -105, v: 170 };
/** Metres over the sheet that they go through the middle of the protein, and how far off that is. */
const CORE = { y: 14, v: 17 };
/** Seconds that a flame lasts, and metres that it lifts them. */
const FLAME = 0.9;
const LIFTS = 2.2;

/** What the headliner does on each line. */
const DOES: readonly (readonly [at: number, move: Move, energy: number])[] = [
  [-1e9, 'conduct', 1],
  [W.flick - 0.25, 'hoist', 1],
  [W.rotor, 'groove', 1],
  [W.book - 0.1, 'present', 0.8],
  [W.tips, 'point', 0.9],
  [W.number, 'conduct', 1],
  [W.week, 'groove', 0.7],
  [W.ever, 'present', 0.6],
];

/** From where a fold was laid out: metres to the right, up and ahead; seconds from the word until it is up; how big, which, which way and in what colours. */
const WASHING = (() => {
  const random = seeded(159);
  return Array.from({ length: 15 }, (_, i) => {
    const side = i % 2 ? 1 : -1;
    const near = i / 15;
    return {
      u: side * mix(8.5, 18, random()),
      v: mix(9, 58, near) + 4 * random(),
      y: mix(6, 17, random()),
      after: 0.035 * i,
      size: mix(7, 10.5, random()),
      sock: i % 3 === 2,
      turn: side * mix(-0.3, 0.9, random()),
      spin: (random() - 0.5) * 1.2,
      tint: TINTS[i % TINTS.length],
    };
  });
})();

/** The others who go up at dusk. From the middle of their basket: metres to the right, up and ahead, how big, and seconds after them that they leave the ground. */
const NEIGHBOURS = [
  { u: -19, y: 0.4, v: 16, size: 0.74, late: -0.1 },
  { u: 20, y: -2.4, v: 18, size: 0.74, late: 0.05 },
] as const;
const HEADLINER = { u: 1.9, y: 0.7, v: 6.2, size: 0.3 } as const;
const FLEET = (() => {
  const random = seeded(167);
  return Array.from({ length: 28 }, (_, i) => {
    const a = (i / 28) * Math.PI * 2 + random() * 0.5;
    const away = mix(38, 260, (i % 7) / 7 + random() * 0.14);
    return { u: Math.sin(a) * away, v: Math.cos(a) * away, y: mix(-4, 34, random() ** 1.5) * (away / 130), size: mix(0.9, 1.3, random()), late: 1.4 * random() - 0.5, turn: random() * 6 };
  });
})();

/** What stands up out of the page once it has landed: which letter, metres to the right and ahead, how tall, which way it is turned, and in what colours from the front. */
const ALPHABET = (() => {
  const random = seeded(26);
  const near = [
    { front: 'A', u: -13, v: 15, tall: 14, turn: 0.35, tones: [TONES.red, TONES.cream, TONES.gold] },
    { front: 'B', u: 2, v: 23, tall: 15, turn: 0, tones: [TONES.gold, TONES.blue, TONES.cream] },
    { front: 'C', u: 15, v: 13, tall: 14, turn: -0.45, tones: [TONES.sky, TONES.cream, TONES.red] },
  ];
  const rest = [...'DEFGHJLMNPQRSTUVWX'].map((front, i) => {
    const a = 0.75 + (i / 17) * (Math.PI * 2 - 1.5) + 0.12 * random();
    const away = mix(17, 40, (i % 3) / 3 + 0.3 * random());
    const [one, two] = TINTS[i % TINTS.length];
    return { front, u: Math.sin(a) * away, v: Math.cos(a) * away, tall: mix(8, 14, random()), turn: -a + (random() - 0.5) * 0.6, tones: [one, two] };
  });
  return [...near, ...rest];
})();
/** Clouds, cut out of two sheets and hung up. */
const CLOUDS = (() => {
  const random = seeded(12);
  return Array.from({ length: 11 }, (_, i) => {
    const a = (i / 11) * Math.PI * 2 + 0.3 * random();
    const away = mix(75, 150, random());
    return { u: Math.sin(a) * away, v: Math.cos(a) * away, y: mix(0.34, 0.75, random()) * away, size: mix(22, 46, random()), turn: -a, sway: random() * 6 };
  });
})();

/** Stars, let down on threads as it gets dark: from the middle of the basket, clear of whoever goes up beside them. */
const STARS = (() => {
  const random = seeded(90);
  return Array.from({ length: 44 }, (_, i) => {
    const a = i * 2.39996;
    const away = mix(12, 52, Math.sqrt((i + 0.5) / 44));
    return { u: Math.sin(a) * away, v: Math.cos(a) * away, y: mix(7, 48, random()), size: mix(2.4, 6, random()), late: 0.5 * random(), sway: random() * 6, turn: -a };
  }).filter(({ u, v }) => NEIGHBOURS.every((other) => Math.hypot(u - other.u, v - other.v) > 9));
})();

/** Where one fold begins and the next has it. */
const during = (time: number, form: FormName, lead = 0, tail = 0) => {
  const i = FORM[form];
  return time >= FOLDS[i].at - lead && time < (FOLDS[i + 1]?.at ?? 1e9) + tail;
};
/** Sides, curl and envelope of the balloon at a moment. */
const balloon = (time: number) => ({
  sides: ramp(time, W.ever + 0.22, W.after + 0.12),
  curl: ramp(time, W.ever + 0.36, W.work + 0.12) ** 1.35,
  up: ramp(time, W.work + 0.1, W.over - 0.02 + 0.28),
});

/** As small as a full stop, on a sheet of paper as big as a town that folds itself again on every line. */
export const breakdown: MakeAct = async (kit) => {
  const { host } = kit;
  const scene = new THREE.Scene();
  const letters = await lettering();
  const page = new Page();
  const light = paperLight();
  const shared = { ...light.uniforms, tFibre: { value: washi() }, tGlyph: { value: letters.texture } };
  const ground = buildGround(page, shared, letters.texture);
  const cards = buildCards(shared);
  const rotor = await buildRotor(shared);
  const protein = buildProtein(shared);
  const laundry = buildLaundry(shared);
  const props = buildProps(shared);
  const own = buildOwn(shared, page.texture, ground.uniforms.uNow);
  const fleet = buildFleet(shared);
  const cranes = buildCranes(shared);
  const backdrop = new THREE.Mesh(
    new THREE.SphereGeometry(1900, 48, 24),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: shared,
      vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0); }',
      fragmentShader: `varying vec3 vDir;\n${skyChunk}\nvoid main() { gl_FragColor = vec4(sky(normalize(vDir)), 1.0); }`,
    }),
  );
  backdrop.renderOrder = -2;
  backdrop.frustumCulled = false;
  const env = reflections(host.renderer, { sky: '#3c87a3', horizon: '#ffd2a0', ground: '#d8b98c', key: '#ffe2b8', strength: 0.9 });
  scene.environment = env.texture;
  const sun = new THREE.DirectionalLight('#ffd9a6', 3);
  const flame = new THREE.PointLight('#ff9a45', 0, 14, 1.4);
  scene.add(backdrop, buildRange(shared), ground.mesh, props.mesh, cards.mesh, rotor.mesh, protein.mesh, laundry.mesh, own.group, fleet.mesh, cranes.mesh, sun, sun.target, flame);
  light.casters.add(ground.caster, props.caster, cards.caster, rotor.caster, protein.caster, laundry.caster, own.caster, cranes.caster);
  const singer = kit.performer.group;
  const grade = look({ bloom: 0.5, bloomThreshold: 1.1, vignette: 0.34, saturation: 1.1, grain: 0.03 });

  const anchors = Object.fromEntries(FOLDS.map(({ form }) => [form, { x: 0, z: 0, yaw: 0 }])) as Record<FormName, Anchor>;
  const from = (form: FormName, owner: Owner) => page.anchor(FORM[form], owner, anchors[form]);
  const pose = new THREE.Matrix4();
  const spin = new THREE.Matrix4();
  const at = new THREE.Vector3();
  const to = new THREE.Vector3();
  const venue: Venue = { ground: page.height, lens: 66 };
  const bounds = { x: 0, z: 0, radius: 40 };
  const wheel: Solid = { x: 0, z: 0, radius: ROTOR.radius - 0.3, top: ROTOR.high, turns: 0, footing: 'floor' };
  const box = (): Solid & { half: [number, number] } => ({ x: 0, z: 0, top: 0, half: [0, 0], yaw: 0, bounce: 0 });
  const walls = { panels: Array.from({ length: PANELS.count }, box), letters: ALPHABET.map(box), days: Array.from({ length: 14 }, box), screen: box() };
  const solid: Solid[] = [];
  const put = (one: ReturnType<typeof box>, { yaw }: Anchor, spot: THREE.Vector3, turn: number, half: number, deep: number, top: number) => {
    Object.assign(one, { x: spot.x, z: spot.z, yaw: yaw + turn, top });
    one.half[0] = half;
    one.half[1] = deep;
    solid.push(one);
  };
  /** What stands up can be thrown at. It grows to its size, so that nobody is shoved out of where it comes up. */
  function standing(time: number, owner: Owner) {
    solid.length = 0;
    if (time > W.rotor && time < W.book) {
      const anchor = from('rotor', owner);
      for (const [i, one] of walls.panels.entries()) {
        const a = ((i + 0.5) / PANELS.count) * Math.PI * 2;
        put(one, anchor, toWorld(anchor, Math.sin(a) * PANELS.radius, Math.cos(a) * PANELS.radius, at), -a, PANELS.wide / 2, 0.2, PANELS.tall * 1.1);
      }
    }
    if (time > W.slam && time < W.week) {
      const anchor = from('book', owner);
      const grown = ramp(time, W.slam, W.slam + 0.5);
      for (const [i, one] of walls.letters.entries()) {
        const { u, v, tall, turn } = ALPHABET[i];
        if (i !== 1 || time < W.number) put(one, anchor, toWorld(anchor, u, v, at), turn, tall * 0.4 * grown, 0.4 * grown, tall * 0.9);
      }
    }
    if (time > W.number + 0.4 && time < W.week) {
      const anchor = from('bits', owner);
      const grown = ramp(time, W.number + 0.4, W.number + 0.9);
      put(walls.screen, anchor, toWorld(anchor, 0, SCREEN.away - 1.5, at), 0, (SCREEN.across / 2) * SCREEN.size * grown, 1.8 * grown, SCREEN.down * SCREEN.size + 0.5);
    }
    if (time > W.week + 0.3 && time < W.ever) {
      const anchor = from('week', owner);
      const edges = days(time);
      for (const [i, one] of walls.days.entries()) {
        const [day, side] = [i >> 1, i % 2 ? 1 : -1];
        if (gone(day, time) < 0.05) put(one, anchor, toWorld(anchor, side * (DAY.wide + 2.6), (edges[day] + edges[day + 1]) / 2, at), side * 0.5, 2.4, 0.15, 6.8);
      }
    }
    return solid;
  }
  const feet = footprint();
  const behind = footprint();
  const inks = Array.from({ length: STAINS }, () => ({ at: new THREE.Vector3(), since: 1e9 }));
  /** Seconds since ink went off within so many metres of a point. */
  const struck = (point: THREE.Vector3, y: number, reach: number) => inks.reduce((least, { at: ink, since }) => (since < least && Math.hypot(ink.x - point.x, ink.y - y, ink.z - point.z) < reach ? since : least), 1e9);
  const rocks = (since: number) => (since > 3 ? 0 : 0.3 * Math.exp(-since * 2.4) * Math.sin(since * 11));
  const gilt = new THREE.Color();

  /** Stands something up on the sheet: `u` and `v` from where it was folded, turned to face the owner. */
  const stand = (anchor: Anchor, u: number, y: number, v: number, turn = 0) => pose.makeRotationY(anchor.yaw + turn).setPosition(toWorld(anchor, u, v, at, y));

  function washing(cue: Cue, owner: Owner) {
    const { time } = cue;
    laundry.clear(time);
    const start = W.flick - 0.42;
    if (time > start && time < W.rotor + 0.9) {
      const anchor = from('pleats', owner);
      for (const { u, v, y, after, size, sock, turn, spin: turns, tint } of WASHING) {
        const t = time - start - after;
        const up = clamp01(t / 0.5);
        const falls = Math.max(0, time - W.rotor - 0.1 - after * 0.6);
        const sides = ramp(time, W.laundry - 0.02 + after, W.laundry + 0.3 + after);
        const half = ramp(time, W.laundry + 0.27 + after, W.laundry + 0.62 + after);
        stand(anchor, u, mix(-size, y, 1 - (1 - up) ** 3) + 0.8 * Math.sin(time * 2 + u) - 26 * falls * falls - 2 * falls, v, turn + turns * t);
        pose.multiply(spin.makeRotationZ(0.25 * Math.sin(time * 1.7 + v))).multiply(spin.makeScale(size, size, size));
        laundry.put(pose, sock ? SOCK : SHIRT, sides, half, tint[0], tint[1]);
      }
    }
    laundry.commit();
  }
  function panels(cue: Cue, owner: Owner) {
    const { time } = cue;
    if (!during(time, 'rotor', 0, 0.6)) return;
    const anchor = from('rotor', owner);
    const up = ramp(time, W.flick + 0.75, W.rotor) * (1 - ramp(time, W.book, W.book + 0.45));
    for (let i = 0; i < PANELS.count; i++) {
      const a = ((i + 0.5) / PANELS.count) * Math.PI * 2;
      // The twelve in front of them say something, two words to the left and one to the right.
      const place = i < 6 ? i + 6 : i >= 20 ? i - 20 : -1;
      const settled = place < 0 ? 1e9 : mix(W.codes - 0.25, W.decoded, place / 11);
      const [plain, cipher] = place < 0 ? [0, (i * 7) % 26] : [PLAIN.charCodeAt(place) - 65, CIPHER.charCodeAt(place) - 65];
      // Every tick turns each of them over by one letter, until it has found its own.
      const ticks = turned(Math.min(time, settled)) / ((Math.PI * 2) / 26);
      const last = place < 0 ? 0 : turned(settled) / ((Math.PI * 2) / 26);
      const letter = (n: number) => String.fromCharCode(65 + ((((place < 0 ? cipher + n : plain - Math.round(last) + n) % 26) + 26) % 26));
      const n = Math.floor(ticks + 1e-6);
      const [front, back] = n % 2 ? [letter(n + 1), letter(n)] : [letter(n), letter(n + 1)];
      const y = PANELS.tall * (0.62 - 1.3 * (1 - up));
      const knocked = 1 - Math.exp(-3 * struck(toWorld(anchor, Math.sin(a) * PANELS.radius, Math.cos(a) * PANELS.radius, at), y, 4.5));
      stand(anchor, Math.sin(a) * PANELS.radius, y, Math.cos(a) * PANELS.radius, -a + (ticks + (knocked < 0.999 ? 4 * knocked : 0)) * Math.PI);
      const found = place >= 0 && time > settled;
      cards.put(pose, [PANELS.wide, PANELS.tall, 0.16], found ? TONES.gold : i % 2 ? TONES.cream : TONES.sky, 'print', { front, back, tall: 5.4, color: found ? TONES.red : i % 2 ? TONES.blue : TONES.cream });
    }
  }
  /** How far the page has come up, and then over: 0 lying away from them, 0.5 on end, 1 on top of them. */
  const tipped = (time: number) => 0.5 * ramp(time, W.book + 0.05, W.kid + 0.25) + 0.5 * clamp01((time - W.tips) / (W.slam - W.tips)) ** 2.4;
  function leaf(cue: Cue, owner: Owner) {
    const { time } = cue;
    if (!during(time, 'book', 0, 0.3)) return;
    const anchor = from('book', owner);
    // Whatever they do, the letter that is a door comes down over them.
    const step = time < W.slam ? owner.at : (owner.trail.seen(W.slam, feet)?.at ?? owner.at);
    const [c, s] = [Math.cos(anchor.yaw), Math.sin(anchor.yaw)];
    const across = (step.x - anchor.x) * c - (step.z - anchor.z) * s;
    const along = -(step.x - anchor.x) * s - (step.z - anchor.z) * c;
    const angle = tipped(time) * Math.PI;
    const sunk = ramp(time, W.number, W.number + 0.3);
    let u = across - LEAF.wide / 2;
    for (const [i, letter] of [...WORD].entries()) {
      const wide = LEAF.letters[i];
      const middle = u + wide / 2;
      u += wide;
      pose.makeRotationY(anchor.yaw).setPosition(toWorld(anchor, middle, along + LEAF.away, at, 0.12 - sunk * 0.6));
      pose.multiply(spin.makeRotationX(angle - Math.PI / 2)).multiply(spin.makeTranslation(0, LEAF.tall / 2, 0));
      cards.put(pose, [wide, LEAF.tall, 0.2], [TONES.red, TONES.gold, TONES.blue][i], 'cut', { front: letter, tall: LEAF.tallest[i] });
    }
  }
  /** The page that has fallen on them is out of a pop-up book. The letters lie down again when the numbers have been and gone. */
  function alphabet(cue: Cue, owner: Owner) {
    const { time } = cue;
    if (time < W.slam || time > W.week + 0.4) return;
    const anchor = from('book', owner);
    for (const [i, { front, u, v, tall, turn, tones }] of ALPHABET.entries()) {
      // The one in the middle makes way for the forty-two.
      const down = i === 1 ? ramp(time, W.number, W.number + 0.3) : ramp(time, W.week - 0.05, W.week + 0.35);
      const up = pop((time - W.slam - 0.03 - 0.018 * i) / 0.34) * (1 - down);
      if (up <= 0.02) continue;
      const rock = rocks(struck(toWorld(anchor, u, v, at), tall * 0.4, tall * 0.6));
      for (const [n, tone] of tones.entries()) {
        const back = n * 1.5;
        const [s, c] = [Math.sin(turn), Math.cos(turn)];
        stand(anchor, u - s * back, 0, v + c * back, turn);
        pose.multiply(spin.makeRotationX(-(1 - up) * 1.5 + rock)).multiply(spin.makeTranslation(0, tall * (0.4 + 0.09 * n), 0));
        cards.put(pose, [tall, tall, 0.3], tone, 'shape', { front, tall: tall * (1 + 0.18 * n) });
      }
    }
  }
  function clouds(cue: Cue, owner: Owner) {
    const { time } = cue;
    const anchor = from('pleats', owner);
    const away = 90 * ramp(time, W.ever, W.work);
    for (const { u, v, y, size, turn, sway } of CLOUDS)
      for (const n of [0, 1]) {
        const [s, c] = [Math.sin(turn) * n, Math.cos(turn) * n];
        stand(anchor, u + 2.4 * c - 0.8 * s, y - 1.4 * n + away + 1.4 * Math.sin(time * 0.9 + sway + n * 0.4), v + 2.4 * s + 0.8 * c, turn);
        pose.multiply(spin.makeRotationZ(0.05 * Math.sin(time * 0.7 + sway)));
        cards.put(pose, [size, size, 0.3], n ? TONES.sky : TONES.cream, 'shape', { front: CLOUD });
      }
  }
  function screen(cue: Cue, owner: Owner) {
    const { time } = cue;
    if (!during(time, 'bits', 0, 0.5)) return;
    const anchor = from('bits', owner);
    const { across, down, away, size } = SCREEN;
    const sink = ramp(time, W.week, W.week + 0.4);
    for (let j = 0; j < down; j++)
      for (let i = 0; i < across; i++) {
        const on = PIXELS[j - 1]?.[i - 2] === '1';
        const wait = 0.05 * ((i * 7 + j * 5) % 9);
        const up = ramp(time, W.number + wait * 0.5, W.number + 0.35 + wait);
        const since = struck(stand(anchor, (i - (across - 1) / 2) * size, 0, away) && at, 1.6 + (down - 1 - j) * size, 5);
        const out = -9 * rocks(since) + (on ? 4.5 * ramp(time, W.number + 0.15 + wait, W.number + 0.45 + wait) : 0.5 * (0.5 + 0.5 * Math.sin(beatAt(time) * Math.PI * 2 + i * 1.7 + j * 2.3)));
        const y = 1.6 + (down - 1 - j) * size - 26 * (1 - up) - 24 * sink;
        stand(anchor, (i - (across - 1) / 2) * size, y, away - out / 2);
        cards.put(pose, [size * 0.94, size * 0.94, size + out], on ? TONES.red : TONES.straw, 'bit');
      }
  }
  function week(cue: Cue, owner: Owner) {
    const { time } = cue;
    if (!during(time, 'week', 0, 0.6)) return;
    const anchor = from('week', owner);
    const edges = days(time);
    const up = ramp(time, W.week, W.week + 0.45);
    for (let day = 0; day < 7; day++) {
      const over = day === 6 ? ramp(time, W.ever + 0.2, W.ever + 0.6) : gone(day, time);
      for (const side of [-1, 1]) {
        const v = (edges[day] + edges[day + 1]) / 2;
        pose.makeRotationY(anchor.yaw + side * 0.5).setPosition(toWorld(anchor, side * (DAY.wide + 0.4), v, at, 0));
        const rock = 2 * rocks(struck(at, 3.6, 5.5));
        // It falls outwards as its day goes, into the valley.
        pose.multiply(spin.makeRotationX(rock - 1.9 * over - (1 - up) * 1.5)).multiply(spin.makeTranslation(side * 2.2, 3.6 - 7 * over, 0));
        cards.put(pose, [5.2, 6.4, 0.12], day > 4 ? TONES.gold : TONES.cream, 'day', { front: 'MTWTFSS'[day], tall: 5.2, color: TONES.red });
      }
    }
  }

  /** Every time they asked the flame for more. */
  const flames = ({ deeds }: Owner) => deeds.all('flame');
  /** How high the floor of the basket is. */
  const floorAt = (time: number, owner: Owner) => flames(owner).reduce((sum, deed) => sum + LIFTS * ramp(time, deed.time, deed.time + 1.3), 0.14 + risen(time - W.work - 0.15));
  /** The floor of a balloon beside theirs: the neighbours', and then the headliner's. None of them hangs quite still. */
  function berth(i: number, time: number, owner: Owner, out: THREE.Vector3) {
    const { u, y, v, late } = i < 2 ? NEIGHBOURS[i] : { ...HEADLINER, late: 0 };
    const loose = ramp(time, W.over, W.end) * (i < 2 ? 1.6 : 0.5);
    return toWorld(from('field', owner), u + loose * Math.sin(time * 0.8 + i * 2.1), v, out, y + 0.14 + risen(time - W.work - 0.15 - late) + loose * Math.sin(time * 1.3 + i * 1.7));
  }
  function stars(cue: Cue, owner: Owner) {
    const { time } = cue;
    if (time < W.work) return;
    const anchor = from('field', owner);
    gilt.copy(TONES.gold).multiplyScalar(mix(1.6, 34, ramp(time, W.over, W.end) ** 1.5));
    for (const { u, v, y, size, late, sway, turn } of STARS) {
      const high = y + 90 * (1 - ramp(time, W.work - 0.1 + late, W.over + 0.55 + late));
      const lean = 0.06 * Math.sin(time * 1.1 + sway);
      stand(anchor, u, high, v, turn + 0.9 * Math.sin(time * 0.7 + sway));
      pose.multiply(spin.makeRotationZ(lean));
      cards.put(pose, [size, size, 0.12], gilt, 'shape', { front: STAR });
      pose.multiply(spin.makeTranslation(0, 45 + size * 0.4, 0));
      cards.put(pose, [0.06, 90, 0.06], TONES.cream);
    }
  }
  function dusk(cue: Cue, owner: Owner) {
    const { time } = cue;
    fleet.clear();
    if (time < W.ever) {
      own.group.visible = own.caster.visible = false;
      return fleet.commit();
    }
    const anchor = from('field', owner);
    const floor = floorAt(time, owner);
    const { sides, curl, up } = balloon(time);
    const asked = flames(owner).reduce((most, deed) => Math.max(most, envelope(time, deed.time - 0.01, deed.time + 0.06, deed.time + 0.4, deed.time + FLAME)), 0);
    const burn = Math.max(envelope(time, W.work - 0.04, W.work + 0.06, W.over, W.end + 0.6) * (0.55 + 0.25 * Math.sin(time * 23) * Math.sin(time * 37) ** 2), asked, 0.35 * ramp(time, W.work, W.work + 0.1));
    own.update(anchor.x, anchor.z, anchor.yaw, { ground: 0, floor, sides, curl, up, burn, time });
    flame.position.set(anchor.x, floor + 3.1, anchor.z);
    flame.intensity = 26 * burn * up;
    if (up > 0.02) {
      const glow = (i: number) => 0.5 + 0.45 * Math.max(0, Math.sin(time * 1.9 + i * 2.1)) ** 2;
      for (const i of [0, 1, 2]) fleet.put(berth(i, time, owner, at), anchor.yaw + 0.3 * i, i < 2 ? NEIGHBOURS[i].size : HEADLINER.size, glow(i));
      for (const [i, { u, v, y, size, late, turn }] of FLEET.entries()) fleet.put(toWorld(anchor, u, v, at, Math.max(0, y) + (0.55 + 0.05 * (i % 6)) * risen(time - W.work + 0.6 - late)), turn + time * 0.06, size, glow(i + 3));
    }
    fleet.commit();
  }

  /** Ink that has soaked in: wherever a pill burst, and wherever they came down hard. */
  function stains(cue: Cue, owner: Owner) {
    const { time } = cue;
    const wet = light.uniforms.uStains.value;
    let n = 0;
    const soak = (since: number, most: number) => most * (1 - Math.exp(-since * 4)) * (1 - ramp(since, 3.4, 3.9));
    for (const ink of inks) ink.since = 1e9;
    for (const thrown of inFlight(owner.deeds, cue).slice(-STAINS)) {
      if (time <= thrown.burst) continue;
      const since = time - thrown.burst;
      whereabouts(thrown, thrown.burst - thrown.at, inks[n].at).multiplyScalar(thrown.size);
      inks[n].since = since;
      const { x, y, z } = inks[n].at;
      wet[n++].set(x, y, z, soak(since, 4.8) * (thrown.id % 2 ? 1 : -1));
    }
    for (const { strength, at: down, time: landed } of owner.deeds.all('land').slice(-3)) if (n < STAINS && strength > 5 && landed < W.week && time > landed) wet[n++].set(down.x, down.y, down.z, soak(time - landed, 1.5));
    while (n < STAINS) wet[n++].w = 0;
  }

  const stage: Anchor = { x: 0, z: 0, yaw: 0 };
  /** The pencil hops to wherever the next fold is going to be. */
  function write({ time, beat }: Cue, owner: Owner) {
    const i = Math.max(1, page.index);
    const now = page.anchor(i, owner, anchors[FOLDS[i].form]);
    const before = page.anchor(Math.max(1, i - 1), owner, stage);
    const k = i > 1 ? ramp(time, FOLDS[i].at, FOLDS[i].at + 0.45) : 1;
    const spot = i === FORM.field ? PUT_DOWN : POINT;
    toWorld(before, POINT.u, POINT.v, to);
    toWorld(now, spot.u, spot.v, at)
      .lerp(to, 1 - k)
      .setY(44 * k * (1 - k));
    props.write(at, before.yaw + k * Math.atan2(Math.sin(now.yaw - before.yaw), Math.cos(now.yaw - before.yaw)), beat);
  }
  /** The headliner stands over the far edge of the sheet and folds it. In the end it goes up with everybody else. */
  function giant(cue: Cue, owner: Owner) {
    const { time } = cue;
    scene.add(singer);
    if (time > W.work + 0.05) {
      berth(2, time, owner, singer.position).y += 0.04;
      singer.scale.setScalar(0.9);
      singer.rotation.set(0, bearing(singer.position, owner.at) + Math.PI, 0);
      kit.performer.update(cue, { move: 'reach', was: 'groove', blend: ramp(time, W.over, W.over + 0.6), energy: 0.7, gaze: owner.eye, sing: true });
      return;
    }
    const i = Math.max(1, page.index);
    const [now, before] = [page.anchor(i, owner, anchors[FOLDS[i].form]), page.anchor(Math.max(1, i - 1), owner, stage)];
    const k = ramp(time, FOLDS[i].at, FOLDS[i].at + 0.5);
    const [then, there] = [i - 1, i].map((n) => (n === FORM.week ? WEEKEND : GIANT));
    toWorld(before, then.u, then.v, at);
    toWorld(now, there.u, there.v, singer.position, -1.5).lerp(at.setY(-1.5), 1 - k);
    singer.scale.setScalar(GIANT.size);
    singer.rotation.set(0, bearing(singer.position, to.set(mix(before.x, now.x, k), 0, mix(before.z, now.z, k))) + Math.PI, 0);
    const n = DOES.findLastIndex(([start]) => time >= start);
    const [start, move, energy] = DOES[n];
    kit.performer.update(cue, { move, was: DOES[Math.max(0, n - 1)][1], blend: ramp(time, start, start + 0.35), energy, gaze: owner.eye, sing: true });
  }

  function update(cue: Cue, owner: Owner) {
    const { time, beat } = cue;
    page.pose(time, owner);
    ground.update(time, beat);
    const first = from('pleats', owner);
    props.lay(first.x, first.z, first.yaw);
    write(cue, owner);
    protein.update(toWorld(first, 0, CORE.v, to, CORE.y), first.yaw, time, ramp(time, W.start - 0.25, W.flick + 0.05), ramp(time, W.rotor + 0.05, W.rotor + 0.6));
    washing(cue, owner);
    stains(cue, owner);
    cards.clear();
    clouds(cue, owner);
    stars(cue, owner);
    panels(cue, owner);
    leaf(cue, owner);
    alphabet(cue, owner);
    screen(cue, owner);
    week(cue, owner);
    cards.commit();
    // They are a little behind whoever they follow.
    to.copy(owner.trail.seen(time - 0.45, behind)?.at ?? owner.at).y *= 0.9;
    cranes.update(to, time, beat, (crane) => struck(crane, crane.y, 11));
    const middle = from('rotor', owner);
    const out = ramp(time, W.flick + 0.5, W.rotor - 0.15) * (1 - ramp(time, W.book, W.book + 0.3));
    const current = ramp(time, W.codes - 0.3, W.decoded) * (1 - ramp(time, W.book - 0.1, W.book + 0.1));
    rotor.update(middle.x, middle.z, middle.yaw, -turned(time), out, 0.15 + current, time * 0.9);
    ground.uniforms.uTick.value = 0.2 + current;
    ground.uniforms.uRun.value = time * 0.6;
    dusk(cue, owner);
    giant(cue, owner);
    const late = ramp(time, W.ever, W.over) + ramp(time, W.over - 0.2, W.end);
    light.uniforms.uDusk.value = late;
    // A day goes by with every throw, and all the shadows swing round.
    light.turn(
      W.hops.reduce((over, hop, i) => mix(over, (i + 1) % 2, ramp(time, hop, hop + 0.42)), 0),
      ramp(time, W.after, W.over),
    );
    sun.position.copy(light.sun).multiplyScalar(200).add(singer.position);
    sun.target.position.copy(singer.position);
    sun.color.setRGB(1, mix(0.8, 0.42, Math.min(1, late)), mix(0.58, 0.2, Math.min(1, late)));
    sun.intensity = 3.2 * (1 - 0.8 * clamp01(late - 1));
    scene.environmentIntensity = mix(0.75, 0.3, clamp01(late / 2));
    light.render(host.renderer, page.now.x, page.now.z);
    grade.exposure = mix(0.94, 1.12, ramp(time, W.work, W.end));
  }

  const seats: (Spot & { at: THREE.Vector3 })[] = Array.from({ length: 4 }, () => ({ at: new THREE.Vector3(), yaw: 0 }));
  const holding: Handle = { grip: 'hold', at: new THREE.Vector3(), yaw: 0, apart: 0.56 };
  return {
    id: 'breakdown',
    scene,
    look: grade,
    update,
    spawn: () => ({ at: new THREE.Vector3(0, 0.1, 0), yaw: 0 }),
    focus(cue, out, owner) {
      const { time } = cue;
      const { form } =
        FOLDS[
          Math.max(
            1,
            FOLDS.findLastIndex((fold) => time >= fold.at),
          )
        ];
      const anchor = from(form, owner);
      if (time < W.flick + 0.72) return toWorld(from('pleats', owner), 4, mix(40, THROWN + 40, ramp(time, W.flick, W.rotor)), out, mix(13, 5, ramp(time, W.flick, W.rotor)));
      if (time < W.book) return toWorld(anchor, 0, PANELS.radius, out, 4.6);
      if (time < W.slam) return toWorld(anchor, 0, LEAF.away, out, 13 * ramp(time, W.book, W.kid) * (1 - ramp(time, W.tips, W.slam)) + 2);
      if (time < W.week) return toWorld(anchor, 0, SCREEN.away, out, 9.5);
      if (time < W.ever) return toWorld(anchor, 0, mix(20, 34, ramp(time, W.week, W.ever)), out, 2.4);
      return toWorld(from('field', owner), 1.5, 40, out, 5 + 9 * envelope(time, W.work - 0.2, W.work + 0.1, W.work + 0.3, W.over + 0.2) + floorAt(time, owner));
    },
    wide: () => 26,
    venue(cue, owner) {
      const { time } = cue;
      page.pose(time, owner);
      const { now } = page;
      Object.assign(venue, { ground: page.height, solids: standing(time, owner), gravity: 1, footing: 'soft', bounds });
      Object.assign(bounds, { x: now.x, z: now.z, radius: 40 });
      if (time > W.flick - 0.1 && time < W.rotor + 0.1) venue.gravity = 2;
      if (time > W.flick + 0.5 && time < W.book + 0.3) {
        const { x, z } = from('rotor', owner);
        const up = ramp(time, W.flick + 0.5, W.rotor - 0.15) * (1 - ramp(time, W.book, W.book + 0.3));
        wheel.x = x;
        wheel.z = z;
        wheel.top = ROTOR.high - (1 - up) * (ROTOR.high + 0.4);
        const tick = TICKS.find((start) => time >= start && time < start + TICK);
        const k = tick === undefined ? 0 : (time - tick) / TICK;
        wheel.turns = tick === undefined ? 0 : (-((Math.PI * 2) / 26) * 6 * k * (1 - k)) / TICK;
        solid.push(wheel);
      }
      if (time > W.week && time < W.ever + 0.1) venue.gravity = 1.35;
      if (time >= W.ever + 0.26) {
        const { x, z } = from('field', owner);
        const y = floorAt(time, owner);
        venue.ground = () => y;
        Object.assign(bounds, { x, z, radius: BASKET.half - 0.42 });
        venue.footing = 'floor';
      }
      return venue;
    },
    play(cue, owner, dt) {
      const { time } = cue;
      const { body } = owner;
      const now = (moment: number) => time >= moment && time - dt < moment;
      if (now(W.flick)) {
        const { x, z } = from('rotor', owner);
        body.lob(to.set(x, ROTOR.high, z), 4.6);
        host.sound('whoosh', 0.8);
      }
      if (now(W.start + 0.05)) host.sound('rustle', 1);
      for (const fold of FOLDS) if (fold.at > W.flick && now(fold.at)) host.sound('rustle', 0.9);
      if (TICKS.some(now)) host.sound('click', 0.8);
      if (now(W.tips)) host.sound('whoosh', 0.7);
      if (now(W.slam)) {
        host.sound('thud', 1);
        body.shake(0.9);
      }
      for (const [i, hop] of W.hops.entries())
        if (now(hop)) {
          toWorld(from('week', owner), 0, LANDINGS[i], to, 0.2);
          body.lob(to, 0.75);
        }
      if (inFlight(owner.deeds, cue).some(({ burst }) => now(burst))) host.sound('splash', 0.7);
      if (now(W.slam + 0.12)) host.sound('pop', 0.8);
      if (now(W.number + 0.1)) host.sound('press', 0.8);
      if (now(W.work)) host.sound('whoosh', 1);
      if (now(W.over)) host.sound('chime', 0.7);
    },
    press(cue, { deeds, eye, ahead }) {
      const last = deeds.last('flame');
      if (cue.time < W.over - 0.2) return false;
      if (last && cue.time - last.time < 0.35) return true;
      deeds.note('flame', cue.time, eye, ahead);
      host.sound('whoosh', 0.6);
      return true;
    },
    prompt: ({ time }, { deeds }) => (time > W.over - 0.1 && !deeds.last('flame') ? 'Click for more flame' : null),
    /** The rim, for as long as they stand at it and look out. */
    grip({ time }, owner) {
      if (time < W.after + 0.15) return null;
      const { x, z, yaw } = from('field', owner);
      const side = Math.round((owner.yaw - yaw) / (Math.PI / 2)) * (Math.PI / 2);
      const [s, c] = [-Math.sin(yaw + side), -Math.cos(yaw + side)];
      const away = BASKET.half - ((owner.at.x - x) * s + (owner.at.z - z) * c);
      if (away > 1.15) return null;
      holding.at.set(owner.at.x + s * away, floorAt(time, owner) + BASKET.high + 0.04, owner.at.z + c * away);
      holding.yaw = yaw + side;
      return holding;
    },
    squad(cue, owner) {
      const { time } = cue;
      if (time < W.work) return time > W.ever ? 'away' : null;
      const { x, z } = from('field', owner);
      return seats.map((seat, i) => {
        const inside = (i < 2 ? -0.42 : 0.42) * NEIGHBOURS[i % 2].size * 1.5;
        const { yaw } = anchors.field;
        berth(i % 2, time, owner, seat.at).add(at.set(inside * Math.cos(yaw) + 0.4 * Math.sin(yaw), 0.02, -inside * Math.sin(yaw) + 0.4 * Math.cos(yaw)));
        return Object.assign(seat, { yaw: bearing(seat.at, at.set(x, 0, z)), size: 1, pose: 'stand' as const, settled: 1 });
      });
    },
    leaves: (_cue, owner) => to.copy(owner.at).setY(floorAt(W.end, owner)),
    dispose() {
      scene.remove(singer);
      env.dispose();
      letters.dispose();
      light.dispose();
      page.texture.dispose();
      release(scene);
    },
  };
};
