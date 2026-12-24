import * as THREE from 'three';
import { AT } from '../clockout/times';
import { ease } from '../monuments/motion';
import { mix } from '../stage/kit';
import { ON } from './times';

type Levels = { day: number; gold: number; haze: number; clouds: number; exposure: number; saturation: number };
type Light = Levels & { tint: readonly [r: number, g: number, b: number] };

const PLAIN: Light = { day: 0.95, gold: 0.5, haze: 0.6, clouds: 0.6, exposure: 0.88, saturation: 1.08, tint: [1, 1, 1] };
/** Every headline and every punchline has weather of its own: when it starts to turn, over how long, and into what. */
const WEATHER: readonly (readonly [at: number, over: number, light: Light])[] = [
  // The raft comes in under this one.
  [ON.start - 1, 0.1, { ...PLAIN, day: 0.92, gold: 0.35, haze: 0.7, clouds: 0.55 }],
  [ON.start + 0.3, 0.9, { ...PLAIN, day: 0.4, gold: 1, haze: 1.3, clouds: 1, tint: [1.1, 0.86, 0.8] }],
  [ON.race - 0.1, 0.5, PLAIN],
  [ON.zero - 0.35, 0.6, { ...PLAIN, day: 1, gold: 0, haze: 2.4, clouds: 1.3, exposure: 0.94, saturation: 0.98, tint: [0.95, 0.99, 1.05] }],
  [ON.stair - 0.3, 0.5, { ...PLAIN, day: 0.33, gold: 1, haze: 1.6, clouds: 1, tint: [1.16, 0.82, 0.76] }],
  [ON.week, 0.7, { ...PLAIN, day: 1, gold: 1, haze: 0.5 }],
  [ON.pope - 0.5, 0.6, { ...PLAIN, day: 0.55, gold: 0.15, haze: 2.6, clouds: 0.8, tint: [1.02, 0.97, 1.05] }],
  [ON.father - 0.1, 1.1, { ...PLAIN, day: 1, gold: 0.9, haze: 1.2, exposure: 0.95, tint: [1.06, 1, 0.92] }],
  [ON.you, 0.7, { ...PLAIN, day: 1, gold: 0, haze: 0.3, clouds: 0.45, saturation: 1.16 }],
  [ON.eighty - 0.2, 1.4, { ...PLAIN, day: 0.74, gold: 0.8, haze: 0.9, clouds: 1.4 }],
  [ON.last, 2.6, { ...PLAIN, day: 0.5, gold: 0.5, haze: 1.2, clouds: 1.8, tint: [0.9, 0.98, 0.92] }],
  [AT.absolutely, 0.4, { ...PLAIN, day: 1, gold: 0, haze: 0.25, clouds: 0.4, saturation: 1.14 }],
  [AT.nine - 0.4, 1.6, { ...PLAIN, day: 0.9, gold: 1, haze: 0.8, clouds: 0.8 }],
];

const LEVELS = ['day', 'gold', 'haze', 'clouds', 'exposure', 'saturation'] as const;
const next = new THREE.Color();
/** The light over the street right now. */
export function lightAt(time: number, tint: THREE.Color): Levels {
  const now: Levels = { ...WEATHER[0][2] };
  tint.setRGB(...WEATHER[0][2].tint);
  for (const [at, over, light] of WEATHER) {
    if (time <= at) break;
    const k = ease(time, at, over);
    for (const level of LEVELS) now[level] = mix(now[level], light[level], k);
    tint.lerp(next.setRGB(...light.tint), k);
  }
  return now;
}
