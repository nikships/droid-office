import * as THREE from 'three';
import { BOARDS, BOOKSHELF, COMPUTE_WALL, DESK_LAPTOP, DESK_SIZE, JUKEBOX, SEATING_BY_ID, TV, WALL_HEIGHT, type DeskDef } from '../../../shared/layout';
import { wallFacing } from '../../../shared/decor';
import { buildLoungeBeanbag } from '../lounge-beanbag';
import { buildJukebox, type JukeboxView } from '../jukebox';
import { buildBookshelf } from '../bookshelf';
import { screenMaterial } from '../screen';
import { beveledBox, mergeByMaterial, mesh, roundedBox, textPlane, toon } from '../toon';
import { mergeWorkerPaint, type WorkerPart } from '../worker-parts';
import { furnitureFinish } from '../workbench';
import { ANISOTROPY } from '../texture-quality';
import { box, chair, PALETTE, seatable, wallBoard } from './materials';
import type { Collider, DeskView, FixtureRecorder, GitOnlyParts, Interactable, Office } from './types';

const PAPER = '#ffedca';
const INK = '#293441';
const BRASS = '#efb971';
const ORANGE = '#f47935';

function tabletop(variant: number, lounge = false) {
  const parts: WorkerPart[] = [];
  const side = variant % 2 ? -1 : 1;
  const add = (geometry: THREE.BufferGeometry, color: string, x: number, y: number, z: number) => {
    const geo = geometry.index ? geometry.toNonIndexed() : geometry;
    parts.push({ geo: geo.translate(x, y, z), mat: toon(color) });
  };
  const cylinder = (top: number, base: number, height: number, color: string, x: number, y: number, z: number) => add(new THREE.CylinderGeometry(top, base, height, 16), color, x, y, z);
  const x = side * (lounge ? 0.34 : 0.73);
  const z = lounge ? -0.27 : -0.25;
  if (lounge || variant > 1) {
    cylinder(0.113, 0.084, 0.17, PAPER, x, 0.085, z);
    cylinder(0.12, 0.12, 0.036, '#d16b43', x, 0.157, z);
    cylinder(0.108, 0.108, 0.008, '#56372e', x, 0.175, z);
    for (let i = 0; i < 13; i++) {
      const azimuth = i * 2.4;
      const lean = 1.24 - i * 0.083;
      const leaf = new THREE.SphereGeometry(1, 6, 5);
      const p = leaf.getAttribute('position');
      for (let j = 0; j < p.count; j++) {
        const t = (p.getY(j) + 1) / 2;
        p.setXYZ(j, p.getX(j) * 0.052, t * (0.23 + (i % 4) * 0.04), p.getZ(j) * 0.012 + 0.075 * t * t);
      }
      leaf.computeVertexNormals();
      add(leaf.rotateX(lean).rotateY(azimuth), ['#468366', '#98c775', '#639e63'][i % 3], x, 0.169, z);
    }
  } else {
    cylinder(0.128, 0.14, 0.028, INK, x, 0.014, z);
    cylinder(0.09, 0.095, 0.012, BRASS, x, 0.032, z);
    const joint = new THREE.Vector3(x + side * 0.105, 0.36, z);
    const head = new THREE.Vector3(x - side * 0.22, 0.57, z + 0.06);
    for (const [a, b] of [
      [new THREE.Vector3(x, 0.03, z), joint],
      [joint, head],
    ]) {
      for (const offset of [-0.024, 0.024]) {
        const arm = new THREE.TubeGeometry(new THREE.LineCurve3(a, b), 1, 0.012, 6);
        add(arm, INK, 0, 0, offset);
      }
      add(new THREE.CylinderGeometry(0.037, 0.037, 0.084, 12).rotateX(Math.PI / 2), BRASS, b.x, b.y, b.z);
    }
    const shade = (geo: THREE.BufferGeometry, color: string, dy: number) => add(geo.translate(0, dy, 0).rotateZ(-side * 0.55), color, head.x, head.y, head.z);
    shade(new THREE.CylinderGeometry(0.052, 0.132, 0.15, 16), ORANGE, -0.076);
    shade(new THREE.CylinderGeometry(0.134, 0.134, 0.014, 16), BRASS, -0.15);
    shade(new THREE.SphereGeometry(0.079, 12, 6), PAPER, -0.125);
  }
  const mugX = lounge ? 0.32 : -x;
  const mugZ = lounge ? 0.34 : 0.16;
  cylinder(0.107, 0.107, 0.01, BRASS, mugX, 0.005, mugZ);
  cylinder(0.076, 0.065, 0.144, variant % 2 ? PAPER : ORANGE, mugX, 0.082, mugZ);
  cylinder(0.067, 0.067, 0.002, '#58332a', mugX, 0.155, mugZ);
  add(new THREE.TorusGeometry(0.045, 0.012, 6, 12), variant % 2 ? PAPER : ORANGE, mugX + 0.072, 0.088, mugZ);
  const bookX = lounge ? -0.28 : -side * 0.46;
  const bookZ = lounge ? 0.22 : -0.1;
  for (let i = 0; i < (lounge ? 3 : 1); i++) {
    const book = (w: number, h: number, d: number, color: string, y: number, dx = 0) =>
      add(
        box(w, h, d)
          .translate(dx, 0, 0)
          .rotateY(side * (0.22 - i * 0.21)),
        color,
        bookX,
        y + i * 0.04,
        bookZ,
      );
    const cover = ['#437683', '#bb5a3b', INK][i];
    for (const y of [0.003, 0.037]) book(0.27, 0.006, 0.36, cover, y);
    book(0.26, 0.028, 0.34, PAPER, 0.02);
    book(0.012, 0.036, 0.36, cover, 0.02, -0.13);
    book(0.014, 0.003, 0.36, ORANGE, 0.041, 0.09);
  }
  const details = new THREE.Group();
  for (const { geo, mat } of mergeWorkerPaint(parts)) if (mat !== 'skin') details.add(mesh(geo, mat));
  return details;
}

