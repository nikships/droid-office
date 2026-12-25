import * as THREE from 'three';
import { Screens } from '../../concert/office/screens';
import type { OfficeSet, Spot } from '../../concert/office/set';
import { breathe } from '../../concert/turns';
import type { Solid } from '../../concert/venue';
import { type Kit, release } from '../act';
import { ADRIFT, vista } from '../colony/voyage';
import { sung, timeOfBar } from '../score';
import { mix } from '../stage/kit';
import { EndingCard } from './card';
import { castReady, Launderer } from './cast';
import { HUNT } from './hunt';
import { type Bell, Money } from './money';
import { plaster, type Stand } from './places';
import { LID, Rotary, WASHER } from './rotary';
import { PAGE, pages } from './screens';
import { cardSolids, leaning, type Tip } from './topple';

/** The money starts, the walls go, and the curve has put everything down on the deck. */
export const CASH = sung('Universal high', 'Universal');
export const OPENS = timeOfBar(8) + 0.35;
export const DOWN = timeOfBar(9) - 0.12;
/** When each lets go of the deck, and the wind has it. */
export const LEAVES = { jukebox: timeOfBar(9.25), card: timeOfBar(9.75), washer: timeOfBar(10) } as const;
/** Seconds until something that has let go is too far astern to see. */
export const AWAY = 5;
const FALL = 9.8 * ADRIFT;

/** Off the deck slowly, then away astern, which is the office's east. */
export const blown = (since: number, out: THREE.Vector3) => {
  const t = Math.max(0, since);
  return out.set(0.8 * t * t + 0.9 * t ** 3, 1.5 * t + 0.35 * t * t - 0.02 * FALL * t ** 3, 0);
};

/**
 * What the first bars leave lying about the office. Two places are on stage while the walls are gone, and both have to
 * show the same things in the same spots, so there is one of each.
 */
export class Cargo {
  readonly group = new THREE.Group();
  /** Where things came to rest: worked out from the owner's steps while those still reach back far enough. */
  readonly rest = { eye: new THREE.Vector3(-1.4, 2.42, 0), spot: { x: 6.5, z: 1, yaw: Math.PI / 2 } as Stand, tip: null as Tip | null, pace: 0, phase: 0 };
  private readonly washer: Solid = { x: 0, z: 0, radius: WASHER, top: LID };
  private readonly gone = new THREE.Vector3();
  private readonly glow = new THREE.Color(0.5, 0.62, 0.7);
  private readonly eyes = new THREE.Color(1, 1.12, 1.2);
  private readonly cash = new THREE.Color('#46d28c');
  private readonly day = new THREE.Color(1, 0.93, 0.84).multiplyScalar(1.15);
  private readonly flat: Bell = { x: 0, z: 0, height: 0, sigma: 2.4 };

  private constructor(
    readonly props: Awaited<ReturnType<typeof castReady>>,
    readonly beyond: THREE.WebGLCubeRenderTarget,
    readonly screens: Screens,
    readonly hero: Launderer,
    readonly rotary: Rotary,
    readonly money: Money,
    readonly card: EndingCard,
  ) {
    this.group.add(screens.group, rotary.group, hero.group, card.group, money.group);
  }

  static async make(kit: Kit, set: OfficeSet): Promise<Cargo> {
    const props = await castReady();
    await breathe();
    const beyond = await vista(kit.host, kit.colony, kit.soft);
    await breathe();
    const screens = new Screens(set, pages());
    await breathe();
    const hero = new Launderer(props);
    const rotary = new Rotary(props.Sock);
    await breathe();
    const patches = plaster(1300, screens.list);
    await breathe();
    const money = new Money(
      screens.list.map(({ at, facing, desk }) => ({ at, facing, weight: desk < 0 ? 3 : 1 })),
      4200,
      patches,
    );
    await breathe();
    return new Cargo(props, beyond, screens, hero, rotary, money, new EndingCard(beyond.texture));
  }

  /** What is still in the owner's way. */
  solids(time: number): Solid[] {
    const { eye, spot, tip } = this.rest;
    const out: Solid[] = [];
    if (time < LEAVES.washer) out.push(Object.assign(this.washer, { x: eye.x, z: eye.z }));
    if (time < LEAVES.card) out.push(...cardSolids(spot, tip, time));
    return out;
  }

