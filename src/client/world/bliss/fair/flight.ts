import * as THREE from 'three';
import type { Handle, Host, Spot } from '../../concert/act';
import { since, type Owner } from '../../concert/owner';
import { holding, Line, ride, riding, type Rail } from '../../concert/rides';
import { clamp01 } from '../../whitepill/stage/kit';
import { PALETTE } from '../act';
import { ramp, type Cue } from '../score';
import { buildKites, flown, flyers, type Kite } from '../toys/kites';
import type { Rise } from './rise';
import { land, on, PERCH, STAGE, START, T } from './way';

/** Hands on a bar hang this high over the ground while it waits: a jump away. */
const WAITS = 2.3;
/** Seconds after a kite is let go until it is back. */
const BACK = 4.5;
const BOB = 0.05;
/** From the feet to the hands of a friend who hangs from something. */
const HANDS = 1.72;
/** Metres of its line on which a kite can be caught. */
const CAUGHT = 4;
const probe = new THREE.Vector3();

type Turn = readonly [x: number, y: number, z: number];
/** From where a bar waits, up over everything, to somewhere worth letting go. */
const FLIGHTS: readonly (readonly Turn[])[] = [
  // Over the pond and the crest, past the giant's chest, and down to the top of the slide.
  [
    [-6, 0, 69],
    [-6, 5, 62],
    [-3, 12, 52],
    [7, 18, 42],
    [19, 22, 30],
    [24, 25, 14],
    [13, 28, 0],
    [-4, 29, -9],
    [-22, 28, 0],
    [-29, 25, 15],
    [-23, 21.5, 23],
    [-18.5, 19.2, 13],
    [PERCH.x, PERCH.y + 2.1, PERCH.z],
  ],
  // Out over the ball and everybody under it, along the crest, and let go high over the water.
  [
    [12, 0, 68],
    [14, 5, 61],
    [22, 13, 53],
    [33, 20, 42],
    [34, 23, 24],
    [21, 25, 7],
    [3, 26, -4],
    [-13, 25, 4],
    [-13, 22, 20],
    [0, 18, 33],
    [14, 13, 45],
  ],
  // Close along the hill, and back to the net.
  [
    [-7, 0, 52],
    [-7, 6, 43],
    [-10, 14, 30],
    [-9, 20, 15],
    [4, 23, 5],
    [18, 23, 11],
    [23, 19, 26],
    [14, 15, 41],
    [1, 12, 51],
    [-10, 8, 50],
    [-14, 5.4, 43.5],
  ],
];

/** Radians to either side of the headliner, seen from where the owner starts, in which the small ones would hang in front of it. */
const CLEAR = 0.21;
const ahead = Math.atan2(STAGE.x - START.x, START.z - STAGE.z);
const hides = ({ x, z }: THREE.Vector3) => Math.abs(Math.atan2(x - START.x, START.z - z) - ahead) < CLEAR;

/** A line in the air over ground that comes up, so that whoever hangs from it goes up as well, and round the face of a headliner who leans into its way. */
class Lofted extends Line {
  private readonly next = new THREE.Vector3();
  constructor(
    points: readonly THREE.Vector3[],
    private readonly rise: Rise,
    private readonly face: THREE.Sphere,
  ) {
    super(points);
  }
  override at(along: number, out: THREE.Vector3) {
    super.at(along, out);
    out.y += this.rise.at(out.x, out.z);
    const { center, radius } = this.face;
    // Not where they wait to be caught.
    const clear = radius * ramp(along, CAUGHT, CAUGHT + 14);
    const away = out.distanceTo(center);
    return away < clear * 3
      ? out
          .sub(center)
          .multiplyScalar(Math.hypot(1, (clear / Math.max(0.1, away)) ** 2) ** 0.5)
          .add(center)
      : out;
  }
  override way(along: number, out: THREE.Vector3) {
    if (!this.face.radius) return super.way(along, out);
    return this.at(Math.min(along, this.length - 0.6) + 0.6, out)
      .sub(this.at(Math.min(along, this.length - 0.6), this.next))
      .normalize();
  }
  /** They are only ever caught where they wait, and how high that is changes with the ground. */
  override nearest({ x, z }: THREE.Vector3): number {
    let [best, least] = [0, Infinity];
    for (let along = 0; along <= CAUGHT; along += 0.2) {
      const away = Math.hypot(super.at(along, probe).x - x, probe.z - z);
      if (away < least) [best, least] = [along, away];
    }
    return best;
  }
}

