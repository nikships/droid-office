import * as THREE from 'three';
import type { Owner } from '../../concert/owner';
import type { Solid, Venue } from '../../concert/venue';
import { look, PALETTE, release, type MakeAct } from '../act';
import { type Heave, heaveAt, MAX_RINGS } from '../colony/heave';
import { envelope, ramp, sung, timeOfBar, timeOfBeat, type Cue } from '../score';
import { answers } from '../pyro/answer';
import { buildBlocks } from '../stage/blocks';
import { capsule } from '../stage/capsule';
import { buildChaff } from '../stage/chaff';
import { coins } from '../stage/coins';
import { eye } from '../stage/eye';
import { endingBoard } from '../stage/flap';
import { clamp01, mix, pop, reflections, thud } from '../stage/kit';
import { laundry } from '../stage/laundry';
import { buildOverhead } from '../stage/overhead';
import { perform, type Routine } from '../stage/routine';

/** Fifteen storeys tall over the field, and nearer to four once it has come down to them. */
const GIANT = 46 / 1.8;
const NEAR = 32 / 1.8;
/** How far it goes up with the field, so that whoever is on top still has all of it over them. */
const MOUND = 15;
/** Metres in front of the owner that it kneels down. Its face ends up over halfway to them. */
const KNEEL = 19;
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

/** How high the crowd's hands are, and how fast they pass somebody along. */
const HANDS = 1.55;
const PASS = 3.2;

const FIELD = { count: 17, width: 6, depth: 54, z: 39 };
const PEAK = 24;
/** Seconds in the air between one block and the next. */
const HOP = 0.85;
const GRAVITY = 18;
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
};

/** The headliner's moves, each starting when named. */
const ROUTINE: Routine = [
  [0, 'idle', 0.4],
  [T.up, 'groove', 0.9],
  [T.ending, 'point', 0.9],
  [timeOfBar(42.5), 'groove', 1],
  [T.high, 'present', 0.8],
  [T.most - 0.4, 'groove', 0.8],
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
    for (let i = 0; i < FIELD.count; i++) heights[i] = rise * (PEAK + pump) * Math.exp(-0.5 * ((i - (FIELD.count - 1) / 2) / 3.4) ** 2);
    return heave;
  };
}

/** How high the hands are held at x, z: nowhere on the apron, and lower along its edge, to set people down. */
const handsAt = (x: number, z: number) => (Math.abs(Math.atan2(x, z)) < 1.05 ? HANDS * ramp(Math.hypot(x, z), CLEAR + 0.5, CLEAR + 4) : 0);

