import * as THREE from 'three';
import type { Assets } from '../monuments/assets';
import { after, ease, max, ring } from '../monuments/motion';
import { buildZero } from '../monuments/zero';
import type { Cue } from '../score';
import { clamp01, pop, thud } from '../stage/kit';
import { DIGIT, plinthAt, type Street } from './shape';
import { ON } from './times';

/** Height of the plinth's top in the model, which the 0 no longer needs once it has left. */
const PERCH = 4.45;

/** 'Zero, says the leather jacket, with a straight face.' It does not move at all, as far as anybody can see. */
export function buildDigit(assets: Assets) {
  const group = new THREE.Group();
  const zero = buildZero(assets);
  const stands = new THREE.Group();
  const walks = new THREE.Group();
  stands.add(zero.group);
  walks.add(zero.digit, zero.jacket);
  for (const part of [stands, walks]) part.scale.setScalar(DIGIT.scale);
  group.add(stands, walks);

  return {
    group,
    show(cue: Cue, street: Street) {
      const { time } = cue;
      const { zero: at, plinth } = street;
      group.visible = Boolean(at && plinth);
      if (!at || !plinth) return;
      const left = plinthAt(street, time);
      stands.visible = left > 0;
      stands.position.set(plinth.x, -3 * (1 - left), plinth.z);
      stands.rotation.y = plinth.yaw;
      walks.visible = street.sunk < 1;
      walks.position.set(at.x, (street.hopped ? -PERCH * DIGIT.scale : 0) - 13 * street.sunk, at.z);
      walks.rotation.y = at.yaw;
      const worn = after(time, ON.jacket - 0.42, 0.5);
      zero.show(cue, thud(after(time, ON.zero - 0.5, 0.5) * (1 + 0.6 * after(time, ON.zero, 0.35))), pop(worn), ease(time, ON.straight - 0.1, 0.4), 1 - ease(time, ON.face - 0.1, 0.2));
      const squash = 0.07 * ring(time, ON.zero, 26, 9) + 0.05 * ring(time, ON.jacket, 30, 10);
      zero.digit.scale.set(1 + squash * 0.5, 1 - squash, 1 + squash * 0.5);
      zero.jacket.scale.set(1, max(0.2, clamp01(worn * 2)) - squash, 1);
      zero.landing.set(time - ON.zero);
      zero.dressing.set(time - ON.jacket);
    },
  };
}
