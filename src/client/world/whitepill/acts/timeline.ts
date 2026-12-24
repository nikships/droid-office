import * as THREE from 'three';
import { PaintBox, painted } from '../abundance/paint';
import { Troupe } from '../abundance/troupe';
import { lens, look, type MakeAct, release } from '../act';
import { beatAt, type Cue, ramp, sung } from '../score';
import { clamp01, mix, pop } from '../stage/kit';
import { buildGraph, TOP } from '../timeline/graph';
import { buildLabels } from '../timeline/labels';

const COME = beatAt(sung('Darkest timeline', 'come'));
const MINE = beatAt(sung('Darkest timeline', 'mine'));
const BABY = beatAt(sung("Don't worry", 'baby'));
const ALIGNED = beatAt(sung("Don't worry", 'aligned'));
const START = 262;
const RIDE = 264;
const LINE = 270;

const { sin, PI } = Math;
const ease = (k: number) => k * k * (3 - 2 * k);

export const timeline: MakeAct = (kit) => {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#010204');
  const graph = buildGraph();
  const labels = buildLabels(graph.curve);

  // What the good branch leads to: one white pill, with someone on it who has been keeping your place.
  const box = new PaintBox(kit.host.renderer);
  const troupe = new Troupe(box, [kit.host.workers[0]?.color ?? '#f28c28']);
  const shell = new THREE.CapsuleGeometry(0.8, 2.3, 24, 48).rotateZ(PI / 2);
  const pill = new THREE.Mesh(painted(shell, ['#fffaf0', 0.22, 0, 0.16, 0.03]), box.paint());
  shell.dispose();
  const end = graph.curve.getPointAt(1);
  const perch = new THREE.Group();
  perch.add(pill, troupe.mesh);
  perch.position.copy(end).y += 0.7;
  const sun = new THREE.DirectionalLight('#ffd9a0', 2.6);
  sun.position.set(-6, 8, 12);
  const sky = new THREE.HemisphereLight('#ffcf8f', '#3a1c10', 0.9);
  scene.add(graph.group, labels.group, perch, sun, sky, sun.target);
  sun.target.position.set(0, 0, 0);

  const grade = look({ bloom: 0.55, bloomThreshold: 0.95, saturation: 1.08, vignette: 0.4 });
  const rider = new THREE.Vector3();
  const aim = new THREE.Vector3();
  const head = new THREE.Vector3();
  const travel = (beat: number) => mix(0.07, 0.93, ease(clamp01((beat - RIDE) / (LINE - RIDE - 0.4))));
  const lit = (beat: number) => (beat < COME - 0.2 ? 0 : Math.min(1, mix(0, travel(beat) + 0.17, ramp(beat, COME - 0.2, COME + 0.9))));

  return {
    id: 'timeline',
    scene,
    look: grade,
    update(cue: Cue) {
      const { beat } = cue;
      const gold = lit(beat);
      const align = clamp01((beat - ALIGNED + 0.42) / 0.75);
      const dusk = 1 - 0.93 * ramp(beat, 271.5, 272.1);
      graph.pose(cue.time, gold, align, dusk);
      graph.curve.getPointAt(gold, head);
      head.x += 0.2;
      head.y += 1.0;
      head.z += 0.8;
      const riding = beat < LINE;
      const arrived = ramp(beat, 267.5, 268);
      labels.pose(head, riding ? pop(clamp01((beat - MINE + 0.35) / 0.5)) * (1 - arrived) : 0, riding ? 1 : 0, riding ? ramp(beat, COME, COME + 0.6) : 0, beat < RIDE ? 1 : 0);
      perch.visible = riding && gold > 0.7;
      const bob = 0.05 * sin(beat * PI);
      pill.position.y = bob;
      pill.rotation.z = 0.03 * sin(beat * PI * 0.5);
      const wave = sin(beat * PI * 2);
      const hello = ramp(beat, BABY - 1.2, BABY - 0.4);
      troupe.pose(0, {
        at: [0.1, 0.8 + bob, 0],
        scale: 1.25,
        armL: [-0.2, 0, -0.2],
        armR: [mix(-0.2, -0.3, hello), 0, mix(0.2, 2.5 + 0.22 * wave, hello)],
        elbowR: [0, 0, 0.35 * wave * hello],
        head: [0.22, 0, 0.1 * wave * hello],
        eyes: 1,
        smile: 1.2,
        rotor: beat * 0.25,
      });
      grade.exposure = 1;
      grade.bloom = mix(0.55, 0.4, align);
    },
    camera(cue: Cue, camera) {
      const { beat } = cue;
      if (beat < RIDE) {
        // From one bad merge to all of them.
        const k = clamp01((beat - START + 0.9) / (RIDE - START + 0.9));
        const back = k ** 2.6;
        camera.position.set(0, mix(13.4, 21, back), mix(37.5, 63, back));
        aim.set(0, mix(13.4, 22.5, back), 0);
        lens(camera, 44);
      } else if (beat < LINE) {
        const p = travel(beat);
        const land = ease(clamp01((beat - 267.6) / 1.9));
        graph.curve.getPointAt(p, rider);
        const swing = cue.soft ? 0 : sin((beat - RIDE) * 0.8) * 1.1;
        camera.position.set(rider.x + mix(swing, -1.6, land), rider.y + mix(-0.6, 1.9, land), rider.z + mix(8.4, 8.2, land));
        graph.curve.getPointAt(Math.min(1, p + 0.09), aim);
        aim.y += mix(0.4, 0.9, land);
        aim.x = mix(aim.x, rider.x, 0.4);
        lens(camera, mix(cue.soft ? 46 : 54, 40, land));
      } else {
        const k = (beat - LINE) / 2;
        camera.position.set(0, TOP / 2, mix(58, 55, cue.soft ? 0 : ease(clamp01(k))));
        aim.set(0, TOP / 2, 0);
        lens(camera, 44);
      }
      camera.lookAt(aim);
    },
    dispose() {
      troupe.dispose();
      box.dispose();
      release(scene);
    },
  };
};