export const chorus1: MakeAct = (kit) => {
  const { soft, host } = kit;
  const scene = new THREE.Scene();
  const env = reflections(host.renderer, { sky: '#5fa9d8', horizon: '#ffd9a0', ground: '#a8662a', key: '#fff3dc' });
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
  const line = laundry(colors, 60, 11.5, 4, 5);
  line.group.position.set(0, 53, -8);
  const board = endingBoard(84);
  const blocks = buildBlocks(FIELD);
  const chaff = buildChaff(SPEED, TALL, soft);
  const overhead = buildOverhead(9000, colors);
  const tall = new THREE.Vector2();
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

  const heaveOf = buildHeave(soft);
  let land = heaveOf({ time: T.start, beat: FIRST, phase: 0 } as Cue);
  let grounded = true;
  let held = 1;
  const drift = new THREE.Vector3();
  const feet: Solid = { x: 0, z: 0, radius: 8, top: 46 };
  const pillars: Solid[] = [-CAPSULES, CAPSULES].map((x) => ({ x, z: -12, radius: CAPSULE, top: 6 * CAPSULE }));
  const standing = [...pillars, feet];
  const venue: Venue = {
    footing: 'grass',
    // Hands only hold somebody who came down on them. Whoever is walking has the crowd step aside.
    ground(x, z, y) {
      const base = heaveAt(land, x, z);
      const hands = handsAt(x, z) * held;
      const on = hands > 0.3 && (grounded ? y > base + hands * 0.45 : y >= base + hands - 0.1);
      return on ? base + hands : base;
    },
    solids: standing,
    drift,
    // Inside this the valley floor is level.
    bounds: { x: 0, z: 36, radius: 44 },
    lens: 62,
  };
  /** Whether they are on the crowd's hands, or in the air over them. */
  const carried = ({ at }: Owner) => {
    const hands = handsAt(at.x, at.z) * held;
    return hands > 0.3 && at.y > heaveAt(land, at.x, at.z) + hands * 0.45;
  };

  const door = { at: new THREE.Vector3(), normal: new THREE.Vector3(), open: 0, size: 0 };
  /** On its shoulders and along its back, at scale 1. */
  const seats = [
    [-0.21, 0.72, 0.33],
    [0.21, 0.72, 0.33],
    [-0.09, 0.75, 0.2],
    [0.1, 0.75, 0.18],
  ].map(([x, y, z]) => ({ on: new THREE.Vector3(x, y, z), at: new THREE.Vector3(), yaw: 0, settled: 0, size: 1.5, pose: 'stand' as const }));
  /** It comes down on one knee in front of them, wherever in the field they are. */
  function knelt({ time }: Cue, { at }: Owner) {
    const down = ramp(time, T.im - 0.3, T.white + 0.9);
    const away = Math.max(0.01, Math.hypot(at.x, at.z));
    const stride = ((away - KNEEL) * down) / away;
    return { x: at.x * stride, y: mix(risen(time, soft) * MOUND, Math.max(0, at.y - 1), down), z: at.z * stride, yaw: Math.atan2(at.x, at.z) * down, scale: mix(GIANT, NEAR, down) };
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

  function update(cue: Cue, owner: Owner) {
    const { time } = cue;
    scene.add(kit.colony.group, giant, kit.crowd.group, kit.pyro.group);
    land = heaveOf(cue);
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
      ripple: { x: 0, z: 0, radius: land.rings[0].radius, strength: land.rings[0].height },
    });
    scene.environmentIntensity = mix(mix(0.3, 0.85, gold), 0.4, hush);

    chaff.update(owner.at, mix(0.25, 0.9, gold) * (1 - 0.6 * hush), CLEAR - 4);
    overhead.update(cue.beat, mix(1, 0.4, gold) + 0.5 * hush, host.renderer.getDrawingBufferSize(tall).y, soft);
    line.update(cue, ramp(time, T.folding, T.socks + 0.25), ramp(time, T.up, T.folding) * (1 - ramp(time, T.wake - 0.5, T.wake + 0.3)));

    // The board stands up out of the wheat on "wake up" and bows out before the money.
    const stand = pop(clamp01((time - T.wake + 0.35) / 0.9)) * (1 - ramp(time, timeOfBar(43), timeOfBar(43.02)));
    board.group.visible = stand > 0.001;
    board.group.position.set(0, mix(-30, 64, stand), -34);
    board.update(thud(clamp01((time - T.dropped + 0.42) / 0.42) + Math.max(0, time - T.dropped) * 1.4));

    income.update(time, T.universal - 0.3, T.most, ramp(time, T.universal, T.income) * 0.6 + 0.4);
    blocks.update(land.blocks.heights, cue.kick);

    const twist = (pill: typeof red, word: number, side: number) => {
      const hit = envelope(time, word - 0.12, word + 0.5, T.white, T.white + 0.6);
      pill.cap.position.y = 2.75 + 0.9 * pop(clamp01((time - word + 0.1) / 0.5)) * hit;
      // They lean right over the crowd to be chosen, towards whoever has to choose.
      const towards = Math.atan2(owner.at.x - side * CAPSULES, owner.at.z + 12);
      const idly = side * 0.5 + (soft ? 0 : 0.25 * Math.sin(cue.beat * Math.PI * 0.25));
      pill.group.rotation.set(0.5 * hit + (soft ? 0 : 0.03 * cue.kick * hit), mix(idly, towards, hit), side * -0.05 * (1 - hit));
      pill.glow.color.set(side < 0 ? '#ff5a3c' : '#4aa8ff').multiplyScalar(0.8 + 2.4 * hit + cue.kick * hit);
      pill.group.position.y = -52 * (1 - pop(clamp01((time - T.start) / 1.4))) + 0.5 * cue.kick;
    };
    twist(red, T.red, -1);
    twist(blue, T.blue, 1);

    const { x, y, z, yaw, scale } = knelt(cue, owner);
    giant.scale.setScalar(scale);
    giant.position.set(x, y + mix(-50, 0, pop(clamp01((time - T.start + 0.3) / 1.6))), z);
    giant.rotation.set(0, yaw, 0);
    if (time > T.red - 0.2 && time < T.im) gaze.set(time < T.blue - 0.1 ? -CAPSULES : CAPSULES, 30, 0);
    else gaze.copy(owner.eye);
    kit.performer.update(cue, { ...perform(ROUTINE, time), gaze });
    giant.updateMatrixWorld();
    offer(cue, owner);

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
      surge: { delay: 1 / (SPEED * (timeOfBeat(FIRST + 1) - T.start)), lead: 0.3 },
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
      answers: answers(owner, cue, venue),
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
      return { at: new THREE.Vector3(0, venue.ground(0, 46, 100), 46), yaw: 0 };
    },
    // Out of the balloon and down onto the crowd, as the first kick sets off towards them.
    arrive: () => ({ at: new THREE.Vector3(0, 14, 46), yaw: 0 }),
    focus: (cue, out) => (cue.time < T.pill ? out.set(0, 27 + 1.3 * MOUND * risen(cue.time, soft), 0) : out.copy(door.at)),
    venue(cue, owner) {
      land = heaveOf(cue);
      grounded = owner.grounded;
      // Its feet are somewhere else once it bends down.
      venue.solids = cue.time < T.im ? standing : pillars;
      // On the blocks they stand on their own feet, and for the white pill everybody stands still.
      held = 1 - ramp(cue.time, T.most - 0.8, T.most - 0.1);
      const away = Math.max(0.01, Math.hypot(owner.at.x, owner.at.z));
      const pass = carried(owner) ? -PASS / away : 0;
      drift.set(owner.at.x * pass, 0, owner.at.z * pass);
      return venue;
    },
    play(cue, owner, dt) {
      const { body, at, velocity, ahead } = owner;
      for (const { beat } of answers(owner, cue, venue)) {
        const heard = (on: number) => timeOfBeat(on) <= cue.time && timeOfBeat(on) > cue.time - dt;
        if (heard(beat)) host.sound('pop', 0.6);
        if (heard(beat + 1)) host.sound('spark', 1);
      }
      if (soft || !body.cues.some(({ kind }) => kind === 'jump')) return;
      land = heaveOf(cue);
      const { heights } = land.blocks;
      const block = Math.floor(at.x / FIELD.width + FIELD.count / 2);
      if (risen(cue.time, soft) > 0.3 && Math.abs(at.z - FIELD.z) < FIELD.depth / 2 && heights[block] > 0.5) {
        // One jump is one block, the way they are looking, or up towards the middle.
        const inward = Math.sign((FIELD.count - 1) / 2 - block);
        const next = THREE.MathUtils.clamp(block + (Math.abs(ahead.x) > 0.35 ? Math.sign(ahead.x) : inward), 0, FIELD.count - 1);
        const to = (next - (FIELD.count - 1) / 2) * FIELD.width;
        body.launch((to - at.x) / HOP, Math.max(8, (heights[next] - heights[block]) / HOP + (GRAVITY * HOP) / 2), velocity.z * 0.4);
        return;
      }
      // Jumping just as the kick arrives goes with it, far over everybody's heads.
      const away = Math.hypot(at.x, at.z);
      const wave = land.rings.find(({ radius, height }) => height > 0.4 && Math.abs((away - radius) / SPEED - 0.04) < 0.16);
      if (wave) body.launch(velocity.x, wave.height > 1 ? 17 : 12, velocity.z);
    },
    // For the white pill their friends have the best seats in the house.
    squad(cue, owner) {
      const settled = ramp(cue.time, T.im + 0.2, T.white + 0.9);
      if (settled <= 0) return null;
      const { x, y, z, yaw, scale } = knelt(cue, owner);
      return seats.map((seat) => {
        seat.at.copy(seat.on).multiplyScalar(scale).applyAxisAngle(UP, yaw);
        seat.at.x += x;
        seat.at.y += y;
        seat.at.z += z;
        return Object.assign(seat, { yaw: yaw + Math.PI, settled });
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
