import * as THREE from 'three';
import { look, type MakeAct } from '../act';
import type { Spot } from '../../concert/act';
import { bearing, type Owner } from '../../concert/owner';
import type { Venue } from '../../concert/venue';
import { type Cue, ramp, sung, timeOfBar } from '../score';
import { POINTS } from '../wire/bend';
import { buildButtons, type Press } from '../wire/buttons';
import { type Change, type Knock, shiver, train } from '../wire/mind';
import { BUTTONS, DOOR, FALL, outside, ROOM, SUN } from '../wire/outside';
import { buildPlates, dip, goes } from '../wire/plates';
import { attend, before, heading, pointedAt, settle, shift, type Stand, touching, whereabouts } from '../wire/stand';
import { buildStudio } from '../wire/studio';
import { breathe } from '../../concert/turns';

const ASK = "It looks like you're trying to go outside";
const HELP = 'Would you like help';
const T = {
  sees: timeOfBar(17) + 0.12,
  sits: sung(ASK, 'looks') - 0.35,
  room: sung(ASK, 'trying') - 0.15,
  leaves: sung(ASK, 'go') - 0.1,
  out: sung(ASK, 'outside'),
  knot: timeOfBar(19) + 0.55,
  silence: timeOfBar(20),
  would: sung(HELP, 'Would'),
  you: sung(HELP, 'you'),
  like: sung(HELP, 'like'),
  help: sung(HELP, 'help'),
  leans: timeOfBar(20.75) - 0.42,
  press: timeOfBar(20.75),
  breaks: timeOfBar(20.75) + 0.05,
} as const;
/** The clicks on beats 2 and 4, and then the one hit that matters. */
const KNOCKS: readonly Knock[] = [...[17, 18, 19].flatMap((bar) => [0.25, 0.75].map((beat) => ({ at: timeOfBar(bar + beat), force: 0.5 }))), { at: T.press, force: 1.5 }];
/** Before anybody comes in it is playing by itself: two skipping ropes, one up while the other is down, with nobody at the ends. Metres long, half as high as they go, seconds a turn. */
const SKIPS = { long: 3.3, high: 1.2, turn: timeOfBar(1.25) - timeOfBar(1) } as const;
const FIRST: Stand = { x: 0, z: 4.6, yaw: 0 };
/** What each drawing is drawn round: its own point (x, z) that lands on whoever is there, or will be if they are walking, when, and for how long it travels. */
const PLACED = [
  { at: T.sits, own: [-0.3, 3.5], over: 0.6 },
  { at: T.room, own: [0, 1.4], over: 0.7 },
  { at: T.leaves, own: [1.5, 2.1], over: 0.5 },
  { at: T.knot, own: [0.6, 6.6], over: 0.7 },
] as const;
const ASKED: readonly [number, number] = [0, 5.2];
const ANSWERS = ['yes', 'also'] as const;
/** What there is to look at in each drawing: where it is, how high, and how many metres across. */
const SIGHTS = [
  { at: T.sits, x: -0.5, z: 0, high: 1.1, wide: 2.6 },
  { at: T.room, x: 0.4, z: -1.4, high: 1.4, wide: 4.4 },
  { at: T.leaves, x: 1.5, z: -2.2, high: 1.6, wide: 3.4 },
  { at: T.knot, x: 0.3, z: -0.6, high: 1.7, wide: 3.6 },
  { at: T.would - 0.4, x: 0, z: BUTTONS.face, high: 1.5, wide: BUTTONS.apart + BUTTONS.width + 0.5 },
] as const;
const sightAt = (time: number) => SIGHTS.findLast(({ at }) => time > at);
/** Two friends stand by the outer edges of the buttons like doormen, and two at the owner's elbows. */
const BESIDE = [
  [3.5, 0.75],
  [-3.5, 0.75],
  [2.7, 4.7],
  [-2.7, 4.7],
] as const;
const INDOORS = { paper: new THREE.Color('#aebcd8'), dusk: new THREE.Color('#7f93c0') };
const OUTDOORS = { paper: new THREE.Color('#dcecff'), dusk: new THREE.Color('#2f86ee') };
const PLAIN = { paper: new THREE.Color('#f4f8fd'), dusk: new THREE.Color('#b3cbf0') };

