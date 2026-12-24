import * as THREE from 'three';
import { seeded } from '../../whitepill/stage/kit';
import { WALLPAPER, type Hill } from '../hill';
import { ramp, type Cue } from '../score';
import type { Atmosphere } from './gloss';
import { pipework, type Run } from './pipes';

/** Beat of the act on which the pipes have outgrown the hill. */
export const OUTGROWN = 2;
const ROOT = { x: 7.5, z: 26 } as const;

/** The act before ends on the hill, so this one starts there: on the first kick, pipes burst out of the grass. */
export function sprout(hill: Hill, air: Atmosphere) {
  const random = seeded(4);
  const from = (x: number, z: number) => new THREE.Vector3(x, hill.heightAt(x, z) - 7, z);
  const root = from(ROOT.x, ROOT.z);
  const top = root.y + 25;
  const lead: Run = {
    points: [root, new THREE.Vector3(ROOT.x, top, ROOT.z), new THREE.Vector3(ROOT.x - 15, top, ROOT.z), new THREE.Vector3(ROOT.x - 15, top + 16, ROOT.z)],
    radius: 1.9,
    color: '#dce8f6',
    from: 0,
  };
  const spots = [
    [-9, 34, '#b4e33f'],
    [21, 30, '#ff5f8f'],
    [-20, 18, '#2459d6'],
    [13, 8, '#fff04a'],
    [30, 14, '#7fe3f5'],
    [-3, 12, '#7c5cff'],
    [-32, 26, '#ff5f8f'],
    [40, 4, '#b4e33f'],
    [-15, 2, '#7fe3f5'],
    [24, -6, '#3c9f38'],
    [-40, 6, '#fff04a'],
  ] as const;
  const runs = spots.map(([x, z, color], i): Run => {
    const p = from(x, z);
    const points = [p.clone()];
    p.y += 14 + 11 * random();
    points.push(p.clone());
    const way = x > ROOT.x ? 1 : -1;
    p.x += way * (7 + 6 * random());
    points.push(p.clone());
    p.y += 12;
    points.push(p.clone());
    return { points, radius: 0.8 + 0.8 * random(), color, from: 0.25 + 0.125 * i, joint: i % 3 ? 'elbow' : 'ball' };
  });
  const pipes = pipework([lead, ...runs], air);
  const holes = [{ x: ROOT.x, z: ROOT.z, from: 0, wide: 5 }, ...spots.map(([x, z], i) => ({ x, z, from: 0.25 + 0.125 * i, wide: 3 }))].map((hole) => ({ ...hole, at: new THREE.Vector3(hole.x, hill.heightAt(hole.x, hole.z), hole.z) }));
  return {
    lead,
    pipes,
    update(cue: Cue, beat: number, beatLength: number) {
      const touches = holes.filter(({ from }) => beat >= from).map(({ at, wide, from }) => ({ at, radius: wide, age: (beat - from) * beatLength }));
      // The later ones are small; the wave everybody sees is the first.
      hill.update(cue, { hour: 1, wind: 0.5, clouds: 0.62, grown: 1, touches: touches.slice(0, 4) });
      pipes.update(beat, cue.kick);
    },
    /** Holds the famous picture until the kick, then goes up with the first pipe. */
    camera(beat: number, rider: THREE.Vector3, soft: boolean, at: THREE.Vector3, to: THREE.Vector3): number {
      const up = ramp(beat, 0.05, OUTGROWN + 0.4);
      at.copy(WALLPAPER.position);
      to.copy(WALLPAPER.target);
      if (up <= 0) return WALLPAPER.fov;
      const goal = new THREE.Vector3(ROOT.x + 1, top + 3, ROOT.z + 27);
      at.lerp(goal, up);
      to.lerp(rider, ramp(beat, 0.05, 1));
      if (!soft) at.y -= 0.35 * Math.exp(-6 * beat) * Math.cos(30 * beat);
      return THREE.MathUtils.lerp(WALLPAPER.fov, 52, up);
    },
  };
}
