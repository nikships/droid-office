import * as THREE from 'three';
import { lens, look, type MakeAct } from '../act';
import { buildMonuments, type MonumentName } from '../monuments';
import { ease, ring, track, type Key } from '../monuments/motion';
import { sung, timeOfBar } from '../score';

const word = {
  end: sung('Half of you fear', 'end'),
  race: sung('Half of you fear', 'race'),
  zero: sung('Zero, says', 'Zero'),
  jacket: sung('Zero, says', 'jacket'),
  straight: sung('Zero, says', 'straight'),
  all: sung('By twenty-thirty I could', 'all'),
  week: sung('By twenty-thirty, fifteen', 'By'),
  hours: sung('By twenty-thirty, fifteen', 'fifteen'),
  pope: sung("The Pope's", 'The'),
  father: sung('Father, you had', 'Father'),
  open: sung('Father, you had', 'paradise'),
  watched: sung('You watched', 'You'),
  math: sung('You watched', 'math'),
  years: sung('Eighty-seven years', 'Eighty'),
  last: sung('Eighty-seven years', 'last'),
};
const bar = timeOfBar;
const AT = { race: 0, zero: -70, years: -170, paradise: -330, maths: -430, conjecture: -510 } as const;

type Shot = {
  name: MonumentName;
  /** The shot runs until this time, and starts where the last one ended. */
  until: number;
  keys: readonly Key[];
  /** With reduced motion the camera waits at these moments of its move, each from `from` on. */
  still: readonly { from: number; at: number }[];
  /** Where the sun's shadow map looks, from the monument. */
  sun: { z: number; reach: number };
  clear: { z: number; radius: number };
};
const SHOTS: readonly Shot[] = [
  {
    name: 'race',
    until: bar(18.25),
    keys: [
      { at: bar(16), from: [0, 3.4, 78], to: [0, 14, 0], fov: 44 },
      { at: bar(17), from: [0, 1.9, 54], to: [0, 14.5, 0], fov: 46 },
      { at: word.race, from: [0, 1.5, 41], to: [0, 14.4, 0], fov: 50 },
      { at: bar(18.25), from: [0, 1.5, 34], to: [0, 13.8, 0], fov: 55 },
    ],
    still: [{ from: 0, at: word.race }],
    sun: { z: 8, reach: 42 },
    clear: { z: 4, radius: 22 },
  },
  {
    name: 'zero',
    until: bar(20.25),
    keys: [
      { at: bar(18.25), from: [0, 2.2, 45], to: [0, 13.5, 0], fov: 40 },
      { at: word.jacket + 0.3, from: [0, 2.6, 41], to: [0, 13.2, 0], fov: 40 },
      { at: word.straight, from: [0, 7, 32], to: [0, 14.5, 0], fov: 37 },
      { at: bar(20.25), from: [0, 14.6, 21], to: [0, 16.2, 0], fov: 34 },
    ],
    still: [{ from: 0, at: word.jacket + 0.3 }],
    sun: { z: 2, reach: 32 },
    clear: { z: 0, radius: 17 },
  },
  {
    name: 'years',
    until: word.pope - 0.2,
    keys: [
      { at: bar(20.25), from: [0, 2.6, 29], to: [0, 6.6, -6], fov: 40 },
      { at: word.all, from: [0, 1.7, 22], to: [0, 8.4, -6], fov: 45 },
      { at: word.week, from: [0, 1.9, 21.5], to: [0, 8.7, -6], fov: 45 },
      { at: word.hours - 0.5, from: [0, 23, -14], to: [0, 13, -74], fov: 44 },
      { at: word.hours + 0.5, from: [0, 11, -34], to: [0, 13.5, -74], fov: 46 },
      { at: word.pope, from: [0, 7.5, -38], to: [0, 11.5, -74], fov: 44 },
    ],
    still: [
      { from: 0, at: word.all },
      { from: word.hours - 0.4, at: word.hours + 0.9 },
    ],
    sun: { z: -30, reach: 72 },
    clear: { z: -8, radius: 20 },
  },
  {
    name: 'paradise',
    until: word.watched - 0.12,
    keys: [
      { at: word.pope - 0.2, from: [2, 2.7, 20], to: [2, 5.3, 0], fov: 40 },
      { at: word.father, from: [1.6, 2.7, 22], to: [1.6, 5.7, 0], fov: 41 },
      { at: word.open - 0.1, from: [0, 2.8, 31], to: [0, 9.2, 0], fov: 44 },
      { at: word.watched - 0.1, from: [0, 4.2, 12], to: [0, 8.5, -14], fov: 50 },
    ],
    still: [
      { from: 0, at: word.pope },
      { from: word.open - 0.6, at: word.open - 0.1 },
    ],
    sun: { z: 0, reach: 34 },
    clear: { z: 3, radius: 15 },
  },
  {
    name: 'maths',
    until: word.years - 0.25,
    keys: [
      { at: word.watched - 0.12, from: [0, 3.2, 33], to: [0, 11.4, 0], fov: 46 },
      { at: word.math, from: [0, 4.2, 31], to: [0, 10.8, 0], fov: 46 },
      { at: word.years - 0.25, from: [0, 5.4, 29.5], to: [0, 10.6, 0], fov: 48 },
    ],
    still: [{ from: 0, at: word.math }],
    sun: { z: 2, reach: 28 },
    clear: { z: 2, radius: 19 },
  },
  {
    name: 'conjecture',
    until: Infinity,
    keys: [
      { at: word.years - 0.25, from: [0, 9.5, 31], to: [0, 11.6, 0], fov: 40 },
      { at: word.last, from: [0, 5.6, 34], to: [0, 11.4, 0], fov: 42 },
      { at: bar(31.5), from: [0, 3.4, 33], to: [0, 10.6, 0], fov: 42 },
      { at: bar(33), from: [0, 2.8, 25], to: [0, 14, 0], fov: 44 },
    ],
    still: [{ from: 0, at: word.last }],
    sun: { z: 2, reach: 26 },
    clear: { z: 2, radius: 17 },
  },
];

