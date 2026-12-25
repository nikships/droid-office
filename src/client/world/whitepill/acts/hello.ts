import * as THREE from 'three';
import { FLOOR } from '../../../../shared/layout';
import type { Owner } from '../../concert/owner';
import type { Venue } from '../../concert/venue';
import type { MakeAct } from '../act';
import { waysOf } from '../pill/growing';
import { before } from '../pill/nesting';
import { PLACES } from '../pill/places';
import { CLOCK, DESK, openRooms, SAID, woken } from '../pill/rooms';

/** Seconds between one terminal waking and the next, and how far off one has to be to sleep through a glance. */
const EVERY = 0.24;
const EARSHOT = 13;
/** The rest of them come on together after this, from the owner outwards. */
const ALL = SAID.world + 1.1;
const WAVE = 0.06;
/** Seconds after the clock has flipped until their ears are back. */
const DEAF = 3;

/** The office at 2:14. Every screen that wakes says hello to whoever is awake. */
export const hello: MakeAct = async (kit) => {
  const { rooms, close } = await openRooms(kit);
  const { host } = kit;
  const { set, screens } = rooms;
  const ways = waysOf(kit, PLACES);
  /** The walls are thin enough to run through at a sprint. */
  const keep = (at: THREE.Vector3) => void ((at.x = THREE.MathUtils.clamp(at.x, FLOOR.minX + 0.3, FLOOR.maxX - 0.3)), (at.z = THREE.MathUtils.clamp(at.z, FLOOR.minZ + 0.3, FLOOR.maxZ - 0.3)));
  const venue: Venue = { ...set.venue, keep };
  const parts = ways.through(0, host, () => venue);
  const ages: number[] = [];
  const to = new THREE.Vector3();

  /** The sleeping screen they are nearest to, counting what they look at as nearer than what is behind them. */
  function next(owner: Owner, within = EARSHOT, seen = -1): number | null {
    let best: number | null = null;
    let least = within;
    for (const [i, { at }] of screens.list.entries()) {
      if (ages[i] < Infinity) continue;
      const far = to.subVectors(at, owner.eye).length();
      const facing = to.dot(owner.ahead) / Math.max(0.1, far);
      const cost = far * (1.5 - facing);
      if (facing < seen || cost > least) continue;
      least = cost;
      best = i;
    }
    return best;
  }
  function wake(owner: Owner, time: number, i: number, loud: number) {
    const { at } = screens.list[i];
    owner.deeds.note('woke', time, at, undefined, 1, String(i));
    host.sound('greeted', loud, at);
  }

  return {
    ...parts,
    id: 'hello',
    scene: set.scene,
    look: rooms.looks[0],
    // Left to look wherever they were looking, with the one light in the room right there. They may be falling from
    // whatever they last stood on, and it is their feet that belong on this floor.
    arrive: (_, { at, yaw }) => ({ at: before(DESK), from: { at: at.clone(), yaw } }),
    focus: (_, out) => out.set(CLOCK.x, CLOCK.y + 0.13, CLOCK.z),
    play(cue, owner, dt) {
      const { time } = cue;
      const { deeds } = owner;
      parts.play(cue, owner, dt);
      venue.muffled = 0.6 * (1 - THREE.MathUtils.smoothstep(time, SAID.flip, SAID.flip + DEAF));
      if (time < SAID.flip && !deeds.last('rang')) {
        deeds.note('rang', time, owner.eye);
        host.sound('ringing', 1);
      }
      if (time > SAID.flip + 0.15 && !deeds.last('struck')) {
        deeds.note('struck', time, CLOCK);
        host.sound('flipped', 1);
      }
      if (time < SAID.awake) return;
      woken(owner, screens.list.length, ages);
      if (time > ALL) {
        for (const [i, { at }] of screens.list.entries()) if (ages[i] === Infinity && time > ALL + at.distanceTo(owner.eye) * WAVE) wake(owner, time, i, 0.25);
        return;
      }
      const last = deeds.last('woke');
      if (last && time - last.time < EVERY) return;
      const i = next(owner);
      if (i !== null) wake(owner, time, i, 0.6);
    },
    press(cue, owner) {
      if (cue.time < SAID.flip) return false;
      woken(owner, screens.list.length, ages);
      const i = next(owner, 30, 0.93);
      if (i === null) return false;
      wake(owner, cue.time, i, 1);
      return true;
    },
    prompt: ({ time }, owner) => (time > SAID.awake - 0.4 && time < ALL && owner.deeds.all('woke').length < 6 ? 'Look at a screen to wake it' : null),
    update(cue, owner) {
      set.begin();
      set.guard(() => rooms.show(0, cue, owner, ways.little(0, cue.bar), 0));
    },
    drawn: () => set.end(),
    dispose: close,
  };
};
