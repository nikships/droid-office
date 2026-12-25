import * as THREE from 'three';
import { BALCONY, DESK_LAPTOP, DESKS, FLOOR, type DeskDef } from '../../../../shared/layout';
import { loadFonts } from '../../../fonts';
import type { Host } from '../act';
import { breathe } from '../turns';
import { indoorLampColorSlots, indoorLampSlots, MAX_INDOOR_LAMPS, MAX_SCREENS, screenColorSlots, screenDirSlots, screenSlots, skyUniforms } from '../../sky/shaders';
import { roomUniforms } from '../../sky/room-light';
import { officeVenue, type Venue } from '../venue';
import { Lease } from './lease';

type Borrower = { host: Host };
export type DeskSpot = { def: DeskDef; group: THREE.Object3D; laptop: THREE.Object3D; seat: THREE.Object3D };
/** A light with no shadow, drawn through the office's own screen-light slots so no shader has to change. */
export type Spot = { at: THREE.Vector3; toward: THREE.Vector3; reach: number; color: THREE.Color; power: number };

export type Lamp = { at: THREE.Vector3; reach: number; color: THREE.Color; power: number };
export type Mood = {
  /** Electric light from the ceiling, 1 as built. */
  overhead?: number;
  /** Desk rows still lit, counted from the west wall. 0 also blacks out the light from the windows; `moon` keeps only that. */
  rows?: 0 | 1 | 2 | 3 | 'moon';
  /** Ambient colour of the room. */
  air?: THREE.Color;
  /** Emissive surfaces: lamps, signs. */
  bulbs?: number;
  /** The office's own screens. */
  glow?: number;
  /** Everything unlit, guests included: signs, stickers, painted light. */
  unlit?: number;
  /** Sun, sky and bounce light from outside. */
  daylight?: number;
  /** What the office's own screens and lamps throw into the room, where `light` has not replaced it. */
  thrown?: number;
};

export type OfficeSet = {
  scene: THREE.Scene;
  /** The office group: rooms, furniture, street. */
  room: THREE.Object3D;
  /** The garage and the street under it. None of it shows while every window is covered, and it is a third of what there is to draw: hide it through the lease. */
  street: readonly THREE.Object3D[];
  /** The railing, the string of bulbs, the table and the stools. Whoever looks in through the balcony door from another place would have them in the way. */
  balcony: readonly THREE.Object3D[];
  lease: Lease;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  ambient: THREE.AmbientLight;
  desks: DeskSpot[];
  /** Where the owner's own laptop stands, up in the loft. */
  boss: THREE.Object3D;
  /** The office's own floors, walls and furniture, for the owner to walk among. */
  venue: Venue;
  /** Start a frame. Anything an earlier frame failed to return is returned first. */
  begin(): void;
  /** Up to sixteen directed glows and four round lamps. */
  light(spots: readonly Spot[], lamps?: readonly Lamp[]): void;
  /** One more round lamp among the office's own. With no slot left it stands in for the one furthest from it. */
  lit(lamp: Lamp): void;
  /** Replace the office's own light. Anything left out stays as the office has it. `own` runs from 0, all of it as asked, to 1, all of it the office's own again. */
  mood(m: Mood, own?: number): void;
  /** Run part of a frame. If it fails, the office is handed back before the error travels on. */
  guard(work: () => void): void;
  end(): void;
  dispose(): void;
};

const box = { lo: new THREE.Vector3(), hi: new THREE.Vector3() };
const fillAt = new THREE.Vector3();
const mixed = new THREE.Color();

/** Copies of the baked room light with the desk rows switched off one by one, from the east. */
async function rowsOff(source: THREE.Data3DTexture) {
  const { data, width, height, depth } = source.image as { data: Uint8Array; width: number; height: number; depth: number };
  const volumes: THREE.Data3DTexture[] = [];
  for (const [rows, edge] of [-99, -13, -6, 2, -99].entries()) {
    await breathe();
    const out = data.slice();
    // Rows go out at x = 2, -6 and -13.
    for (let i = 0; i < width; i++) {
      const x = FLOOR.minX + ((i + 0.5) / width) * (FLOOR.maxX - FLOOR.minX);
      const keep = 1 - THREE.MathUtils.smoothstep(x, edge - 1.2, edge + 1.2);
      if (keep === 1) continue;
      for (let o = i * 4; o < out.length; o += width * 4) {
        out[o] = Math.round(128 + (data[o] - 128) * keep);
        out[o + 2] = Math.round(128 + (data[o + 2] - 128) * keep);
        out[o + 3] = Math.round(128 + (data[o + 3] - 128) * keep);
        if (!rows) out[o + 1] = 0;
      }
    }
    const texture = new THREE.Data3DTexture(out, width, height, depth);
    texture.minFilter = texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    volumes.push(texture);
  }
  return volumes;
}

