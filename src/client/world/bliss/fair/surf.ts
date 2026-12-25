import * as THREE from 'three';
import type { Host } from '../../concert/act';
import { since, type Owner } from '../../concert/owner';
import { ramp, timeOfBeat, type Cue } from '../score';
import { ROOM } from './way';

/** Metres from the middle of the meadow at which there is somebody to catch them, and as far out as they are passed. */
const EDGE = 41;
const FURTHEST = 45.6;
/** The card stairs go up over the inner rows, so there they are passed round behind them: which way that is from the middle, how much of a turn it takes, and the metres. */
const STAIRS = { way: -2.5, half: 0.18, past: 2.9 } as const;
/** Metres a second they are moved back for that. */
const ASIDE = 3.2;
/** Their feet over the grass while they sit on everybody's hands. */
const CARRY = 1.15;
/** Metres a second they are passed along, and how quickly they are turned round. */
const SPEED = 5.2;
const TURNS = 2.6;
/** Every so many beats they are tossed, this high. */
const HEAVE = 4;
const TOSSED = 1.15;

const riding = (owner: Owner, time: number) => {
  const on = owner.deeds.last('surf');
  return on && on.time <= time && on.time > (owner.deeds.last('surf-off')?.time ?? -Infinity) ? on : null;
};

/** Whoever jumps on the crowd is caught, sits on its hands and is passed round the meadow the way they look. */
export function buildSurf(ground: (x: number, z: number) => number) {
  const [way, next] = [new THREE.Vector3(), new THREE.Vector3()];
  const away = ({ x, z }: { x: number; z: number }) => Math.hypot(x - ROOM.x, z - ROOM.z);
  /** The nearest to the middle they are passed along. */
  const nearest = (x: number, z: number) => {
    const turn = Math.atan2(z - ROOM.z, x - ROOM.x) - STAIRS.way;
    return EDGE - 0.2 + STAIRS.past * (1 - ramp(Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))), STAIRS.half, STAIRS.half + 0.2));
  };
  const among = (owner: Owner) => away(owner.at) > EDGE - 0.4;
  return {
    riding,
    /** How surely they are on everybody's hands, for `bears`. */
    borne(cue: Cue, owner: Owner) {
      const on = riding(owner, cue.time);
      return on ? ramp(since(on, cue), 0, 0.25) : 1 - ramp(since(owner.deeds.last('surf-off'), cue), 0.1, 0.6);
    },
    play(cue: Cue, owner: Owner, host: Host, dt: number): boolean {
      const { at, body, deeds, velocity } = owner;
      let on = riding(owner, cue.time);
      if (!on) {
        const over = at.y - ground(at.x, at.z);
        if (owner.grounded || body.riding || !among(owner) || velocity.y > 0.5 || over < 0.3 || over > CARRY + Math.max(0.2, -velocity.y * dt * 2)) return false;
        if (since(deeds.last('surf-off'), cue) < 0.35) return false;
        deeds.note('surf', cue.time, at, owner.ahead, over);
        host.sound('land', 0.5);
        on = riding(owner, cue.time)!;
      }
      way.copy(body.wish.way.lengthSq() > 0.1 ? body.wish.way : owner.ahead).setY(0);
      const out = away(at);
      const [ox, oz] = [(at.x - ROOM.x) / out, (at.z - ROOM.z) / out];
      const inward = -(way.x * ox + way.z * oz);
      // Asked to go in, the front row sets them down on the grass. Only looking that way, they go on round.
      const leaves = body.wish.way.lengthSq() > 0.1 && inward > 0.6 && out < EDGE + 0.6;
      if (body.wish.hop || leaves) {
        deeds.note('surf-off', cue.time, at);
        if (leaves) body.launch(-ox * 5.5, 3.6, -oz * 5.5);
        else body.launch(velocity.x * 0.8, 10.5, velocity.z * 0.8);
        host.sound('launch', leaves ? 0.5 : 0.9);
        return false;
      }
      const round = way.x * -oz + way.z * ox;
      // Somebody who looks straight in or out goes on the way they were going.
      const going = Math.abs(round) > 0.5 ? round : velocity.x * -oz + velocity.z * ox || round;
      const turned = Math.max(0.3, Math.abs(round)) * (going < 0 ? -1 : 1);
      const deep = THREE.MathUtils.clamp(-inward, -1, 1) * ramp(out, EDGE, EDGE + 1) * (inward < 0 ? 1 - ramp(out, FURTHEST - 1.2, FURTHEST) : 1);
      way.set(-oz * turned + ox * deep, 0, ox * turned + oz * deep).normalize();
      const pull = 1 - Math.exp(-TURNS * dt);
      const [vx, vz] = [THREE.MathUtils.lerp(velocity.x, way.x * SPEED, pull), THREE.MathUtils.lerp(velocity.z, way.z * SPEED, pull)];
      next.set(at.x + vx * dt, 0, at.z + vz * dt);
      const far = away(next);
      const kept = THREE.MathUtils.clamp(far, Math.max(EDGE - 0.2, Math.min(nearest(next.x, next.z), far + ASIDE * dt)), FURTHEST) / far;
      next.x = ROOM.x + (next.x - ROOM.x) * kept;
      next.z = ROOM.z + (next.z - ROOM.z) * kept;
      const age = since(on, cue);
      const heave = THREE.MathUtils.euclideanModulo(cue.beat, HEAVE) - (HEAVE - 1);
      const wound = on.time < timeOfBeat(cue.beat - Math.max(0, heave)) - 0.4;
      const toss = heave > 0 && wound ? TOSSED * 4 * heave * (1 - heave) : 0;
      const settled = CARRY + (on.strength - CARRY) * Math.exp(-7 * age);
      next.y = ground(next.x, next.z) + settled + 0.09 * Math.abs(Math.sin(Math.PI * cue.beat)) + toss;
      body.hold(next);
      return true;
    },
    prompt(cue: Cue, owner: Owner): string | null {
      if (riding(owner, cue.time)) return 'Space to fly up';
      return owner.grounded && among(owner) ? 'Jump, they will catch you' : null;
    },
  };
}
