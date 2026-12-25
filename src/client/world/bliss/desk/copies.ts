import * as THREE from 'three';
import { Droids, droidsReady, type Pose } from '../../concert/office/droids';
import type { Owner } from '../../concert/owner';
import { coarse } from '../ex/coarse';
import { buildCopies } from '../performer';
import type { Cue } from '../score';
import { haulFrom } from './drag';
import { taken } from './costar';
import { topAt } from './ground';
import { capAt, CAPS, DESK, KEY_SINK, KEY_TOP } from './place';
import { floor as stand, type Tale } from './tale';
import { T } from './times';
import { breathe } from '../../concert/turns';

/** What the owner looks like from outside: a droid in the colour of their own cuffs. */
const OWNER = '#16dcf0';
const EACH = 50;
/** Metres between one pair left hanging in the air and the next. */
const APART = 2.5;
const ALONG = 26;
const DOWN = 4;
/** How much of the fall into the bin they hang along: none of them is in there to be stood in. */
const ABOVE = 0.62;

const arms =
  (left: number, right: number, out: number): Pose =>
  (rig) => {
    rig.armL.rotation.set(left, 0, -out);
    rig.armR.rotation.set(right, 0, out);
    rig.forearmL.rotation.set(-0.5, 0, 0.2);
    rig.forearmR.rotation.set(-0.5, 0, -0.2);
  };

