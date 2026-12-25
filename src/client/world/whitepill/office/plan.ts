import * as THREE from 'three';
import { FLOOR } from '../../../../shared/layout';
import type { Solid } from '../../concert/venue';
import { touched } from '../colony/voyage';
import { ramp, timeOfBar } from '../score';
import { mix } from '../stage/kit';
import { seeded } from '../colony/survey';

/** The office floor from above, one letter to a tile: which piece it stays with when the floor breaks. North is up. */
const FLOOR_PLAN = [
  'aaaabbbbbbbbbcccdddeeeeJJJJJJJJJJfff',
  'aaaabaabbbccccdcdddeeeeeJJJJJJJJffff',
  'aaaaaabbccccccddddddeeeeJJJJJJJJJJff',
  'aaaabbbbbbcc55dddCdeeeeJJzJJJ3JJJfff',
  'naaa4444bbc55555dCddzzzJzzz3333fffff',
  'nanBB4BBBBB5C555dCCCCzzJz3333333fgff',
  'nanBBBBBBB!!C5CCCC00zzzzz11333833gfg',
  'nannBBBBBB!!CCCCCCC000z111188888gggg',
  'nnnnBBBBBBB!CCCCCCCCC0001vvFFFFFFFFg',
  'nAnnBBBBBB!!!!CCCCC000uu1vvFFFFFFFFg',
  'AAABBBBBBBB!!CCCCCC00uuuuvvFFFFFFFFg',
  'AAAAABBBqBBBCCCCCCCt00uuvvFFFFFFFFFg',
  'AAAApppBqqqqrCrCsCttx0uuvvwFFFFFFFFg',
  'AAAApDpqqqqqrrrsssttxxuxwwwFFFFFFFFg',
  'AAAAADpqqqqEEEEEEsEtxxxxxwFFFFFFFFFg',
  'AAADDDDDDDD?EEEEEEExxxwwwwFFFFFFFFFg',
  'ooAAADDDDD??EEEEEEEEExxxwwwFFFFFFFFg',
  'ooAoDDDDDD???EEEEEEExxxxy99FFFFFFFFF',
  'oooooDDDDD???EEEEEEExxxyy922F2GGGGGG',
  'oooDDDDDDDD??EEEEEEExyyyy92222GGGGGG',
  'oooo6DDDDDD7EEjEEkExxxyyy222HGGGGGGG',
  'hhho666666ijEEjjjkElllyyyymHHHHHHHHH',
  'hhhhiiiiiiijjjjjkkkkklyymymHHHHHHHHH',
  'hhhhhhiiiijjjjjkkkkllllymmmHHHHHHHHH',
  'hhhhhhiiiijjjjkkkkkkklllmmmHHHHHHHHH',
  'hhhhhhiiiiijjjjjjkkklllllmmHHHHHHHHH',
] as const;

export type Block = { x: number; z: number; half: readonly [x: number, z: number] };
export type Piece = { name: string; tiles: readonly (readonly [x: number, z: number])[]; blocks: readonly Block[]; x: number; z: number /** Metres from the middle to the furthest corner. */; reach: number };

/** The fewest boxes that make up a piece, for the feet. */
function blocksOf(tiles: readonly (readonly [number, number])[]): Block[] {
  const left = new Set(tiles.map(([x, z]) => `${x},${z}`));
  const has = (x: number, z: number) => left.has(`${x},${z}`);
  const blocks: Block[] = [];
  while (left.size) {
    let best = { area: 0, x: 0, z: 0, w: 0, d: 0 };
    for (const [x, z] of tiles) {
      if (!has(x, z)) continue;
      let depth = Infinity;
      for (let w = 1; has(x + w - 1, z); w++) {
        let d = 0;
        while (d < depth && has(x + w - 1, z + d)) d++;
        depth = d;
        if (w * depth > best.area) best = { area: w * depth, x, z, w, d: depth };
      }
    }
    for (let i = 0; i < best.w; i++) for (let k = 0; k < best.d; k++) left.delete(`${best.x + i},${best.z + k}`);
    blocks.push({ x: best.x + best.w / 2, z: best.z + best.d / 2, half: [best.w / 2, best.d / 2] });
  }
  return blocks;
}

