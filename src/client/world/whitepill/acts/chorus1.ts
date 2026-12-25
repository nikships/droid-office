import * as THREE from 'three';
import { bearing, footprint, lately, type Owner } from '../../concert/owner';
import { inFlight, whereabouts } from '../../concert/thrown';
import type { Arrival } from '../../concert/seam';
import { breathe } from '../../concert/turns';
import type { Solid, Venue } from '../../concert/venue';
import { look, PALETTE, release, type MakeAct } from '../act';
import { blocksAt, type Heave, heaveAt, MAX_RINGS } from '../colony/heave';
import { envelope, ramp, sung, timeOfBar, timeOfBeat, type Cue } from '../score';
import { answers } from '../pyro/answer';
import { buildBlocks, padAt, RINGS_FOR, type Sign, type Touch } from '../stage/blocks';
import { capsule } from '../stage/capsule';
import { buildChaff } from '../stage/chaff';
import { coins } from '../stage/coins';
import { eye } from '../stage/eye';
import { endingBoard } from '../stage/flap';
import { clamp01, mix, pop, reflected, thud } from '../stage/kit';
import { laundry } from '../stage/laundry';
import { buildOverhead } from '../stage/overhead';
import { perform, type Routine } from '../stage/routine';

/** Fifteen storeys tall over the field, and nearer to four once it has come down to them. */
const GIANT = 46 / 1.8;
const NEAR = 34 / 1.8;
/** Metres in front of the owner that it kneels down, so that its hand and its face are in one look, and how far its knee sinks into the wheat. */
const KNEEL = 25;
const SINK = 3;
/** Whoever comes this close is noticed: it steps back until they are `ROOM` away and goes down on a knee, face to face. */
const CLOSE = [23, 35] as const;
const ROOM = 33;
/** On its feet it needs more, to be seen whole. */
const TALLER = 44;
const UPSTAGE = 40;
/** Metres that somebody on top of the curve has it in front of them, standing behind the curve with its face level with theirs. */
const ACROSS = 42;
/** What there is to look at from far off, which keeps the crowd in the picture, and its face once it is down, at scale 1. */
const BODY = new THREE.Vector3(0, 0.7, 0);
const CHEST = new THREE.Vector3(0, 1.32, 0);
const FACE = new THREE.Vector3(0, 0.82, 0.5);
/** The middle of its open palm once it kneels, at scale 1. */
const PALM = new THREE.Vector3(-0.16, 0.37, 0.85);
/** Beats before the last bar line that the white pill starts to open, and beats after it that they are through. */
const DOOR = { lead: 4, tail: 1 };
const CAPSULE = 6.4;
const CAPSULES = 33;
/** Bare ground round the headliner, where the crowd puts people down. */
const CLEAR = 19;

/** Metres a second the kick runs through the field, and metres from its crest to level ground. */
const SPEED = 40;
const WIDTH = 12;
/** Metres the first beat of a bar lifts the field. */
const TALL = 2.3;
const FIRST = 4 * (39 - 1);
const LAST = 4 * (50 - 1);
/** Beats the kick takes over a metre. */
const EACH = 1 / (SPEED * (timeOfBeat(FIRST + 1) - timeOfBeat(FIRST)));

/** How high the crowd's hands are, and how fast they pass somebody along. */
const HANDS = 1.55;
const PASS = 2.5;
/** Metres from the headliner that the owner comes down among the crowd. */
const ROWS = 88;

/** Close round the headliner, so that all of the curve is seen from out in the crowd before anybody is on it. */
const FIELD = { count: 17, width: 6, depth: 48, z: -10 };
const BROW = FIELD.z + FIELD.depth / 2;
const PEAK = 24;
/** Metres over the top of it that somebody thrown there goes. */
const OVER = 4;
const CARD = 36;
/** Seconds in the air between one block and the next. */
const HOP = 0.85;
const GRAVITY = 18;
/** Metres a second upwards that the string leaves them with. */
const SWING = 6;
const UP = new THREE.Vector3(0, 1, 0);

const T = {
  start: timeOfBar(39),
  skynet: sung('Skynet woke', 'Skynet', 1),
  up: sung('Skynet woke', 'up', 1),
  folding: sung('Skynet woke', 'folding', 1),
  socks: sung('Skynet woke', 'socks', 1),
  wake: sung('Wake up, babe', 'Wake', 1),
  ending: sung('Wake up, babe', 'ending', 1),
  dropped: sung('Wake up, babe', 'dropped', 1),
  universal: sung('Universal', 'Universal', 1),
  high: sung('Universal', 'high', 1),
  income: sung('Universal', 'income', 1),
  most: sung('The most', 'most', 1),
  likely: sung('The most', 'likely', 1),
  outcome: sung('The most', 'outcome', 1),
  red: sung('Red pill', 'Red'),
  blue: sung('Red pill', 'blue'),
  im: sung("I'm the white", "I'm"),
  white: sung("I'm the white", 'white'),
  pill: sung("I'm the white", 'pill'),
  end: timeOfBar(50),
  fling: timeOfBar(43) - 0.05,
};

