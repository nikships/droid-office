import * as THREE from 'three';
import { look, type MakeAct } from '../act';
import { type Cue, ramp, sung, timeOfBar } from '../score';
import { buildButtons } from '../wire/buttons';
import { type Knock, shiver, train } from '../wire/mind';
import { FALL, outside } from '../wire/outside';
import { buildStudio } from '../wire/studio';

const ASK = "It looks like you're trying to go outside";
const HELP = 'Would you like help';
const T = {
  sits: sung(ASK, 'looks'),
  room: sung(ASK, 'trying'),
  leaves: sung(ASK, 'go'),
  out: sung(ASK, 'outside'),
  knot: timeOfBar(19) + 0.55,
  silence: timeOfBar(20),
  would: sung(HELP, 'Would'),
  you: sung(HELP, 'you'),
  like: sung(HELP, 'like'),
  help: sung(HELP, 'help'),
  press: timeOfBar(20.75),
  end: timeOfBar(21),
} as const;
/** The clicks on beats 2 and 4, and then the one hit that matters. */
const KNOCKS: readonly Knock[] = [...[17, 18, 19].flatMap((bar) => [0.25, 0.75].map((beat) => ({ at: timeOfBar(bar + beat), force: 0.5 }))), { at: T.press, force: 1.5 }];

/** Up like something let go under water: quick, a little too far, and still. */
const surface = (time: number, at: number, soft: boolean) => {
  const x = Math.max(0, time - at) / 0.34;
  return soft ? ramp(x, 0, 1) : 1 - Math.exp(-5 * x) * Math.cos(5.2 * x);
};

export const help: MakeAct = (kit) => {
  const scene = new THREE.Scene();
  const studio = buildStudio({ paper: '#f4f8fd', dusk: '#cfdff4', shadow: '#1c3a78', warm: 0 }, FALL);
  const buttons = buildButtons(studio, { top: '#0560c8', bottom: '#12bfae', glow: '#8effe2' });
  scene.add(studio.group, buttons.group);
  const shapes = outside();
  const think = train(shapes.line, [
    { to: shapes.working, start: T.sits - 0.35, land: T.sits + 0.3, from: 0.5, spread: 0.5, hop: 0.1 },
    { to: shapes.room, start: T.room - 0.15, land: T.room + 0.6, from: 0.42, spread: 0.9 },
    { to: shapes.outside, start: T.leaves - 0.1, land: T.out + 0.3, from: 0.4, spread: 0.7 },
    { to: shapes.knot, start: T.knot, land: T.knot + 0.75, from: 0.5, spread: 0.4, forward: 0.3 },
    { to: shapes.line, start: T.silence - 0.26, land: T.silence, from: 0.5, spread: 0.2, spring: 0 },
    { to: shapes.answers, start: T.like - 0.05, land: T.help + 0.05, from: 0.5, spread: 0.3, forward: 0.35 },
    { to: shapes.pressed, start: T.press - 0.03, land: T.press + 0.07, spread: 0, spring: 0.05 },
  ]);
  const grade = look({ bloom: 0.3, bloomThreshold: 1.3, vignette: 0.1, saturation: 1.08, exposure: 1.18 });

  return {
    id: 'help',
    scene,
    look: grade,
    update(cue: Cue) {
      const { time, soft } = cue;
      const { pluck, glint } = shiver(KNOCKS, time, soft);
      think(studio.places, time, soft, pluck);
      studio.glint.fromArray(glint);
      const down = ramp(time, T.press - 0.03, T.press + 0.07);
      const since = Math.max(0, time - T.press);
      const { uPulse, uPulseColor } = studio.uniforms;
      uPulse.value.set(-1.525, 0, since * 26, down * (soft ? 0.25 : 1));
      uPulseColor.value.set('#4dffd0');
      buttons.update(
        [
          { up: surface(time, T.would, soft), down, lit: down * (soft ? 0.5 : 0.55 + since * since * 14) },
          { up: surface(time, T.you, soft), down: 0, lit: 0 },
        ],
        time,
      );
      studio.light(kit.host.renderer);
    },
    spawn: () => ({ at: new THREE.Vector3(-0.4, 0, 6.2) }),
    focus: ({ time }, out) => out.set(0, time < T.room ? 0.9 : 1.5, 0),
    venue: () => ({ ground: () => 0, bounds: { x: 0, z: 2, radius: 11 }, solids: [{ x: 0, z: -0.4, half: [1.6, 0.35], top: 0.5 }] }),
    dispose() {
      buttons.dispose();
      studio.dispose();
      scene.clear();
    },
  };
};
