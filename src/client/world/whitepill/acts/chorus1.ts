import * as THREE from 'three';
import { lens, look, PALETTE, release, type MakeAct } from '../act';
import { envelope, ramp, sung, timeOfBar, type Cue } from '../score';
import { capsule } from '../stage/capsule';
import { coins } from '../stage/coins';
import { eye } from '../stage/eye';
import { endingBoard } from '../stage/flap';
import { clamp01, mix, pop, reflections, thud } from '../stage/kit';
import { laundry } from '../stage/laundry';
import { outcome } from '../stage/outcome';
import { perform, type Routine } from '../stage/routine';

/** Four storeys tall. */
const GIANT = 30 / 1.8;
const CAPSULE = 8.4;

const T = {
  start: timeOfBar(39),
  skynet: sung('Skynet woke', 'Skynet', 1),
  up: sung('Skynet woke', 'up', 1),
  folding: sung('Skynet woke', 'folding', 1),
  socks: sung('Skynet woke', 'socks', 1),
  wake: sung('Wake up, babe', 'Wake', 1),
  ending: sung('Wake up, babe', 'ending', 1),
  dropped: sung('Wake up, babe', 'dropped', 1),
  universal: sung('Universal', 'Universal', 1),
  high: sung('Universal', 'high', 1),
  income: sung('Universal', 'income', 1),
  most: sung('The most', 'most', 1),
  likely: sung('The most', 'likely', 1),
  outcome: sung('The most', 'outcome', 1),
  red: sung('Red pill', 'Red'),
  blue: sung('Red pill', 'blue'),
  im: sung("I'm the white", "I'm"),
  white: sung("I'm the white", 'white'),
  smarter: sung('Smarter', 'Smarter'),
  love: sung('Smarter', 'love'),
  still: sung('Smarter', 'still'),
  end: timeOfBar(50),
};

/** The headliner's moves, each starting when named. */
const ROUTINE: Routine = [
  [0, 'idle', 0.4],
  [T.up, 'groove', 0.9],
  [T.ending, 'point', 0.9],
  [timeOfBar(42.5), 'groove', 1],
  [T.high, 'present', 0.8],
  [T.most - 0.4, 'groove', 0.8],
  [T.outcome, 'jump', 1],
  [T.red - 0.2, 'reach', 0.8],
  [T.im - 0.1, 'present', 0.7],
];

