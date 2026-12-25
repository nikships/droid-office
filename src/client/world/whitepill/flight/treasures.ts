import * as THREE from 'three';
import type { Host } from '../../concert/act';
import type { Owner } from '../../concert/owner';
import { breathe, inTurns } from '../../concert/turns';
import type { Footing } from '../../concert/venue';
import { buildAbundance } from '../abundance';
import { makeKeepsakes } from '../endings/keepsakes';
import { buildMonuments } from '../monuments';
import { cueAt, envelope, ramp, type Cue } from '../score';
import { mix, seeded } from '../stage/kit';
import { slideAside, type Moment, type Moments } from './sight';
import { F } from './when';

/** Metres a second that everything loose falls behind whoever is flying. */
const SLIPS = 15;
const TAU = Math.PI * 2;
/** Squares along each side of what is known about the top of a thing. */
const GRID = 56;
/** Steps up this high, in metres, are taken in the air without anybody noticing. */
const EASY = 1.1;

/** What can be stood on, looking straight down at it: the highest of it in every square. */
type Tops = { minX: number; minZ: number; cell: number; high: Float32Array; low: number; top: number; far: number };
function* topsOf(root: THREE.Object3D): Generator<void, Tops> {
  const box = new THREE.Box3().setFromObject(root);
  const cell = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) / GRID;
  const high = new Float32Array(GRID * GRID).fill(-Infinity);
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const at = new THREE.Matrix4();
  const meshes: THREE.Mesh[] = [];
  root.traverse((node) => void (node instanceof THREE.Mesh && node.visible && meshes.push(node)));
  let done = 0;
  for (const mesh of meshes) {
    const { position } = mesh.geometry.attributes;
    const { index } = mesh.geometry;
    const corners = index ? index.count : position.count;
    const copies = mesh instanceof THREE.InstancedMesh ? Math.min(mesh.count, 400) : 1;
    for (let copy = 0; copy < copies; copy++) {
      if (mesh instanceof THREE.InstancedMesh) mesh.getMatrixAt(copy, at);
      else at.identity();
      at.premultiply(mesh.matrixWorld);
      for (let i = 0; i + 2 < corners; i += 3) {
        const [ia, ib, ic] = index ? [index.getX(i), index.getX(i + 1), index.getX(i + 2)] : [i, i + 1, i + 2];
        a.fromBufferAttribute(position, ia).applyMatrix4(at);
        b.fromBufferAttribute(position, ib).applyMatrix4(at);
        c.fromBufferAttribute(position, ic).applyMatrix4(at);
        const x0 = Math.max(0, Math.floor((Math.min(a.x, b.x, c.x) - box.min.x) / cell));
        const x1 = Math.min(GRID - 1, Math.floor((Math.max(a.x, b.x, c.x) - box.min.x) / cell));
        const z0 = Math.max(0, Math.floor((Math.min(a.z, b.z, c.z) - box.min.z) / cell));
        const z1 = Math.min(GRID - 1, Math.floor((Math.max(a.z, b.z, c.z) - box.min.z) / cell));
        const area = (b.x - a.x) * (c.z - a.z) - (c.x - a.x) * (b.z - a.z);
        for (let ix = x0; ix <= x1; ix++)
          for (let iz = z0; iz <= z1; iz++) {
            const x = box.min.x + (ix + 0.5) * cell;
            const z = box.min.z + (iz + 0.5) * cell;
            let y = Math.max(a.y, b.y, c.y);
            if (Math.abs(area) > 1e-9) {
              const v = ((x - a.x) * (c.z - a.z) - (c.x - a.x) * (z - a.z)) / area;
              const w = ((b.x - a.x) * (z - a.z) - (x - a.x) * (b.z - a.z)) / area;
              if (v < -0.02 || w < -0.02 || v + w > 1.02) {
                // A small triangle between the middles of the squares still counts where it is.
                if (x1 - x0 > 1 || z1 - z0 > 1) continue;
              } else y = a.y + v * (b.y - a.y) + w * (c.y - a.y);
            }
            const n = ix + iz * GRID;
            if (y > high[n]) high[n] = y;
          }
        if (++done % 3000 === 0) yield;
      }
    }
    yield;
  }
  return { minX: box.min.x, minZ: box.min.z, cell, high, low: box.min.y, top: box.max.y, far: Math.hypot(Math.max(-box.min.x, box.max.x), Math.max(-box.min.z, box.max.z)) };
}
const around = [0, 0, 0, 0];
/** The highest of a thing that is no higher than `most`, at a point of its own, or -Infinity where there is none. */
function topAt({ minX, minZ, cell, high }: Tops, x: number, z: number, most: number): number {
  const u = (x - minX) / cell - 0.5;
  const v = (z - minZ) / cell - 0.5;
  const iu = Math.floor(u);
  const iv = Math.floor(v);
  let best = -Infinity;
  let least = Infinity;
  for (let k = 0; k < 4; k++) {
    const i = iu + (k & 1);
    const j = iv + (k >> 1);
    const y = i < 0 || j < 0 || i >= GRID || j >= GRID ? -Infinity : high[i + j * GRID];
    around[k] = y;
    least = Math.min(least, y);
    if (y <= most) best = Math.max(best, y);
  }
  // Over an edge, or beside a wall, it is one or the other. On anything else it is as smooth as the thing is.
  if (least === -Infinity || Math.max(...around) - least > cell * 1.4) return best;
  return mix(mix(around[0], around[1], u - iu), mix(around[2], around[3], u - iu), v - iv);
}