/** How far a dancer pushes a key down. */
export const SINK = 0.5 * KEY_SINK;
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** The window that has hung: everybody it drags leaves themselves behind, over and over. Then those copies dance. */
export async function buildHung() {
  await droidsReady();
  const singers = await buildCopies(EACH, ['jump', 'groove']);
  await breathe();
  const whole = singers.mesh.geometry;
  singers.mesh.geometry = coarse(whole, 0.016);
  await breathe();
  const reaching = new Droids(EACH, arms(-2.5, -0.5, 0.35), [OWNER]);
  await breathe();
  const owners = [reaching, new Droids(EACH, arms(-0.5, -2.5, 0.35), [OWNER])];
  const group = new THREE.Group();
  group.add(singers.mesh, ...owners.map(({ group: g }) => g));
  singers.mesh.castShadow = true;
  for (const { group: g } of owners)
    g.traverse((node) => {
      node.castShadow = true;
    });

  const trodden = new Float32Array(CAPS.length);
  const matrix = new THREE.Matrix4();
  const [at, along, middle] = [v(0, 0, 0), v(0, 0, 0), v(0, 0, 0)];
  const turn = new THREE.Quaternion();
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const size = v(1, 1, 1);
  const eyes = new THREE.Color(1.5, 1.7, 1.8);

  /** Pairs hang wherever the box has been, the way they were as it went through. */
  function hang(owner: Owner, { t, undoing }: Tale) {
    const haul = haulFrom(taken(owner));
    const many = Math.min(ALONG, Math.floor(haul.length / APART));
    let shown = 0;
    for (let i = 0; i < many + DOWN; i++) {
      const when = i < many ? haul.when((i + 0.4) / many) : T.drops + (T.binned - T.drops) * ABOVE * ((i - many + 0.6) / DOWN) ** 0.6;
      // Run backwards, the ones that have not been left yet fly back into whoever left them.
      const early = when - t + 0.03;
      if (early > 0 && !undoing) break;
      const home = early > 0 ? Math.min(1, early / 0.9) : 0;
      if (home >= 1) break;
      haul.at(when, at);
      haul.along(Math.min(when, T.drops), along);
      const yaw = Math.atan2(-along.x, -along.z);
      const kick = 16 + (when - T.drags) * 6.4;
      for (const side of [-1, 1]) {
        middle.copy(at).add(p.set(along.z * 0.62 * side, 0.05 * Math.sin(i * 1.7 + side), -along.x * 0.62 * side));
        if (home) middle.lerp(p.copy(owner.at).setY(owner.at.y + 0.5), home ** 1.5);
        size.setScalar(1 - home ** 3);
        turn.setFromEuler(euler.set(0.42 + 0.12 * Math.sin(i * 2.1), yaw + 0.25 * Math.sin(i * 1.3 + side), 0.14 * Math.sin(i * 1.9) * side));
        matrix.compose(middle, turn, size);
        if (side > 0) singers.set(i, { matrix, move: 'jump', beat: kick, turn: 0.55 * Math.sin(i * 2.4) });
        else owners[i % 2].place(i >> 1, matrix, { pitch: -0.2, yaw: 0.3 * Math.sin(i) }, 1, eyes);
      }
      shown++;
    }
    size.setScalar(1);
    singers.commit(shown, t, 0.9);
    // Two poses take turns, so each set has half of them.
    owners[0].count = Math.ceil(shown / 2);
    owners[1].count = Math.floor(shown / 2);
  }

  /** Where the hundred stand: in rings round the spot they were all put back to, wherever there is room for feet. */
  function floor(from: THREE.Vector3) {
    const key = `${from.x.toFixed(1)},${from.z.toFixed(1)}`;
    if (key === marks.key) return marks.list;
    marks.key = key;
    marks.list = [];
    for (let n = 0; marks.list.length < EACH * 2 && n < 900; n++) {
      const r = 2.5 + 1.12 * Math.sqrt(n);
      const a = n * 2.399963 + 0.7;
      const [x, z] = [from.x + Math.cos(a) * r, from.z + Math.sin(a) * r];
      if (Math.abs(x) > DESK.half[0] - 1 || Math.abs(z) > DESK.half[1] - 1) continue;
      const y = topAt(x, z);
      // Nobody dances half on a key and half off it, or halfway up the monitor.
      if ([-0.5, 0.5].some((d) => Math.abs(topAt(x + d, z) - y) > 0.4 || Math.abs(topAt(x, z + d) - y) > 0.4)) continue;
      marks.list.push({ at: v(x, y, z), away: r, key: y === KEY_TOP ? capAt(x, z) : -1 });
    }
    return marks.list;
  }

  /** A hundred of them in canon: each a little later than the one inside it. A jump of the owner's runs out through them. */
  function dance(cue: Cue, owner: Owner, story: Tale) {
    const list = floor(stand(owner, story, middle));
    const jumps = owner.deeds.log.filter(({ kind, time }) => (kind === 'jump' || kind === 'launch') && time >= T.home);
    let one = 0;
    const counts = [0, 0];
    trodden.fill(0);
    for (const [i, { at: mark, away, key }] of list.entries()) {
      const since = cue.time - T.home + 0.12 - away * 0.022;
      const pop = since <= 0 ? 0 : cue.soft ? Math.min(1, since * 5) : 1 - Math.exp(-10 * since) * Math.cos(16 * since);
      if (pop <= 0.001) continue;
      const beat = cue.beat - away * 0.07;
      const f = beat - Math.floor(beat);
      let high = (cue.soft ? 0.12 : 0.42) * Math.sin(Math.PI * f) ** 2;
      for (const jump of jumps) {
        const late = cue.time - jump.time - mark.distanceTo(jump.at) / 15;
        if (late > 0 && late < 0.72) high = Math.max(high, 6.4 * late - 9 * late * late);
      }
      at.copy(mark);
      // They give the owner room.
      p.copy(mark).sub(owner.at).setY(0);
      const near = p.length();
      if (near < 1.7) at.addScaledVector(p.divideScalar(Math.max(near, 0.01)), 1.7 - near);
      if (key >= 0) {
        trodden[key] = Math.max(trodden[key], (1 - Math.min(1, high / 0.3)) * Math.min(1, pop));
        at.y -= SINK * trodden[key];
      }
      at.y += high;
      const yaw = Math.atan2(owner.at.x - at.x, owner.at.z - at.z) + 0.5 * Math.sin(Math.floor(beat / 2) * Math.PI + Math.PI * Math.min(1, f * 3));
      const tilt = 0.12 * Math.sin(beat * Math.PI);
      matrix.compose(at, turn.setFromEuler(euler.set(0, yaw, i % 2 ? 0 : tilt)), size.setScalar(pop));
      if (i % 2) singers.set(one++, { matrix, move: 'groove', beat, turn: 0.55 * Math.sin(i * 2.4) });
      else {
        // The arms change over on each one's own beat.
        const pose = (Math.floor(beat) + 2) % 2 ? 1 : 0;
        owners[pose].place(counts[pose]++, matrix, { yaw: 0, pitch: 0.12 * Math.sin(beat * Math.PI * 2) }, 1, eyes);
      }
    }
    size.setScalar(1);
    singers.commit(one, cue.time, 0.95);
    for (const [pose, set] of owners.entries()) set.count = counts[pose];
  }

  return {
    group,
    /** How hard each key is danced on, 0 to 1. */
    trodden,
    show(cue: Cue, owner: Owner, story: Tale) {
      group.visible = story.undone || story.t > T.drags;
      if (!group.visible) return;
      if (story.undone) dance(cue, owner, story);
      else hang(owner, story);
    },
    dispose() {
      group.removeFromParent();
      singers.mesh.geometry.dispose();
      singers.mesh.geometry = whole;
      singers.dispose();
      for (const { group: g } of owners)
        g.traverse((node) => {
          if (node instanceof THREE.InstancedMesh) {
            node.geometry.dispose();
            (node.material as THREE.Material).dispose();
            node.dispose();
          }
        });
    },
  };
}
const p = v(0, 0, 0);
const marks: { key: string; list: { at: THREE.Vector3; away: number; key: number }[] } = { key: '', list: [] };