export const PIECES: readonly Piece[] = (() => {
  const found = new Map<string, [number, number][]>();
  for (const [row, line] of FLOOR_PLAN.entries())
    for (const [column, name] of [...line].entries()) {
      const tiles = found.get(name) ?? [];
      found.set(name, tiles);
      tiles.push([FLOOR.minX + column, FLOOR.minZ + row]);
    }
  return [...found].map(([name, tiles]) => {
    const x = tiles.reduce((sum, [tx]) => sum + tx + 0.5, 0) / tiles.length;
    const z = tiles.reduce((sum, [, tz]) => sum + tz + 0.5, 0) / tiles.length;
    return { name, tiles, blocks: blocksOf(tiles), x, z, reach: Math.max(...tiles.map(([tx, tz]) => Math.hypot(tx + 0.5 - x, tz + 0.5 - z))) + 0.71 };
  });
})();
const byTile = new Map(PIECES.flatMap((piece, i) => piece.tiles.map(([x, z]) => [`${x},${z}`, i] as const)));
/** Which piece a spot on the floor belongs to. Spots off the floor belong to the nearest. */
export function pieceAt(x: number, z: number): number {
  const { clamp } = THREE.MathUtils;
  return byTile.get(`${Math.floor(clamp(x, FLOOR.minX, FLOOR.maxX - 0.01))},${Math.floor(clamp(z, FLOOR.minZ, FLOOR.maxZ - 0.01))}`)!;
}

/** The first light in the joints, the pieces letting go, closing up for the lake, and coming together again. */
export const BREAK = { cracks: timeOfBar(9.5), parts: timeOfBar(10), closes: timeOfBar(13), low: timeOfBar(13.85), joins: timeOfBar(15), whole: timeOfBar(15.6) } as const;
/** Between these the floor is in pieces, and `moved` says where they are. */
export const broken = (time: number) => time > BREAK.parts && time < BREAK.whole;

/** One piece of floor under way: this office's own, which fits back where it came from, or somebody else's. */
export type Island = {
  piece: Piece;
  /** Metres from home when the floor is all the way open. */
  out: readonly [x: number, z: number];
  level: number;
  yaw: number;
  tip: number;
  phase: number;
  /** Seconds after the first. */
  late: number;
  /** Not one of ours: turned by this, it comes up from below and goes its own way when the raft dives. */
  stray?: number;
};

const random = seeded(4711);
const spread = (most: number) => (random() * 2 - 1) * most;
/** Pieces of the same floor from other offices, for the empty air either side: which one, where its middle goes, and how high. */
const STRAYS = [
  ['a', -31, -27, 2.4],
  ['h', -10, -31, -2.2],
  ['k', 9, -27, 1.2],
  ['f', 27, -21, -1],
  ['j', 34, -6, 1.6],
  ['i', 33, 9, -1.8],
  ['b', 27, 25, 1.4],
  ['m', 10, 29, -1],
  ['o', -8, 31, 2.2],
  ['h', -29, 26, -1.5],
  ['d', -37, 9, 1.2],
  ['k', -38, -10, -1.6],
] as const;
export const ISLANDS: readonly Island[] = [
  ...PIECES.map((piece): Island => {
    const small = piece.tiles.length < 20;
    return {
      piece,
      out: [piece.x * 0.4 + spread(small ? 0.7 : 0.3), piece.z * 0.48 + spread(small ? 0.7 : 0.3)],
      level: spread(small ? 1.7 : 1),
      yaw: spread(small ? 0.5 : 0.13),
      tip: small ? 0.075 : 0.026,
      phase: random() * 6.28,
      late: 0,
    };
  }),
  ...STRAYS.map(([name, x, z, level]): Island => {
    const piece = PIECES.find((p) => p.name === name)!;
    return { piece, out: [x - piece.x, z - piece.z], level, yaw: 0.25, tip: 0.05, phase: random() * 6.28, late: random() * 1.1, stray: random() * 6.28 };
  }),
];

/** How far apart they are, 0 to 1, and how much of their height is left. */
function loose(time: number, late: number) {
  const u = Math.max(0, time - BREAK.parts - late) * 2.6;
  const open = 1 - (1 + u) * Math.exp(-u);
  const low = ramp(time, BREAK.closes, BREAK.low);
  const shut = 1 - ramp(time, BREAK.joins + late * 0.5, BREAK.whole - 0.12 + late * 0.1);
  return { apart: open * mix(1, 0.3, low) * shut, tall: open * mix(1, 0.1, low) * shut };
}

/** How the course is swinging the pieces about, in metres a second a second. They hang back on a bend, the light ones more. */
export type Swing = { side: number; ahead: number };
const STILL: Swing = { side: 0, ahead: 0 };
const [there, home, turned] = [new THREE.Matrix4(), new THREE.Matrix4(), new THREE.Matrix4()];
const euler = new THREE.Euler(0, 0, 0, 'YXZ');

