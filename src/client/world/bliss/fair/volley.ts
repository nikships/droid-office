import * as THREE from 'three';
import type { Handle, Host } from '../../concert/act';
import { since, type Deed, type Owner } from '../../concert/owner';
import type { Cue } from '../score';
import { buildBall } from '../toys/ball';
import type { Rise } from './rise';
import { land, ROOM } from './way';

/** Bigger than a house. */
export const RADIUS = 5.6;
/** Beats from one pair of hands to the next, and the least it takes after the owner has hit it. */
const HOP = 8;
const LEAST = 4;
/** How high over a crowd's hands it goes on a whole hop, and how high those are. */
const HIGH = 15;
const HANDS = 2.35;
/** Where the crowd sends it, one after another. */
const SPOTS = [
  [37, 66],
  [19, 67],
  [41, 56],
  [30, 71],
  [27, 60],
  [46, 44],
] as const;
/** Metres from the middle of the meadow at which there are hands to catch it. Inside, it bounces on the grass. */
const EDGE = 38;

/** The pinball, let out. Everybody keeps it up, and whoever is under it sends it on. */
export function buildVolley(rise: Rise) {
  const ball = buildBall(RADIUS);
  const { mesh } = ball;
  const middle = new THREE.Vector3();
  const [from, to] = [new THREE.Vector3(), new THREE.Vector3()];
  const rest = (x: number, z: number) => land(x, z) + RADIUS + (Math.hypot(x - ROOM.x, z - ROOM.z) > EDGE ? HANDS : 0);
  const spot = (hop: number, out: THREE.Vector3) => {
    const [x, z] = SPOTS[THREE.MathUtils.euclideanModulo(hop, SPOTS.length)];
    return out.set(x, rest(x, z), z);
  };
  /** The hop it lands on after a hit. A hit keeps its beat as its strength. */
  const next = (beat: number) => Math.ceil((beat + LEAST) / HOP);
  const goal = (hit: Deed, out: THREE.Vector3) => {
    out.copy(hit.toward).setY(0).normalize().multiplyScalar(17).add(hit.at);
    // It stays where people can get at it.
    const away = Math.hypot(out.x - ROOM.x, out.z - ROOM.z);
    const share = Math.min(1, (ROOM.radius - 6) / away);
    out.x = ROOM.x + (out.x - ROOM.x) * share;
    out.z = ROOM.z + (out.z - ROOM.z) * share;
    return out.setY(rest(out.x, out.z));
  };
  /** Where its middle is, and how near the hands it is, 1 on them. */
  const at = (owner: Owner, beat: number, out: THREE.Vector3): number => {
    const hit = owner.deeds.last('ball');
    const hop = Math.floor(beat / HOP);
    let [start, end] = [hop * HOP, (hop + 1) * HOP];
    spot(hop, from);
    spot(hop + 1, to);
    if (hit) {
      const lands = next(hit.strength);
      if (beat < lands * HOP) {
        [start, end] = [hit.strength, lands * HOP];
        from.copy(hit.at);
        goal(hit, to);
      } else if (hop === lands) goal(hit, from);
    }
    const k = THREE.MathUtils.clamp((beat - start) / (end - start), 0, 1);
    out.lerpVectors(from, to, k);
    out.y += 4 * HIGH * ((end - start) / HOP) ** 2 * k * (1 - k) + rise.at(out.x, out.z);
    return Math.max(0, 1 - Math.min(k * (end - start), (1 - k) * (end - start)) * 2.4);
  };
  const axis = new THREE.Vector3(0.5, 0.3, 0.81).normalize();
  const push = new THREE.Vector3();
  const handle: Handle = { grip: 'push', at: new THREE.Vector3(), yaw: 0, apart: 0.55 };
  const reaches = (owner: Owner, more: number) => middle.distanceTo(owner.eye) < RADIUS + more * owner.size;
  const hit = (cue: Cue, owner: Owner, host: Host, hard: number) => {
    // As it is over the meadow, since the ground may still be coming up under it.
    from.copy(middle).y -= rise.at(middle.x, middle.z);
    owner.deeds.note('ball', cue.time, from, owner.ahead, cue.beat);
    host.sound('bounce', hard);
  };
  return {
    mesh,
    at,
    play(cue: Cue, owner: Owner, host: Host) {
      if (since(owner.deeds.last('ball'), cue) < 0.5) return;
      at(owner, cue.beat, middle);
      if (!reaches(owner, 0.85)) return;
      // From on top it is a trampoline. From underneath their hands are up, and it is off again.
      if (owner.at.y > middle.y + 0.35 * RADIUS) {
        push.copy(owner.at).sub(middle).normalize();
        owner.body.launch(owner.velocity.x * 0.7 + push.x * 4, 15, owner.velocity.z * 0.7 + push.z * 4);
      }
      hit(cue, owner, host, 1);
    },
    press(cue: Cue, owner: Owner, host: Host): boolean {
      at(owner, cue.beat, middle);
      if (!reaches(owner, 3) || since(owner.deeds.last('ball'), cue) < 0.4) return false;
      hit(cue, owner, host, 1.2);
      return true;
    },
    grip(cue: Cue, owner: Owner): Handle | null {
      at(owner, cue.beat, middle);
      if (!reaches(owner, 1.7)) return null;
      push.copy(middle).sub(owner.eye).normalize();
      handle.at.copy(middle).addScaledVector(push, -RADIUS);
      handle.yaw = Math.atan2(-push.x, -push.z);
      return handle;
    },
    prompt(cue: Cue, owner: Owner) {
      at(owner, cue.beat, middle);
      return reaches(owner, 3) ? 'Click to hit the ball' : null;
    },
    update(cue: Cue, owner: Owner) {
      const near = at(owner, cue.beat, mesh.position);
      const squash = 1 - 0.13 * near * near;
      mesh.position.y -= RADIUS * (1 - squash);
      mesh.quaternion.setFromAxisAngle(axis, cue.time * 0.55);
      // It turns inside its own squash, or the flat would roll with it.
      mesh.scale.setScalar(RADIUS);
      ball.squash(squash);
    },
    dispose: () => ball.dispose(),
  };
}
