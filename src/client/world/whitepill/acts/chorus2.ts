import * as THREE from 'three';
import { lens, look, PALETTE, release, type MakeAct } from '../act';
import { envelope, ramp, sung, timeOfBar, type Cue } from '../score';
import { fireflies, type Drawing } from '../stage/fireflies';
import { FIELD, formation } from '../stage/formation';
import { clamp01, mix, pop, reflections } from '../stage/kit';
import { perform, type Routine } from '../stage/routine';

const T = {
  start: timeOfBar(69),
  skynet: sung('Skynet woke', 'Skynet', 2),
  folding: sung('Skynet woke', 'folding', 2),
  socks: sung('Skynet woke', 'socks', 2),
  wake: sung('Wake up, babe', 'Wake', 2),
  ending: sung('Wake up, babe', 'ending', 2),
  dropped: sung('Wake up, babe', 'dropped', 2),
  universal: sung('Universal', 'Universal', 2),
  high: sung('Universal', 'high', 2),
  most: sung('The most', 'most', 2),
  outcome: sung('The most', 'outcome', 2),
  kick: timeOfBar(77),
  grow: timeOfBar(79),
  red: sung('Red pill', 'Red', 1),
  blue: sung('Red pill', 'blue', 1),
  im: sung("I'm the white", "I'm", 1),
  smarter: sung('Smarter', 'Smarter', 1),
  love: sung('Smarter', 'love', 1),
  still: sung('Smarter', 'still', 1),
  end: timeOfBar(83),
};

const socks = (c: CanvasRenderingContext2D, x: number) => {
  c.save();
  c.translate(x, 0);
  c.beginPath();
  c.moveTo(-0.17, 0.72);
  c.lineTo(0.15, 0.72);
  c.lineTo(0.13, -0.18);
  c.bezierCurveTo(0.2, -0.36, 0.5, -0.36, 0.5, -0.54);
  c.bezierCurveTo(0.5, -0.7, 0.4, -0.72, 0.3, -0.72);
  c.lineTo(-0.02, -0.72);
  c.bezierCurveTo(-0.24, -0.7, -0.26, -0.46, -0.18, -0.22);
  c.closePath();
  c.stroke();
  for (const y of [0.5, 0.4]) {
    c.beginPath();
    c.moveTo(-0.17, y);
    c.lineTo(0.15, y);
    c.stroke();
  }
  c.restore();
};
const written = (c: CanvasRenderingContext2D, text: string, size: number) => {
  c.save();
  c.scale(0.01, -0.01);
  c.font = `italic ${size}px "Snell Roundhand", "Brush Script MT", Georgia, serif`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.lineWidth = 2;
  c.fillText(text, 0, 0);
  c.strokeText(text, 0, 0);
  c.restore();
};

/** What the fireflies draw over the headliner, one picture per line of the hook. */
const DRAWINGS: readonly Drawing[] = [
  {
    color: '#ff5136',
    draw(c) {
      c.lineWidth = 0.05;
      c.beginPath();
      c.moveTo(-0.95, 0);
      c.quadraticCurveTo(0, 0.85, 0.95, 0);
      c.quadraticCurveTo(0, -0.85, -0.95, 0);
      c.stroke();
      c.beginPath();
      c.arc(0, 0, 0.36, 0, 7);
      c.stroke();
      c.beginPath();
      c.arc(0, 0, 0.14, 0, 7);
      c.fill();
    },
  },
  { color: '#ffb35c', draw: (c) => (socks(c, -0.45), socks(c, 0.4)) },
  { color: '#ff8a5c', draw: (c) => written(c, 'The End', 52), size: 1.35 },
  { color: '#fff0c4', draw: (c) => written(c, 'The Start', 46), size: 1.35 },
  {
    color: PALETTE.gold,
    draw(c) {
      c.lineWidth = 0.05;
      for (const r of [0.85, 0.7]) {
        c.beginPath();
        c.arc(0, 0, r, 0, 7);
        c.stroke();
      }
      c.rotate(0.7);
      c.beginPath();
      c.roundRect(-0.42, -0.18, 0.84, 0.36, 0.18);
      c.moveTo(0, -0.18);
      c.lineTo(0, 0.18);
      c.stroke();
    },
  },
  {
    color: '#ffe2a0',
    size: 1.35,
    draw(c) {
      c.lineWidth = 0.03;
      c.beginPath();
      for (let i = 0; i <= 60; i++) {
        const x = i / 30 - 1;
        c.lineTo(x * 0.98, -0.5 + 1.15 * Math.exp(-x * x * 7));
      }
      c.stroke();
      for (let i = -8; i <= 8; i++) {
        const x = i / 9;
        c.fillRect(x - 0.014, -0.5, 0.028, 1.07 * Math.exp(-x * x * 7));
      }
      c.beginPath();
      c.arc(0, 0.78, 0.06, 0, 7);
      c.fill();
    },
  },
  {
    color: '#ff5f5a',
    size: 1.2,
    draw(c) {
      c.lineWidth = 0.09;
      c.beginPath();
      c.moveTo(0, -0.8);
      c.bezierCurveTo(-1.25, 0.05, -0.75, 0.95, 0, 0.38);
      c.bezierCurveTo(0.75, 0.95, 1.25, 0.05, 0, -0.8);
      c.stroke();
    },
  },
];
/** Tall enough to stand in the word PILL with a foot either side of the seam. */
const GIANT = 30 / 1.8;
/** [when it starts to form, which drawing, how long it takes]. */
const SCRIPT: readonly [number, number, number][] = [
  [T.start - 1, -1, 0.1],
  [T.skynet, 0, 1.1],
  [T.folding - 0.1, 1, 1],
  [T.wake + 0.2, 2, 1.2],
  [T.dropped - 0.25, 3, 0.9],
  [T.universal + 0.2, 4, 1.2],
  [T.most - 0.3, 5, 1.6],
  [T.kick - 0.6, -1, 0.7],
  [T.love - 0.45, 6, 1.1],
];