function findDesks(room: THREE.Object3D): DeskSpot[] {
  const byId = new Map<string, THREE.Object3D>();
  room.traverse((node) => {
    const it = node.userData.interact as { kind?: string; deskId?: string } | undefined;
    if (it?.kind === 'desk' && it.deskId) byId.set(it.deskId, node);
  });
  return DESKS.flatMap((def) => {
    const group = byId.get(def.id);
    const anchors = group?.children.filter((child) => child.type === 'Object3D') ?? [];
    const laptop = anchors.find((a) => a.scale.x > 1.5);
    const seat = anchors.find((a) => a.scale.x < 1);
    return group && laptop && seat ? [{ def, group, laptop, seat }] : [];
  });
}

/** All of the ground but the way out to it, which is in the wall. */
const findStreet = (room: THREE.Object3D) => room.getObjectByName('parked-cars')?.parent?.children.filter((part) => !part.getObjectByName('exit-door-hardware')) ?? [];

/** Whatever stands on its boards. */
function findBalcony(room: THREE.Object3D) {
  const box = new THREE.Box3();
  return room.children.filter((part) => {
    box.setFromObject(part);
    return !box.isEmpty() && box.max.y > 0.1 && box.min.z > BALCONY.minZ - 0.1 && box.max.z < BALCONY.maxZ + 0.3 && box.min.x > BALCONY.minX - 0.3 && box.max.x < BALCONY.maxX + 0.3;
  });
}

function findBoss(room: THREE.Object3D): THREE.Object3D {
  const taken = new Set(findDesks(room).map((d) => d.laptop));
  let found: THREE.Object3D | undefined;
  room.traverse((node) => {
    if (node.type === 'Object3D' && node.scale.x === DESK_LAPTOP.scale && !taken.has(node)) found = node;
  });
  if (!found) throw new Error("The owner's desk has no laptop");
  return found;
}

/** The preview stage has no office, so it gets a real one with nobody in it. */
async function standIn(renderer: THREE.WebGLRenderer) {
  const [{ buildOffice }, { loadOfficeModels }, { Sky }, { bakeRoomLight }] = await Promise.all([import('../../office'), import('../../../runtime/prop-models'), import('../../sky'), import('../../sky/room-light')]);
  const { Laptop } = await import('../../laptop');
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog('#0a0720', 40, 90);
  const sun = new THREE.DirectionalLight('#8f9cff', 0.18);
  const hemi = new THREE.HemisphereLight('#2b2a6b', '#1a0d2c', 0.3);
  const ambient = new THREE.AmbientLight('#5a4a9c', 0.1);
  const office = buildOffice();
  scene.add(sun, hemi, ambient, office.group);
  await loadOfficeModels({ office, roof: null });
  const own = new Laptop();
  own.update(10, undefined);
  office.bossLaptopAnchor.add(own.root);
  office.update(0, 0, []);
  const sky = new Sky(scene, { sun, hemi, ambient }, office.night);
  office.freezeStatics();
  bakeRoomLight(renderer, scene);
  const eye = new THREE.PerspectiveCamera();
  eye.position.set(0, 2, 0);
  sky.update(0, 0, eye);
  sky.shading(false);
  return { scene, room: office.group, sun, hemi, ambient, colliders: office.colliders };
}