/**
 * From where a piece lies in the whole floor to where it is now. `cracked` is the spot the floor broke from: the pieces
 * let go in order of how far they are from it.
 */
export function moved(island: Island, time: number, soft: boolean, out: THREE.Matrix4, cracked?: { x: number; z: number }, swing = STILL): THREE.Matrix4 {
  const { piece, phase, stray } = island;
  const late = stray === undefined && cracked ? Math.min(0.8, Math.hypot(piece.x - cracked.x, piece.z - cracked.z) * 0.03) : island.late;
  const { apart, tall } = loose(time, late);
  if (apart <= 0 && stray === undefined) return out.identity();
  const light = Math.min(1, 14 / piece.tiles.length);
  const calm = soft ? 0.4 : 1;
  let x = piece.x + island.out[0] * apart + swing.ahead * -0.05 * light * apart;
  let z = piece.z + island.out[1] * apart + swing.side * -0.09 * light * apart;
  let y = island.level * tall + (0.1 + 0.13 * light) * Math.sin(time * 0.95 + phase) * tall;
  let yaw = island.yaw * Math.sin(time * 0.33 + phase) * apart;
  if (stray !== undefined) {
    const rise = 1 - ramp(time, BREAK.parts - 0.4 + island.late, BREAK.parts + 2.4 + island.late);
    const leaves = Math.max(0, time - BREAK.closes - 0.3 - island.late * 0.5);
    x = piece.x + island.out[0] + 7 * leaves ** 2;
    z = piece.z + island.out[1] + Math.sign(island.out[1] + piece.z) * 3 * leaves ** 2;
    y = island.level - 60 * rise + 6 * leaves ** 2 + 0.3 * Math.sin(time * 0.8 + phase);
    yaw = stray + island.yaw * Math.sin(time * 0.3 + phase);
  }
  const tip = island.tip * calm * (stray === undefined ? tall : 1);
  let kick = 0;
  if (stray === undefined && time > BREAK.closes) {
    // What the water does to the bow runs aft through the floor, and the light pieces jump the highest.
    const { since, hard } = touched(time - (piece.x - FLOOR.minX) * 0.009);
    kick = hard * Math.exp(-5 * since) * Math.sin(Math.min(since * 10, 40)) * Math.min(1, apart * 3.6) * (soft ? 0.25 : 1);
    y += (0.24 + 0.5 * light) * kick;
  }
  euler.set(tip * Math.sin(time * 0.7 + phase * 1.7) + swing.side * 0.004 * apart * calm + 0.16 * light * kick * Math.sin(phase), yaw, tip * Math.cos(time * 0.6 + phase) + swing.ahead * 0.002 * apart * calm - (0.03 + 0.1 * light) * kick);
  return out.multiplyMatrices(there.makeTranslation(x, y, z), turned.makeRotationFromEuler(euler)).multiply(home.makeTranslation(-piece.x, 0, -piece.z));
}

const [back, spot, soon] = [new THREE.Matrix4(), new THREE.Vector3(), new THREE.Vector3()];
const STEP = 1 / 120;
/** Something that stands on the floor, or the floor itself, wherever its piece has taken it. `near` is whose feet the top is right for. */
export function carried(block: Block & { top: number; bottom: number }, matrix: THREE.Matrix4, next: THREE.Matrix4, near: THREE.Vector3, footing: Solid['footing'], out: Solid): Solid {
  const e = matrix.elements;
  const yaw = Math.atan2(e[8], e[10]);
  // The highest it can matter at: under the feet, or at the nearest part of it.
  spot.copy(near).applyMatrix4(back.copy(matrix).invert());
  const { clamp } = THREE.MathUtils;
  spot.set(clamp(spot.x, block.x - block.half[0], block.x + block.half[0]), block.top, clamp(spot.z, block.z - block.half[1], block.z + block.half[1]));
  soon.copy(spot).applyMatrix4(next);
  const top = spot.applyMatrix4(matrix).y;
  const moves = (out.moves ?? new THREE.Vector3()).subVectors(soon, spot).divideScalar(STEP);
  spot.set(block.x, 0, block.z).applyMatrix4(matrix);
  return Object.assign(out, { x: spot.x, z: spot.z, half: block.half, yaw, top, bottom: top - (block.top - block.bottom), moves, footing });
}
export const NEXT = STEP;