  /**
   * Everything on a deck under way, from the moment the curve has put it down. Both places show it through here. `moved`
   * is where the floor under a spot has gone, once it is in pieces.
   */
  sail(time: number, owner: THREE.Vector3, moved?: (x: number, z: number) => THREE.Matrix4) {
    const { rest, rotary, hero, card, screens, money, gone } = this;
    const heading = Math.atan2(owner.x - rest.eye.x, owner.z - rest.eye.z);
    blown(time - LEAVES.washer, gone);
    rotary.group.visible = hero.group.visible = time < LEAVES.washer + AWAY;
    rotary.show({ at: rest.eye, heading, pace: rest.pace, phase: rest.phase, time, fallen: time - HUNT.dropped, glow: this.glow });
    rotary.group.position.add(gone);
    hero.show({
      x: rest.eye.x - Math.sin(heading) * 0.2 + gone.x,
      z: rest.eye.z - Math.cos(heading) * 0.2,
      y: LID + gone.y,
      heading,
      gaze: { yaw: 0.5, pitch: 0.2, roll: 0.1 },
      lid: 1,
      eyes: this.eyes,
      scan: 0,
      red: 0,
      blush: 1,
    });
    hero.lens.uniforms.power.value = 0;

    blown(time - LEAVES.card, gone);
    card.group.visible = time < LEAVES.card + AWAY;
    card.show(time - HUNT.dropped, rest.spot, this.day, 0, false, leaning(rest.tip, time));
    card.group.position.add(gone);
    const spin = Math.max(0, time - LEAVES.card);
    card.group.rotation.z = 0.5 * spin * spin;
    card.group.rotation.x = 0.16 * spin * spin;

    screens.show(time, 1, (screen) => (screen.desk < 0 ? { page: PAGE.off, age: 0 } : { page: PAGE.cash, age: time - CASH, gain: 1.15 }), moved && ((screen) => moved(screen.at.x, screen.at.z)));
    money.group.visible = time < timeOfBar(11.5);
    this.count(1);
    money.show(time, 0, this.flat);
  }

  /** The money's own clock and light. `gold` is how much of the sky is in. */
  count(gold: number) {
    const { uniforms } = this.money;
    uniforms.start.value = CASH;
    uniforms.burst.value = 3.6;
    uniforms.freed.value = OPENS;
    uniforms.key.value.setRGB(1, 0.8, 0.52).multiplyScalar(mix(0.62, 1.1, gold));
    uniforms.fill.value.setRGB(0.3, 0.3, 0.3).multiplyScalar(mix(1, 1.5, gold));
  }

  /** The light the desks' own screens throw. */
  glows(spots: Spot[], moved?: (x: number, z: number) => THREE.Matrix4): Spot[] {
    let n = 0;
    for (const screen of this.screens.list) {
      if (n >= spots.length) break;
      const s = spots[n++];
      s.at.copy(screen.at);
      if (moved) s.at.applyMatrix4(moved(screen.at.x, screen.at.z));
      s.toward.copy(screen.facing);
      s.color.copy(this.cash);
      s.reach = screen.desk < 0 ? 7 : 3.6;
      s.power = screen.desk < 0 ? 0 : 2;
    }
    return spots.slice(0, n);
  }

  dispose() {
    this.beyond.dispose();
    release(this.group);
  }
}

const loads = new WeakMap<Kit, { cargo: Promise<Cargo>; users: number }>();
/** Every place that shows the leftovers borrows the same ones. Give them back with the function it returns. */
export async function borrowCargo(kit: Kit, set: OfficeSet): Promise<{ cargo: Cargo; back: () => void }> {
  let load = loads.get(kit);
  if (!load) loads.set(kit, (load = { cargo: Cargo.make(kit, set), users: 0 }));
  load.users++;
  const cargo = await load.cargo;
  return {
    cargo,
    back: () => {
      if (--load.users) return;
      loads.delete(kit);
      cargo.dispose();
    },
  };
}