const ROUTINE: Routine = [
  [0, 'idle', 0.5],
  [T.skynet, 'groove', 0.35],
  [T.wake + 0.2, 'reach', 0.6],
  [T.universal, 'present', 0.6],
  [T.most, 'groove', 0.45],
  [T.kick - 0.1, 'spin', 1],
  [T.grow - 0.2, 'reach', 0.9],
  [T.love - 0.1, 'present', 0.9],
  [timeOfBar(81), 'groove', 1],
  [timeOfBar(82), 'spin', 1],
  [timeOfBar(82.5), 'jump', 1],
];

export const chorus2: MakeAct = (kit) => {
  const { soft, host } = kit;
  const scene = new THREE.Scene();
  const env = reflections(host.renderer, { sky: '#101a3c', horizon: '#3a2f63', ground: '#1a1428', key: '#b9cdf5', strength: 0.35 });
  scene.environment = env.texture;
  scene.fog = kit.colony.fog;
  const pixels = () => host.remaster.sizes().render.height;
  const flies = fireflies(soft ? 2400 : 4200, DRAWINGS, 1.75, pixels);
  const crop = formation(soft ? 700 : 1300);
  const lamp = new THREE.PointLight('#ffc67a', 0, 14, 1.6);
  scene.add(flies.points, crop.lanterns, lamp);
  const grade = look({ bloom: 0.7, bloomThreshold: 1.15, vignette: 0.42, saturation: 1.1 });
  const from = new THREE.Vector3();
  const at = new THREE.Vector3();
  const gaze = new THREE.Vector3();
  const clear = [{ x: 0, z: 0, radius: 1.3 }];
  const middle = new THREE.Vector3();

  function update(cue: Cue) {
    const { time } = cue;
    scene.add(kit.colony.group, kit.performer.group, kit.crowd.group, kit.pyro.group);
    const up = ramp(time, T.kick, T.kick + 1.2);
    const dawn = ramp(time, T.love, T.end);
    const grown = pop(clamp01((time - T.grow + 0.25) / 1.5));
    const giant = time > T.grow - 0.25;
    kit.colony.update(cue, {
      day: mix(0.05, 0.3, dawn),
      gold: 0.35 + 0.4 * dawn,
      wind: 0.25 + 0.3 * up,
      path: 0,
      clear,
      ripple: { x: 0, z: 0, radius: 6 + 95 * (giant ? clamp01((time - T.grow) / 1.6) : cue.phase), strength: giant ? Math.max(cue.kick, 1 - clamp01((time - T.grow) / 1.6)) : 0 },
      mown: { mask: crop.mask, x: 0, z: 0, width: FIELD.width, depth: FIELD.depth, reveal: ramp(time, T.kick - 0.3, T.kick) },
    });
    scene.environmentIntensity = mix(0.35, 0.9, dawn);

    let i = 0;
    while (i < SCRIPT.length - 1 && time >= SCRIPT[i + 1][0]) i++;
    const [began, drawing, takes] = SCRIPT[i];
    clear[0].radius = giant ? 9 : 1.3;
    flies.points.position.set(0, giant ? 51 : 3.75, giant ? -14 : -2.2);
    flies.points.scale.setScalar(giant ? 10.5 : 1);
    flies.points.rotation.y = soft ? 0 : 0.12 * Math.sin(cue.beat * Math.PI * 0.125);
    flies.update(time, SCRIPT[Math.max(0, i - 1)][1], drawing, clamp01((time - began) / takes), ramp(time, T.start - 0.4, T.start + 0.6) * (giant ? 1 + 0.6 * cue.kick : 1 - 0.7 * up));
    flies.points.visible = giant || time < T.kick + 2;
    lamp.position.set(0, 3.4, 0.4);
    lamp.intensity = 2 * (1 - up) * (drawing < 0 ? 0.35 : 1);

    crop.update(time, [ramp(time, T.red - 0.15, T.red + 0.8), ramp(time, T.blue - 0.15, T.blue + 0.8), ramp(time, T.im - 0.1, T.im + 1.5), ramp(time, T.love - 0.2, T.still + 0.3)], 1 + 0.5 * cue.kick, pixels());
    crop.lanterns.visible = time > T.kick - 0.2;

    kit.performer.group.scale.setScalar(mix(1, GIANT, grown));
    kit.performer.group.position.set(0, 0, 0);
    kit.performer.group.rotation.set(0, mix(0.35, 0, up), 0);
    gaze.copy(drawing < 0 ? at.set(0.6, 1.7, 8) : at.set(0, 4, -1.6));
    if (giant) gaze.set(0, 6, 92);
    kit.performer.update(cue, { ...perform(ROUTINE, time), gaze, pill: false });

    // The kick is out, so the crowd keeps time: a light goes up on every hand clap.
    const count = Math.floor(cue.beat) % 4;
    const hands = !cue.driving && count % 2 === 1 ? Math.exp(-3.5 * cue.phase) : 0;
    kit.crowd.update(cue, { shape: 'ring', present: 1, hype: 0.12 + 0.8 * up, lights: time < T.kick ? 0.12 + (soft ? 0.2 : 0.75) * hands : 0.6, clear: 92 });
    kit.pyro.update(cue, {
      beams: mix(0.25, 0.9, giant ? 1 : 0) * up,
      lasers: giant ? 0.22 : 0,
      jets: giant ? 1 : 0,
      confetti: time > T.still ? 0.8 : 0,
      burst: ramp(time, T.grow - 1.3, T.grow - 1),
      since: giant ? T.grow : T.kick,
      colors: [PALETTE.white, PALETTE.gold, PALETTE.poppy, PALETTE.sky],
      center: middle,
      span: giant ? 100 : 120,
      light: 0.25,
    });
    grade.exposure = 1.15 + 0.35 * (soft ? 0 : envelope(time, T.kick - 0.05, T.kick, T.kick + 0.05, T.kick + 0.7));
  }

  return {
    id: 'chorus2',
    scene,
    look: grade,
    update,
    camera(cue, camera) {
      const { time } = cue;
      const quiet = clamp01((time - T.start) / (T.kick - T.start));
      // One held shot, closing in a hand's breadth per bar, until the kick throws it into the sky.
      const a = soft ? 0.12 : mix(-0.2, 0.26, quiet);
      const d = mix(6.6, 5, quiet);
      from.set(Math.sin(a) * d, mix(1.05, 1.3, quiet), Math.cos(a) * d);
      at.set(0, mix(2.15, 2.3, quiet), 0);
      let fov = 48;
      if (time > T.kick) {
        const flight = 1 - (1 - clamp01((time - T.kick) / (timeOfBar(78.5) - T.kick))) ** 3;
        const drift = clamp01((time - timeOfBar(78)) / (T.end - timeOfBar(78)));
        const high = mix(1.25, mix(118, 142, drift), flight);
        from.set(mix(from.x, 0, flight), high, mix(from.z, mix(46, 34, drift), flight));
        at.set(0, mix(2.3, 0, Math.min(1, flight * 1.5)), mix(0, 3, flight));
        fov = mix(48, 52, flight);
        const spin = soft ? 0 : (1 - flight) * 1.1;
        from.applyAxisAngle(camera.up, spin);
      }
      if (time > T.grow) {
        // Down out of the sky as it stands up, then round it while the whole field jumps.
        const fall = 1 - (1 - clamp01((time - T.grow) / (timeOfBar(80.5) - T.grow))) ** 3;
        const orbit = clamp01((time - timeOfBar(80)) / (T.end - timeOfBar(80)));
        const angle = soft ? 0 : mix(-0.35, 0.55, orbit);
        const away = mix(92, 62, orbit);
        middle.set(Math.sin(angle) * away, mix(9, 17, orbit), Math.cos(angle) * away);
        from.lerp(middle, soft ? 1 : fall);
        at.lerp(middle.set(0, mix(31, 28, orbit), 0), soft ? 1 : fall);
        fov = mix(52, 46, fall);
        middle.set(0, 0, 0);
      }
      lens(camera, fov);
      camera.position.copy(from);
      camera.lookAt(at);
    },
    standing: (cue) => (cue.time < T.kick ? { position: new THREE.Vector3(1.6, 0, 5.4), facing: new THREE.Vector3(0, 3, 0), radius: 10, gravity: 9.8 } : null),
    dispose() {
      scene.remove(kit.colony.group, kit.performer.group, kit.crowd.group, kit.pyro.group);
      env.dispose();
      crop.mask.dispose();
      release(scene);
    },
  };
};
