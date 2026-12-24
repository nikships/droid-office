import * as THREE from 'three';
import type { Owner } from '../../concert/owner';
import { PALETTE } from '../act';
import type { Assets } from '../monuments/assets';
import { ease, exp, max, PI, sin } from '../monuments/motion';
import { buildGate, buildRunners } from '../monuments/race';
import { cheer, jog, type Pose } from '../monuments/troupe';
import type { Cue } from '../score';
import { clamp01, mix, seeded } from '../stage/kit';
import { PANICKED, panic } from './panic';
import { local } from './plan';
import { GATE, type Street } from './shape';
import { ON } from './times';

const RUNNERS = 14;
/** The last two carry the tape. */
const FIELD = RUNNERS - 2;
const SCALE = 0.5;
const HALF = 3.4;
const CUTS = 72;
const CHEST = 1.05;

/** 'I'll end the human race': a finish line, and a field of droids who would like the owner to win. */
export function buildStart(assets: Assets) {
  const { quarry } = assets;
  const group = new THREE.Group();
  const gate = buildGate(assets);
  gate.group.scale.setScalar(SCALE);
  const runners = buildRunners(assets, RUNNERS);
  const tape = new THREE.Mesh(new THREE.PlaneGeometry(1, 0.16, CUTS, 1), quarry.paint({ color: PALETTE.red, roughness: 0.4, side: THREE.DoubleSide, baked: false }));
  tape.frustumCulled = false;
  tape.castShadow = true;
  group.add(gate.group, ...runners.meshes, tape);

  const random = seeded(12);
  const field = Array.from({ length: FIELD }, (_, i) => {
    const side = i % 2 ? 1 : -1;
    const rank = Math.floor(i / 2);
    return {
      from: { x: side * (7 + random() * 5), z: 21 + rank * 2.2 + random() },
      lane: side * (1.5 + ((rank * 0.9) % 2)),
      // Through the gate, then round to cheer whoever comes after them.
      to: { x: side * (2.7 + (rank % 3) * 1.5 + random() * 0.4), z: -5.5 - Math.floor(rank / 3) * 2 - random() },
      late: rank * 0.17 + random() * 0.1,
      step: random() * 0.2,
      size: 1.2 + random() * 0.12,
    };
  });
  const feet = new THREE.Vector3();
  const mid = new THREE.Vector3();
  const points = tape.geometry.getAttribute('position') as THREE.BufferAttribute;

  return {
    group,
    show(cue: Cue, owner: Owner, street: Street) {
      const { time } = cue;
      const site = street.find('race')!;
      const since = time - street.tape;
      gate.show(cue, ease(time, ON.race - 0.1, 0.7), ease(time, ON.end, 0.5), since);

      const { run: flee, bearing } = panic(street, site, owner, time);
      for (const [i, runner] of field.entries()) {
        const run = clamp01((time - ON.start + 0.6 - runner.late) / 3.1);
        const wide = ease(run, 0, 0.45);
        const home = ease(run, 0.8, 0.2);
        const x = mix(mix(runner.from.x, runner.lane, wide), runner.to.x, home);
        const z = mix(runner.from.z, runner.to.z, run);
        const done = ease(run, 0.93, 0.07);
        feet.set(x, 0, z);
        const scared = flee(feet, runner.late * 0.5);
        const pose: Pose = scared > 0 ? { ...jog(cue.beat * 2 + runner.step, 1), ...PANICKED } : done > 0.5 ? cheer(cue.beat + runner.step, 1) : jog(cue.beat * 2 + runner.step, 1);
        runners.set(i, { x: feet.x, y: 0, z: feet.z, turn: mix(PI * (1 - done), bearing, scared), size: runner.size }, pose);
      }

      // Whoever has not come to the tape by the word has it brought to them.
      local(site, feet.copy(street.tapeAt ?? owner.at));
      const brought = ease(time, ON.end + 0.05, ON.race - ON.end - 0.05);
      const held = Math.min(feet.z - 0.25, 24);
      mid.set(mix(0, feet.x, brought), CHEST, since >= 0 ? held : mix(GATE.tapeZ, max(GATE.tapeZ, held), brought));
      if (since >= 0) gate.burst(mid.x / SCALE, CHEST / SCALE, (mid.z - 1.2) / SCALE);
      const off = max(0, since);
      const spent = ease(since, 0.35, 0.5);
      for (const side of [-1, 1]) {
        const z = mid.z + off * 5.5 * exp(-off * 1.6);
        feet.set(mid.x + side * (HALF + 0.3), 0, z);
        const scared = flee(feet, 0.1);
        const carrying: Pose = { ...jog(cue.beat * 2, brought > 0 && brought < 1 ? 1 : 0.15), [side < 0 ? 'armL' : 'armR']: [-0.9, 0, side * 0.5] };
        runners.set(
          FIELD + (side + 1) / 2,
          { x: feet.x, y: 0, z: feet.z, turn: mix(mix(0, -side * 0.7, spent), bearing, scared), size: 1.25 },
          scared > 0 ? { ...jog(cue.beat * 2, 1), ...PANICKED } : since > 0.4 ? cheer(cue.beat, 1) : carrying,
        );
        for (let n = 0; n <= CUTS / 2; n++) {
          // Taut from hand to hand, then each half whips free of the middle.
          const k = n / (CUTS / 2);
          const free = 1 - exp(-off * 5);
          const wave = free * (1 - k) * sin(k * 9 - off * 13) * 0.3;
          const x = mid.x + side * HALF * (k + (1 - k) * free * 0.5);
          const y = max(0.03, CHEST - free * (1 - k) ** 1.3 * (0.15 + 0.9 * (1 - exp(-off * 1.3))) + wave * 0.5);
          const column = CUTS / 2 + side * n;
          for (const row of [0, 1]) points.setXYZ(row * (CUTS + 1) + column, x, y + (row ? -0.08 : 0.08), z + wave);
        }
      }
      points.needsUpdate = true;
      tape.geometry.computeVertexNormals();
      runners.commit();
    },
    dispose: () => runners.dispose(),
  };
}
