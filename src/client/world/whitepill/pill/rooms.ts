import * as THREE from 'three';
import { DESK_SIZE, FLOOR, JUKEBOX } from '../../../../shared/layout';
import { flare, Outside, Shafts } from '../../concert/office/light';
import { seated, slumped } from '../../concert/office/droids';
import { type Screen, Screens } from '../../concert/office/screens';
import { borrowSet, type Lamp, type Mood, type OfficeSet, type Spot } from '../../concert/office/set';
import { gazeAt, Shift } from '../../concert/office/shift';
import type { Owner } from '../../concert/owner';
import { breathe } from '../../concert/turns';
import { type Kit, type Look, look, release, unculled } from '../act';
import { castReady } from '../office/cast';
import { walls } from '../office/shell';
import { greeting, greetings, PAGE, pages } from '../office/screens';
import { FlipClock } from '../office/wardrobe';
import { type Cue, ramp, sung, timeOfBar } from '../score';
import { clamp01, mix } from '../stage/kit';
import { headOf, workersAt } from './crew';
import { Hails } from './hails';
import { grown, HELD, passed, type Room, SHUTS, span, type Stand as Resting, WALLS } from './nesting';
import { Holder, Porcelain } from './stand';
import { You } from './you';

const LINE = 'Two-fourteen';
const HELLO = 'Hello, world';
export const SAID = {
  two: sung(LINE, 'Two-fourteen'),
  /** The leaf falls on "-fourteen". */
  flip: sung(LINE, 'Two-fourteen') + 0.62,
  awake: sung(LINE, "I'm"),
  hello: sung(HELLO, 'Hello'),
  world: sung(HELLO, 'world'),
} as const;

/** The middle of the pill, over the desk with the clock, and the way somebody faces who stands in front of it. */
export const DESK: Resting = { size: 1, pill: new THREE.Vector3(-1.5, HELD.up, 3.22), yaw: Math.PI };
export const FLOORED: Room = { size: 1, floor: { x: 0, z: 0, half: [FLOOR.maxX, FLOOR.maxZ] } };
/** It stands on the desk with the pill on top of it. */
export const CLOCK = new THREE.Vector3(DESK.pill.x, DESK_SIZE.height, DESK.pill.z);
const TALL = 0.259;

/** The four times over that they are in this office, from the darkest to the morning. */
export const HOURS = [
  { room: 0, before: ['2', '13'], after: ['2', '14'], night: 1, dawn: 0, warm: 0 },
  { room: 1, before: ['2', '14'], after: ['4', '07'], night: 1, dawn: 0, warm: 1 },
  { room: 2, before: ['4', '07'], after: ['5', '52'], night: 1, dawn: 0.55, warm: 0.8 },
  { room: 4, before: ['5', '52'], after: ['7', '30'], night: 0, dawn: 1, warm: 0.4 },
] as const;
export type Hour = (typeof HOURS)[number];

/** They begin to grow, and all that is to be said has been. */
const SHUT = timeOfBar(span(0)[0]);

const MOON = new THREE.Color(0.42, 0.6, 1);
const LAMPLIGHT = new THREE.Color(1, 0.62, 0.3);
const SUNRISE = new THREE.Color(1, 0.5, 0.24);
const SCREENLIGHT = new THREE.Color('#ffb877');
const WHITE = new THREE.Color(1, 0.97, 0.92);
const GLASS = new THREE.Vector3(JUKEBOX.x - 0.5, 1.15, JUKEBOX.z);

/** When each screen came on, or Infinity while it sleeps. */
export function woken({ deeds }: Owner, screens: number, out: number[]): number[] {
  out.length = screens;
  out.fill(Infinity);
  for (const { time, what } of deeds.all('woke')) out[Number(what)] = Math.min(out[Number(what)], time);
  return out;
}