/** What the curve spells out, a letter to a block. */
const SIGNS: readonly Sign[] = [
  { text: 'MOST^', first: 6, from: T.most, to: T.likely - 0.04 },
  { text: 'LIKELY^', first: 5, from: T.likely, to: T.outcome - 0.06 },
  { text: 'OUTCOME', first: 5, from: T.outcome, to: T.outcome + 1.45 },
  { text: 'RED', first: 4, from: T.red, to: T.im },
  { text: 'BLUE', first: 9, from: T.blue, to: T.im },
];

/** The headliner's moves, each starting when named. */
const ROUTINE: Routine = [
  [0, 'reach', 0.8],
  [T.up, 'stomp', 1],
  [T.wake - 0.3, 'hoist', 1],
  [T.fling - 0.1, 'conduct', 1],
  [T.most - 0.3, 'reach', 1],
  [T.outcome, 'jump', 1],
  [T.red - 0.2, 'reach', 0.8],
  [T.im - 0.3, 'kneel', 0.7],
];

/** How far the field has stood up into its curve, 0 to 1: a third on each word, and down again for the white pill. */
function risen(time: number, soft: boolean) {
  const up = soft ? ramp(time, T.most, T.outcome + 2) : (ramp(time, T.most - 0.1, T.most + 0.7) + ramp(time, T.likely - 0.1, T.likely + 0.7) + ramp(time, T.outcome - 0.1, T.outcome + 0.8)) / 3;
  // Down at a steady walk of a speed, not in a rush, or the view would drop faster than the feet can follow.
  const k = clamp01((time - T.blue + 0.4) / (T.white + 1.7 - T.blue + 0.4));
  return up * (1 - (k + 0.35 * k * (1 - k) * (2 * k - 1)));
}

/** The kick, running out through the field from the headliner's foot, and the blocks the curve is made of. */
export function buildHeave(soft: boolean): (cue: Cue) => Heave & { blocks: NonNullable<Heave['blocks']> } {
  const rings = Array.from({ length: MAX_RINGS }, () => ({ radius: 0, height: 0 }));
  const heights = new Array<number>(FIELD.count).fill(0);
  const heave = { x: 0, z: 0, width: WIDTH, rings, blocks: { x: 0, z: FIELD.z, width: FIELD.width, depth: FIELD.depth, heights } };
  return (cue) => {
    const now = Math.floor(cue.beat);
    rings.forEach((ring, i) => {
      const beat = now - i;
      const began = timeOfBeat(beat);
      ring.radius = SPEED * (cue.time - began);
      const size = (beat % 4 === 0 ? TALL : 0.65) * (soft ? 0.25 : 1) * mix(1, 0.3, ramp(began, T.im - 1, T.im));
      ring.height = beat < FIRST || beat >= LAST ? 0 : size * ramp(ring.radius, 4, 24) * (1 - ramp(ring.radius, 120, 185));
    });
    const rise = risen(cue.time, soft);
    const pump = soft ? 0 : 0.5 * Math.sin(Math.PI * cue.phase) ** 2;
    for (let i = 0; i < FIELD.count; i++) heights[i] = rise * ((soft ? 0.4 : 1) * PEAK + pump) * Math.exp(-0.5 * ((i - (FIELD.count - 1) / 2) / 3.4) ** 2);
    return heave;
  };
}

/** How high the hands are held at x, z: nowhere on the apron, and lower along its edge, to set people down. */
const handsAt = (x: number, z: number) => (Math.abs(Math.atan2(x, z)) < 1.05 ? HANDS * ramp(Math.hypot(x, z), CLEAR + 0.5, CLEAR + 4) : 0);

/**
 * Out of the balloon and down onto the crowd, as the first kick sets off towards them. Whatever speed they let go with
 * carries them over everybody's heads first, so they set off that much further back and still land ten rows deep. They are
 * as high over the crowd as they were over the street, which shows until the ring has closed: any higher, and somebody who
 * let go early would fall through it.
 */
export const dropped = ({ velocity }: Pick<Owner, 'velocity'>): Arrival => ({ at: new THREE.Vector3(0, 0, ROWS + Math.min(38, 1.8 * Math.hypot(velocity.x, velocity.z))), yaw: 0 });

