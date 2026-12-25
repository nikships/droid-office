import * as THREE from 'three';
import type { Venue } from '../../concert/venue';
import { look, release, type MakeAct } from '../act';
import { ROOM, STAGE, START, START_BEAT, T } from '../fair/way';
import { feet } from '../hill/feet';
import { cueAt } from '../score';

/** Times its own size, the headliner is a hundred metres tall. */
const GIANT = 56;

export const bliss: MakeAct = async ({ host, hill, performer, crowd, ex }) => {
  const scene = new THREE.Scene();
  const { heightAt } = hill;
  hill.useShadows(host.renderer);
  scene.fog = hill.fog;
  const env = hill.reflections(host.renderer, cueAt(T.dance), { hour: 1 }, new THREE.Vector3(0, 13, 10));
  scene.environment = env.texture;
  scene.environmentIntensity = 0.5;
  const grade = look({ bloom: 0.42, bloomThreshold: 1.05, vignette: 0.2, saturation: 1.1 });
  const venue: Venue = { ground: heightAt, footing: 'grass', bounds: ROOM, far: 4200, near: 0.05 };

  return {
    id: 'bliss',
    scene,
    look: grade,
    spawn: () => ({ at: START.clone(), yaw: 0 }),
    venue: () => venue,
    focus: (_, out) => out.set(0, 24, -20),
    update(cue, owner) {
      scene.add(hill.group, performer.group);
      hill.update(cue, {
        hour: 1,
        wind: 0.6,
        clouds: 0.55,
        meadow: 1,
        feet: feet(cue, owner, heightAt),
        kick: { from: STAGE, beats: cue.beat - START_BEAT + 14, strength: 0.7 },
        shadow: { at: owner.at, reach: 30 },
      });
      const { group } = performer;
      group.position.copy(STAGE).y -= 6;
      group.scale.setScalar(GIANT);
      performer.update(cue, { move: 'groove', energy: 1, sun: 1, gaze: owner.eye });
    },
    dispose() {
      scene.remove(hill.group, performer.group, crowd.group, ex.group);
      env.dispose();
      release(scene);
    },
  };
};