/** The live office at night with what the ending needs in it. Four places share it, each at its own hour. */
export class Rooms {
  readonly guests = new THREE.Group();
  readonly screens: Screens;
  private readonly ink: THREE.ShaderMaterial;
  private readonly outside = new Outside();
  private readonly shafts = new Shafts();
  private readonly sleepers: Shift;
  private readonly sitters: Shift;
  private readonly clocks: FlipClock[];
  private readonly holder = new Holder(HELD.up - DESK_SIZE.height - TALL);
  private readonly pill = new Porcelain();
  private readonly shine = flare('#fff4e0');
  private readonly halo = flare('#ffd9a0');
  private readonly hails: Hails;
  /** The two screens behind the pill, left and right of it. One says hello and the other says to whom. */
  readonly pair: readonly [number, number];
  private readonly you: You;
  private readonly shell: THREE.Object3D[];
  private readonly notes: THREE.Object3D[] = [];
  private readonly seen: () => void;
  readonly looks: Look[] = HOURS.map(() => look({ film: 0, bloom: 0.4, grain: 0.02, vignette: 0.3, saturation: 1.03 }));

  private readonly spots: Spot[] = Array.from({ length: 16 }, () => ({ at: new THREE.Vector3(), toward: new THREE.Vector3(), reach: 4, color: new THREE.Color(), power: 0 }));
  private readonly lamps: Lamp[] = Array.from({ length: 4 }, () => ({ at: new THREE.Vector3(), reach: 17, color: new THREE.Color(), power: 0 }));
  private readonly air = new THREE.Color();
  private readonly tint = new THREE.Color();
  private readonly eyes = new THREE.Color();
  private readonly glow = new THREE.Color();
  private readonly to = new THREE.Vector3();
  private readonly turned = new THREE.Euler();
  private readonly ages: number[] = [];
  private readonly spoken: number[] = [];

  private constructor(
    readonly set: OfficeSet,
    kit: Kit,
    props: Awaited<ReturnType<typeof castReady>>,
    parts: { rows: THREE.Texture; ink: THREE.ShaderMaterial; screens: Screens; sleepers: Shift; sitters: Shift },
  ) {
    this.ink = parts.ink;
    this.screens = parts.screens;
    this.sleepers = parts.sleepers;
    this.sitters = parts.sitters;
    this.clocks = HOURS.map(({ before, after }) => new FlipClock(props.Clock, before, after));
    for (const { group } of this.clocks) {
      group.position.copy(CLOCK);
      group.rotation.y = Math.PI;
    }
    this.holder.group.position.copy(DESK.pill);
    this.pill.mesh.position.copy(DESK.pill);
    const { host } = kit;
    this.you = new You(host);
    this.shell = walls(set);
    set.room.traverse((node) => {
      if ((node.userData.interact as { kind?: string } | undefined)?.kind === 'jukebox') node.traverse((part) => void (part instanceof THREE.Sprite && this.notes.push(part)));
    });
    this.shine.mesh.position.copy(GLASS);
    this.halo.mesh.position.copy(DESK.pill);
    const beside = (x: number) => {
      const far = ({ at, desk }: Screen) => (desk < 0 ? Infinity : Math.hypot(at.x - DESK.pill.x - x, at.z - DESK.pill.z - 0.5));
      return this.screens.list.reduce((best, screen, i, all) => (far(screen) < far(all[best]) ? i : best), 0);
    };
    this.pair = [beside(1.1), beside(-1.1)];
    this.hails = new Hails(this.screens.list, this.says, DESK.pill, parts.rows);
    this.guests.add(
      this.screens.group,
      this.outside.group,
      this.shafts.mesh,
      this.sleepers.droids.group,
      this.sitters.droids.group,
      ...this.clocks.map(({ group }) => group),
      this.holder.group,
      this.pill.mesh,
      this.shine.mesh,
      this.halo.mesh,
      this.hails.mesh,
      this.you.root,
    );
    this.seen = unculled(host, this.guests);
  }

