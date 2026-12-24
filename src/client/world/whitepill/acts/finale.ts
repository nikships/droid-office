import * as THREE from 'three';
import { lens, look, PALETTE, release, type MakeAct } from '../act';
import { ramp, sung, timeOfBar, type Cue } from '../score';
import { adrift } from '../stage/adrift';
import { capsule } from '../stage/capsule';
import { coins } from '../stage/coins';
import { endingBoard } from '../stage/flap';
import { flock } from '../stage/flock';
import { clamp01, mix, pop, reflections, seeded } from '../stage/kit';
import { outcome } from '../stage/outcome';
import { perform, type Routine } from '../stage/routine';
import { vessel } from '../stage/vessel';

/** As tall as the sky is deep. */
const GIANT = 150 / 1.8;
const AXIS = 260;
/** In the last shot the headliner is this tall instead, and the colony is something it can hold. */
const HOLDER = 60;

const T = {
  start: timeOfBar(99),
  skynet: sung('Skynet woke', 'Skynet', 3),
  folding: sung('Skynet woke', 'folding', 3),
  wake: sung('Wake up, babe', 'Wake', 3),
  ending: sung('Wake up, babe', 'ending', 3),
  dropped: sung('Wake up, babe', 'dropped', 3),
  universal: sung('Universal', 'Universal', 3),
  high: sung('Universal', 'high', 3),
  most: sung('The most', 'most', 3),
  likely: sung('The most', 'likely', 3),
  outcome: sung('The most', 'outcome', 3),
  out: timeOfBar(107),
  red: sung('Red pill', 'Red', 2),
  blue: sung('Red pill', 'blue', 2),
  im: sung("I'm the white", "I'm", 2),
  white: sung("I'm the white", 'white', 2),
  smarter: sung('Smarter', 'Smarter', 2),
  you: sung('Smarter', 'you,', 2),
  love: sung('Smarter', 'love', 2),
  still: sung('Smarter', 'still', 2),
  end: timeOfBar(111),
};
const INSIDE: Routine = [
  [0, 'float', 0.9],
  [T.wake, 'groove', 1],
  [T.universal, 'present', 1],
  [T.most - 0.3, 'groove', 1],
  [T.outcome - 0.2, 'jump', 1],
];

