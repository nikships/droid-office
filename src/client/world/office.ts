import * as THREE from 'three';
import {
  BALCONY_DOOR,
  BEANBAGS,
  DESKS,
  DESK_SIZE,
  ELEVATOR,
  EXIT_DOOR,
  GONG,
  LADDER,
  LOFT,
  GLASS_ROOM_BOARD,
  GLASS_ROOM,
  GLASS_ROOM_CHAIRS,
  GLASS_ROOM_TABLE,
  MISSION_HEAD,
  MISSION_ROSTER,
  STAIRS,
  STOREY,
  STREET_Y,
  WALL_HEIGHT,
  WINDOWS,
  deskSeat,
  streetBelow,
} from '../../shared/layout';
import type { WallId, WallRect } from '../../shared/decor';
import { deskPoint } from '../../shared/nav';
import { FLOOR_PALETTES, type FloorPalette } from '../../shared/floors';
import { buildGarage, buildStreet, type NightParts } from './outside';
import { mergeByMaterial, mesh, roundedBox, textPlane, toon, toonUnique } from './toon';
import { buildElevator } from './elevator';
import { buildGong } from './gong';
import { buildStack } from './stack';
import { buildTower } from './tower';
import { dressFactoryFloor } from './factory-floor';
import { placeFactoryProps } from './factory-props';
import { screenMaterial } from './screen';
import { type ContactFootprint, setContactFootprints } from './surface';
import type { Collider, DeskView, Door, GitOnlyParts, Interactable, Looks, MissionMounts, Office } from './office/types';
import { box, chair, floorTexture, getSlabCanvas, glassPane, mount, overheadLit, PALETTE, wallBoard } from './office/materials';
import { buildCeiling, buildExitStairs, buildWalls, doorFrame, exitDoor, exitPlug, windowIn, workCells } from './office/shell';
import { buildBalcony, buildBalconyPosts } from './office/balcony';
import { BEANBAG_BOX, buildBeanbag, buildDesk, buildLoungeAndCompute, buildWallBoards } from './office/furniture';
import { buildBossDesk, buildLoft, buildLoftStairs } from './office/loft';

export type { Collider, DeskView, InteractKind, Interactable, MissionMounts, Office } from './office/types';
export { buildBossDesk, buildExitStairs, buildLoftStairs };