async function openSet(kit: Borrower): Promise<OfficeSet> {
  const { office, renderer } = kit.host;
  await loadFonts();
  const live = office?.scene;
  const child = <T extends THREE.Object3D>(is: (o: THREE.Object3D) => o is T): T => live!.children.find(is)!;
  const { colliders, ...parts } = office
    ? {
        scene: office.scene,
        room: office.scene.children.find((o) => o.type === 'Group' && findDesks(o).length > 0)!,
        sun: child((o): o is THREE.DirectionalLight => o instanceof THREE.DirectionalLight),
        hemi: child((o): o is THREE.HemisphereLight => o instanceof THREE.HemisphereLight),
        ambient: child((o): o is THREE.AmbientLight => o instanceof THREE.AmbientLight),
        colliders: office.colliders,
      }
    : await standIn(renderer);
  const lease = new Lease();
  const volumes = await rowsOff(roomUniforms.roomVolume.value!);
  const u = skyUniforms;
  const set: OfficeSet = {
    ...parts,
    lease,
    venue: officeVenue(colliders),
    desks: findDesks(parts.room),
    boss: findBoss(parts.room),
    street: findStreet(parts.room),
    balcony: findBalcony(parts.room),
    begin() {
      lease.restore();
      lease.set(u.skyOn, 'value', 1);
      lease.set(u.skyInside, 'value', 1);
      lease.set(u.skyClearRooms, 'value', 1);
    },
    mood({ overhead, rows, air, bulbs, glow, unlit, daylight, thrown }, own = 0) {
      const scale = <K extends string>(target: Record<K, number>, key: K, share: number | undefined) => {
        if (share !== undefined) lease.set(target, key, (target[key] * THREE.MathUtils.lerp(share, 1, own)) as Record<K, number>[K]);
      };
      if (overhead !== undefined) {
        lease.set(u.skyOverhead, 'value', THREE.MathUtils.lerp(overhead, u.skyOverhead.value, own));
        scale(u.rmGI, 'value', Math.min(1, overhead));
      }
      if (rows !== undefined) lease.set(roomUniforms.roomVolume, 'value', volumes[rows === 'moon' ? 4 : rows]);
      if (air) lease.copy(u.skyOffice.value, mixed.copy(air).lerp(u.skyOffice.value, own));
      scale(u.rmEmissive, 'value', bulbs);
      scale(u.rmGlow, 'value', glow);
      scale(u.rmBakeGlow, 'value', unlit);
      for (const lamp of [parts.sun, parts.hemi, parts.ambient]) scale(lamp, 'intensity', daylight);
      for (const share of [u.rmScreens, u.rmLamps]) scale(share, 'value', thrown);
    },
    light(spots, lamps = []) {
      const n = Math.min(spots.length, MAX_SCREENS);
      box.lo.setScalar(Infinity);
      box.hi.setScalar(-Infinity);
      for (let i = 0; i < n; i++) {
        const { at, toward, reach, color, power } = spots[i];
        lease.slot(screenSlots, 4, i, at.x, at.y, at.z, reach);
        lease.slot(screenDirSlots, 3, i, toward.x, toward.y, toward.z);
        lease.slot(screenColorSlots, 3, i, color.r * power, color.g * power, color.b * power);
        box.lo.min(fillAt.copy(at).subScalar(reach));
        box.hi.max(fillAt.copy(at).addScalar(reach));
      }
      lease.set(u.skyScreenCount, 'value', n);
      lease.copy(u.skyScreenMin.value, box.lo);
      lease.copy(u.skyScreenMax.value, box.hi);
      box.lo.setScalar(Infinity);
      box.hi.setScalar(-Infinity);
      const m = Math.min(lamps.length, MAX_INDOOR_LAMPS);
      for (let i = 0; i < m; i++) {
        const { at, reach, color, power } = lamps[i];
        lease.slot(indoorLampSlots, 4, i, at.x, at.y, at.z, reach);
        lease.slot(indoorLampColorSlots, 3, i, color.r * power, color.g * power, color.b * power);
        box.lo.min(fillAt.copy(at).subScalar(reach));
        box.hi.max(fillAt.copy(at).addScalar(reach));
      }
      lease.set(u.skyIndoorLampCount, 'value', m);
      lease.copy(u.skyIndoorLampMin.value, box.lo);
      lease.copy(u.skyIndoorLampMax.value, box.hi);
      lease.set(u.rmLamps, 'value', 1);
      lease.set(u.rmScreens, 'value', 1);
      lease.set(u.rmFill, 'value', 1);
    },
    lit({ at, reach, color, power }) {
      const { data } = indoorLampSlots;
      const n = u.skyIndoorLampCount.value;
      let slot = n;
      if (n === MAX_INDOOR_LAMPS) {
        const away = (i: number) => Math.hypot(data[i * 4] - at.x, data[i * 4 + 1] - at.y, data[i * 4 + 2] - at.z);
        slot = 0;
        for (let i = 1; i < n; i++) if (away(i) > away(slot)) slot = i;
      } else lease.set(u.skyIndoorLampCount, 'value', n + 1);
      // The office's own setting for its lamps is not for this one.
      const share = power / Math.max(0.05, u.rmLamps.value);
      lease.slot(indoorLampSlots, 4, slot, at.x, at.y, at.z, reach);
      lease.slot(indoorLampColorSlots, 3, slot, color.r * share, color.g * share, color.b * share);
      lease.copy(u.skyIndoorLampMin.value, box.lo.copy(at).subScalar(reach).min(u.skyIndoorLampMin.value));
      lease.copy(u.skyIndoorLampMax.value, box.hi.copy(at).addScalar(reach).max(u.skyIndoorLampMax.value));
    },
    guard(work) {
      try {
        work();
      } catch (error) {
        set.end();
        throw error;
      }
    },
    end() {
      lease.restore();
      if (!live) u.skyOn.value = 0;
    },
    dispose() {
      lease.restore();
      for (const volume of volumes) volume.dispose();
    },
  };
  return set;
}
const sets = new WeakMap<Borrower, { opening: Promise<OfficeSet>; users: number }>();
/** Every act of a show that plays in the live office borrows the same one. */
export async function borrowSet(kit: Borrower): Promise<OfficeSet> {
  let entry = sets.get(kit);
  if (!entry) sets.set(kit, (entry = { opening: openSet(kit), users: 0 }));
  entry.users++;
  return entry.opening;
}