  static async make(kit: Kit): Promise<Rooms> {
    const set = await borrowSet(kit);
    const props = await castReady();
    await breathe();
    const rows = greetings();
    const ink = pages(rows);
    const screens = new Screens(set, ink);
    await breathe();
    const sleepers = new Shift(set, slumped, kit.host.workers);
    await breathe();
    const sitters = new Shift(set, seated, kit.host.workers);
    await breathe();
    return new Rooms(set, kit, props, { rows, ink, screens, sleepers, sitters });
  }

  /**
   * The room at one of its hours. `little` is where the owner stood when they grew out of it, for whoever looks in from
   * outside, and `turn` is how far the pill on the stand has been spun.
   */
  show(n: number, { time: t, bar, kick }: Cue, owner: Owner, little: { at: THREE.Vector3; size: number } | null, turn: number) {
    const { set, screens, air, tint, eyes, to, spots, lamps, ages } = this;
    const { lease } = set;
    const { room, night, dawn, warm } = HOURS[n];
    const grade = this.looks[n];
    this.seen();
    lease.add(set.scene, this.guests);
    for (const note of this.notes) lease.hide(note);
    const big = grown(bar, room);
    // From outside the glass there is no roof, and nothing that hung from it.
    const left = passed(bar) > room;
    if (little) for (const node of this.shell) if (node.visible) lease.hide(node);

    const first = room === 0;
    const settled = first ? ramp(t, SAID.two - 0.5, SAID.two + 0.4) : 1;
    woken(owner, screens.list.length, ages);
    let lit = 0;
    for (const [i, at] of ages.entries()) {
      if (!first) ages[i] = -20;
      lit += first ? ramp(t - at, 0, 0.6) : 1;
    }
    const share = lit / ages.length;
    const cosy = first ? 0.45 * share : warm;

    air.setRGB(0.035, 0.055, 0.13).lerp(tint.setRGB(0.36, 0.22, 0.13), cosy);
    if (dawn) air.lerp(tint.setRGB(0.4, 0.27, 0.27), dawn * 0.5).lerp(tint.setRGB(0.62, 0.52, 0.42), Math.max(0, dawn * 2 - 1.1));
    air.multiplyScalar(settled);
    const mood: Mood = { overhead: mix(cosy * 0.3, 0.75, night ? 0 : 1), rows: first ? 'moon' : undefined, air, bulbs: mix(cosy * 0.5, 1, night ? 0 : 1), glow: cosy * 0.6, unlit: mix(0.1, 0.8, Math.max(cosy, dawn)), daylight: dawn * 0.35 };
    set.mood(mood);
    this.outside.show({ night: 1.5 * settled, moon: 1, sun: dawn, height: mix(-0.07, 0.07, dawn) });
    this.shafts.show(t, Math.max(0, dawn - 0.4) * 2.6, 0.06);

    this.ink.uniforms.dawn.value = dawn;
    screens.show(t, 1, (screen, i) => {
      const age = t - ages[i];
      const which = this.pair.indexOf(i);
      const typed = which < 0 || !first ? (age - 0.12) / 0.7 : which ? (t - SAID.world) / 0.4 : (t - SAID.hello) / 0.26;
      return { page: age < 0 ? PAGE.off : PAGE.hello + this.says(i), age: Math.max(0, age), typed: clamp01(typed), gain: (screen.desk < 0 ? 1.1 : 1.3) * mix(1, 0.72, dawn) };
    });

    this.clocks.forEach((clock, i) => {
      clock.group.visible = i === n;
    });
    // It goes round for as long as they grow, and stops at the hour they come out at.
    const grew = first ? 0 : clamp01(passed(bar) - room + 1);
    const clock = this.clocks[n];
    const falls = first ? (t - SAID.flip) / 0.17 : grew < 1 ? (grew * 9) % 1 : 1;
    clock.show(clamp01(falls));
    const struck = first ? t - SAID.flip - 0.17 : Infinity;
    clock.group.rotation.x = struck > 0 && struck < 1 ? Math.exp(-9 * struck) * Math.sin(struck * 60 + 1) * 0.012 : 0;

    this.holder.show(turn);
    this.pill.mesh.rotation.y = turn;
    // Until then somebody can look into it.
    this.pill.mesh.visible = first || bar > WALLS[room - 1] + SHUTS;
    // All that is said in the room goes into the pill, until it is the brightest thing in it.
    this.hails.mesh.visible = first && !left;
    const { full, fresh } = this.hails.mesh.visible ? this.hails.show(t, this.said(ages), owner.eye, SHUT) : { full: first ? 1 : 0, fresh: 0 };
    const bright = first ? full ** 0.8 : 0;
    this.pill.show(first ? 0.42 * settled + 1.2 * bright + 0.05 * Math.min(4, fresh) : mix(0.62, 0.95, dawn));
    this.halo.mesh.visible = first && bright > 0 && !left;
    this.halo.uniforms.power.value = 0.9 * bright + 0.05 * Math.min(4, fresh);
    this.halo.uniforms.size.value.setScalar(0.7 + 1.9 * bright);
    this.halo.uniforms.streak.value = 0.25 * bright;

    const dim = 1 / mix(0.1, 0.8, Math.max(cosy, dawn));
    eyes.setRGB(1.35, 1.28, 1.1).multiplyScalar(dim);
    // Whoever is still a speck in the pill has them all looking down at it. Then they look at who came out.
    const arrived = first ? 1 : ramp(big, 0.25, 0.8);
    const asleep = this.sleepers;
    const sitting = this.sitters;
    asleep.droids.group.visible = first;
    sitting.droids.group.visible = !first;
    (first ? asleep : sitting).show(eyes, (body, i) => {
      const up = first ? t - this.stirs(i, ages) : 20;
      const open = ramp(up, 0, 0.42) * (1 - 0.9 * Math.exp(-(((up - 0.72) / 0.06) ** 2)));
      const rise = ramp(up, 0.15, 0.95);
      to.copy(left && little ? DESK.pill : owner.eye).lerp(DESK.pill, 1 - arrived);
      if (left) to.set(owner.eye.x, Math.max(owner.eye.y, 2), owner.eye.z);
      const gaze = gazeAt(body, to, 1.9);
      const breath = Math.sin(t * 1.6 + i) * 0.012 * (1 - rise);
      return {
        gaze: { yaw: mix(0.5 - (i % 3) * 0.5, gaze.yaw, rise), pitch: mix(0.42, gaze.pitch * 0.8 - (first ? 0.16 : 0), rise) + breath, roll: mix(0.2, 0, rise) },
        lid: open,
        bob: first ? 0 : 0.01 * Math.max(0, kick - 0.4),
      };
    });

    for (const [i, desk] of set.desks.entries()) {
      for (const body of workersAt(desk)) {
        const rise = first ? ramp(t - this.stirs(i, ages), 0.1, 0.8) : 1;
        to.copy(owner.eye).lerp(DESK.pill, 1 - arrived);
        const { yaw, pitch } = gazeAt(body.matrixWorld, to, 1.4);
        lease.copy(headOf(body).rotation, this.turned.set(mix(0.42, pitch * 0.8, rise), mix(0.4 - (i % 3) * 0.4, yaw, rise), mix(0.16, 0, rise)));
      }
    }

    this.you.show(little, owner.eye, t);

    // It starts to glow white from the inside, for whoever looks that way.
    const glow = first ? ramp(t, SAID.world - 0.4, SAID.world + 1.6) : 1;
    this.shine.uniforms.power.value = glow * mix(0.6, 0.25, dawn) * (0.85 + 0.15 * kick);
    this.shine.uniforms.size.value.set(2.1, 1.9);
    this.shine.uniforms.streak.value = 0.15;

    const dawnlight = this.glow.copy(SCREENLIGHT).lerp(WHITE, dawn);
    let used = 0;
    const lamp = (at: THREE.Vector3, toward: THREE.Vector3, reach: number, color: THREE.Color, power: number) => {
      if (used >= spots.length || power <= 0.001) return;
      const s = spots[used++];
      s.at.copy(at);
      s.toward.copy(toward);
      s.color.copy(color);
      s.reach = reach;
      s.power = power;
    };
    lamp(GLASS, to.set(-1, 0, 0), 7, WHITE, glow * mix(1.8, 0.6, dawn));
    for (const [i, screen] of screens.list.entries()) lamp(screen.at, screen.facing, screen.desk < 0 ? 7 : 3.6, dawnlight, this.shines(screen, t - ages[i]) * mix(1.5, 0.4, dawn));
    const [moon, street, dial, sky] = lamps;
    moon.at.set(0.6, 2.3, 9.5);
    moon.reach = 17;
    moon.color.copy(MOON);
    moon.power = 2.2 * settled * (1 - dawn) * (1 - 0.4 * cosy);
    street.at.set(-9, 3.1, 11.8);
    street.reach = 11;
    street.color.copy(LAMPLIGHT);
    street.power = 1.5 * settled * (1 - dawn);
    // The digits, on the desk in front of them and on whoever leans in.
    dial.at.set(CLOCK.x, CLOCK.y + 0.24 + 0.5 * bright, CLOCK.z - 0.55);
    dial.reach = 2.6 + 5 * bright;
    dial.color.set('#ffe2b8');
    dial.power = (first ? 0.55 * settled + 2.6 * bright : 0.4) * (1 - dawn);
    sky.at.set(-16.5, 2.6, -3);
    sky.reach = 34;
    sky.color.copy(dawn ? SUNRISE : LAMPLIGHT);
    sky.power = dawn * 2.4 + cosy * 0.5;
    set.light(spots.slice(0, used), lamps);

    grade.exposure = settled;
    grade.tint.setRGB(mix(0.88, 1.02, Math.max(cosy, dawn)), mix(0.95, 0.98, dawn), mix(1.12, 0.9, Math.max(cosy, dawn * 0.7)));
    grade.hands
      .setRGB(0.14, 0.17, 0.27)
      .lerp(tint.setRGB(0.75, 0.56, 0.42), cosy)
      .lerp(tint.setRGB(0.95, 0.85, 0.78), dawn);
  }

