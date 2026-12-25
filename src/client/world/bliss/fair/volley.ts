import * as THREE from 'three';
import { EYE_HEIGHT } from '../../../player';
import type { Handle, Host } from '../../concert/act';
import { footprint, lately, since, type Deed, type Owner } from '../../concert/owner';
import { beatAt, timeOfBar, timeOfBeat, type Cue } from '../score';
import { buildBall } from '../toys/ball';
import type { Rise } from './rise';
import { land, ROOM, T } from './way';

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
/**
 * One hop is the owner's own. It comes from beside whatever they looked at as they got here, low enough to be watched all
 * the way, and into their hands on a bar line, well before the headliner wants to be looked at. For whoever has turned
 * away since it goes higher, so that it clears their head and still comes down in front of them.
 */
const YOURS = beatAt(timeOfBar(81)) / HOP;
const OFF = 27;
const BESIDE = 0.56;
const LOW = 6.5;
const OVER = 13;
/** The way from their eyes to the middle of it as it gets to them, up and ahead, and what is left between them. */
const ABOVE = 0.68;
const AHEAD = Math.sqrt(1 - ABOVE ** 2);
const ROOMY = 0.5;
/** Metres off at which it is hit, at which their hands go up for it, and how far out those are. */
const TOUCH = 0.65;
const READY = 4.5;
const ARMS = 0.62;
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
  /** It stays where people can get at it. */
  const within = (out: THREE.Vector3) => {
    const away = Math.hypot(out.x - ROOM.x, out.z - ROOM.z);
    const share = Math.min(1, (ROOM.radius - 6) / away);
    out.x = ROOM.x + (out.x - ROOM.x) * share;
    out.z = ROOM.z + (out.z - ROOM.z) * share;
    return out.setY(rest(out.x, out.z));
  };
  const goal = (hit: Deed, out: THREE.Vector3) => within(out.copy(hit.toward).setY(0).normalize().multiplyScalar(17).add(hit.at));
  const step = footprint();
  const facing = new THREE.Vector3();
  /** Where the hop that is theirs starts, and how high it has to go to be seen by them now. 0 for somebody who has not come yet. */
  const thrown = (owner: Owner, time: number, out: THREE.Vector3) => {
    const came = owner.trail.seen(T.start, step);
    if (!came) return 0;
    const from = came.yaw + BESIDE;
    within(out.set(came.at.x - OFF * Math.sin(from), 0, came.at.z - OFF * Math.cos(from)));
    const [x, z] = [Math.sin(came.yaw), Math.cos(came.yaw)];
    faced(owner, time);
    return THREE.MathUtils.lerp(OVER, LOW, THREE.MathUtils.smoothstep(facing.x * -x + facing.z * -z, -0.6, 0.8));
  };
  /** The way they have looked lately: whoever spins round does not swing it round with them. */
  const faced = (owner: Owner, time: number) => {
    facing.set(0, 0, 0);
    lately(time, 1, (moment, weight) => {
      const { yaw } = owner.trail.seen(moment, step)!;
      facing.x -= weight * Math.sin(yaw);
      facing.z -= weight * Math.cos(yaw);
    });
  };
  /** Where it finds them at a moment. */
  const met = (owner: Owner, time: number, out: THREE.Vector3) => {
    if (!owner.trail.seen(time, step)) return false;
    const { x, y, z } = step.at;
    const { size } = step;
    const far = RADIUS + ROOMY * size;
    faced(owner, time);
    out.set(x, y + EYE_HEIGHT * size + ABOVE * far, z).addScaledVector(facing, AHEAD * far);
    out.y -= rise.at(out.x, out.z);
    return true;
  };
  /** Where its middle is, and how near the hands it is, 1 on them. */
  const at = (owner: Owner, beat: number, out: THREE.Vector3): number => {
    const hit = owner.deeds.last('ball');
    const hop = Math.floor(beat / HOP);
    let [start, end] = [hop * HOP, (hop + 1) * HOP];
    if (hop !== YOURS || !met(owner, timeOfBeat(start), from)) spot(hop, from);
    spot(hop + 1, to);
    let high = HIGH;
    if (hop === YOURS - 1 && met(owner, timeOfBeat(beat), to)) high = thrown(owner, timeOfBeat(beat), from);
    if (hit) {
      const lands = next(hit.strength);
      if (beat < lands * HOP) {
        [start, end] = [hit.strength, lands * HOP];
        high = HIGH;
        from.copy(hit.at);
        goal(hit, to);
      } else if (hop === lands) goal(hit, from);
    }
    const k = THREE.MathUtils.clamp((beat - start) / (end - start), 0, 1);
    out.lerpVectors(from, to, k);
    out.y += 4 * high * ((end - start) / HOP) ** 2 * k * (1 - k) + rise.at(out.x, out.z);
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
    /** Somebody on a ride stays on it, and hits the ball from there. */
    play(cue: Cue, owner: Owner, host: Host, riding = false) {
      if (since(owner.deeds.last('ball'), cue) < 0.5) return;
      at(owner, cue.beat, middle);
      if (!reaches(owner, TOUCH)) return;
      // From on top it is a trampoline. From underneath their hands are up, and it is off again.
      if (!riding && owner.at.y > middle.y + 0.35 * RADIUS) {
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
      if (!reaches(owner, READY)) return null;
      const far = push.copy(middle).sub(owner.eye).lengthSq();
      // Most of it is over their head, and hands go to the part in front of them.
      push.normalize();
      push.y *= 0.4;
      push.normalize();
      const along = middle.sub(owner.eye).dot(push);
      const skin = along - Math.sqrt(Math.max(0, along ** 2 - far + RADIUS ** 2));
      handle.at.copy(owner.eye).addScaledVector(push, Math.min(skin, ARMS * owner.size));
      handle.yaw = Math.atan2(-push.x, -push.z);
      return handle;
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
