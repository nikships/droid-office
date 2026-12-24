import * as THREE from 'three';
import { sung, type Cue } from '../score';
import { clamp01, mix, pop } from '../stage/kit';
import type { Assets } from './assets';
import { dust } from './dust';
import { newTurn } from './materials';
import { after, ease, max, ring, sin } from './motion';
import type { Monument } from './monument';

const LINE = 'Zero, says the leather';
const MOUTH = new THREE.Vector3(0, 14.1, 0.7);

/** 'Zero, says the leather jacket, with a straight face': p(doom), carved, dressed and unmoved. */
export function buildZero({ quarry, model }: Assets): Monument {
  const group = new THREE.Group();
  group.name = 'zero';
  const turn = newTurn(26);
  turn.turn.value = 1;
  const leather = quarry.paint({ color: '#1b171d', roughness: 0.52, clearcoat: 0.35, clearcoatRoughness: 0.42, sheen: 0.4, sheenColor: new THREE.Color('#8a6a78'), envMapIntensity: 0.6 });
  const figure = model('zero', {
    Stone: quarry.stone(turn, { scale: 1.3, light: '#efe2c8' }),
    Inlay: quarry.inlay(turn),
    Leather: leather,
    Lining: quarry.paint({ color: '#4a1520', roughness: 0.7, side: THREE.DoubleSide }),
    Zinc: quarry.paint({ color: '#cfc8c4', metalness: 1, roughness: 0.26, envMapIntensity: 1.2 }),
    Stitch: quarry.paint({ color: '#5a4a52', roughness: 0.8 }),
    Brass: quarry.brass(),
    Marble: quarry.paint({ color: '#fbf3e2', roughness: 0.3, clearcoat: 0.6, envMapIntensity: 0.4 }),
    Onyx: quarry.paint({ color: '#120c12', roughness: 0.08, clearcoat: 1, envMapIntensity: 0.9 }),
    Glint: quarry.paint({ color: '#fff7e2', roughness: 0.2, emissive: '#fff2d0', emissiveIntensity: 0.35 }),
    Vial: quarry.paint({ color: '#b8e04a', roughness: 0.08, clearcoat: 1, emissive: '#7fae18', emissiveIntensity: 0.35, baked: false }),
  });
  const part = (name: string) => figure.getObjectByName(name)!;
  const [jacket, bubble] = [part('Jacket'), part('Bubble')];
  const digit = new THREE.Group();
  const mouth = new THREE.Group();
  mouth.position.copy(MOUTH);
  for (const name of ['Mouth', 'Vial', 'Bubble']) {
    part(name).position.sub(MOUTH);
    mouth.add(part(name));
  }
  const eyes = ['L', 'R'].map((side) => ({ ball: part(`Eye${side}`), lid: part(`Lid${side}`) }));
  digit.add(part('Zero'), part('Face'), mouth, ...eyes.flatMap(({ ball, lid }) => [ball, lid]));
  figure.add(digit);
  const landing = dust(quarry, 20, 12);
  landing.mesh.position.y = 1;
  const dressing = dust(quarry, 15, 8, 30, 9);
  dressing.mesh.position.y = 4.6;
  group.add(figure, landing.mesh, dressing.mesh);

  const at = { zero: sung(LINE, 'Zero'), jacket: sung(LINE, 'jacket'), straight: sung(LINE, 'straight'), face: sung(LINE, 'face') };
  const jacketAt = jacket.position.y;

  function show(cue: Cue, drop: number, worn: number, straight: number, tilt: number) {
    digit.position.y = 34 * (1 - drop);
    digit.visible = drop > 0;
    jacket.visible = worn > 0;
    jacket.position.y = jacketAt + 24 * (1 - worn);
    mouth.rotation.z = tilt * 0.2;
    bubble.position.x = -tilt * 0.75 + (1 - straight) * sin(cue.time * 5.2) * 0.12;
    // He looks down at what just landed on him, then straight at you, and does not blink again.
    const down = clamp01(worn * 1.4 - 0.4) * (1 - straight);
    for (const { ball, lid } of eyes) {
      ball.rotation.x = down * 0.55;
      lid.rotation.x = -0.75 + down * 0.7 + straight * 0.86;
    }
  }

  return {
    group,
    play(cue) {
      const { time } = cue;
      const fall = after(time, at.zero - 0.42, 0.42) ** 2;
      const dress = after(time, at.jacket - 0.3, 0.32) ** 2;
      const straight = ease(time, at.straight - 0.1, 0.5);
      const tilt = (0.7 * ease(time, at.zero, 0.2) - 0.35 * ring(time, at.zero, 11, 4)) * (1 - straight) + 0.9 * ring(time, at.jacket, 10, 4) * (1 - straight);
      show(cue, fall, dress, straight, tilt);
      const heavy = 1 - 0.035 * max(0, ring(time, at.jacket, 16, 6));
      digit.scale.set(1, heavy, 1);
      // The coat settles on the shoulders a moment after it hits them.
      jacket.scale.set(1 + 0.05 * ring(time, at.jacket, 14, 6), 1 - 0.06 * ring(time, at.jacket, 14, 6), 1);
      landing.set(time - at.zero);
      dressing.set(time - at.jacket);
    },
    pose(k, cue) {
      show(cue, 1, pop(clamp01(k * 1.6)), clamp01(k * 2 - 1), mix(1, 0, k));
      digit.scale.set(1, 1, 1);
      jacket.scale.set(1, 1 + 0.02 * cue.kick * k, 1);
      landing.set(-1);
      dressing.set(-1);
    },
    dispose() {},
  };
}