export const verse1: MakeAct = async (kit) => {
  const scene = new THREE.Scene();
  scene.fog = kit.colony.fog;
  kit.colony.useShadows(kit.host.renderer);
  const monuments = await buildMonuments(kit.host.renderer, ['race', 'zero', 'years', 'paradise', 'maths', 'conjecture']);
  const shots = SHOTS.map((shot) => {
    const z = AT[shot.name as keyof typeof AT];
    const { group } = monuments.each[shot.name];
    group.position.z = z;
    scene.add(group);
    return { ...shot, z, move: track(shot.keys.map((k) => ({ ...k, from: [k.from[0], k.from[1], k.from[2] + z] as const, to: [k.to[0], k.to[1], k.to[2] + z] as const }))) };
  });
  const clear = [...shots.map(({ clear: c, z }) => ({ x: 0, z: z + c.z, radius: c.radius })), { x: 0, z: AT.years - 74, radius: 27 }];
  const on = (time: number) => shots.find((shot) => time < shot.until) ?? shots[shots.length - 1];
  const grade = look();
  return {
    id: 'verse1',
    scene,
    look: grade,
    update(cue) {
      scene.add(kit.colony.group);
      const { time } = cue;
      const shot = on(time);
      // Dread for the headline, sun for the punchline, once per line.
      const doom = Math.max(1 - ease(time, word.end - 0.2, 0.5), ease(time, bar(20.25), 0.2) * (1 - ease(time, word.week, 0.8)));
      kit.colony.update(cue, { day: 0.85 - 0.35 * doom, gold: 0.75, wind: 0.5, path: 3.5, clear, shadow: { x: 0, z: shot.z + shot.sun.z, reach: shot.sun.reach } });
      grade.exposure = 1 - 0.28 * doom;
      grade.saturation = 1.1 - 0.25 * doom;
      for (const { name } of shots) {
        const { group, play } = monuments.each[name];
        group.visible = name === shot.name;
        if (group.visible) play(cue);
      }
    },
    camera(cue, camera) {
      const { move, still } = on(cue.time);
      const time = cue.soft ? still.findLast(({ from }) => cue.time >= from)!.at : cue.time;
      lens(camera, move(time, camera));
      if (!cue.soft) camera.position.y += 0.35 * ring(cue.time, word.zero, 34, 9) + 0.2 * ring(cue.time, word.jacket, 34, 10);
    },
    dispose() {
      monuments.dispose();
      scene.clear();
    },
  };
};