/** Every window the show has shut, thrown open again on a string. Three of them are big enough to be carried off by. */
export function buildFlight(rise: Rise, face: THREE.Sphere) {
  const rails = FLIGHTS.map((turns, i): Rail => {
    const [[x, , z], ...rest] = turns;
    return { kind: `kite-${i}`, how: 'zip', way: 1, speed: 13, reach: 1, line: new Lofted([on(x, z, WAITS), ...rest.map((at) => new THREE.Vector3(...at))], rise, face) };
  });
  const big = rails.map(({ line }, i): Kite => ({ hand: line.at(0, new THREE.Vector3()), line: 8.5, lift: 0.95, bearing: -Math.PI / 2, scale: 3.1, color: [PALETTE.luna, PALETTE.start, '#d8456b'][i] }));
  const small = flyers(120, new THREE.Vector3(3, 0, 20), 46, land)
    .map((kite) => ({ ...kite, bearing: -1.2 + kite.bearing * 0.7, scale: kite.scale * 1.35 }))
    .filter((kite, i) => Math.hypot(kite.hand.x - 3, kite.hand.z - 48) > 22 && kite.hand.z > -20 && !hides(kite.hand) && !hides(flown(kite, i, 0, 0, 1, probe).add(kite.hand)))
    .slice(0, 30);
  const flock = [...big, ...small];
  const kites = buildKites(flock, false);
  const candy = new THREE.MeshPhysicalMaterial({ color: PALETTE.tangerine, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.1 });
  const bars = new THREE.InstancedMesh(new THREE.CapsuleGeometry(0.026, 0.72, 6, 14).rotateZ(Math.PI / 2), candy, rails.length);
  const ropes = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.011, 0.011, 1, 7).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ color: '#f6f1e2', roughness: 0.8 }), rails.length * 2);
  const group = new THREE.Group();
  for (const mesh of [bars, ropes]) {
    mesh.frustumCulled = false;
    mesh.castShadow = true;
  }
  group.add(kites.group, bars, ropes);

  const open = (time: number, i: number) => {
    const wait = i < rails.length ? i * 0.1 : 0.12 + (i - rails.length) * 0.045;
    return Math.min(clamp01((time - T.kites - wait) / 1.5), 1 - clamp01((time - T.shuts - wait * 0.35) / 0.45));
  };
  const flies = (time: number, i: number) => time > T.kites + 0.7 + i * 0.1 && time < T.shuts;
  const [way, bar, end, tip, middle] = Array.from({ length: 5 }, () => new THREE.Vector3());
  /** Where the hands of a kite are, and which way it goes, whether or not anybody has hold of it. */
  const handAt = (i: number, cue: Cue, owner: Owner, out: THREE.Vector3) => {
    const rail = rails[i];
    const now = riding(rail, owner, cue.time);
    const held = now && holding(rail, owner, cue);
    if (now && held && held !== 'fly') {
      rail.line.way(now.along, way);
      return out.copy(held.at);
    }
    rail.line.at(0, out);
    out.y += BOB * Math.sin(cue.time * 1.7 + i * 2);
    rail.line.way(0, way);
    const off = owner.deeds.last(`kite-${i}-off`);
    const on_ = owner.deeds.last(`kite-${i}`);
    const age = since(off, cue);
    if (off && on_ && age < BACK) {
      // Without them it goes on by itself, up and away, and drops back in from the wind.
      const gone = off.at.clone().addScaledVector(off.toward, 13 * age);
      gone.y += 1.72 * owner.size + 3.5 * age;
      out.lerpVectors(gone, out, ramp(age, BACK * 0.45, BACK));
    }
    return out;
  };
  const spots: (Spot | null)[] = [];
  /** Where the first of the small ones is tied down. */
  const own = flock[rails.length].hand.clone();
  const matrix = new THREE.Matrix4();
  const turn = new THREE.Quaternion();
  const size = new THREE.Vector3(1, 1, 1);
  const course = (i: number) => {
    const kite = flock[i];
    kite.bearing = Math.atan2(way.z, way.x);
  };

  return {
    group,
    /** Where somebody's feet have to be thrown to get hold of one, or null while it is not there. */
    hands: (i: number, cue: Cue) => (flies(cue.time, i) ? rails[i].line.at(0, new THREE.Vector3()).setY(rails[i].line.at(0, bar).y - 1.72) : null),
    riding: (owner: Owner, time: number) => rails.findIndex((rail) => riding(rail, owner, time)),
    play(cue: Cue, owner: Owner, host: Host): boolean {
      for (const [i, rail] of rails.entries()) {
        const now = riding(rail, owner, cue.time);
        const near = owner.at.distanceTo(rail.line.at(0, bar)) < 2.9;
        if (!now && (!flies(cue.time, i) || !near || since(owner.deeds.last(`kite-${i}-off`), cue) < BACK)) continue;
        if (now && cue.time > T.shuts + 0.25) {
          // Shut, with somebody on it.
          owner.deeds.note(`kite-${i}-off`, cue.time, owner.at, rail.line.way(now.along, way));
          owner.body.launch(way.x * 6, 3, way.z * 6);
          host.sound('pop', 0.8);
          return false;
        }
        const did = ride(rail, cue, owner);
        if (did === 'on') host.sound('whoosh', 0.9);
        if (did === 'off') host.sound('launch', 0.6);
        if (did === 'on' || did === 'riding') return true;
      }
      return false;
    },
    grip(cue: Cue, owner: Owner): Handle | null {
      for (const rail of rails) {
        const held = holding(rail, owner, cue);
        if (held && held !== 'fly') return held;
      }
      return null;
    },
    prompt(cue: Cue, owner: Owner): string | null {
      for (const [i, rail] of rails.entries()) {
        if (riding(rail, owner, cue.time)) return 'Space to let go';
        if (flies(cue.time, i) && owner.grounded && since(owner.deeds.last(`kite-${i}-off`), cue) > BACK && owner.at.distanceTo(rail.line.at(0, bar)) < 3.1) return 'Space to grab the kite';
      }
      return null;
    },
    /** They hang from the window in front of the owner's eyes. */
    squad(cue: Cue, owner: Owner): (Spot | null)[] | null {
      const i = rails.findIndex((rail) => riding(rail, owner, cue.time));
      if (i < 0) return null;
      handAt(i, cue, owner, bar);
      course(i);
      const from = flock[i].hand.copy(bar);
      flown(flock[i], i, cue.time, 0.9, open(cue.time, i), middle);
      middle.add(from);
      const settled = ramp(cue.time, owner.deeds.last(rails[i].kind)!.time + 0.2, owner.deeds.last(rails[i].kind)!.time + 1);
      spots.length = 0;
      owner.friends.forEach((_, n, all) => {
        const across = (n - (all.length - 1) / 2) * 1.15;
        spots.push({ at: new THREE.Vector3(middle.x - way.z * across, middle.y - 1.86 - 1.72, middle.z + way.x * across), yaw: Math.atan2(-way.x, -way.z), pose: 'hang', settled });
      });
      return spots;
    },
    /** `flier` is a friend with a small kite of their own. */
    update(cue: Cue, owner: Owner, flier: Spot | null) {
      const lent = flock[rails.length];
      lent.hand.copy(own);
      if (flier) lent.hand.lerp(tip.copy(flier.at).setY(flier.at.y + HANDS - rise.at(flier.at.x, flier.at.z)), flier.settled ?? 1);
      rails.forEach((_, i) => {
        handAt(i, cue, owner, bar);
        course(i);
        // What is drawn goes up with the ground by itself.
        bar.y -= rise.at(bar.x, bar.z);
        flock[i].hand.copy(bar);
        const shown = open(cue.time, i) > 0.02;
        flown(flock[i], i, cue.time, 0.9, open(cue.time, i), middle).add(bar);
        const yaw = Math.atan2(-way.x, -way.z);
        turn.setFromAxisAngle(UP, yaw);
        bars.setMatrixAt(i, matrix.compose(bar, turn, size.setScalar(shown ? 1 : 0)));
        for (const side of [-1, 1]) {
          end
            .set(side * 0.33, 0, 0)
            .applyQuaternion(turn)
            .add(bar);
          tip.copy(middle).sub(end);
          const long = tip.length();
          matrix.compose(end, along.setFromUnitVectors(UP, tip.divideScalar(Math.max(1e-6, long))), size.set(1, shown ? long : 0, 1));
          ropes.setMatrixAt(i * 2 + (side + 1) / 2, matrix);
        }
      });
      bars.instanceMatrix.needsUpdate = ropes.instanceMatrix.needsUpdate = true;
      kites.update(cue, { wind: 0.9, shadows: true, out: (i) => open(cue.time, i) });
    },
    dispose() {
      kites.dispose();
      for (const mesh of [bars, ropes]) {
        mesh.dispose();
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
      }
    },
  };
}
const UP = new THREE.Vector3(0, 1, 0);
const along = new THREE.Quaternion();