const stations = new Map<number, THREE.Group>();
function deskAccessories(index: number) {
  const variant = (index + Math.floor(index / 4)) % 4;
  let model = stations.get(variant);
  if (!model) stations.set(variant, (model = tabletop(variant)));
  return model.clone();
}

export function buildDesk(def: DeskDef, index: number): DeskView {
  const group = new THREE.Group();
  void (group.position.set(def.x, 0, def.z), (group.rotation.y = def.rotY));
  const { width, depth, height } = DESK_SIZE;
  const body = new THREE.Group();
  const top = 0.05;
  body.add(mesh(beveledBox(width - 0.06, top, depth - 0.04), toon(PALETTE.desk, { finish: 'paint' }), 0, height - top / 2, 0));
  body.add(mesh(box(width - 0.06, 0.012, 0.012), toon('#c0c0c0', { finish: 'metal' }), 0, height - top / 2, depth / 2 - 0.022));
  const frame = toon('#6a6a6a', { finish: 'paint' });
  const legH = height - top;
  const lx = width / 2 - 0.1;
  const lz = depth / 2 - 0.08;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) body.add(mesh(box(0.05, legH, 0.05), frame, sx * lx, legH / 2, sz * lz));
    void (body.add(mesh(box(0.05, 0.05, 2 * lz), frame, sx * lx, legH - 0.04, 0)), body.add(mesh(box(0.05, 0.04, 2 * lz), frame, sx * lx, 0.1, 0)));
  }
  void (body.add(mesh(box(2 * lx, 0.05, 0.05), frame, 0, legH - 0.04, -lz)), body.add(mesh(box(width - 0.3, 0.32, 0.02), toon('#7b7b7b'), 0, height - 0.26, -depth / 2 + 0.07)));
  body.add(mesh(box(0.03, 0.03, 0.01), toon(PALETTE.accent, { emissive: PALETTE.accent }), width / 2 - 0.3, height - 0.17, -depth / 2 + 0.055));
  const workbench = mergeByMaterial(body);
  void ((workbench.name = 'workbench'), group.add(workbench));
  const laptopAnchor = new THREE.Object3D();
  void (laptopAnchor.position.set(0, height, DESK_LAPTOP.z), laptopAnchor.scale.setScalar(DESK_LAPTOP.scale), group.add(laptopAnchor));
  const seatAnchor = new THREE.Object3D();
  void (seatAnchor.position.set(0, 0.4, 0.93), (seatAnchor.rotation.y = Math.PI), seatAnchor.scale.setScalar(0.82), group.add(seatAnchor));
  const stage = new THREE.Object3D();
  void (stage.position.set(0.72, height - 0.07, 0.18), group.add(stage));
  const ch = chair(PALETTE.chairs[index % PALETTE.chairs.length]);
  void (ch.position.set(0, 0, 0.9), group.add(ch));
  // The wide laptop lid swings through the whole worktop, including its side margins.
  const vacancy = deskAccessories(index);
  vacancy.position.y = height;
  return group.add(vacancy), { def, group, laptopAnchor, propSpot: new THREE.Vector3(1.11, 1.65, -0.23), seatAnchor, stage, chair: ch, vacancy };
}
const BEANBAG_COLORS = ['#648784', '#ca794e', '#657786', '#b39569'];
export const BEANBAG_BOX = { minX: -0.62, maxX: 0.62, minZ: -1.1, maxZ: 0.64, top: 0.62 } as const;
export function buildBeanbag(def: DeskDef, index: number): DeskView {
  const group = new THREE.Group();
  void (group.position.set(def.x, 0, def.z), (group.rotation.y = def.rotY));
  const bag = new THREE.Group();
  const cloth = toon(BEANBAG_COLORS[index % BEANBAG_COLORS.length], { finish: 'fabric' });
  const seat = mesh(new THREE.SphereGeometry(0.62, 16, 10), cloth, 0, 0.3, 0);
  void (seat.scale.set(1, 0.52, 1), bag.add(seat));
  const back = mesh(new THREE.SphereGeometry(0.5, 14, 10), cloth, 0, 0.6, 0.32);
  void (back.scale.set(1.05, 0.95, 0.7), bag.add(back), group.add(bag));
  const tray = new THREE.Group();
  tray.add(mesh(roundedBox(0.95, 0.04, 0.6, 0.02), toon(PALETTE.desk), 0, 0.42, 0));
  for (const sx of [-1, 1]) tray.add(mesh(box(0.04, 0.4, 0.5), toon('#6a6a6a'), sx * 0.4, 0.2, 0));
  void (tray.add(mesh(box(0.03, 0.012, 0.01), toon(PALETTE.accent, { emissive: PALETTE.accent }), 0.38, 0.42, -0.305)), (tray.position.z = -0.8), group.add(tray));
  const laptopAnchor = new THREE.Object3D();
  void (laptopAnchor.position.set(0, 0.445, -0.8), laptopAnchor.scale.setScalar(1.615), group.add(laptopAnchor));
  const seatAnchor = new THREE.Object3D();
  void (seatAnchor.position.set(0, 0.32, 0.04), (seatAnchor.rotation.y = Math.PI), seatAnchor.scale.setScalar(0.82), group.add(seatAnchor));
  const stage = new THREE.Object3D();
  void (stage.position.set(0, BEANBAG_BOX.top - 0.1, -0.05), (stage.rotation.y = Math.PI), group.add(stage));
  const vacancy = new THREE.Group();
  return group.add(vacancy), { def, group, laptopAnchor, propSpot: new THREE.Vector3(0.9, 1.15, -0.94), seatAnchor, stage, chair: bag, vacancy };
}
export function buildWallBoards(group: THREE.Group, interactables: Interactable[], fixture: FixtureRecorder, gitOnly: GitOnlyParts): Office['boardMeshes'] {
  const boardMeshes = {} as Office['boardMeshes'];
  for (const key of Object.keys(BOARDS) as (keyof typeof BOARDS)[]) {
    const b = BOARDS[key];
    const nx = Math.sin(b.rotY);
    const nz = Math.cos(b.rotY);
    const { group: bg, face } = wallBoard(b.width, b.height, key === 'actions' ? PALETTE.steel : '#4f4f4f');
    void (bg.position.set(b.x + nx * 0.08, b.y, b.z + nz * 0.08), (bg.rotation.y = b.rotY), group.add(bg), (boardMeshes[key] = face));
    const git = key !== 'whiteboard';
    if (git) gitOnly.objects.push(bg);
    if (b.label) {
      const label = textPlane(b.label, { bg: '#0a0a0a', color: '#eeeeee', border: '#2f2f2f', size: 64 });
      void (label.scale.multiplyScalar(1.3), label.position.set(b.x + nx * 0.04, b.y + b.height / 2 + 0.5, b.z + nz * 0.04), (label.rotation.y = b.rotY), group.add(label));
      if (git) gitOnly.objects.push(label);
    }
    const it: Interactable = { kind: key, x: b.x + nx * 1.6, z: b.z + nz * 1.6, radius: 2.4 };
    void (interactables.push(it), (bg.userData.interact = it));
    if (git) gitOnly.spots.push(it);
    const wall = wallFacing(b.rotY);
    const bottom = b.y - (b.height + 0.3) / 2;
    fixture(wall, wall === 'north' || wall === 'south' ? b.x : b.z, (bottom + WALL_HEIGHT) / 2, b.width + 0.3, WALL_HEIGHT - bottom);
  }
  return boardMeshes;
}
function loungeRug() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1024;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#424e62';
  g.fillRect(0, 0, 1024, 1024);
  for (const inset of [16, 27, 81]) {
    g.strokeStyle = inset === 27 ? '#d98655' : '#efc692';
    g.lineWidth = inset === 27 ? 7 : 3;
    g.strokeRect(inset, inset, 1024 - 2 * inset, 1024 - 2 * inset);
  }
  for (let i = 0; i < 4; i++) {
    for (let k = 0; k < 24; k++) {
      g.fillStyle = k % 3 ? '#91b7b3' : '#e7a361';
      g.save();
      g.translate(98 + k * 36, 55);
      g.rotate(Math.PI / 4);
      g.fillRect(-7, -7, 14, 14);
      g.restore();
    }
    g.translate(1024, 0);
    g.rotate(Math.PI / 2);
  }
  for (let i = 0; i < 7; i++) {
    g.strokeStyle = ['#688888', '#ced1b6', '#e88a52'][i % 3];
    g.lineWidth = i % 2 ? 4 : 15;
    g.beginPath();
    g.arc(512, 512, 185 + 30 * i, 0, 2 * Math.PI);
    g.stroke();
  }
  const felt = furnitureFinish('#ffffff', 'fabric');
  felt.userData.outlineParameters = { visible: false };
  felt.map = new THREE.CanvasTexture(canvas);
  felt.map.colorSpace = THREE.SRGBColorSpace;
  felt.map.anisotropy = ANISOTROPY;
  felt.normalMap = felt.normalMap!.clone();
  felt.normalMap.repeat.set(18, 18);
  return mesh(box(7, 0.008, 7), felt, 13.4, 0.005, 0);
}