type Kind = {
  name: string;
  /** Metres along its longest side. */
  size: number;
  /** Share of the speed it gives back to whoever comes down on it. */
  springs?: number;
  footing?: Footing;
  /** Has an inside, or a gate, to fly through. */
  open?: true;
};
const KINDS: readonly Kind[] = [
  { name: 'bed', size: 30, springs: 1.5, footing: 'soft' },
  { name: 'castle', size: 62, open: true },
  { name: 'landed', size: 58, footing: 'metal' },
  { name: 'car', size: 26, footing: 'metal' },
  { name: 'race', size: 46, open: true },
  { name: 'fortyTwo', size: 24 },
  { name: 'schoolhouse', size: 40, open: true },
  { name: 'nineToFive', size: 32, footing: 'metal' },
  { name: 'zero', size: 36, open: true },
  { name: 'conjecture', size: 38 },
];

/** Is not drawn at all by a camera that has none of it in view. Its own parts are never culled, since shaders move them. */
class Whole extends THREE.LOD {
  private readonly ball = new THREE.Sphere();
  private readonly seen = new THREE.Frustum();
  private readonly through = new THREE.Matrix4();
  constructor(
    private readonly body: THREE.Object3D,
    private readonly reach: number,
  ) {
    super();
    this.add(body);
  }
  override update(camera: THREE.Camera) {
    this.seen.setFromProjectionMatrix(this.through.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    this.ball.center.setFromMatrixPosition(this.matrixWorld);
    this.ball.radius = this.reach;
    // The rehearsal has all of a place drawn, and says so with this.
    this.body.visible = !this.frustumCulled || this.seen.intersectsSphere(this.ball);
  }
}

/** Seconds that they take over making way, and how far ahead of the headliner that has them. */
export const SLOWLY = 2.4;
export const EARLY = SLOWLY / 2;
type Loose = { at: THREE.Vector3; turn: THREE.Quaternion; slides: THREE.Vector3 };
export type Perch = { name: string; springs: number; footing: Footing; moves: THREE.Vector3; top: number };

/** Everything the show has built, loose in the current with everybody. All of it can be landed on, and kicked off. */
export async function buildTreasures({ renderer, workers }: Host) {
  const monuments = await buildMonuments(renderer, ['race', 'zero', 'conjecture']);
  await breathe();
  const abundance = await buildAbundance(renderer, workers, true);
  await breathe();
  const { shapes, materials, dispose: discard } = makeKeepsakes();
  await breathe();
  const still = (geometry: THREE.BufferGeometry, material: THREE.Material) => ({ group: new THREE.Group().add(new THREE.Mesh(geometry, material)), pose() {} });
  const every: Record<string, { group: THREE.Group; pose(k: number, cue: Cue): void }> = {
    ...monuments.each,
    bed: abundance.bed,
    castle: abundance.castle,
    car: abundance.car,
    schoolhouse: abundance.schoolhouse,
    nineToFive: abundance.nineToFive,
    landed: still(shapes.landed, materials.landed),
    fortyTwo: still(shapes.fortyTwo, materials.fortyTwo),
  };
  const group = new THREE.Group();
  const random = seeded(214);
  const pieces: ((typeof KINDS)[number] & { group: THREE.Group; pivot: THREE.Object3D; pose(k: number, cue: Cue): void; tops: Tops; side: number; n: number; wide: number; tall: number; spin: number; phase: number })[] = [];
  for (const [n, kind] of KINDS.entries()) {
    const { group: body, pose } = every[kind.name];
    // A lamp for a room does nothing in the sun at this size, but every surface in the place pays for it, and a light that
    // comes and goes with what it hangs on has all of their shaders linked again.
    const lamps: THREE.Object3D[] = [];
    body.traverse((node) => void (node instanceof THREE.Light && lamps.push(node)));
    for (const lamp of lamps) lamp.removeFromParent();
    pose(1, cueAt(F.socks, false));
    body.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(body);
    const across = box.getSize(new THREE.Vector3());
    const scale = kind.size / Math.max(...across.toArray());
    body.position.sub(box.getCenter(new THREE.Vector3()));
    const sized = new THREE.Group().add(body);
    sized.scale.setScalar(scale);
    const pivot = new Whole(sized, 0.65 * across.length() * scale);
    pivot.updateMatrixWorld(true);
    const tops = await inTurns(topsOf(pivot));
    group.add(pivot);
    pieces.push({ ...kind, group: body, pivot, pose, tops, n, side: n % 2 ? 1 : -1, wide: (Math.max(across.x, across.z) * scale) / 2, tall: (across.y * scale) / 2, spin: (random() - 0.5) * 0.3, phase: random() * TAU });
    await breathe();
  }
  type Piece = (typeof pieces)[number];

  const shoved = new THREE.Vector3();
  const home = new THREE.Vector3();
  const towards = new THREE.Vector3();
  /** How much somebody was steering for a thing, and not for the headliner behind it, 0 to 1. */
  function wanted(at: THREE.Vector3, wide: number, { going, sight: { eye, ahead } }: Moment) {
    const speed = going.length();
    const far = towards.subVectors(at, eye).length();
    const straight = going.dot(towards) / Math.max(0.01, speed * far);
    const past = straight - going.dot(ahead) / Math.max(0.01, speed * ahead.length());
    return ramp(speed, 5, 13) * ramp(straight, 0.72, 0.92) * ramp(past, 0, 0.05) * (1 - ramp(far - wide, 45, 80));
  }
  /** Where a thing would hang if there were nobody it could be in the way of, given how low the land is under them. */
  function hung({ n, side, wide, tall, phase }: Piece, time: number, low: number, at: THREE.Vector3) {
    const late = time - F.start;
    at.set(side * (13 + wide + 5 * Math.sin(n * 2.1)), 9 * Math.sin(n * 1.7 + 0.6) + 2.4 * Math.sin(time * 0.9 + phase), -34 - n * 25 + SLIPS * late);
    // They gather a little way behind, where somebody who turns round finds them all.
    if (at.z > 25) at.z = 25 + 30 * (1 - Math.exp((25 - at.z) / 30));
    // From the top of the climb on they stand round everybody like the numbers of a clock, each on the side it was.
    const k = ramp(time, F.climb + 0.07 * n, F.climb + 1.9 + 0.07 * n);
    if (k > 0) {
      const a = Math.PI * (side < 0 ? 1 : 0) + side * (((n >> 1) / (KINDS.length / 2 - 1) - 0.5) * 2 + 0.16 * Math.sin(0.4 * (time - F.climb) + phase));
      const away = 82 + 0.45 * wide;
      shoved.set(Math.cos(a) * away, 10 + Math.sin(a) * away * 0.72, -58 - 34 * Math.sin(n * 2.4) + 3 * Math.sin(time * 0.8 + phase));
      at.lerp(shoved, k);
      at.y += 26 * envelope(time, F.outcome - 0.05, F.outcome + 0.5, F.outcome + 0.7, F.outcome + 2.4);
    }
    at.y = Math.max(at.y, low + tall + 2);
    return at;
  }
  /** Where it is, and how fast it is making way. */
  function placed(piece: Piece, time: number, low: number, { deeds }: Owner, { past, held }: Moments, out: Loose): Loose {
    const { name, side, wide, spin, phase } = piece;
    const { at, turn, slides } = out;
    const late = time - F.start;
    hung(piece, time, low, at);
    slides.set(0, 0, 0);
    // The headliner leaps right across the sky, and tons of stone take their time. They set off before it does.
    const last = deeds.log.findLast(({ kind }) => kind === 'perch' || kind === 'kick' || kind === 'off');
    for (const moment of past) {
      const line = last?.kind === 'perch' && last.what === name && moment.time > last.time ? held : moment;
      hung(piece, line.time + EARLY, low, home);
      slideAside(shoved.copy(home), wide, side, line.sight, 1 - wanted(home, wide, line));
      shoved.sub(home);
      at.addScaledVector(shoved, moment.weight);
      slides.addScaledVector(shoved, moment.change);
    }
    let yaw = side * -0.5 + spin * late;
    let tipX = 0.05 * Math.sin(time * 0.7 + phase);
    let tipZ = 0.05 * Math.sin(time * 0.6 + phase * 2);
    for (const deed of deeds.log) {
      if (deed.what !== name || (deed.kind !== 'perch' && deed.kind !== 'kick')) continue;
      const age = time - deed.time;
      if (age < 0) continue;
      const hard = deed.strength;
      if (deed.kind === 'perch') {
        // It gives under them little by little. What comes up fast from below would throw them and brake them at once.
        at.y -= hard * 0.12 * ramp(age, 0, 0.25) * Math.sin(5 * age) * Math.exp(-2.2 * age);
        continue;
      }
      // Away from their boots, and it takes its time coming back.
      at.addScaledVector(deed.toward, -hard * age * Math.exp(-0.9 * age));
      yaw += side * 0.9 * (1 - Math.exp(-0.8 * age));
      const rocks = 0.22 * Math.sin(3.2 * age) * Math.exp(-1.1 * age);
      tipX += rocks * deed.toward.z;
      tipZ -= rocks * deed.toward.x;
    }
    turn.setFromEuler(euler.set(tipX, yaw, tipZ, 'YXZ'));
    return out;
  }
  const euler = new THREE.Euler();
  const [now, then] = [0, 1].map((): Loose => ({ at: new THREE.Vector3(), turn: new THREE.Quaternion(), slides: new THREE.Vector3() }));
  const local = new THREE.Vector3();
  const back = new THREE.Quaternion();
  const perch: Perch = { name: '', springs: 0, footing: 'floor', moves: new THREE.Vector3(), top: 0 };

  return {
    group,
    assets: monuments.assets,
    update(cue: Cue, low: number, owner: Owner, moments: Moments) {
      for (const piece of pieces) {
        placed(piece, cue.time, low, owner, moments, now);
        piece.pivot.position.copy(now.at);
        piece.pivot.quaternion.copy(now.turn);
        piece.pose(1, cue);
      }
    },
    /** What is right under a point, how high it is there and how it moves, or null. */
    under(time: number, low: number, owner: Owner, moments: Moments, x: number, y: number, z: number): Perch | null {
      let found: Perch | null = null;
      for (const piece of pieces) {
        placed(piece, time, low, owner, moments, now);
        if (Math.hypot(x - now.at.x, z - now.at.z) > piece.tops.far + 1) continue;
        back.copy(now.turn).invert();
        local.set(x, y, z).sub(now.at).applyQuaternion(back);
        const high = topAt(piece.tops, local.x, local.z, local.y + EASY);
        if (high === -Infinity) continue;
        local.y = high;
        const top = local.applyQuaternion(now.turn).y + now.at.y;
        if (top > y + EASY || (found && top <= found.top)) continue;
        // How fast the spot under their boots is going, with the turning of it.
        placed(piece, time + 0.02, low, owner, moments, then);
        perch.moves
          .set(x, top, z)
          .sub(now.at)
          .applyQuaternion(back)
          .applyQuaternion(then.turn)
          .add(then.at)
          .sub(local.set(x, top, z))
          .divideScalar(0.02)
          .add(now.slides);
        found = Object.assign(perch, { name: piece.name, springs: piece.springs ?? 0, footing: piece.footing ?? 'floor', top });
      }
      return found;
    },
    dispose() {
      monuments.dispose();
      abundance.dispose();
      discard();
    },
  };
}
export type Treasures = Awaited<ReturnType<typeof buildTreasures>>;