export function buildOffice(): Office {
  const group = new THREE.Group();
  const colliders: Collider[] = [];
  const interactables: Interactable[] = [];
  const fixtures: WallRect[] = [];
  const fixture = (wall: WallId, u: number, y: number, w: number, h: number) => fixtures.push({ wall, u0: u - w / 2, u1: u + w / 2, y0: y - h / 2, y1: y + h / 2 });

  // What each floor paints its own way (see setLook): the walls, their trim, the slab.
  const looks = createLooks();

  // Floor, and the ceiling, with the ways up and down to the other floors through them (see stack.ts).
  const floorTex = floorTexture();
  looks.slabs.push(floorTex);
  const floorMaterial = new THREE.MeshToonMaterial({ map: floorTex, gradientMap: (toon('#fff') as THREE.MeshToonMaterial).gradientMap });
  floorMaterial.userData.floorContact = true;
  const stack = buildStack(colliders, floorMaterial);
  stack.set({ index: 0, count: 1 });
  group.add(stack.group);
  interactables.push(...stack.interactables);
  // The ladder and its sign, up the west wall.
  fixture('west', LADDER.z + 0.6, WALL_HEIGHT / 2, LADDER.width + 2.4, WALL_HEIGHT);

  const night: NightParts = {
    bulbs: [],
    halos: [],
    lamps: [],
    windows: [],
    street: STREET_Y,
    clouds: toonUnique('#ffffff'),
  };

  // A work cell under each desk cluster: a flat dark pad with a hairline border and orange corner
  // brackets. It stays under 0.012 m so the line stencils painted on it (factory-floor.ts) sit on top.
  group.add(workCells(night));

  // Outside walls, with open windows you see out of and a door out.
  const openings = [...WINDOWS, EXIT_DOOR, BALCONY_DOOR];
  buildWalls(group, colliders, openings, looks);
  const frames = new THREE.Group();
  for (const o of WINDOWS) {
    frames.add(windowIn(o));
    fixture(o.wall, o.u, (o.y0 + o.y1) / 2 - 0.03, o.width + 0.2, o.y1 - o.y0 + 0.12);
  }
  group.add(mergeByMaterial(frames));
  const doors: Door[] = [];
  // Out the open doorway on the south wall: the balcony.
  group.add(mount(doorFrame(BALCONY_DOOR), BALCONY_DOOR));
  fixture(BALCONY_DOOR.wall, BALCONY_DOOR.u, (BALCONY_DOOR.y1 + 0.1) / 2, BALCONY_DOOR.width + 0.2, BALCONY_DOOR.y1 + 0.1);
  buildBalcony(group, colliders, interactables, night);

  // Down to the street, which is the bottom floor's: its exit door and the steps down from it, the
  // posts under its balcony, the garage under it and the street out front. On a floor above it, all
  // of it is that many storeys further down (see setLevel).
  const ground = new THREE.Group();
  const groundColliders: Collider[] = [];
  const exit = exitDoor(night);
  ground.add(exit.group);
  doors.push(exit.door);
  ground.add(buildExitStairs(groundColliders));
  const balconyPosts = new THREE.Group();
  buildBalconyPosts(balconyPosts, groundColliders);
  ground.add(mergeByMaterial(balconyPosts));
  // The door, its frame and the EXIT sign over it.
  fixture(EXIT_DOOR.wall, EXIT_DOOR.u, (EXIT_DOOR.y1 + 0.7) / 2, EXIT_DOOR.width + 0.3, EXIT_DOOR.y1 + 0.7);
  buildGarage(ground, groundColliders);
  // The clouds stay up in the sky, however far down the street is.
  buildStreet(ground, groundColliders, night, group);
  group.add(ground);
  colliders.push(...groundColliders);
  const groundBase = groundColliders.map((c) => ({ c, top: c.top, bottom: c.bottom ?? 0 }));
  // Upstairs there's no way out on the west side: the doorway is wall like the rest of it.
  const plug = exitPlug(looks);
  group.add(plug.group);
  // The rest of the building, above and below this floor.
  const tower = buildTower(colliders, night);
  group.add(tower.group);

  // Desks
  const desks = new Map<string, DeskView>();
  DESKS.forEach((def, i) => {
    const view = buildDesk(def, i);
    group.add(view.group);
    desks.set(def.id, view);
    const hw = DESK_SIZE.width / 2 - 0.05;
    const hd = DESK_SIZE.depth / 2 - 0.02;
    colliders.push({ minX: def.x - hw, maxX: def.x + hw, minZ: def.z - hd, maxZ: def.z + hd, top: DESK_SIZE.height });
    const seat = deskSeat(def, 1.25);
    const it: Interactable = { kind: 'desk', deskId: def.id, x: seat.x, z: seat.z, radius: 1.3 };
    interactables.push(it);
    view.group.userData.interact = it;
  });

  // Bean bags, put away until every desk is taken.
  const beanbags = new Map<string, { view: DeskView; it: Interactable; collider: Collider }>();
  BEANBAGS.forEach((def, i) => {
    const view = buildBeanbag(def, i);
    view.group.visible = false;
    group.add(view.group);
    desks.set(def.id, view);
    const it: Interactable = { kind: 'desk', deskId: def.id, x: def.x, z: def.z, radius: 1.8, off: true };
    interactables.push(it);
    view.group.userData.interact = it;
    // Its footprint turned the way it faces (a quarter turn at a time).
    const c = Math.round(Math.cos(def.rotY));
    const s = Math.round(Math.sin(def.rotY));
    const xs = [BEANBAG_BOX.minX, BEANBAG_BOX.maxX].flatMap((lx) => [BEANBAG_BOX.minZ, BEANBAG_BOX.maxZ].map((lz) => def.x + lx * c + lz * s));
    const zs = [BEANBAG_BOX.minX, BEANBAG_BOX.maxX].flatMap((lx) => [BEANBAG_BOX.minZ, BEANBAG_BOX.maxZ].map((lz) => def.z - lx * s + lz * c));
    const collider = { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs), top: BEANBAG_BOX.top };
    beanbags.set(def.id, { view, it, collider });
  });
  // What a plain folder's floor puts away (see setPlain): the git boards.
  const gitOnly: GitOnlyParts = { objects: [], colliders: [], spots: [] };
  const setBeanbags = (out: Set<string>) => {
    const appeared: Collider[] = [];
    for (const [id, b] of beanbags) {
      const show = out.has(id);
      if (show === b.view.group.visible) continue;
      b.view.group.visible = show;
      b.it.off = !show;
      if (show) {
        colliders.push(b.collider);
        appeared.push(b.collider);
      } else {
        // Only ever take out this bag's own collider: splicing at -1 would remove the last collider
        // in the list, which can be the floor itself.
        const i = colliders.indexOf(b.collider);
        if (i >= 0) colliders.splice(i, 1);
      }
    }
    return appeared;
  };

  // Cork boards on the walls, lounge area, compute wall, jukebox, and bookshelf.
  const boardMeshes = buildWallBoards(group, interactables, fixture, gitOnly);
  const { tvScreen, machineScreen, fleetScreen, proxyScreen, jukebox, shelf } = buildLoungeAndCompute(group, colliders, interactables, fixture);

  // The exposed structure overhead: steel beams and purlins, cable trays over the work cells, and the
  // light fixtures hung from them.
  group.add(buildCeiling(night));

  const { bossChair, bossLaptopAnchor } = buildLoft(group, colliders, interactables, looks, night);
  // Under the loft: Mission Control.
  const mission = buildGlassRoom(group, colliders, doors, night);
  fixture('south', GLASS_ROOM_BOARD.x, GLASS_ROOM_BOARD.y, GLASS_ROOM_BOARD.width + 0.4, GLASS_ROOM_BOARD.height + 0.4);
  fixture('east', MISSION_ROSTER.z, MISSION_ROSTER.y, MISSION_ROSTER.width + 0.4, MISSION_ROSTER.height + 0.4);

  // The elevator to the other floors, against the north wall between the PR board and the gong.
  const elevator = buildElevator();
  group.add(elevator.group);
  colliders.push(...elevator.colliders);
  interactables.push(elevator.interactable);
  fixture('north', ELEVATOR.x, WALL_HEIGHT / 2, ELEVATOR.width + 0.1, WALL_HEIGHT);

  // The gong, just past the elevator from the PR board.
  const gong = buildGong();
  group.add(gong.group);
  colliders.push(...gong.colliders);
  interactables.push(gong.interactable);
  fixture('north', GONG.x, (GONG.height + 0.3) / 2, GONG.width + 1.2, GONG.height + 0.3);

  // Pictures stay clear of the stairs (step by step, so they can hang above them) and of what's on
  // the loft's walls upstairs, as buildLoft places it: the couch and the sign.
  const run = (STAIRS.toX - STAIRS.fromX) / STAIRS.steps;
  const rise = LOFT.y / STAIRS.steps;
  for (let i = 1; i <= STAIRS.steps; i++) fixture('south', STAIRS.fromX + (i - 0.5) * run, (i * rise) / 2, run, i * rise);
  const loftZ = (LOFT.minZ + LOFT.maxZ) / 2;
  fixture('east', loftZ, LOFT.y + 0.5, 2.4, 1);
  fixture('south', LOFT.maxX - 3, LOFT.y + 1.9, 2.6, 0.6);

  const kit = { group, colliders, interactables, fixture, night };
  const dressing = [dressFactoryFloor(kit), placeFactoryProps(kit)];

  // Contact under fixed, floor-level solids only: no occupants, invisible fences or loft furniture.
  const contacts: ContactFootprint[] = colliders.filter((c) => !c.fence && (c.bottom ?? 0) <= 0.02 && c.top > 0.05 && c.top < WALL_HEIGHT).map((c) => ({ ...c, strength: 0.24, feather: 0.35 }));
  for (const def of DESKS) {
    const [x, z] = deskPoint(def, 0, 0.9);
    contacts.push({ minX: x - 0.25, maxX: x + 0.25, minZ: z - 0.25, maxZ: z + 0.25, strength: 0.32, feather: 0.28 });
  }
  setContactFootprints(contacts);

  const setProjectName = (name: string) => elevator.setSign(name);
  let currentLookKey = `${FLOOR_PALETTES[0].wall}|${FLOOR_PALETTES[0].trim}|${FLOOR_PALETTES[0].floor}|${FLOOR_PALETTES[0].floorAlt}|${FLOOR_PALETTES[0].seam}`;
  const setLook = (p: FloorPalette) => {
    const key = `${p.wall}|${p.trim}|${p.floor}|${p.floorAlt}|${p.seam}`;
    if (key === currentLookKey) return;
    currentLookKey = key;
    looks.wall.color.set(p.wall);
    looks.trim.color.set(p.trim);
    const canvas = getSlabCanvas(p);
    for (const t of looks.slabs) {
      t.image = canvas;
      t.needsUpdate = true;
    }
  };

  let plainNow = false;
  const setPlain = (plain: boolean) => {
    const appeared: Collider[] = [];
    if (plain === plainNow) return appeared;
    plainNow = plain;
    for (const o of gitOnly.objects) o.visible = !plain;
    for (const it of gitOnly.spots) it.off = plain;
    for (const c of gitOnly.colliders) {
      const i = colliders.indexOf(c);
      if (plain && i >= 0) colliders.splice(i, 1);
      else if (!plain && i < 0) {
        colliders.push(c);
        appeared.push(c);
      }
    }
    return appeared;
  };

  const setLevel = (index: number, count: number) => {
    const drop = index * STOREY;
    ground.position.y = -drop;
    for (const g of groundBase) {
      // Walls up into the sky stay that way.
      if (g.top <= 50) g.c.top = g.top - drop;
      g.c.bottom = g.bottom - drop;
    }
    night.street = streetBelow(index);
    exit.door.y = -drop;
    exit.door.locked = index > 0;
    plug.group.visible = index > 0;
    const i = colliders.indexOf(plug.collider);
    if (index > 0 && i < 0) colliders.push(plug.collider);
    else if (index === 0 && i >= 0) colliders.splice(i, 1);
    tower.set(index, count);
  };
  setLevel(0, 1);

  const update = (t: number, dt: number, people: Iterable<{ x: number; y: number; z: number }>) => {
    for (let i = 0; i < doors.length; i++) {
      const d = doors[i];
      let isNear = false;
      if (!d.locked) {
        for (const p of people) {
          if (Math.abs(p.y - d.y) < 1.6 && Math.hypot(p.x - d.x, p.z - d.z) < 2.4) {
            isNear = true;
            break;
          }
        }
      }
      const want = isNear ? 1 : 0;
      if (d.open === want) continue;
      d.open = want > d.open ? Math.min(1, d.open + dt * 2.5) : Math.max(0, d.open - dt * 1.6);
      d.show(d.open);
    }
    elevator.update(dt);
    gong.update(dt);
    for (const d of dressing) d.update(t, dt);
  };

  const occupants = [...desks].flatMap(([id, d]): THREE.Object3D[] => (beanbags.has(id) ? [d.group] : [d.laptopAnchor, d.seatAnchor, d.stage, d.vacancy]));

  const freezeStatics = (extraDynamicSubtrees: readonly THREE.Object3D[] = []) => {
    group.updateMatrixWorld(true);
    const dynamicSubtrees = new Set<THREE.Object3D>([
      ...extraDynamicSubtrees,
      stack.group,
      tower.group,
      elevator.group,
      gong.group,
      jukebox.group,
      shelf.group,
      exit.group,
      bossChair,
      bossLaptopAnchor,
      ...occupants,
      ...[...desks.values()].map((d) => d.chair),
    ]);
    const dynamicSelfOnly = new Set<THREE.Object3D>([group, ground]);
    const visit = (node: THREE.Object3D) => {
      if (dynamicSubtrees.has(node) || node.userData.dynamicSubtree || node.name === 'factory-floor') return;
      if (!dynamicSelfOnly.has(node)) {
        node.updateMatrix();
        node.matrixAutoUpdate = false;
      }
      const children = node.children;
      for (let i = 0; i < children.length; i++) visit(children[i]);
    };
    visit(group);
  };

  return {
    group,
    colliders,
    interactables,
    desks,
    setBeanbags,
    occupants,
    boardMeshes,
    tvScreen,
    bossChair,
    bossLaptopAnchor,
    machineScreen,
    fleetScreen,
    proxyScreen,
    fixtures: () => fixtures,
    mission,
    elevator,
    gong,
    jukebox,
    setShelfWiki: shelf.setWiki,
    setShelfModel: shelf.setModel,
    stack,
    setProjectName,
    setLook,
    setPlain,
    setLevel,
    night,
    freezeStatics,
    update,
  };
}