  /** A droid wakes with the screen in front of it, and the two at the clock's desk as the leaf falls. */
  private stirs(desk: number, ages: readonly number[]) {
    const { x, z } = this.set.desks[desk].def;
    const beside = Math.abs(x - DESK.pill.x) < 1.5 && z > 3 && z < 4;
    const by = this.screens.list.findIndex((screen) => screen.desk === desk);
    return Math.min(beside ? SAID.awake + 0.12 * (x > DESK.pill.x ? 1 : 0) : Infinity, (ages[by] ?? Infinity) + 0.18);
  }
  private says = (i: number) => {
    const which = this.pair.indexOf(i);
    return which < 0 ? greeting(i) : which;
  };
  /** When each of them has said it once. Those two wait for the song. */
  private said(ages: readonly number[]) {
    for (const [i, at] of ages.entries()) this.spoken[i] = at + 0.3;
    const [hello, world] = this.pair;
    this.spoken[hello] = Math.max(this.spoken[hello], SAID.hello + 0.35);
    this.spoken[world] = Math.max(this.spoken[world], SAID.world + 0.45);
    return this.spoken;
  }
  private shines = (screen: Screen, age: number) => ramp(age, 0, 0.5) * (screen.desk < 0 ? 1.1 : 1);

  dispose() {
    this.set.dispose();
    release(this.guests);
  }
}

const shared = new WeakMap<Kit, { made: Promise<Rooms>; users: number }>();
/** Every place of the ending that is in the office uses the same one. Give it back with `close`. */
export async function openRooms(kit: Kit): Promise<{ rooms: Rooms; close(): void }> {
  let entry = shared.get(kit);
  if (!entry) shared.set(kit, (entry = { made: Rooms.make(kit), users: 0 }));
  const { made } = entry;
  entry.users++;
  const rooms = await made;
  return {
    rooms,
    close() {
      if (--entry.users === 0) rooms.dispose();
    },
  };
}
