import * as THREE from 'three';
import { FLOOR } from '../../../../shared/layout';
import type { Venue } from '../../concert/venue';
import { look, release, type MakeAct } from '../act';
import { waysOf } from '../pill/growing';
import { PILL, SHUTS, WALLS } from '../pill/nesting';
import { GIANT, OFFERED, PLACES } from '../pill/places';
import { DESK, HOURS, openRooms } from '../pill/rooms';
import { Porcelain } from '../pill/stand';
import { You } from '../pill/you';
import { ramp } from '../score';

const { clamp } = THREE.MathUtils;

/** The office again, one pill further out. */
const office =
  (id: string, hour: number): MakeAct =>
  async (kit) => {
    const { rooms, close } = await openRooms(kit);
    const { set } = rooms;
    const ways = waysOf(kit, PLACES);
    const n = HOURS[hour].room;
    const keep = (at: THREE.Vector3) => void ((at.x = clamp(at.x, FLOOR.minX + 0.3, FLOOR.maxX - 0.3)), (at.z = clamp(at.z, FLOOR.minZ + 0.3, FLOOR.maxZ - 0.3)));
    const venue: Venue = { ...set.venue, keep };
    return {
      ...ways.through(n, kit.host, () => venue),
      id,
      scene: set.scene,
      look: rooms.looks[hour],
      focus: (_, out) => out.copy(DESK.pill),
      update(cue, owner) {
        set.begin();
        set.guard(() => rooms.show(hour, cue, owner, ways.little(n, cue.bar), ways.turned(n, cue, owner.deeds.all('flick'))));
      },
      drawn: () => set.end(),
      dispose: close,
    };
  };

export const again = office('again', 1);
export const dawning = office('dawning', 2);
export const morning = office('morning', 3);

/** How tall the headliner is beside them, and where the middle of its palm is from the pinch of its fingers, in its own metres. */
const HEADLINER = 0.84 * GIANT;
const PALM = new THREE.Vector3(0, -0.02, 0);

/** The colony at sunrise, for a giant. The headliner has had their office in its hand all this time. */
export const valley: MakeAct = async (kit) => {
  const { colony, crowd, performer, host } = kit;
  const N = 3;
  const scene = new THREE.Scene();
  scene.fog = colony.fog;
  const ways = waysOf(kit, PLACES);
  const pill = new Porcelain();
  pill.mesh.position.copy(OFFERED.pill);
  pill.mesh.scale.setScalar(GIANT);
  const you = new You(host);
  scene.add(pill.mesh, you.root);
  const grade = look({ film: 0, bloom: 0.45, exposure: 0.95, vignette: 0.25, saturation: 1.05 });
  const venue: Venue = {
    ground: (x, z) => (Math.abs(x) < 48 ? 0 : colony.height(x, z)),
    keep: (at) => void ((at.x = clamp(at.x, -110, 110)), (at.z = clamp(at.z, -260, 260))),
    footing: 'grass',
    far: 6000,
  };
  const gaze = new THREE.Vector3();
  const to = new THREE.Vector3();
  const middle = new THREE.Vector3(OFFERED.pill.x, 0, OFFERED.pill.z);
  return {
    ...ways.through(N, host, () => venue),
    id: 'valley',
    scene,
    look: grade,
    focus: (_, out) => out.copy(OFFERED.pill),
    update(cue, owner) {
      const { bar, time } = cue;
      scene.add(colony.group, performer.group, crowd.group);
      colony.update(cue, { day: 0.6, gold: 1, wind: 0.6, clouds: 0.5, haze: 0.4, path: 0 });
      const { group } = performer;
      group.scale.setScalar(HEADLINER);
      group.rotation.y = OFFERED.yaw;
      // First at what it is holding, then at who came out of it.
      const met = ramp(bar, WALLS[N - 1] + 0.05, WALLS[N - 1] + 0.4);
      gaze.copy(OFFERED.pill).lerp(owner.eye, met);
      performer.update(cue, { move: 'offer', energy: 0.2, sing: false, gaze });
      // The hand sways with the rest of it, and the pill has to stay where it is.
      to.copy(PALM).applyQuaternion(group.quaternion).multiplyScalar(HEADLINER).add(performer.pill);
      group.position.add(to.subVectors(OFFERED.pill, to).setY(to.y - PILL.radius * GIANT));
      group.updateMatrixWorld(true);
      crowd.update(cue, { shape: 'field', present: 1, hype: 1, lights: 0.5, center: middle, clear: 30, owner });
      pill.mesh.rotation.y = ways.turned(N, cue, owner.deeds.all('flick')) + OFFERED.yaw;
      pill.mesh.visible = bar > WALLS[N - 1] + SHUTS;
      pill.show(0.95);
      you.show(ways.little(N, bar), owner.eye, time);
    },
    dispose() {
      scene.remove(colony.group, performer.group, crowd.group);
      release(scene);
    },
  };
};