export function buildLoungeAndCompute(
  group: THREE.Group,
  colliders: Collider[],
  interactables: Interactable[],
  fixture: FixtureRecorder,
): { tvScreen: THREE.Mesh; machineScreen: THREE.Mesh; fleetScreen: THREE.Mesh; proxyScreen: THREE.Mesh; jukebox: JukeboxView; shelf: ReturnType<typeof buildBookshelf> } {
  const tvGroup = new THREE.Group();
  void (tvGroup.add(mesh(roundedBox(TV.width + 0.3, 0.14, TV.height + 0.3, 0.03), toon(PALETTE.ink), 0, 0, 0)), ((tvGroup.children[0] as THREE.Mesh).rotation.x = Math.PI / 2));
  const tvScreen = new THREE.Mesh(new THREE.PlaneGeometry(TV.width, TV.height), screenMaterial());
  void ((tvScreen.position.z = 0.08), tvGroup.add(tvScreen), tvGroup.position.set(TV.x - 0.1, TV.y, TV.z), (tvGroup.rotation.y = -Math.PI / 2), group.add(tvGroup));
  fixture('east', TV.z, TV.y, TV.width + 0.3, TV.height + 0.3);
  const CW = COMPUTE_WALL;
  const computeWall = new THREE.Group();
  const bezel = mesh(roundedBox(CW.width + 0.16, 0.1, CW.height + 0.16, 0.06), toon(PALETTE.ink), 0, 0, 0);
  void ((bezel.rotation.x = Math.PI / 2), computeWall.add(bezel));
  const machineScreen = new THREE.Mesh(new THREE.PlaneGeometry(CW.machineWidth, CW.height), screenMaterial());
  machineScreen.position.set(-CW.width / 2 + CW.machineWidth / 2, 0, 0.06);
  const fleetScreen = new THREE.Mesh(new THREE.PlaneGeometry(CW.fleetWidth, CW.height), screenMaterial());
  fleetScreen.position.set(-CW.width / 2 + CW.machineWidth + CW.gap + CW.fleetWidth / 2, 0, 0.06);
  const proxyScreen = new THREE.Mesh(new THREE.PlaneGeometry(CW.proxyWidth, CW.height), screenMaterial());
  void (proxyScreen.position.set(CW.width / 2 - CW.proxyWidth / 2, 0, 0.06), computeWall.add(machineScreen, fleetScreen, proxyScreen));
  for (const offset of [CW.machineWidth + CW.gap / 2, CW.machineWidth + CW.fleetWidth + CW.gap * 1.5])
    computeWall.add(mesh(box(0.012, CW.height - 0.3, 0.004), toon(PALETTE.accent, { emissive: PALETTE.accent }), -CW.width / 2 + offset, 0, 0.056));
  void (computeWall.position.set(CW.x + 0.07, CW.y, CW.z), (computeWall.rotation.y = Math.PI / 2), group.add(computeWall));
  const computers: Interactable = { kind: 'computers', x: CW.x + 5.5, z: CW.z, radius: 5.7 };
  void (interactables.push(computers), (computeWall.userData.interact = computers), fixture('west', CW.z, CW.y, CW.width + 0.3, CW.height + 0.3));
  const sofa = new THREE.Group();
  const couchMat = toon('#878787');
  void (sofa.add(mesh(roundedBox(1, 0.34, 4.2, 0.04), couchMat, 0, 0.33, 0)), sofa.add(mesh(roundedBox(0.3, 0.86, 4.2, 0.04), couchMat, -0.45, 0.55, 0)));
  for (const sz of [-1, 1]) sofa.add(mesh(roundedBox(1, 0.62, 0.3, 0.04), couchMat, 0, 0.43, sz * 2.0));
  void (sofa.add(mesh(box(0.92, 0.12, 4.1), toon('#626262'), 0, 0.1, 0)), sofa.add(mesh(box(0.012, 0.012, 3.5), toon(PALETTE.accent), 0.505, 0.47, 0)));
  ['#e0e0e0', '#787878'].forEach((c, i) => sofa.add(mesh(roundedBox(0.18, 0.42, 0.5, 0.03), toon(c), -0.22, 0.72, i ? 0.9 : -0.9)));
  const couch = mergeByMaterial(sofa);
  void ((couch.name = 'lounge-sofa'), couch.position.set(10.5, 0, 0), group.add(couch), colliders.push({ minX: 10, maxX: 11, minZ: -2.2, maxZ: 2.2, top: 0.55 }), seatable(couch, 'couch', 2.6, interactables));
  const low = new THREE.Group();
  low.add(mesh(box(1.5, 0.06, 1.5), toon('#808080'), 0, 0.43, 0));
  const lowFrame = toon('#6a6a6a');
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) low.add(mesh(box(0.05, 0.4, 0.05), lowFrame, sx * 0.68, 0.2, sz * 0.68));
  for (const sx of [-1, 1]) low.add(mesh(box(0.05, 0.04, 1.36), lowFrame, sx * 0.68, 0.06, 0));
  const table = mergeByMaterial(low);
  void ((table.name = 'lounge-table'), table.position.set(13, 0, 0), group.add(table), colliders.push({ minX: 12.2, maxX: 13.8, minZ: -0.8, maxZ: 0.8, top: 0.46 }));
  const books = tabletop(3, true);
  books.position.set(table.position.x, 0.455, table.position.z);
  group.add(books, loungeRug());
  ['#be6941', '#49787d'].forEach((c, i) => {
    const seatId = `lounge-beanbag-${i + 1}`;
    const seat = SEATING_BY_ID.get(seatId)!;
    const bean = buildLoungeBeanbag(seatId, c);
    void (group.add(bean), colliders.push({ minX: seat.x - 0.5, maxX: seat.x + 0.5, minZ: seat.z - 0.5, maxZ: seat.z + 0.5, top: 0.6 }), seatable(bean, seatId, 1.4, interactables));
  });
  const jukebox = buildJukebox();
  void (group.add(jukebox.group), colliders.push(jukebox.collider), interactables.push(jukebox.interactable), fixture('east', JUKEBOX.z, JUKEBOX.height / 2, JUKEBOX.width + 0.1, JUKEBOX.height));
  const shelf = buildBookshelf();
  void (group.add(shelf.group), colliders.push(shelf.collider), interactables.push(shelf.interactable), fixture('south', BOOKSHELF.x, (BOOKSHELF.height + 0.55) / 2, BOOKSHELF.width + 0.2, BOOKSHELF.height + 0.55));
  return { tvScreen, machineScreen, fleetScreen, proxyScreen, jukebox, shelf };
}
