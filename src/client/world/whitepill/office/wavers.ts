import * as THREE from 'three';
import type { Owner } from '../../concert/owner';
import { openQuarry } from '../monuments/materials';
import { cheer, costume, type Pose, Troupe } from '../monuments/troupe';
import { type Cue, ramp } from '../score';
import { mix } from '../stage/kit';

const COLORS = ['#ee6018', '#35c6e6', '#ffc861', '#d64a8a', '#3aa676', '#7b5fd6'];
const SEAT = 0.5;
const at = new THREE.Vector3();
const facing = new THREE.Euler();

const still: Pose = {
  lift: -0.436,
  armL: [-0.65, 0, 0],
  armR: [-0.65, 0, 0],
  forearmL: [-0.98, 0, 0.38],
  forearmR: [-0.98, 0, -0.38],
  thighL: [-1.5, 0, 0],
  thighR: [-1.5, 0, 0],
  shinL: [1.5, 0, 0],
  shinR: [1.5, 0, 0],
};
const blend = (a: Pose, b: Pose, k: number): Pose => {
  const out: Pose = { lift: mix(a.lift ?? 0, b.lift ?? 0, k) };
  for (const joint of ['body', 'neck', 'armL', 'armR', 'forearmL', 'forearmR', 'thighL', 'thighR', 'shinL', 'shinR'] as const) {
    const [p, q] = [a[joint] ?? [0, 0, 0], b[joint] ?? [0, 0, 0]];
    out[joint] = [mix(p[0], q[0], k), mix(p[1], q[1], k), mix(p[2], q[2], k)];
  }
  return out;
};
/** One arm up and going like a wiper. */
function hail(beat: number, side: number): Pose {
  const sweep = Math.sin(beat * Math.PI) * 0.42;
  const arm = [-2.7, 0, side * 0.35 + sweep] as const;
  const hip = [-0.2, 0, -side * 0.45] as const;
  return {
    lift: -0.02,
    body: [0, 0, side * -0.06 + sweep * 0.12],
    neck: [-0.12, 0, sweep * 0.3],
    armL: side < 0 ? arm : hip,
    armR: side < 0 ? hip : arm,
    forearmL: side < 0 ? [-0.25, 0, sweep * 0.6] : [-1.1, 0, 0.9],
    forearmR: side < 0 ? [-1.1, 0, -0.9] : [-0.25, 0, sweep * 0.6],
  };
}

/** Office workers on their feet and pleased to see somebody, in one draw call. Place each every frame, between `begin` and `end`. */
export class Wavers {
  readonly mesh: THREE.InstancedMesh;
  private n = 0;
  private cue!: Cue;
  private owner!: Owner;
  private stirred = 0;

  private constructor(
    private readonly troupe: Troupe,
    private readonly quarry: ReturnType<typeof openQuarry>,
    private readonly colors: readonly string[],
  ) {
    this.mesh = troupe.mesh;
    this.mesh.castShadow = this.mesh.receiveShadow = false;
  }
  static async make(renderer: THREE.WebGLRenderer, count: number, colors: readonly string[]) {
    const quarry = openQuarry(renderer);
    return new Wavers(new Troupe(count, await costume(), quarry), quarry, colors.length > 3 ? colors : COLORS);
  }

  begin(cue: Cue, owner: Owner) {
    this.n = 0;
    this.cue = cue;
    this.owner = owner;
    // A wave, a jump or a throw gets an answer from all of them.
    const last = owner.deeds.log.findLast((d) => d.kind === 'emote' || d.kind === 'throw' || d.kind === 'jump' || d.kind === 'press' || d.kind === 'overboard');
    this.stirred = last ? Math.exp(-Math.max(0, cue.time - last.time - 0.3) * 0.9) * ramp(cue.time, last.time + 0.12, last.time + 0.32) : 0;
  }

  /** `ground` carries whatever they stand on. `up` is when they got out of their chair, for those who had one. */
  add(ground: THREE.Matrix4, x: number, y: number, z: number, up?: number) {
    const { cue, owner, troupe, stirred } = this;
    const slot = this.n++;
    const own = (slot * 0.618) % 1;
    const sat = up === undefined ? 1 : ramp(cue.time, up, up + 0.42);
    const leap = up === undefined ? 0 : Math.max(0, Math.sin(Math.min(1, Math.max(0, (cue.time - up) / 0.5)) * Math.PI)) * 0.55;
    at.set(x, y, z).applyMatrix4(ground);
    const home = facing.setFromRotationMatrix(ground, 'YXZ').y;
    const { atan2, sin, PI } = Math;
    const wanted = atan2(owner.at.x - at.x, owner.at.z - at.z) - home;
    const beat = cue.beat + own * 0.3;
    const both = cheer(beat, 1);
    const waving = own > 0.6 ? both : hail(beat, own > 0.3 ? 1 : -1);
    const pose = blend(still, blend(waving, both, stirred), sat);
    const hop = Math.abs(sin((cue.beat + own * 0.25 * (1 - stirred)) * PI)) * (0.07 + 0.5 * stirred) * sat * (cue.soft ? 0.4 : 1);
    pose.eyes = (cue.time * 0.37 + own * 5) % 1 < 0.03 ? 0.06 : 1;
    troupe.set(slot, { x: at.x, y: at.y + (up === undefined ? 0 : SEAT * sat) + leap + hop, z: at.z, turn: home + atan2(sin(wanted), Math.cos(wanted)) * sat, color: this.colors[slot % this.colors.length] }, pose);
  }

  end() {
    for (let i = this.n; i < this.troupe.count; i++) this.troupe.hide(i);
    this.troupe.commit();
  }

  dispose() {
    this.troupe.dispose();
    this.quarry.dispose();
  }
}