export const finale: MakeAct = async (kit) => {
  const { soft, host } = kit;
  const scene = new THREE.Scene();
  const env = reflections(host.renderer, { sky: '#6fb6e2', horizon: '#ffe0a8', ground: '#c47a30', key: '#fff3dc' });
  scene.environment = env.texture;

  // Inside: everything the song promised, adrift along the axis.
  const inside = new THREE.Group();
  const colors = host.workers.length ? host.workers.map((w) => w.color) : [PALETTE.poppy, PALETTE.sky, PALETTE.wheat, PALETTE.mint];
  const birds = flock(colors, soft ? 30 : 64, 4.2);
  const board = endingBoard(120);
  board.group.position.set(0, AXIS + 14, 60);
  const income = coins(soft ? 700 : 3400, { inner: 48, outer: 210, rise: 520, size: 3.4 }, 11);
  income.mesh.rotation.x = Math.PI / 2;
  income.mesh.position.set(0, AXIS, -240);
  const bell = outcome(21, 420, 28, 56);
  bell.group.position.set(0, 0, -470);
  const random = seeded(99);
  const loose = Array.from({ length: 14 }, (_, i) => {
    const pill = capsule(i % 2 ? PALETTE.blue : PALETTE.red, i % 2 ? '303' : '101');
    pill.group.scale.setScalar(5 + random() * 7);
    const a = (i / 14) * Math.PI * 2 * 3;
    // The far ones keep wide of the line from the camera to the headliner.
    const r = 60 + 60 * random() + i * 7;
    pill.group.position.set(Math.cos(a) * r, AXIS - 60 - i * 3 + Math.sin(a) * r * 0.8, 170 - i * 34);
    inside.add(pill.group);
    return { group: pill.group, turn: new THREE.Vector3(random() * 6, random() * 6, random() * 6), rate: 0.1 + 0.25 * random() };
  });
  const past = await adrift(host.renderer, host.workers, AXIS - 60, 30, -400);
  inside.add(past.group, birds.mesh, board.group, income.mesh, bell.group);

  // Outside: the colony was the white pill all along.
  const outside = new THREE.Group();
  const ship = vessel();
  const others = [capsule(PALETTE.red, '101'), capsule(PALETTE.blue, '303')];
  const stars = new THREE.Points(
    new THREE.BufferGeometry().setAttribute(
      'position',
      new THREE.Float32BufferAttribute(Array.from({ length: 5000 }, () => new THREE.Vector3(random() - 0.5, random() - 0.5, random() - 0.5).normalize().multiplyScalar(1800).toArray()).flat(), 3),
    ),
    new THREE.PointsMaterial({ color: '#ffe9cf', size: 1.7, sizeAttenuation: false, transparent: true, opacity: 0.85, depthWrite: false }),
  );
  const key = new THREE.DirectionalLight('#ffe3b8', 1.7);
  key.position.set(-40, 50, 60);
  const rim = new THREE.DirectionalLight('#6fb0ff', 1.6);
  rim.position.set(60, 10, -50);
  const fill = new THREE.HemisphereLight('#49508a', '#a8542e', 0.4);
  outside.add(ship.group, ...others.map((o) => o.group), stars, key, rim, fill);
  scene.add(inside, outside);

  const night = new THREE.Color('#0b0a1c');
  const grade = look({ bloom: 0.6, bloomThreshold: 1, vignette: 0.3 });
  const from = new THREE.Vector3();
  const at = new THREE.Vector3();
  const gaze = new THREE.Vector3();
  const pill = new THREE.Vector3();
  const aim = new THREE.Vector3();
  const flight = (time: number) => mix(60, -235, clamp01((time - T.start + 0.6) / (T.out - T.start + 0.6)));

  function update(cue: Cue) {
    const { time } = cue;
    const within = time < T.out;
    inside.visible = within;
    outside.visible = !within;
    scene.add(kit.performer.group, kit.pyro.group);
    if (within) {
      scene.add(kit.colony.group, kit.crowd.group);
      scene.background = null;
      scene.fog = kit.colony.fog;
      kit.colony.update(cue, { day: 0.72, gold: 0.5 + 0.3 * ramp(time, T.most, T.out), wind: 0.8, path: 0, clouds: 0.35, haze: 0.45 });
      scene.environmentIntensity = 0.95;
      const z = flight(time);
      birds.mesh.position.set(0, AXIS - 58, 0);
      // They overtake the camera, then stream away towards the headliner.
      birds.update(cue, z - mix(10, 330, ramp(time, T.start, T.universal)), 52);
      const swing = pop(clamp01((time - T.wake) / 1));
      board.group.visible = time > T.wake && time < timeOfBar(103.5);
      board.group.scale.setScalar(Math.max(0.001, swing));
      board.group.rotation.set(0, (1 - swing) * 1.4, 0.05 * Math.sin(cue.beat * Math.PI * 0.5));
      board.group.position.z = z - 112;
      // It is a hoop by the time you reach it: the board lifts off the flight line after the flap falls.
      board.group.position.y = AXIS - 58 + 210 * ramp(time, T.dropped + 0.5, T.dropped + 1.6);
      board.update(clamp01((time - T.dropped + 0.35) / 0.4));
      past.update(cue, z);
      income.update(time, T.universal - 0.6, T.out);
      for (const { group, turn, rate } of loose) group.rotation.set(turn.x + time * rate, turn.y + time * rate * 0.7, turn.z);
      const climb = 0.3 * ramp(time, T.most - 0.1, T.most + 0.35) + 0.25 * ramp(time, T.likely - 0.1, T.likely + 0.35) + 0.45 * ramp(time, T.outcome - 0.1, T.outcome + 0.5);
      const lift = bell.update(climb, cue.kick * (soft ? 0 : 3));
      kit.performer.group.scale.setScalar(GIANT);
      kit.performer.group.position.set(0, mix(56, 0, ramp(time, T.most - 0.1, T.outcome + 0.5)) + lift, -470);
      kit.performer.group.rotation.set(0, 0, 0);
      gaze.set(0, AXIS - 60, z);
      kit.performer.update(cue, { ...perform(INSIDE, time, 0.7), gaze });
      // While the board is up they keep off the line to it, then off the line to the headliner.
      const facing = board.group.visible ? swing * (1 - ramp(time, T.dropped + 0.5, T.dropped + 1.6)) : 0;
      aim.set(0, 105, -470).lerp(board.group.position, facing);
      kit.crowd.update(cue, { shape: 'float', present: 0.5, hype: 1, lights: 0.5, center: at.set(0, AXIS - 62, 0), clear: 6, tube: 240, lane: { to: aim, radius: 4.5, wide: mix(110, 66, facing) } });
      kit.pyro.update(cue, {
        beams: 0.7,
        lasers: 0.35,
        confetti: 0.35,
        light: 0.9,
        since: T.start,
        burst: ramp(time, T.outcome - 1.3, T.outcome - 1),
        colors: [PALETTE.gold, PALETTE.poppy, PALETTE.white, PALETTE.sky],
        center: pill.set(0, 20, -500),
        span: 260,
        sky: { center: at.set(0, 40, z - 300), span: 165 },
        land: false,
      });
      grade.exposure = 0.92 + 0.08 * cue.kick;
      return;
    }
    kit.colony.group.removeFromParent();
    kit.crowd.group.removeFromParent();
    kit.pyro.group.removeFromParent();
    scene.background = night;
    scene.fog = null;
    scene.environmentIntensity = 0.32;
    kit.performer.group.scale.setScalar(HOLDER);
    kit.performer.group.position.set(0, 0, 0);
    kit.performer.group.rotation.set(0, 0, 0);
    // The headliner studies it, and on "love you" looks up at whoever is watching.
    const up = ramp(time, T.love - 0.15, T.love + 0.35);
    gaze.copy(kit.performer.pill).lerp(at.set(0, 1.6 * HOLDER, 5 * HOLDER), up);
    kit.performer.update(cue, { move: 'present', energy: 0.35, gaze, pill: false });
    pill.copy(kit.performer.pill);
    const size = 0.022 * HOLDER;
    ship.group.position.copy(pill);
    ship.group.scale.setScalar(size);
    ship.group.rotation.set(0.35, 0, -0.5);
    ship.update((time - T.out) * 0.35, 1.5 + 1.4 * ramp(time, T.im, T.white + 0.2));
    others.forEach((other, i) => {
      const side = i ? 1 : -1;
      const hit = ramp(time, (i ? T.blue : T.red) - 0.12, (i ? T.blue : T.red) + 0.12) * (1 - ramp(time, T.im, T.white + 0.3));
      other.group.scale.setScalar(size * 0.8);
      other.group.position.set(pill.x + side * size * mix(i ? 4.9 : 3.6, i ? 13 : 9, ramp(time, T.im, T.you)), pill.y - size * (2.2 + 9 * ramp(time, T.white, T.you)), pill.z - size * 1.5);
      other.group.rotation.set(0.3, side * 0.4, side * -0.35);
      other.cap.position.y = 2.75 + 0.7 * hit;
      other.glow.color.set(i ? '#4aa8ff' : '#ff5a3c').multiplyScalar(0.4 + 3.2 * hit);
    });
    grade.exposure = 1 + 2.2 * (soft ? 0 : 1 - ramp(time, T.out, T.out + 0.45));
  }

  return {
    id: 'finale',
    scene,
    look: grade,
    update,
    camera(cue, camera) {
      const { time } = cue;
      if (time < T.out) {
        const z = flight(time);
        // Weightless: the horizon rolls once with the socks and is level again before there is anything to read.
        const roll = soft ? 0 : Math.PI * 2 * ramp(time, T.start - 0.5, T.wake + 0.2);
        const sway = soft ? 0 : 1;
        camera.position.set(sway * 16 * Math.sin(cue.beat * 0.2), AXIS - 62 + sway * 9 * Math.sin(cue.beat * 0.13), z);
        camera.up.set(Math.sin(roll), Math.cos(roll), 0);
        at.set(0, mix(158, 140, ramp(time, T.most, T.outcome)), -470);
        lens(camera, mix(58, 46, ramp(time, T.wake, T.outcome)));
        camera.lookAt(at);
        return;
      }
      // One pull-back: the pill fills the frame, then the hand that holds it, then the face.
      const size = 0.022 * HOLDER;
      const reveal = ramp(time, T.im + 0.5, T.love + 0.2);
      const near = mix(4.4, 11, ramp(time, T.out, T.im)) * size;
      from.set(pill.x + near * 0.12, pill.y + near * 0.06, pill.z + near);
      from.lerp(at.set(HOLDER * 0.16, HOLDER * 1.6, HOLDER * mix(1.5, 1.12, ramp(time, T.love, T.end))), soft ? ramp(time, T.im + 0.5, T.im + 0.6) : reveal);
      at.copy(pill).lerp(gaze.set(-HOLDER * 0.04, HOLDER * 1.53, 0), reveal * 0.9);
      lens(camera, 38);
      camera.position.copy(from);
      camera.lookAt(at);
    },
    standing: () => null,
    dispose() {
      scene.remove(kit.colony.group, kit.performer.group, kit.crowd.group, kit.pyro.group);
      past.dispose();
      env.dispose();
      release(scene);
    },
  };
};
