import * as THREE from 'three';
import { isEmote, type EmoteId } from '../../src/shared/emotes';
import type { Input } from '../../src/client/world/concert/body';
import type { Act } from '../../src/client/world/concert/act';
import type { Owner } from '../../src/client/world/concert/owner';
import type { Cue } from '../../src/client/world/concert/score';

type Seen = { here: { act: Act; owner: Owner }; cue: Cue };
/** Decides what a made-up owner does for a frame. */
export type Bot = (show: Seen, dt: number, looking: { yaw: number; pitch: number }) => { input: Input; presses: number; emote?: EmoteId };

const point = new THREE.Vector3();
const turn = (from: number, to: number, most: number) => from + THREE.MathUtils.clamp(Math.atan2(Math.sin(to - from), Math.cos(to - from)), -most, most);

/**
 * `stand` looks at what there is to see. `away` turned its back on that as it came in, and stays like that. `follow` also walks up to it. `roam` walks and jumps about at random, looking
 * anywhere, and clicks, and `roam 36` is another one of them, as `check` names them. `spin` turns on the spot. `jump` jumps on the spot. Anything else is a list of keys and seconds,
 * counted from the first frame: `W@0-2.5,Space@1,Click@2,dance@3`.
 */
export function bot(called: string, given = 1): Bot {
  const [, name, seed] = /^(roam) (\d+)$/.exec(called) ?? [called, called, given];
  let clock = 0;
  let n = Number(seed) * 7919;
  const random = () => ((n = (n * 48271) % 2147483647), n / 2147483647);
  const still = (yaw: number, pitch: number): Input => ({ ahead: 0, right: 0, run: false, jump: false, down: false, yaw, pitch });
  const watch = ({ here: { act, owner }, cue }: Seen, dt: number, looking: { yaw: number; pitch: number }) => {
    act.focus(cue, point, owner);
    const flat = Math.hypot(point.x - owner.eye.x, point.z - owner.eye.z);
    // Quick on the first frame, then no faster than a neck.
    const most = clock <= dt + 1e-6 ? 9 : 3.2 * dt;
    const yaw = flat < 0.4 * owner.size ? looking.yaw : turn(looking.yaw, Math.atan2(owner.eye.x - point.x, owner.eye.z - point.z), most);
    const pitch = turn(looking.pitch, THREE.MathUtils.clamp(Math.atan2(point.y - owner.eye.y, flat), -1.2, 1.2), most);
    return { yaw, pitch, flat };
  };
  if (name === 'stand' || name === 'follow' || name === 'jump')
    return (show, dt, looking) => {
      clock += dt;
      const { yaw, pitch, flat } = watch(show, dt, looking);
      const input = still(yaw, pitch);
      const { size } = show.here.owner;
      if (name === 'follow' && flat > 5 * size) void ((input.ahead = 1), (input.run = flat > 14 * size));
      if (name === 'jump') input.jump = true;
      return { input, presses: 0 };
    };
  if (name === 'away') {
    let back: number | undefined;
    return (show, dt, looking) => {
      clock += dt;
      back ??= watch(show, dt, looking).yaw + Math.PI;
      return { input: still(back, 0), presses: 0 };
    };
  }
  if (name === 'spin')
    return (_, dt, looking) => {
      clock += dt;
      return { input: still(looking.yaw + dt * 1.2, 0), presses: 0 };
    };
  if (name === 'roam') {
    let until = 0;
    let goal = { ahead: 0, right: 0, run: false, spin: 0, tilt: 0 };
    return (_, dt, looking) => {
      clock += dt;
      if (clock > until) {
        until = clock + 0.3 + random() * 2.2;
        goal = { ahead: Math.round(random() * 2.4 - 0.9), right: Math.round(random() * 2 - 1), run: random() < 0.5, spin: (random() - 0.5) * 4, tilt: (random() - 0.5) * 1.6 };
      }
      const input = still(looking.yaw + goal.spin * dt, looking.pitch + (goal.tilt - looking.pitch) * Math.min(1, dt * 2));
      Object.assign(input, { ahead: goal.ahead, right: goal.right, run: goal.run, jump: random() < 0.04 });
      return { input, presses: random() < 0.01 ? 1 : 0 };
    };
  }
  const keys = name.split(',').map((part) => {
    const [key, when = '0-1e9'] = part.split('@');
    const [from, to = from] = when.split('-').map(Number);
    return { key, from, to: Math.max(to, from + 0.05), done: false };
  });
  return (show, dt, looking) => {
    clock += dt;
    const down = (key: string) => Number(keys.some((k) => k.key === key && clock >= k.from && clock <= k.to));
    const { yaw, pitch } = keys.some((k) => k.key.startsWith('Look')) ? looking : watch(show, dt, looking);
    const input = still(yaw + (down('LookLeft') - down('LookRight')) * dt * 1.6, THREE.MathUtils.clamp(pitch + (down('LookUp') - down('LookDown')) * dt * 1.2, -1.4, 1.4));
    Object.assign(input, { ahead: down('W') - down('S'), right: down('D') - down('A'), run: !!down('Shift'), jump: !!down('Space'), down: !!down('C') });
    let presses = 0;
    let emote: EmoteId | undefined;
    for (const k of keys) {
      if (k.done || clock < k.from) continue;
      if (k.key === 'Click') presses++;
      else if (isEmote(k.key)) emote = k.key;
      k.done = true;
    }
    return { input, presses, emote };
  };
}