export const chorus1: MakeAct = (kit) => {
  const { soft, host } = kit;
  const scene = new THREE.Scene();
  const env = reflections(host.renderer, { sky: '#5fa9d8', horizon: '#ffd9a0', ground: '#a8662a', key: '#fff3dc' });
  scene.environment = env.texture;
  scene.fog = kit.colony.fog;

  const set = new THREE.Group();
  const red = capsule(PALETTE.red, '101');
  const blue = capsule(PALETTE.blue, '303');
  for (const [pill, side] of [
    [red, -1],
    [blue, 1],
  ] as const) {
    pill.group.scale.setScalar(CAPSULE);
    pill.group.position.set(side * 34, 0, -12);
  }
  const colors = host.workers.length ? host.workers.map((w) => w.color) : [PALETTE.poppy, PALETTE.sky, PALETTE.wheat, PALETTE.mint];
  const line = laundry(colors, 60, 11.5, 4, 5);
  line.group.position.set(0, 46, -8);
  const board = endingBoard(52);
  const bell = outcome(17, 128, 11, 15);
  bell.group.position.z = 0;
  const income = coins(soft ? 500 : 2600, { inner: 16, outer: 78, rise: 62, size: 0.62 });
  // It sits in the mouth of the colony's own sun, so the machine's eye is the daylight.
  const rise = eye(150);
  rise.mesh.position.set(0, 260, -1600);
  // The sun is behind the headliner, so the stage needs a key of its own.
  const key = new THREE.DirectionalLight('#ffe6c4', 1.1);
  key.position.set(-30, 40, 90);
  set.add(key, key.target, red.group, blue.group, line.group, board.group, bell.group, income.mesh, rise.mesh);
  scene.add(set);

  const grade = look({ bloom: 0.55, bloomThreshold: 1.05, vignette: 0.32 });
  const gaze = new THREE.Vector3();
  // The stage, the bars either side of it, and both capsules.
  const clear = [-52, -39, -26, -13, 0, 13, 26, 39, 52].map((x) => ({ x, z: x === 0 ? 2 : -6, radius: x === 0 ? 13 : 11 }));
  const from = new THREE.Vector3();
  const at = new THREE.Vector3();
  const star = new THREE.Vector3();
  let lift = 0;

  function update(cue: Cue) {
    const { time } = cue;
    scene.add(kit.colony.group, kit.performer.group, kit.crowd.group, kit.pyro.group);
    const open = ramp(time, T.skynet - 0.1, T.up + 0.3) * (1 - 0.85 * envelope(time, T.folding - 0.25, T.folding - 0.12, T.folding, T.folding + 0.18));
    const gold = ramp(time, T.folding, T.socks + 0.5);
    rise.update(open, gold, cue.kick);
    const morning = ramp(time, T.most, T.outcome + 0.6);
    const white = envelope(time, T.im - 0.1, T.white + 0.2, T.end + 1, T.end + 2);
    kit.colony.update(cue, {
      day: mix(mix(mix(0.16, 0.5, gold), 0.78, morning), 0.26, white),
      gold: mix(0.35, 0.8, gold),
      wind: 0.35 + 0.3 * cue.bass,
      path: 0,
      clear,
      ripple: { x: 0, z: 0, radius: 24 + 90 * cue.phase, strength: cue.kick },
    });
    scene.environmentIntensity = mix(mix(0.3, 0.85, gold), 0.4, white);

    line.update(cue, ramp(time, T.folding, T.socks + 0.25), ramp(time, T.up, T.folding) * (1 - ramp(time, T.wake - 0.5, T.wake + 0.3)));

    // The board stands up out of the wheat on "wake up" and bows out before the money.
    const stand = pop(clamp01((time - T.wake + 0.35) / 0.9)) * (1 - ramp(time, timeOfBar(43), timeOfBar(43.02)));
    board.group.visible = stand > 0.001;
    board.group.position.set(0, mix(-20, 47, stand), -24);
    board.update(thud(clamp01((time - T.dropped + 0.42) / 0.42) + Math.max(0, time - T.dropped) * 1.4));

    income.update(time, T.universal - 0.3, T.most, ramp(time, T.universal, T.income) * 0.6 + 0.4);

    // Each lyric word is one step of the climb; the curve finishes on "outcome".
    const climb = 0.24 * ramp(time, T.most - 0.1, T.most + 0.3) + 0.24 * ramp(time, T.likely - 0.1, T.likely + 0.35) + 0.52 * ramp(time, T.outcome - 0.12, T.outcome + 0.5);
    lift = bell.update(climb, cue.kick * (soft ? 0 : 1));

    const twist = (pill: typeof red, word: number, side: number) => {
      const hit = envelope(time, word - 0.12, word + 0.1, T.white, T.white + 0.6);
      pill.cap.position.y = 2.75 + 0.9 * pop(clamp01((time - word + 0.1) / 0.5)) * hit;
      pill.group.rotation.set(0, side * 0.5 + (soft ? 0 : 0.25 * Math.sin(cue.beat * Math.PI * 0.25)), side * (-0.05 - 0.07 * hit));
      pill.glow.color.set(side < 0 ? '#ff5a3c' : '#4aa8ff').multiplyScalar(0.8 + 2.4 * hit + cue.kick * hit);
      pill.group.position.y = -52 * (1 - pop(clamp01((time - T.start) / 1.4))) + 0.5 * cue.kick;
    };
    twist(red, T.red, -1);
    twist(blue, T.blue, 1);

    const act = perform(ROUTINE, time);
    const entrance = pop(clamp01((time - T.start + 0.3) / 1.6));
    kit.performer.group.scale.setScalar(GIANT);
    kit.performer.group.position.set(0, mix(-34, 0, entrance) + lift, 0);
    kit.performer.group.rotation.set(0, 0, 0);
    if (time > T.red - 0.2 && time < T.im) gaze.set(time < T.blue - 0.1 ? -34 : 34, 34, 0);
    else gaze.set(0, 12, 90);
    kit.performer.update(cue, { ...act, gaze, pill: time > T.im - 0.2 });
    star.copy(kit.performer.group.position);
    kit.performer.group.updateMatrixWorld();

    kit.crowd.update(cue, { shape: 'field', present: 1, hype: 0.35 + 0.65 * ramp(time, T.up, T.socks), lights: white * 0.7, center: set.position, clear: 24 });
    kit.pyro.update(cue, {
      beams: 0.55 + 0.45 * white,
      jets: ramp(time, T.dropped - 0.05, T.dropped) * (1 - white),
      confetti: time > T.outcome ? 1 : 0,
      since: T.outcome,
      colors: [PALETTE.gold, PALETTE.poppy, PALETTE.white, PALETTE.sky],
      center: set.position,
      span: 90,
      light: 0.6,
    });
    grade.exposure = 0.88 + 0.12 * cue.kick * (soft ? 0 : 1) - 0.18 * white;
    grade.split = soft ? 0 : 5 * envelope(time, T.dropped - 0.02, T.dropped, T.dropped + 0.05, T.dropped + 0.35);
    grade.saturation = 1.12;
  }

  return {
    id: 'chorus1',
    scene,
    look: grade,
    update,
    camera(cue, camera) {
      const { time } = cue;
      // Drawn as one shot per lyric line, each cut or landing on the bar before it.
      const through = (a: number, b: number) => (soft ? 0.5 : clamp01((time - timeOfBar(a)) / (timeOfBar(b) - timeOfBar(a))));
      const eased = (x: number) => x * x * (3 - 2 * x);
      let fov = 40;
      if (time < timeOfBar(41)) {
        // From between the wheat ears up the length of the headliner, with the eye behind its head.
        const k = eased(through(39, 41));
        from.set(mix(-7, 0, k), mix(1.6, 7, k), mix(66, 84, k));
        at.set(0, mix(13, 24, k), 0);
        fov = 46;
      } else if (time < timeOfBar(43)) {
        const k = eased(through(41, 43));
        from.set(mix(12, 4, k), mix(16, 20, k), mix(104, 94, k));
        at.set(0, mix(29, 31, k), -14);
        fov = 42;
        // The board lands and the ground answers.
        if (!soft) at.y += 1.5 * Math.exp(-6 * Math.max(0, time - T.dropped)) * Math.sin((time - T.dropped) * 34) * (time > T.dropped ? 1 : 0);
      } else if (time < timeOfBar(45)) {
        // Climbing with the money.
        const k = through(43, 45);
        const a = mix(0.95, 0.35, k);
        from.set(Math.sin(a) * 62, mix(5, 44, eased(k)), Math.cos(a) * 62);
        at.set(0, mix(14, 26, k), 0);
        fov = 44;
      } else if (time < timeOfBar(46.75)) {
        const k = eased(through(45, 46.6));
        from.set(mix(-10, 6, k), mix(4.2, 9, k), mix(92, 104, k));
        at.set(0, mix(17, 27, k), 0);
        fov = 47;
      } else if (time < timeOfBar(48.75)) {
        // Left on red, right on blue, home on white.
        const l = ramp(time, T.red - 0.25, T.red + 0.2) * (1 - ramp(time, T.blue - 0.25, T.blue + 0.2));
        const r = ramp(time, T.blue - 0.25, T.blue + 0.2) * (1 - ramp(time, T.im - 0.1, T.white));
        const pan = soft ? 0 : r - l;
        from.set(pan * 9, 13, 74 - 12 * ramp(time, T.im, T.white));
        at.set(pan * 19, mix(33, 40, ramp(time, T.im, T.white)), 0);
        fov = 47;
      } else {
        // Face to face, then into the pill it is holding out.
        const k = eased(through(48.75, 49.75));
        const p = kit.performer.pill;
        from.set(mix(3, p.x, k), mix(star.y + 25, p.y, k), mix(34, p.z + 2, k ** 1.4));
        at.set(mix(0, p.x, k), mix(star.y + 25.5, p.y, k), mix(0, p.z, k));
        fov = 40;
      }
      lens(camera, fov);
      camera.position.copy(from);
      camera.lookAt(at);
    },
    standing: () => ({ position: new THREE.Vector3(6, 0, 46), facing: new THREE.Vector3(0, 20, 0), radius: 26, gravity: 9.8 }),
    dispose() {
      scene.remove(kit.colony.group, kit.performer.group, kit.crowd.group, kit.pyro.group);
      env.dispose();
      release(scene);
    },
  };
};
