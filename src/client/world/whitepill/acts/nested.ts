import * as THREE from 'three';
import { FLOOR } from '../../../../shared/layout';
import type { Venue } from '../../concert/venue';
import type { MakeAct } from '../act';
import { waysOf } from '../pill/growing';
import { PLACES } from '../pill/places';
import { DESK, HOURS, openRooms } from '../pill/rooms';

/** The office again, one pill further out. */
const office =
  (id: string, hour: number): MakeAct =>
  async (kit) => {
    const { rooms, close } = await openRooms(kit);
    const { set } = rooms;
    const ways = waysOf(kit, PLACES);
    const n = HOURS[hour].room;
    const keep = (at: THREE.Vector3) => void ((at.x = THREE.MathUtils.clamp(at.x, FLOOR.minX + 0.3, FLOOR.maxX - 0.3)), (at.z = THREE.MathUtils.clamp(at.z, FLOOR.minZ + 0.3, FLOOR.maxZ - 0.3)));
    const venue: Venue = { ...set.venue, keep };
    return {
      ...ways.through(n, kit.host, () => venue),
      id,
      scene: set.scene,
      look: rooms.looks[hour],
      focus: (_, out) => out.copy(DESK.pill),
      update(cue, owner) {
        set.begin();
        set.guard(() => rooms.show(hour, cue, owner, ways.little(n, cue.bar), owner.deeds.all('flick')));
      },
      drawn: () => set.end(),
      dispose: close,
    };
  };

export const again = office('again', 1);
export const dawning = office('dawning', 2);