/**
 * Mission Control under the loft: glass walls, a sliding door, the table and its chairs, the Orchestrator's
 * plinth at its head, and the screens world/mission-control.ts paints. Who is in the room is added there.
 */
function buildGlassRoom(group: THREE.Group, colliders: Collider[], doors: Door[], night: NightParts): MissionMounts {
  const R = GLASS_ROOM;
  const H = R.height;
  const T = 0.1;
  const frameMat = toon('#727272');
  const walls = new THREE.Group();
  const bar = (w: number, h: number, d: number, x: number, y: number, z: number) => walls.add(mesh(box(w, h, d), frameMat, x, y, z));
  /** A run of glass along x (north wall) or z (west wall), from a to b, in panes about `pane` wide. */
  const run = (axis: 'x' | 'z', a: number, b: number, at: number, pane = 2.2) => {
    const len = b - a;
    const n = Math.max(1, Math.round(len / pane));
    for (let i = 0; i < n; i++) {
      const g = glassPane(len / n, H);
      const u = a + (i + 0.5) * (len / n);
      if (axis === 'x') g.position.set(u, H / 2, at);
      else {
        g.position.set(at, H / 2, u);
        g.rotation.y = Math.PI / 2;
      }
      walls.add(g);
    }
    for (let i = 0; i <= n; i++) {
      const u = a + i * (len / n);
      if (axis === 'x') bar(0.08, H, T + 0.04, u, H / 2, at);
      else bar(T + 0.04, H, 0.08, at, H / 2, u);
    }
    for (const y of [0.05, H - 0.05]) {
      if (axis === 'x') bar(len, 0.1, T + 0.06, (a + b) / 2, y, at);
      else bar(T + 0.06, 0.1, len, at, y, (a + b) / 2);
    }
    colliders.push(axis === 'x' ? { minX: a, maxX: b, minZ: at - T / 2, maxZ: at + T / 2, top: H } : { minX: at - T / 2, maxX: at + T / 2, minZ: a, maxZ: b, top: H });
  };
  run('x', R.minX, R.door.x0, R.minZ);
  run('x', R.door.x1, R.maxX, R.minZ);
  run('z', R.minZ, R.maxZ, R.minX);
  // Over the door, up to the loft's floor.
  bar(R.door.x1 - R.door.x0, 0.1, T + 0.06, (R.door.x0 + R.door.x1) / 2, 2.3, R.minZ);
  group.add(mergeByMaterial(walls));

  // The door: two glass leaves that slide apart over the glass on either side when someone comes up.
  const dx = (R.door.x0 + R.door.x1) / 2;
  const half = (R.door.x1 - R.door.x0) / 2;
  const alu = toon('#727272');
  const leaves: [THREE.Group, number][] = [];
  for (const side of [-1, 1]) {
    const leaf = new THREE.Group();
    const h = 2.25;
    for (const y of [0.04, h - 0.04]) leaf.add(mesh(box(half, 0.07, 0.04), alu, 0, y, 0));
    for (const x of [-half / 2 + 0.03, half / 2 - 0.03]) leaf.add(mesh(box(0.06, h, 0.04), alu, x, h / 2, 0));
    const pane = glassPane(half - 0.12, h - 0.14);
    pane.position.y = h / 2;
    leaf.add(pane);
    leaf.add(mesh(box(0.03, 0.4, 0.07), toon(PALETTE.brushed), -side * (half / 2 - 0.1), 1.05, 0));
    const x0 = dx + (side * half) / 2;
    leaf.position.set(x0, 0, R.minZ - T / 2 - 0.04);
    leaf.userData.dynamicSubtree = true;
    group.add(leaf);
    leaves.push([leaf, x0]);
  }
  doors.push({
    x: dx,
    y: 0,
    z: R.minZ,
    open: 0,
    show: (k) => {
      const e = k * k * (3 - 2 * k);
      for (const [leaf, x0] of leaves) leaf.position.x = x0 + Math.sign(x0 - dx) * e * (half - 0.06);
    },
  });
  const label = textPlane('MISSION CONTROL', { bg: '#0a0a0a', color: '#eeeeee', border: '#2f2f2f', size: 56 });
  label.scale.multiplyScalar(0.62);
  label.position.set(dx, 2.52, R.minZ - 0.07);
  label.rotation.y = Math.PI;
  group.add(label);

  // The table, a dark slab with an orange line inlaid down its middle, on two steel pedestals, and its chairs.
  const slab = new THREE.Group();
  const top = GLASS_ROOM_TABLE;
  slab.add(mesh(roundedBox(top.width, 0.06, top.depth, 0.02), toon('#808080'), 0, top.height - 0.03, 0));
  slab.add(mesh(box(top.width - 0.5, 0.004, 0.014), toon(PALETTE.accent, { emissive: PALETTE.accent }), 0, top.height + 0.001, 0));
  for (const sx of [-1, 1]) {
    slab.add(mesh(box(0.16, top.height - 0.08, 0.5), toon('#6a6a6a'), sx * (top.width / 2 - 0.7), (top.height - 0.08) / 2 + 0.02, 0));
    slab.add(mesh(box(0.9, 0.04, 0.6), toon(PALETTE.deskLeg), sx * (top.width / 2 - 0.7), 0.02, 0));
  }
  const table = mergeByMaterial(slab);
  table.name = 'conference-table';
  table.position.set(top.x, 0, top.z);
  group.add(table);
  colliders.push({ minX: top.x - top.width / 2, maxX: top.x + top.width / 2, minZ: top.z - top.depth / 2, maxZ: top.z + top.depth / 2, top: top.height });
  GLASS_ROOM_CHAIRS.forEach((def, i) => {
    const ch = chair(PALETTE.chairs[i % PALETTE.chairs.length]);
    const at = deskSeat(def);
    ch.position.set(at.x, 0, at.z);
    ch.rotation.y = def.rotY;
    group.add(ch);
  });

  // The Orchestrator's plinth at the head of the table: low enough to step past, fenced so nobody stands on it.
  const head = MISSION_HEAD;
  const plinth = new THREE.Group();
  plinth.add(mesh(new THREE.CylinderGeometry(head.radius, head.radius + 0.03, head.height, 32), toon('#3a3a3a'), 0, head.height / 2, 0));
  plinth.add(mesh(new THREE.CylinderGeometry(head.radius - 0.04, head.radius - 0.04, 0.012, 32), toon('#5a5a5a'), 0, head.height + 0.006, 0));
  const pedestal = mergeByMaterial(plinth);
  pedestal.name = 'mission-plinth';
  pedestal.position.set(head.x, 0, head.z);
  group.add(pedestal);
  const pr = head.radius * 0.8;
  colliders.push({ minX: head.x - pr, maxX: head.x + pr, minZ: head.z - pr, maxZ: head.z + pr, top: head.height });
  colliders.push({ minX: head.x - pr, maxX: head.x + pr, minZ: head.z - pr, maxZ: head.z + pr, top: 1.4, fence: true });

  // The Orchestrator's screen on the back wall, over the table, and the teams on the east wall at its foot.
  const screen = (width: number, height: number, x: number, y: number, z: number, rotY: number) => {
    const { group: frame, face } = wallBoard(width, height, PALETTE.steel);
    (face.material as THREE.MeshBasicMaterial).color.setScalar(0.62);
    frame.position.set(x, y, z);
    frame.rotation.y = rotY;
    group.add(frame);
    return face as THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  };
  const b = GLASS_ROOM_BOARD;
  const board = screen(b.width, b.height, b.x, b.y, b.z, Math.PI);
  const r = MISSION_ROSTER;
  const roster = screen(r.width, r.height, r.x, r.y, r.z, -Math.PI / 2);
  // The sign on the glass beside the door, for the lounge.
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.96), screenMaterial({ color: new THREE.Color().setScalar(0.62) }));
  sign.position.set((R.minX + R.door.x0) / 2 + 0.01, 1.45, R.minZ - T / 2 - 0.03);
  sign.rotation.y = Math.PI;
  group.add(sign);
  const plate = mesh(roundedBox(0.66, 1.03, 0.03, 0.01), toon(PALETTE.ink), sign.position.x, sign.position.y, R.minZ - T / 2 - 0.012);
  group.add(plate);

  // Linear lights set in the loft's floor over the table: a hanging lamp would be in front of the board.
  const recessed = new THREE.Group();
  const lit = overheadLit(night);
  for (const dx of [-0.95, 0.95]) {
    recessed.add(mesh(box(1.5, 0.03, 0.24), toon('#727272'), top.x + dx, H - 0.012, top.z));
    recessed.add(mesh(box(1.4, 0.02, 0.14), lit, top.x + dx, H - 0.03, top.z));
  }
  group.add(mergeByMaterial(recessed));
  return { board, roster, sign };
}

/** The materials and textures a floor paints in its own colors. */
function createLooks(): Looks {
  const looks: Looks = { wall: toonUnique(PALETTE.wall), trim: toonUnique(PALETTE.wallTrim), slabs: [] };
  looks.wall.userData.wallContact = true;
  return looks;
}