/** Up like something let go under water: quick, a little too far, and still. */
const surface = (time: number, at: number, soft: boolean) => {
  const x = Math.max(0, time - at) / 0.34;
  return soft ? ramp(x, 0, 1) : 1 - Math.exp(-5 * x) * Math.cos(5.2 * x);
};
/** How far in a button is, `age` seconds after a finger left it: slammed, held against the stop, and let back with a bounce. It stays a little down. */
const pushed = (age: number) => {
  if (age < 0) return 0;
  if (age < 0.055) return (age / 0.055) ** 2;
  if (age < 0.14) return 1;
  const x = (age - 0.14) / 0.2;
  return 0.1 + 0.9 * Math.exp(-3.2 * x) * Math.cos(4.6 * x);
};

const spot = new THREE.Vector3();
/** A point of a drawing, on the floor. */
const onFloor = ({ x, z, yaw }: Stand, u: number, v: number, out: THREE.Vector3) => out.set(x + u * Math.cos(yaw) + v * Math.sin(yaw), 0, z - u * Math.sin(yaw) + v * Math.cos(yaw));
const side = (which: string | undefined) => (which === 'also' ? 0.5 : -0.5) * BUTTONS.apart;

export const help: MakeAct = async (kit) => {
  const scene = new THREE.Scene();
  const studio = buildStudio({ paper: '#f4f8fd', dusk: '#cfdff4', shadow: '#1c3a78', warm: 0 }, FALL);
  await breathe();
  const buttons = buildButtons(studio, { top: '#0560c8', bottom: '#12bfae', glow: '#8effe2' });
  await breathe();
  const plates = buildPlates(studio, '#9ff5ff');
  scene.add(studio.group, buttons.group, plates.mesh);
  const shapes = await outside();
  const [day, night] = shapes.outside.marks!.map((at) => at / (POINTS - 1));
  const asks: Change[] = [
    { to: shapes.peek, start: T.sees, land: T.sees + 0.3, from: 0.5, spread: 0.4, spring: 0.1 },
    { to: shapes.working, start: T.sits, land: T.sits + 0.65, from: 0.5, spread: 0.5, hop: 0.1 },
    { to: shapes.room, start: T.room, land: T.room + 0.75, from: 0.42, spread: 0.9 },
    { to: shapes.outside, start: T.leaves, land: T.out + 0.3, from: 0.45, spread: 0.7 },
    { to: shapes.knot, start: T.knot, land: T.knot + 0.75, from: 0.5, spread: 0.4, forward: 0.3 },
    { to: shapes.line, start: T.silence - 0.26, land: T.silence, from: 0.5, spread: 0.2, spring: 0 },
    { to: shapes.answers, start: T.like - 0.05, land: T.help + 0.05, from: 0.5, spread: 0.3, forward: 0.35 },
  ];
  await breathe();
  const content = train(shapes.line, asks);
  /** Nobody has answered, so it reaches for the button itself. */
  await breathe();
  const leaning = train(shapes.line, [...asks, { to: shapes.leaning, start: T.leans, land: T.press - 0.06, from: 0.5, spread: 0.2 }]);
  const grade = look({ bloom: 0.3, bloomThreshold: 1.3, vignette: 0.1, saturation: 1.08, exposure: 1.18 });
  const venue: Venue = { ground: () => 0, bounds: { x: 0, z: 2, radius: 34 }, edge: 'fall' };
  const answered = ANSWERS.map(() => ({ x: 0, z: 0, half: [BUTTONS.width / 2, BUTTONS.depth / 2] as const, top: BUTTONS.height, yaw: 0 }));

  const standOf = (owner: Owner, time: number): Stand => {
    let stand: Stand = { x: 0, z: 0, yaw: 0 };
    for (const { at, own, over } of PLACED) if (time > at) stand = shift(stand, before(heading(owner, at, FIRST, over), own), ramp(time, at, at + over));
    if (time <= T.silence) return stand;
    // Everything lies flat in the silence, so it can be somewhere else when it gets up.
    return attend(owner, whereabouts(owner, T.silence, FIRST), ASKED, T.silence, Math.min(time, T.breaks));
  };
  /** The answer the floor will take: the first one the owner gave, or the wire's own. */
  const answer = ({ deeds }: Owner) => deeds.log.find(({ kind, time }) => kind === 'answer' && time < T.press)?.what ?? 'yes';
  const struckAt = (owner: Owner, time: number, out: THREE.Vector3) => onFloor(standOf(owner, Math.min(time, T.breaks)), side(answer(owner)), BUTTONS.face, out);
  const aimed = (owner: Owner, stand: Stand) => {
    const [yes, also] = ANSWERS.map((which) => {
      onFloor(stand, side(which), BUTTONS.face, spot).setY(BUTTONS.height / 2);
      return spot.sub(owner.eye).normalize().dot(owner.ahead);
    });
    return also > yes ? 'also' : 'yes';
  };
  const downAt = (owner: Owner, which: string, time: number) => {
    const last = owner.deeds.log.findLast(({ kind, what, time: at }) => kind === 'answer' && what === which && at <= time);
    const by = which === answer(owner) ? ramp(time, T.press - 0.03, T.press + 0.05) : 0;
    return Math.max(by, last ? pushed(time - last.time) : 0);
  };
  const say = (owner: Owner, which: string, stand: Stand, time: number) => {
    owner.deeds.note('answer', time, onFloor(stand, side(which), BUTTONS.face, spot), owner.ahead, 1, which);
    kit.host.sound('press', 1);
    owner.body.shake(0.45);
  };
  const strum = (owner: Owner, where: number, force: number, time: number) => {
    owner.deeds.note('strum', time, owner.at, owner.ahead, force, String(where));
    kit.host.sound('chime', Math.min(1, force * 0.7));
  };

  return {
    id: 'help',
    scene,
    look: grade,
    spawn: () => ({ at: new THREE.Vector3(FIRST.x, 0, FIRST.z), yaw: FIRST.yaw }),
    arrive: () => ({ at: new THREE.Vector3(FIRST.x, 0, FIRST.z) }),
    focus({ time }, out, owner) {
      const sight = sightAt(time);
      return sight ? onFloor(standOf(owner, time), sight.x, sight.z, out).setY(sight.high) : out.set(0, 0.9, 0);
    },
    wide: ({ time }) => sightAt(time)?.wide ?? 0,
    squad(cue, owner) {
      const { time, soft } = cue;
      const settled = ramp(time, T.would - 0.5, T.you) * (1 - ramp(time, T.breaks + 0.1, T.breaks + 0.5));
      if (settled <= 0) return null;
      const stand = standOf(owner, time);
      const struck = struckAt(owner, time, new THREE.Vector3());
      return BESIDE.map(([u, v]): Spot => {
        const at = onFloor(stand, u, v, new THREE.Vector3());
        const falls = soft ? 0 : Math.max(0, time - goes(at.distanceTo(struck), T.breaks));
        at.y = -9 * falls * falls;
        return { at, yaw: v < 2 ? bearing(at, owner.at) : stand.yaw + 0.55 * Math.sign(u), settled };
      });
    },
    venue(cue, owner) {
      const { time, soft } = cue;
      const struck = struckAt(owner, time, spot);
      const [sx, sz] = [struck.x, struck.z];
      const knock = owner.deeds.last('answer');
      const age = time - Math.max(knock?.time ?? -Infinity, time > T.press ? T.press : -Infinity);
      const from = time > T.press || !knock ? { x: sx, z: sz } : { x: knock.at.x, z: knock.at.z };
      venue.ground = (x, z) => {
        if (!soft && time > goes(Math.hypot(x - sx, z - sz), T.breaks)) return -Infinity;
        return soft || age > 3 ? 0 : dip(Math.hypot(x - from.x, z - from.z), age);
      };
      const up = time > T.would + 0.1 && time < T.breaks;
      venue.solids = up ? answered : [];
      if (up) {
        const stand = standOf(owner, time);
        for (const [i, which] of ANSWERS.entries()) {
          onFloor(stand, side(which), BUTTONS.face - BUTTONS.depth / 2 - downAt(owner, which, time) * BUTTONS.travel, spot);
          Object.assign(answered[i], { x: spot.x, z: spot.z, yaw: stand.yaw });
        }
      }
      return venue;
    },
    play(cue, owner) {
      const { time } = cue;
      const { deeds, at, velocity, body } = owner;
      const last = deeds.last('strum');
      const speed = Math.hypot(velocity.x, velocity.z);
      if (speed > 0.8 && time < T.breaks) {
        const where = touching(studio.places, owner);
        if (where !== null && (!last || time - last.time > 0.14) && (!last || Math.abs(Number(last.what) - where) > 0.0025 || time - last.time > 0.5)) strum(owner, where, Math.min(1.3, 0.4 + speed * 0.12), time);
      }
      if (time > T.you + 0.12 && time < T.press - 0.06) {
        const stand = standOf(owner, time);
        for (const which of ANSWERS) {
          const pressed = deeds.log.findLast(({ kind, what }) => kind === 'answer' && what === which);
          onFloor(stand, side(which), BUTTONS.face, spot);
          const near = Math.hypot(at.x - spot.x, at.z - spot.z);
          if (near < 1.1 && speed > 0.8 && (!pressed || time - pressed.time > 0.4)) say(owner, which, stand, time);
        }
      }
      if (time > T.press && !deeds.last('hit')) {
        deeds.note('hit', time, at);
        kit.host.sound('thud', 1);
        body.shake(1);
      }
      if (!cue.soft && time > T.press && !owner.grounded && !deeds.last('drop') && time > goes(at.distanceTo(struckAt(owner, time, spot)), T.breaks)) {
        deeds.note('drop', time, at);
        kit.host.sound('shatter', 1);
      }
    },
    press(cue, owner) {
      const { time } = cue;
      if (time > T.would + 0.08 && time < T.breaks) {
        const stand = standOf(owner, time);
        say(owner, time < T.you + 0.08 ? 'yes' : aimed(owner, stand), stand, time);
        return true;
      }
      const where = time < T.silence ? pointedAt(studio.places, owner) : null;
      if (where === null) return false;
      strum(owner, where, 1.5, time);
      return true;
    },
    prompt(cue, owner) {
      if (cue.time < T.would + 0.1 || cue.time > T.press || owner.deeds.last('answer')) return null;
      return cue.time < T.you + 0.1 || aimed(owner, standOf(owner, cue.time)) === 'yes' ? 'Click to press Yes' : 'Click to press Also yes';
    },
    grip: ({ time }, owner) => {
      const last = owner.deeds.last('answer');
      return last && time - last.time < 0.3 ? 'push' : 'free';
    },
    gate(_, owner, progress, gate) {
      // It waits deep under the floor until the button goes in, comes up from under that button, and is overhead a beat later.
      const struck = struckAt(owner, T.press, spot);
      const away = Math.atan2(owner.at.x - struck.x, owner.at.z - struck.z);
      const k = Math.min(progress, 0.9999);
      const high = k < 0.25 ? -5000 : k < 0.26 ? -7 : k < 0.5 ? THREE.MathUtils.lerp(-7, 2, ((k - 0.26) / 0.24) ** 1.6) : -2 + (4 * k) / (1 - k);
      const tilt = 0.04 * ramp(k, 0.34, 0.42) * (1 - ramp(k, 0.5, 0.7));
      gate.normal.set(Math.sin(away) * tilt, 1, Math.cos(away) * tilt).normalize();
      gate.at.set(owner.at.x, high, owner.at.z);
      gate.glow.set('#a8f4ff').multiplyScalar(2.2 * (1 - k * k));
      gate.width = 0.25 + 1.6 * k;
    },
    update(cue: Cue, owner: Owner) {
      const { time, soft } = cue;
      const { deeds } = owner;
      const { places, uniforms } = studio;
      const stand = standOf(owner, time);
      const strums = deeds.log.filter(({ kind, time: at }) => kind === 'strum' && time - at < 1.4).slice(-4);
      const { pluck, glint } = shiver(
        [...KNOCKS, ...strums.map((deed) => ({ at: deed.time, force: deed.strength, from: Number(deed.what) }))].sort((a, b) => a.at - b.at),
        time,
        soft,
      );
      const first = deeds.log.find(({ kind }) => kind === 'answer');
      const alone = !first || first.time > T.leans;
      (alone ? leaning : content)(places, time, soft, pluck);
      studio.glint.fromArray(glint);
      const playing = 1 - ramp(time, T.sees - 0.12, T.sees + 0.12);
      if (playing > 0) {
        const round = ((time - timeOfBar(17)) / (SKIPS.turn * (soft ? 2 : 1))) * Math.PI * 2;
        for (let i = 0; i < POINTS; i++) {
          const x = places[i * 3] / SKIPS.long;
          if (Math.abs(x) >= 1) continue;
          const out = playing * SKIPS.high * Math.sin(Math.abs(x) * Math.PI) ** 1.2;
          const turn = round + (x > 0 ? Math.PI : 0);
          places[i * 3 + 1] += out * (1 - Math.cos(turn));
          places[i * 3 + 2] += out * Math.sin(turn);
        }
      }

      const chosen = answer(owner);
      const struck = struckAt(owner, time, new THREE.Vector3());
      const gone = soft ? -1 : time - T.breaks;
      const hovered = time > T.would && time < T.press ? aimed(owner, stand) : null;
      const rising = [T.would, T.you];
      const presses = ANSWERS.map((which, i): Press => {
        const last = deeds.log.findLast(({ kind, what }) => kind === 'answer' && what === which);
        const age = last ? time - last.time : Infinity;
        const since = Math.max(0, time - T.press);
        const final = which === chosen ? ramp(time, T.press - 0.03, T.press + 0.04) * (0.8 + since * since * 14) : 0;
        const flash = age < 9 ? 0.4 + 1.2 * Math.exp(-age * 6) : hovered === which ? 0.13 : 0;
        const falls = Math.max(0, gone - (which === chosen ? 0 : BUTTONS.apart / 38));
        return { up: surface(time, rising[i], soft), down: downAt(owner, which, time), lit: Math.max(final, flash) * (soft ? 0.55 : 1), fallen: 9 * falls * falls };
      });
      buttons.update([presses[0], presses[1]], time, stand);
      if (time > T.like) {
        // The words ride on the faces they are written on.
        const lean = alone ? ramp(time, T.press - 0.05, T.press + 0.03) : 0;
        for (let i = 0; i < POINTS; i++) {
          const x = places[i * 3];
          const y = places[i * 3 + 1];
          const z = places[i * 3 + 2];
          const which = x > 0 ? 1 : 0;
          const within = ramp(BUTTONS.width / 2 + 0.05 - Math.abs(x - side(ANSWERS[which])), 0, 0.1);
          if (within && Math.abs(z - BUTTONS.face) < 0.12 && y < BUTTONS.height) places[i * 3 + 2] -= presses[which].down * BUTTONS.travel * within;
          else if (lean && which === 0 && z > 0.2 && y > 1) places[i * 3 + 2] -= 0.62 * lean;
        }
      }
      const nervous = soft ? 0 : 0.32 * ramp(time, T.sees, T.sees + 0.5) * (1 - ramp(time, T.leaves - 0.1, T.leaves + 0.1));
      settle(places, stand, owner, cue, nervous, ramp(time, T.sees, T.sees + 0.4) * (1 - ramp(time, T.silence - 0.2, T.silence)));
      if (gone > 0)
        for (let i = 0; i < POINTS; i++) {
          const t = Math.max(0, gone - Math.hypot(places[i * 3] - struck.x, places[i * 3 + 2] - struck.z) / 38);
          places[i * 3 + 1] -= 8 * t * t;
        }

      const inside = ramp(time, T.room, T.room + 0.6) * (1 - ramp(time, T.out - 0.12, T.out + 0.1));
      const outdoors = ramp(time, T.out - 0.12, T.out + 0.1) * (1 - ramp(time, T.knot, T.knot + 0.6));
      uniforms.uPaper.value.copy(PLAIN.paper).lerp(INDOORS.paper, inside).lerp(OUTDOORS.paper, outdoors);
      uniforms.uDusk.value.copy(PLAIN.dusk).lerp(INDOORS.dusk, inside).lerp(OUTDOORS.dusk, outdoors);
      uniforms.uSunset.value.set('#ffd27a').multiplyScalar(0.3 * outdoors + 0.12 * inside);
      const c = Math.cos(stand.yaw);
      const s = Math.sin(stand.yaw);
      uniforms.uFall.value.set(FALL.x * c + FALL.z * s, FALL.z * c - FALL.x * s);
      onFloor(stand, 0, 2, spot);
      uniforms.uShade.value.set(spot.x, spot.z, 20, 20);
      const middle = (DOOR.left + DOOR.right) / 2;
      onFloor(stand, middle, ROOM.back, spot);
      uniforms.uDoor.value.set(spot.x, spot.z, stand.yaw, ramp(time, T.room + 0.35, T.room + 0.8) * (1 - ramp(time, T.knot, T.knot + 0.5)) * (1 - 0.72 * outdoors));
      uniforms.uDay.value.set(SUN.x - middle + 0.9, SUN.y + 0.6, SUN.z - ROOM.back, ramp(time, T.out - 0.12, T.out + 0.1));
      uniforms.uDoorway.value.set((DOOR.right - DOOR.left) / 2, DOOR.top);
      studio.hot.set(day, night, ramp(time, T.out - 0.05, T.out + 0.15) * (1 - ramp(time, T.knot - 0.05, T.knot + 0.25)));

      const knock = deeds.last('answer');
      const struckLast = time > T.press ? T.press : (knock?.time ?? -Infinity);
      const heart = time > T.press || !knock ? struck : knock.at;
      const since = Math.min(99, time - struckLast);
      uniforms.uPulse.value.set(heart.x, heart.z, since * 19, since < 3 ? 0.5 * Math.exp(-since * 1.8) * (soft ? 0.25 : 1) : 0);
      uniforms.uPulseColor.value.set('#4dffd0');
      const opened = first && first.time < T.press ? first.time : T.press;
      const creep = Math.max(0, time - opened);
      const burst = Math.max(0, time - T.press);
      plates.update(time > T.would - 0.05 && !soft ? { x: struck.x, z: struck.z, from: [struck.x, struck.z], run: 6.5 * (1 - Math.exp(-creep * 1.9)) + burst * 90, bright: Math.min(1.4, creep * 5) + burst * 3, knocked: since, gone } : null);
      studio.mirrored.visible = gone < 0;
      studio.light(kit.host.renderer);
    },
    dispose() {
      buttons.dispose();
      plates.dispose();
      studio.dispose();
      scene.clear();
    },
  };
};