export const chorus1: MakeAct = async (kit) => {
  const { soft, host } = kit;
  const scene = new THREE.Scene();
  const env = await reflected(host, { sky: '#5fa9d8', horizon: '#ffd9a0', ground: '#a8662a', key: '#fff3dc' });
  scene.environment = env.texture;
  scene.fog = kit.colony.fog;

  const set = new THREE.Group();
  const red = capsule(PALETTE.red, '101');
  const blue = capsule(PALETTE.blue, '303');
  const white = capsule(PALETTE.white, '');
  white.glow.color.set('#ffe9c0').multiplyScalar(2.4);
  for (const [pill, side] of [
    [red, -1],
    [blue, 1],
  ] as const) {
    pill.group.scale.setScalar(CAPSULE);
    pill.group.position.set(side * CAPSULES, 0, -12);
    pill.group.rotation.order = 'YXZ';
  }
  const colors = host.workers.length ? host.workers.map((w) => w.color) : [PALETTE.poppy, PALETTE.sky, PALETTE.wheat, PALETTE.mint];
  await breathe();
  const line = laundry(colors, 60, 11.5, 4, 5);
  line.group.position.set(0, 60, -8);
  await breathe();
  const board = endingBoard(CARD);
  await breathe();
  const blocks = buildBlocks(FIELD, SIGNS);
  await breathe();
  const chaff = buildChaff(SPEED, TALL, soft);
  await breathe();
  const overhead = await buildOverhead(9000, colors);
  await breathe();
  const income = coins(soft ? 500 : 2600, { inner: 16, outer: 78, rise: 62, size: 0.62 });
  // It sits in the mouth of the colony's own sun, so the machine's eye is the daylight.
  const rise = eye(150);
  rise.mesh.position.set(0, 260, -1600);
  // The sun is behind the headliner, so the stage needs a key of its own.
  const key = new THREE.DirectionalLight('#ffe6c4', 1.1);
  key.position.set(-30, 40, 90);
  set.add(key, key.target, red.group, blue.group, white.group, line.group, board.group, blocks.mesh, chaff.mesh, overhead.points, income.mesh, rise.mesh);
  scene.add(set);
  const giant = kit.performer.group;

  const grade = look({ bloom: 0.55, bloomThreshold: 1.05, vignette: 0.32 });
  const gaze = new THREE.Vector3();
  const middle = new THREE.Vector3();
  const sight = new THREE.Vector3();
  const clear = [
    { x: 0, z: 0, radius: CLEAR - 1 },
    { x: -CAPSULES, z: -12, radius: 9 },
    { x: CAPSULES, z: -12, radius: 9 },
  ];

  await breathe();
  const heaveOf = buildHeave(soft);
  let land = heaveOf({ time: T.start, beat: FIRST, phase: 0 } as Cue);
  let grounded = true;
  let held = 1;
  const drift = new THREE.Vector3();
  const feet: Solid = { x: 0, z: 0, radius: 8, top: 46 };
  const pillars: Solid[] = [-CAPSULES, CAPSULES].map((x) => ({ x, z: -12, radius: CAPSULE, top: 6 * CAPSULE }));
  const standing = [...pillars, feet];
  /** How far over the grass somebody is who has hands under them, and not a dip in the ground. */
  const borne = (hands: number) => Math.max(0.25, hands * 0.45);
  const venue: Venue = {
    footing: 'grass',
    // Hands only hold somebody who came down on them. Whoever is walking has the crowd step aside.
    ground(x, z, y) {
      // The face of the blocks is felt a little before it is reached, or eyes would be in it.
      const base = heaveAt(land, x, z > BROW && z < BROW + 0.5 ? BROW : z);
      const hands = handsAt(x, z) * (z < BROW + 1 ? held : 1);
      const on = hands > 0.3 && (grounded ? y > base + borne(hands) : y >= base + hands - 0.1);
      return on ? base + hands : base;
    },
    solids: standing,
    drift,
    // Inside this the valley floor is level, and nobody gets under the headliner once it has stepped back.
    bounds: { x: 0, z: 50, radius: 45 },
    lens: 62,
  };
  /** Whether they are on the crowd's hands, or in the air over them. */
  const carried = ({ at }: Owner) => {
    const hands = handsAt(at.x, at.z) * (at.z < BROW + 1 ? held : 1);
    return hands > 0.3 && at.y > heaveAt(land, at.x, at.z) + borne(hands);
  };

  const door = { at: new THREE.Vector3(), normal: new THREE.Vector3(), open: 0, size: 0 };
  /** On its shoulders and along its back, at scale 1. */
  const seats = [
    [-0.21, 0.72, 0.33],
    [0.21, 0.72, 0.33],
    [-0.09, 0.75, 0.2],
    [0.1, 0.75, 0.18],
  ].map(([x, y, z]) => ({ on: new THREE.Vector3(x, y, z), at: new THREE.Vector3(), yaw: 0, settled: 0, size: 1.5, pose: 'stand' as 'stand' | 'fly' }));
  const print = footprint();
  const lingered = new THREE.Vector3();
  const spot = new THREE.Vector3();
  /** How near they have been over the last moments, 0 to 1, and round about where. It takes its time to notice, and to get up. */
  function company({ time }: Cue, { at, trail }: Owner) {
    let near = 0;
    lingered.set(0, 0, 0);
    lately(time, 1.7, (then, weight) => {
      const spot = trail.when(then, print)?.at ?? at;
      near += weight * (1 - ramp(Math.hypot(spot.x, spot.z), CLOSE[0], CLOSE[1]));
      lingered.addScaledVector(spot, weight);
    });
    return near;
  }
  /** The lines it sings to whoever has come up to it. In between it has everybody else to play to. */
  const sings = (time: number) => Math.max(envelope(time, T.skynet + 0.2, T.up + 0.5, T.wake - 0.9, T.wake - 0.3), envelope(time, T.fling + 0.3, T.fling + 1.1, T.most - 1.2, T.most - 0.4));
  /** How long they have been up on the curve, or over it, 0 to 1. */
  function above({ time }: Cue, { at, trail }: Owner) {
    if (time < T.most) return 0;
    let up = 0;
    lately(time, 0.9, (then, weight) => {
      const top = PEAK * risen(then, soft);
      const { y, z } = trail.when(then, print)?.at ?? at;
      if (top > 1.5) up += weight * ramp(y / top, 0.35, 0.8) * (1 - ramp(z, BROW + 8, BROW + 22));
    });
    return up;
  }
  /** How far it has stepped back to have them in front of it, and how far down it is for them. */
  function beside(cue: Cue, owner: Owner) {
    // It has the top of the curve until they are up there themselves, and leaps off the back of it to make room.
    const swap = above(cue, owner);
    const near = Math.max(swap, company(cue, owner) * ramp(cue.time, T.skynet, T.up));
    const low = near * sings(cue.time);
    const room = mix(mix(TALLER, ROOM, low), ACROSS, swap);
    lingered.z = mix(lingered.z, BROW - 9, swap);
    const across = Math.min(room, Math.abs(lingered.x));
    return { near, low, swap, back: near * THREE.MathUtils.clamp(Math.sqrt(room * room - across * across) - lingered.z, 0, UPSTAGE) };
  }
  /** How high somebody that size stands at x: on the curve, until they have stepped back off the far side of it. */
  const perch = (x: number, back: number) => blocksAt(land, x, FIELD.z) * (1 - ramp(back, FIELD.depth / 2 + 1, FIELD.depth / 2 + 11));
  /** The way it is turned to play to one side of the field and then the other. */
  const turned = (time: number) => 0.95 * (envelope(time, T.fling + 0.3, T.fling + 0.8, T.fling + 1.5, T.fling + 2) - envelope(time, T.fling + 1.7, T.fling + 2.2, T.most - 0.7, T.most - 0.2));
  /** The land as it is now. The kick starts at its foot, wherever that has got to. */
  function heaved(cue: Cue, owner: Owner) {
    land = heaveOf(cue);
    land.z = -beside(cue, owner).back;
    return land;
  }
  /** From the throw until the white pill their friends are level with them, on both sides and never in front. */
  function abreast({ time }: Cue, owner: Owner) {
    const settled = envelope(time, T.outcome - 0.2, T.outcome + 0.4, T.im - 0.2, T.im + 0.4);
    if (soft || settled <= 0) return null;
    const { at } = owner;
    return seats.map((seat, i) => {
      const side = i % 2 ? 1 : -1;
      const x = at.x + side * (i < 2 ? 5.2 : 4.4);
      const z = at.z + (i < 2 ? -6.5 : 0.9);
      seat.at.set(x, Math.max(at.y + (owner.grounded ? -2 : 0.25 * Math.sin(time * 2 + i)), venue.ground(x, z, at.y)), z);
      return Object.assign(seat, { yaw: bearing(seat.at, giant.position), settled, size: 1, pose: owner.grounded ? ('stand' as const) : ('fly' as const) });
    });
  }
  /** It comes down on one knee in front of them, wherever in the field they are. */
  function knelt(cue: Cue, owner: Owner) {
    const { time } = cue;
    const { at } = owner;
    const { near, low, swap, back } = beside(cue, owner);
    const down = ramp(time, T.im - 0.3, T.white + 0.9);
    // Straight towards them or straight back from them, and never over their heads.
    const away = Math.max(0.01, Math.hypot(at.x, at.z + back));
    const stride = ((away - KNEEL) / away) * down;
    const x = at.x * stride;
    const z = -back + (at.z + back) * stride;
    heaved(cue, owner);
    const y = mix(perch(0, back) - SINK * low + 26 * swap * (1 - swap), Math.max(0, blocksAt(land, at.x, at.z)) - SINK, down);
    const yaw = Math.atan2(mix(lingered.x, at.x, down) - x, mix(lingered.z, at.z, down) - z) * Math.max(near, down) + turned(time) * (1 - near);
    return { x, y, z, yaw, scale: mix(GIANT, NEAR, down), low, down, back };
  }
  /** The white pill grows out of the open hand, comes to them and parts in the middle, and there is somewhere else inside. */
  function offer(cue: Cue, owner: Owner) {
    const { time, beat } = cue;
    const { eye } = owner;
    const { at, normal } = door;
    const { x, y, z, yaw } = knelt(cue, owner);
    const born = pop(clamp01((time - T.pill + 0.12) / 0.6));
    const come = ramp(beat, LAST - DOOR.lead + 0.5, LAST + DOOR.tail);
    door.size = born * mix(0.5, 1.5, ramp(come, 0, 0.6));
    door.open = ramp(beat, LAST - DOOR.lead, LAST - 1.4);
    at.copy(PALM).multiplyScalar(NEAR).applyAxisAngle(UP, yaw);
    at.x += x;
    at.y += y + 3 * door.size + 0.2;
    at.z += z;
    normal.set(eye.x - at.x, 0, eye.z - at.z).normalize();
    // Down to their eyes first, or all they would see is its underside.
    at.y = mix(at.y, eye.y, ramp(come, 0, 0.5));
    at.lerp(gaze.copy(eye).addScaledVector(normal, 2).setY(at.y), come);
    const { group, cap } = white;
    group.visible = born > 0.001;
    group.scale.setScalar(Math.max(0.001, door.size));
    group.rotation.y = Math.atan2(normal.x, normal.z);
    group.position.copy(at).y -= (3 + 1.6 * door.open) * door.size;
    cap.position.y = 2.75 + 3.2 * door.open;
  }

  /** The ending comes up behind it into its hands, turns over on "dropped", and is flung away over everybody's heads. */
  function show({ time }: Cue, { at }: Owner) {
    const { group } = board;
    const flown = (time - T.fling) / (soft ? 2.8 : 1.9);
    group.visible = time > T.wake - 0.4 && flown < 1.25;
    const lifted = pop(clamp01((time - T.wake + 0.35) / 0.7));
    const { x, z } = giant.position;
    const held = kit.performer.pill.y + CARD * 0.27;
    if (flown <= 0) {
      group.position.set(x, mix(-CARD, held, lifted), z + mix(-9, 1.5, ramp(lifted, 0.7, 1)));
      group.rotation.set(0.12, 0, 0);
    } else {
      const from = GIANT * 1.75 + CARD * 0.27;
      group.position.set(mix(x, at.x, flown), mix(from, at.y + 13, ramp(flown, 0, 0.6)), mix(z + 1.5, at.z + 50, flown));
      // Face down, so that it can be read as it goes over.
      group.rotation.set(mix(0.12, Math.PI / 2, ramp(flown, 0, 0.35)), 0, soft ? 0 : 7 * flown * flown);
    }
    board.update(thud(clamp01((time - T.dropped + 0.42) / 0.42) + Math.max(0, time - T.dropped) * 1.4));
  }

  /** Everything that has just touched the curve: boots, hands, and whatever was thrown at it. */
  function touches(cue: Cue, { deeds }: Owner): Touch[] {
    const { time } = cue;
    if (risen(time, soft) < 0.02) return [];
    const found: Touch[] = [];
    const touch = (at: THREE.Vector3, when: number) => {
      const z = THREE.MathUtils.clamp(at.z, FIELD.z - FIELD.depth / 2, BROW);
      const top = blocksAt(land, at.x, z);
      if (when <= time && time - when < RINGS_FOR && top > 0.5 && Math.abs(at.z - z) < 2.5 && at.y > 0.4 && at.y < top + 2.5) found.push({ at, time: when });
    };
    for (const { kind, at, time: when } of deeds.log) if (kind === 'land' || kind === 'jump' || kind === 'lamp') touch(at, when);
    for (const thrown of inFlight(deeds, cue)) {
      for (const { at, after } of thrown.hits) touch(at.clone().multiplyScalar(thrown.size), thrown.at + after);
      touch(whereabouts(thrown, thrown.burst - thrown.at, new THREE.Vector3()).multiplyScalar(thrown.size), thrown.burst);
    }
    return found.sort((a, b) => a.time - b.time);
  }

  function update(cue: Cue, owner: Owner) {
    const { time } = cue;
    scene.add(kit.colony.group, giant, kit.crowd.group, kit.pyro.group);
    heaved(cue, owner);
    const open = ramp(time, T.skynet - 0.1, T.up + 0.3) * (1 - 0.85 * envelope(time, T.folding - 0.25, T.folding - 0.12, T.folding, T.folding + 0.18));
    const gold = ramp(time, T.folding, T.socks + 0.5);
    rise.update(open, gold, cue.kick);
    const morning = ramp(time, T.most, T.outcome + 0.6);
    const hush = envelope(time, T.im - 0.1, T.white + 0.2, T.end + 1, T.end + 2);
    kit.colony.update(cue, {
      day: mix(mix(mix(0.16, 0.5, gold), 0.78, morning), 0.26, hush),
      gold: mix(0.35, 0.8, gold),
      wind: 0.35 + 0.3 * cue.bass,
      path: 0,
      clear,
      heave: land,
      ripple: { x: 0, z: land.z, radius: land.rings[0].radius, strength: land.rings[0].height },
    });
    scene.environmentIntensity = mix(mix(0.3, 0.85, gold), 0.4, hush);

    chaff.update(owner.at, mix(0.25, 0.9, gold) * (1 - 0.6 * hush), CLEAR - 4);
    overhead.update(cue.beat, mix(1, 0.4, gold) + 0.5 * hush, host.plateHeight, soft);
    line.update(cue, ramp(time, T.folding, T.socks + 0.25), ramp(time, T.up, T.folding) * (1 - ramp(time, T.wake - 0.5, T.wake + 0.3)));

    income.update(time, T.universal - 0.3, T.most, ramp(time, T.universal, T.income) * 0.6 + 0.4);
    const chosen = 1 - ramp(time, T.im - 0.2, T.white);
    blocks.update(land.blocks.heights, cue, {
      standing: owner.grounded && blocksAt(land, owner.at.x, owner.at.z) > 0.5 ? owner.at : null,
      touches: touches(cue, owner),
      red: ramp(time, T.red - 0.08, T.red + 0.12) * chosen,
      blue: ramp(time, T.blue - 0.08, T.blue + 0.12) * chosen,
    });

    const { x, y, z, yaw, scale, low, back } = knelt(cue, owner);
    const twist = (pill: typeof red, word: number, side: number) => {
      const hit = envelope(time, word - 0.12, word + 0.5, T.white, T.white + 0.6);
      pill.cap.position.y = 2.75 + 0.9 * pop(clamp01((time - word + 0.1) / 0.5)) * hit;
      // They lean right over the crowd to be chosen, towards whoever has to choose.
      const towards = Math.atan2(owner.at.x - side * CAPSULES, owner.at.z + 12 + back);
      const idly = side * 0.5 + (soft ? 0 : 0.25 * Math.sin(cue.beat * Math.PI * 0.25));
      pill.group.rotation.set(0.5 * hit + (soft ? 0 : 0.03 * cue.kick * hit), mix(idly, towards, hit), side * -0.05 * (1 - hit));
      pill.glow.color.set(side < 0 ? '#ff5a3c' : '#4aa8ff').multiplyScalar(0.8 + 2.4 * hit + cue.kick * hit);
      pill.group.position.y = -52 * (1 - pop(clamp01((time - T.start) / 1.4))) + 0.5 * cue.kick + perch(side * CAPSULES, back + 12);
      pill.group.position.z = -12 - back;
    };
    twist(red, T.red, -1);
    twist(blue, T.blue, 1);

    giant.scale.setScalar(scale);
    giant.position.set(x, y + mix(-50, 0, pop(clamp01((time - T.start + 0.3) / 1.6))), z);
    giant.rotation.set(0, yaw, 0);
    if (time > T.red - 0.2 && time < T.im) gaze.set(time < T.blue - 0.1 ? -CAPSULES : CAPSULES, 30, -12 - back);
    else if (Math.abs(turned(time)) > 0.1 && low < 0.1) gaze.set(70 * Math.sin(yaw), 8, 70 * Math.cos(yaw));
    else gaze.copy(owner.eye);
    kit.performer.update(cue, { ...perform(ROUTINE, time), gaze, over: { move: 'crouch', most: low } });
    giant.updateMatrixWorld();
    offer(cue, owner);
    show(cue, owner);

    kit.crowd.update(cue, {
      shape: 'field',
      present: 1,
      hype: 0.35 + 0.65 * ramp(time, T.up, T.socks),
      lights: hush * 0.7,
      center: middle,
      clear: CLEAR,
      owner,
      // Whoever is right in front of them leaves a gap to see it through.
      lane: { to: sight.set(giant.position.x, 0, giant.position.z).sub(owner.at).setY(0).normalize().multiplyScalar(11).add(owner.at), radius: 0.8, wide: 0, level: true },
      // They crouch as the kick reaches them and leave the ground on its crest.
      surge: { delay: EACH, lead: 0.3 + EACH * land.z },
    });
    kit.pyro.update(cue, {
      beams: 0.55 + 0.45 * hush,
      jets: ramp(time, T.dropped - 0.05, T.dropped) * (1 - hush),
      confetti: time > T.outcome ? 1 : 0,
      since: T.outcome,
      colors: [PALETTE.gold, PALETTE.poppy, PALETTE.white, PALETTE.sky],
      center: middle,
      span: 90,
      light: 0.6,
      answers: answers(owner, cue),
    });
    grade.exposure = 0.88 + 0.12 * cue.kick * (soft ? 0 : 1) - 0.18 * hush;
    grade.split = soft ? 0 : 5 * envelope(time, T.dropped - 0.02, T.dropped, T.dropped + 0.05, T.dropped + 0.35);
    grade.saturation = 1.12;
  }

  return {
    id: 'chorus1',
    scene,
    look: grade,
    update,
    spawn(cue) {
      land = heaveOf(cue);
      land.z = 0;
      return { at: new THREE.Vector3(0, venue.ground(0, ROWS, 100), ROWS), yaw: 0 };
    },
    arrive: (_cue, owner) => dropped(owner),
    focus(cue, out, owner) {
      const { x, y, z, yaw, scale, low, down } = knelt(cue, owner);
      // From out in the crowd the curve is what there is to see, and its middle is where the headliner's feet are.
      const up = clamp01(owner.at.y / (0.5 * PEAK));
      const curve = risen(cue.time, soft);
      out
        .copy(BODY)
        .multiplyScalar(1 - 0.9 * curve * (1 - up))
        .lerp(CHEST, curve * up);
      out.lerp(FACE, Math.max(low, down)).multiplyScalar(scale).applyAxisAngle(UP, yaw);
      out.set(out.x + x, out.y + y, out.z + z);
      // However close they have come, they look high enough to have all of the card in view.
      const away = Math.max(1, Math.hypot(owner.eye.x - x, owner.eye.z - z));
      const high = owner.eye.y + away * Math.tan(Math.atan2(GIANT * 1.75 + CARD * 0.56, away) - 0.47);
      out.y = mix(out.y, Math.max(out.y, high), envelope(cue.time, T.wake - 0.5, T.wake + 0.3, T.fling - 0.1, T.fling + 0.6));
      if (cue.time < T.pill - 0.2) return out;
      // From its face to what it is holding out, and from that to what is inside.
      offer(cue, owner);
      return out.lerp(door.at, 0.45 * ramp(cue.time, T.pill - 0.2, T.pill + 0.5) + 0.55 * ramp(cue.beat, LAST - 2.4, LAST - 0.6));
    },
    // Its arms as well, and once it kneels the pill it holds out.
    wide: (cue, owner) => knelt(cue, owner).scale * 1.05,
    venue(cue, owner) {
      heaved(cue, owner);
      grounded = owner.grounded;
      // Its feet are somewhere else once it bends down.
      venue.solids = cue.time < T.im ? standing : pillars;
      feet.z = knelt(cue, owner).z;
      // On the blocks they stand on their own feet.
      held = 1 - ramp(cue.time, T.most - 0.8, T.most - 0.1);
      const away = Math.max(0.01, Math.hypot(owner.at.x, owner.at.z));
      // For the white pill everybody stands still.
      const pass = carried(owner) ? (-PASS / away) * (1 - ramp(cue.time, T.im - 0.5, T.im)) : 0;
      drift.set(owner.at.x * pass, 0, owner.at.z * pass);
      return venue;
    },
    play(cue, owner, dt) {
      const { body, at, velocity, ahead, deeds } = owner;
      for (const { beat } of answers(owner, cue)) {
        const heard = (on: number) => timeOfBeat(on) <= cue.time && timeOfBeat(on) > cue.time - dt;
        if (heard(beat + 1)) host.sound('spark', 1);
      }
      if ([T.most, T.likely, T.outcome, T.red, T.blue].some((word) => word <= cue.time && word > cue.time - dt)) host.sound('answered', 1);
      // Whoever is still on the string swings up off the end of it, and comes down with the first kick.
      if (body.riding && cue.time - dt < T.start) body.launch(velocity.x, SWING, velocity.z);
      if (soft) return;
      const { heights } = heaved(cue, owner).blocks;
      const hop = body.cues.some(({ kind }) => kind === 'jump');
      const up = risen(cue.time, soft);
      // The kick that went out on "most" gets to them on "outcome", and puts them on top of it. After that it takes a jump.
      const thrown = cue.time >= T.outcome && cue.time - dt < T.outcome;
      if (at.z > BROW && (thrown || (hop && up > 0.6 && at.z < BROW + 12))) {
        const x = thrown ? THREE.MathUtils.clamp(at.x * 0.35, -9, 9) : at.x;
        const top = PEAK * risen(cue.time + 2, soft) * Math.exp(-0.5 * (x / FIELD.width / 3.4) ** 2);
        const rise = Math.sqrt(2 * GRAVITY * Math.max(1, top + OVER - at.y));
        const flight = rise / GRAVITY + Math.sqrt((2 * OVER) / GRAVITY);
        // The air takes some of the speed on the way.
        const reach = 0.3 / (1 - Math.exp(-0.3 * flight));
        // Whoever is right in front of it comes down just over the edge, or they would fly into the face on the way up.
        body.launch((x - at.x) * reach, rise, (Math.max(BROW - 6, BROW - 0.8 * (at.z - BROW)) - at.z) * reach);
        return;
      }
      // The face of the curve takes whoever touches it up to the top, over its lamps. While it sinks, the crowd throws up whoever fell off it as well, or they would have nothing but a wall in front of them for the white pill.
      const sinks = cue.time > T.blue - 0.4;
      const tossed = sinks && at.y < HANDS + 1 && at.z < BROW + 7;
      const face = at.z > BROW - 0.2 && (at.z < BROW + 1.4 || tossed) ? (blocksAt(land, at.x, BROW) * risen(cue.time + (sinks ? 0.45 : 0), soft)) / Math.max(0.01, up) : 0;
      if (face > 1.2 && at.y < face + 0.3) {
        const lift = Math.min(19, Math.sqrt(2 * GRAVITY * (face + 2.2 - at.y)));
        if (velocity.y < lift - 3) {
          body.launch(velocity.x * 0.5, lift, face - at.y < 1.5 ? -6 : -2);
          deeds.note('lamp', cue.time, spot.set(at.x, at.y + 1, BROW));
          host.sound('chime', 0.5);
        }
        return;
      }
      if (owner.grounded && up > 0.3 && blocksAt(land, at.x, at.z) > 0.5 && padAt(at.x, at.z) !== padAt(at.x - velocity.x * dt, at.z - velocity.z * dt)) host.sound('chime', 0.4);
      if (!hop) return;
      const block = Math.floor(at.x / FIELD.width + FIELD.count / 2);
      if (up > 0.3 && Math.abs(at.z - FIELD.z) < FIELD.depth / 2 && heights[block] > 0.5) {
        // One jump is one block, the way they are looking, or up towards the middle.
        const inward = Math.sign((FIELD.count - 1) / 2 - block);
        const next = THREE.MathUtils.clamp(block + (Math.abs(ahead.x) > 0.35 ? Math.sign(ahead.x) : inward), 0, FIELD.count - 1);
        const to = (next - (FIELD.count - 1) / 2) * FIELD.width;
        // To where the top of it will be by then: it can come up faster than anybody jumps.
        const top = (heights[next] * risen(cue.time + HOP, soft)) / up;
        body.launch((to - at.x) / HOP, Math.max(8, (top - at.y) / HOP + (GRAVITY * HOP) / 2), velocity.z * 0.4);
        return;
      }
      // Jumping just as the kick arrives goes with it, far over everybody's heads.
      const away = Math.hypot(at.x, at.z - land.z);
      const wave = land.rings.find(({ radius, height }) => height > 0.4 && Math.abs((away - radius) / SPEED - 0.04) < 0.16);
      if (wave) body.launch(velocity.x, wave.height > 1 ? 17 : 12, velocity.z);
    },
    // For the white pill their friends have the best seats in the house.
    squad(cue, owner) {
      const settled = ramp(cue.time, T.im + 0.2, T.white + 0.9);
      if (settled <= 0) return abreast(cue, owner);
      const { x, y, z, yaw, scale } = knelt(cue, owner);
      return seats.map((seat) => {
        seat.at.copy(seat.on).multiplyScalar(scale).applyAxisAngle(UP, yaw);
        seat.at.x += x;
        seat.at.y += y;
        seat.at.z += z;
        return Object.assign(seat, { yaw: yaw + Math.PI, settled, size: 1.5, pose: 'stand' as const });
      });
    },
    prompt(cue, owner) {
      if (owner.deeds.last('jump')) return null;
      if (cue.time < T.wake) return 'Space to jump with the wave';
      return cue.time > T.outcome && cue.time < T.red ? 'Space to climb' : null;
    },
    gate(cue, owner, _progress, gate) {
      offer(cue, owner);
      gate.at.copy(door.at);
      gate.normal.copy(door.normal);
      gate.half.set(0.94, 1.6 * door.open).multiplyScalar(door.size);
    },
    dispose() {
      scene.remove(kit.colony.group, giant, kit.crowd.group, kit.pyro.group);
      env.dispose();
      release(scene);
    },
  };
};
