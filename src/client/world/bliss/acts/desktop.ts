import * as THREE from 'three';
import { photograph } from '../../concert/focus';
import { lens, look, release, type MakeAct } from '../act';
import { buildKeyboard, KEYS, keyNamed, TOP, TRAVEL } from '../desk/keyboard';
import { loadParts, reflections } from '../desk/kit';
import { buildMouse } from '../desk/mouse';
import { buildSet, EDGE } from '../desk/set';
import { beatAt, envelope, ramp, sung, timeOfBar, timeOfBeat, type Cue } from '../score';

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const { lerp, clamp } = THREE.MathUtils;

/** Beat zero of the act. */
const ONE = 16;
/** One key a beat. From the second one it is typing. */
const STEPS = ['space', 'H', 'I', 'space', 'B', 'L', 'I', 'S', 'S'] as const;
const FIRST = ONE - 1;
const SPELLS = STEPS.indexOf('B');
const LET = sung('Let go', 'Let');
const GO = sung('Let go', 'go');
const MOUSE = sung('Let go', 'mouse');
const TAKE = sung('Let go', 'take');
const TUG = timeOfBar(7);
const RIDE = timeOfBar(8);
const JUMP = timeOfBar(8.5);
const LEAP = timeOfBeat(31);

const steps = STEPS.map((label, i) => ({ key: keyNamed(label), beat: FIRST + i }));
const land = (i: number) => {
  const { x, z, units } = KEYS[steps[clamp(i, 0, steps.length - 1)].key];
  return v(units > 5 ? (i <= 0 ? -0.55 : 0.2) : x, 0, z - 0.06);
};
/** How far down the key under the feet is, `f` beats after they landed on it. */
const pressed = (f: number) => (f < -0.04 ? 0 : ramp(f, -0.04, 0.03) * (1 - ramp(f, 0.24, 0.42)));

const typed = (beat: number) =>
  steps
    .filter((step) => beat > step.beat - 0.02)
    .map((_, i) => (STEPS[i] === 'space' ? ' ' : STEPS[i].toLowerCase()))
    .join('')
    .trimStart();

function hop(beat: number, soft: boolean) {
  const i = clamp(Math.floor(beat) - FIRST, 0, steps.length - 1);
  const f = beat - (FIRST + i);
  const [a, b] = [land(i), land(i + 1)];
  const q = clamp((f - 0.24) / 0.76, 0, 1);
  const far = a.distanceTo(b);
  const at = a.lerp(b, q);
  at.y = TOP - TRAVEL * pressed(f) + 4 * q * (1 - q) * (0.12 + 0.2 * far) * (soft ? 0.5 : 1);
  return { at, i, q, far };
}

/** How he comes in: where he stands, his pose and the camera on him. `logon` plays the same moments on a laptop, so the mix between them is one shot. */
export function entrance(cue: Cue) {
  const { at, i, q, far } = hop(cue.beat, cue.soft);
  // The longest leap of all is worth a spin.
  const twirl = i === STEPS.lastIndexOf('I') && !cue.soft ? Math.PI * 2 * ramp(q, 0, 1) : 0;
  const lean = land(i + 1).x - land(i).x;
  const yaw = lerp(0.35, 0.12, ramp(cue.beat, 19.5, 20.5)) + twirl + 0.5 * Math.sign(lean) * Math.min(1, far) * Math.sin(Math.PI * q) * (twirl ? 0 : 1);
  const k = cue.soft ? 0.5 : clamp((cue.time - timeOfBar(5) + 0.9) / (timeOfBar(6) - timeOfBar(5) + 0.9), 0, 1);
  const up = cue.soft ? 0.15 : 0.55 * (at.y - TOP);
  return {
    at,
    from: land(0).setY(TOP),
    yaw,
    pose: { move: 'jump', was: 'groove', blend: ramp(cue.beat, ONE - 1.4, ONE - 0.9), energy: 0.9 } as const,
    eye: v(lerp(1.9, 1.5, k), 0.62 + 0.4 * up, lerp(4.6, 4.2, k)),
    target: v(lerp(0.1, 0.3, k), 1.0 + up, 0.3),
    fov: 38,
  };
}

const PEN = v(6.7, 0, 1.0);
/** It is hauled in a beat at a time, and on the word it takes nearly all of that back. */
const HEAVES = [24, 25, 26, 27].map(timeOfBeat);
const hauled = (time: number) => HEAVES.reduce((sum, at) => sum + 0.34 * ramp(time, at - 0.02, at + 0.16), 0);
const strain = (time: number) => HEAVES.reduce((sum, at) => sum + envelope(time, at - 0.08, at + 0.04, at + 0.1, at + 0.34), 0);

/** The mouse from the moment it is ridden: a gallop along the front of the desk, a leap, and the air. */
function gallop(time: number, soft: boolean) {
  const speed = 11.6;
  const start = -5.9;
  const t = time - RIDE;
  const fly = time - LEAP;
  const lift = EDGE - 0.35;
  // It hangs at the top of the leap on the bar line.
  const air = Math.max(0, fly);
  const x = fly < 0 ? lift + fly * speed : lift + speed * (0.62 * (1 - Math.exp(-air / 0.62)));
  const beat = beatAt(time);
  const stride = beat * 2;
  const f = stride - Math.floor(stride);
  const bound = soft ? 0.05 : 0.2;
  const y = fly < 0 ? bound * 4 * f * (1 - f) : 3.3 * air - 2.6 * air * air;
  const rear = fly < 0 ? (soft ? 0.05 : 0.2) * Math.cos(Math.PI * 2 * f) : 0.42 * Math.exp(-air * 1.2) - 0.16 * air;
  return { at: v(Math.max(start, x) - 0.9, Math.max(0, y), 2.75 + 0.22 * Math.sin(t * 2.4)), rear, roll: (soft ? 0.03 : 0.1) * Math.sin(Math.PI * stride), fly, f };
}

export const desktop: MakeAct = async ({ host, performer, soft }) => {
  const world = new THREE.Scene();
  const parts = await loadParts();
  const set = buildSet(parts, soft);
  const keyboard = buildKeyboard(parts);
  const mouse = buildMouse(set);
  world.add(set.group, keyboard.group);
  const light = reflections(host.renderer);
  world.environment = light.texture;
  world.environmentIntensity = 0.75;
  const camera = photograph(host, world);
  const grade = look({ bloom: 0.5, bloomThreshold: 1.15, saturation: 1.1, vignette: 0.42, exposure: 1.05 });
  const saddle = new THREE.Quaternion();
  const shot = { aperture: 1, tilt: 0, hold: 0.3 };
  const gaze = v(0, 0, 0);
  const point = v(0, 0, 0);

  function dance(cue: Cue) {
    const { at, yaw, pose } = entrance(cue);
    const { group } = performer;
    group.position.copy(at);
    group.rotation.set(0, yaw, 0);
    group.scale.setScalar(1);
    performer.update(cue, { ...pose, room: 0.5, sun: 0.75 });
    mouse.pose({ at: PEN.clone().add(v(2.26, 0, 0)), yaw: -Math.PI / 2, warmth: 1, fury: 0.02 + 0.1 * ramp(cue.time, LET - 1.2, LET) * (0.5 + 0.5 * Math.sin(cue.time * 9)) });
    set.tail.through([mouse.nose, v(4.6, 0.06, 1.0), v(3.8, 0.06, 1.7), v(3.5, 0.06, 0.6), v(3.7, 0.06, -1.6), v(2.4, 0.06, -2.8), v(0, 0.06, -3.4)]);
  }

  function rope(cue: Cue) {
    const { time } = cue;
    const quiet = cue.soft ? 0.35 : 1;
    const wake = ramp(time, LET - 0.06, LET + 0.08);
    const lunge = envelope(time, GO - 0.03, GO + 0.13, GO + 0.34, MOUSE - 0.05);
    const buck = envelope(time, MOUSE - 0.1, MOUSE + 0.14, MOUSE + 0.36, MOUSE + 0.56);
    const kick = time > MOUSE + 0.5 ? Math.exp(-7 * (time - MOUSE - 0.5)) * Math.sin((time - MOUSE - 0.5) * 24) : 0;
    const shiver = 0.012 * Math.sin(time * 70) * wake * quiet;
    mouse.pose({
      at: PEN.clone().add(v(2.26 - hauled(time) + 0.3 * lunge + 0.7 * buck, 0, shiver)),
      yaw: -Math.PI / 2 + (0.16 * lunge - 0.1 * buck) * quiet,
      rear: (0.14 * lunge + 0.72 * buck + 0.12 * Math.abs(kick)) * quiet,
      roll: 0.12 * Math.sin(time * 9) * buck * quiet,
      fury: wake * (0.45 + 0.25 * lunge + 0.5 * buck),
      flare: Math.max(0.35 * lunge, buck) + 0.3 * Math.abs(kick),
      wheel: time * 14 * wake,
      warmth: 1 - ramp(time, TUG, MOUSE + 0.1),
    });
    // It digs in, is dragged, and then runs up the slack and jumps.
    const vault = clamp((time - (TAKE - 0.05)) / (RIDE - TAKE + 0.05), 0, 1);
    const heave = strain(time);
    const stand = v(3.85 - 0.12 * heave + 0.2 * lunge + 0.7 * buck, 0, 1.0);
    const { group } = performer;
    const ground = stand.clone();
    group.position.copy(ground.lerp(v(6.55, 0.62, 1.0), ramp(vault, 0, 1)));
    group.position.y += 1.7 * vault * (1 - vault) * (1 - 0.3 * vault);
    group.rotation.set((-0.16 - 0.16 * heave - 0.2 * buck) * (1 - ramp(vault, 0, 0.3)), Math.PI / 2, 0, 'YXZ');
    group.scale.setScalar(1);
    group.updateMatrixWorld(true);
    const [near, far] = [group.localToWorld(v(0.03, 1.02, 0.52)), group.localToWorld(v(-0.03, 0.99, 0.36))];
    const hold = 1 - ramp(vault, 0.05, 0.3);
    performer.update(cue, {
      move: vault > 0 ? 'jump' : 'haul',
      was: 'haul',
      blend: ramp(vault, 0, 0.25),
      energy: 1,
      room: 0.5,
      storm: 0.55 * buck,
      sun: 0.5 + 0.5 * vault,
      gaze: gaze.copy(mouse.nose),
      touch: [
        { hand: 'left', at: near, amount: hold, grip: 1 },
        { hand: 'right', at: far, amount: hold, grip: 1 },
      ],
    });
    const taut = Math.min(1, Math.max(lunge, buck, heave));
    const held = performer.hands.left.clone().lerp(v(4.9, 0.06, 1.25), 1 - hold);
    const middle = mouse.nose.clone().lerp(held, 0.5);
    middle.y = Math.max(0.06, middle.y - 0.42 * (1 - taut) + 0.02);
    set.tail.through([
      mouse.nose,
      middle,
      held,
      performer.hands.right.clone().lerp(v(4.3, 0.06, 0.8), 1 - hold),
      v(3.0 + 0.4 * taut, lerp(0.06, 0.5, hold), 1.15),
      v(2.95, 0.06, 1.75),
      v(3.55, 0.06, 2.15),
      v(3.9, 0.06, 1.6),
      v(3.3, 0.06, 1.3),
      v(3.3, 0.06, -0.8),
      v(2.4, 0.06, -2.8),
      v(0, 0.06, -3.4),
    ]);
    keyboard.press((_, i) => [0, lit(cue.beat, i)]);
  }

  function run(cue: Cue) {
    const { at, rear, roll, fly, f } = gallop(cue.time, cue.soft);
    mouse.pose({ at, yaw: Math.PI / 2, rear, roll, fury: 0.85 + 0.15 * cue.voice, flare: fly > 0 ? 0.9 : 0.25 + 0.5 * f, wheel: -cue.time * 30 });
    const { group } = performer;
    mouse.saddle.getWorldPosition(group.position);
    mouse.saddle.getWorldQuaternion(saddle);
    group.quaternion.copy(saddle);
    group.scale.setScalar(1);
    group.updateMatrixWorld(true);
    performer.update(cue, { move: 'ride', energy: fly > 0 ? 0.55 : 1, room: 0.5, sun: 1, touch: { hand: 'left', at: group.localToWorld(point.set(0.02, 0.36, 0.42)), amount: 1, grip: 1 } });
    const hand = performer.hands.left;
    const loop = mouse.body.localToWorld(v(0.16, 0.6, 1.12));
    const back = (distance: number, y: number, side: number) => v(at.x - distance, Math.max(0.06, at.y * Math.exp(-distance * 0.35) + y), at.z + side + 0.35 * Math.sin(cue.time * 11 - distance * 1.5) * Math.min(1, distance * 0.3));
    set.tail.through([
      mouse.nose,
      mouse.body.localToWorld(v(0.05, 0.27, 1.34)),
      loop,
      hand.clone(),
      mouse.body.localToWorld(v(0.42, 0.72, -0.55)),
      back(0.7, 0.42, 0.42),
      back(2.2, 0.2, 0.3),
      back(4.2, 0.1, 0.1),
      back(6.6, 0.05, -0.2),
      back(9.4, 0, 0),
    ]);
    keyboard.press((_, i) => [0, lit(cue.beat, i)]);
  }

  /** A key flares when it is stood on. The ones that spell the word stay lit. */
  function lit(beat: number, key: number) {
    let most = 0;
    steps.forEach((step, i) => {
      const age = beat - step.beat;
      if (step.key === key && age > -0.04) most = Math.max(most, 1.35 * Math.exp(-2.6 * Math.max(0, age - 0.95)), i >= SPELLS ? 0.8 : 0);
    });
    return most;
  }
  function type(cue: Cue) {
    const { i, q } = hop(cue.beat, cue.soft);
    const since = cue.beat - (FIRST + i);
    const under = KEYS[steps[i].key];
    keyboard.press((key, n) => {
      // Each landing sends a ring of light out through the keys round it.
      const away = Math.hypot(key.x - (under.units > 5 ? performer.group.position.x : under.x), key.z - under.z);
      const ring = Math.exp(-(((away - since * 2.6) / 0.3) ** 2)) * Math.exp(-2.4 * since) * (since > 0 ? 0.42 : 0);
      return [n === steps[i].key ? pressed(since) : 0, Math.max(lit(cue.beat, n), ring * (q < 1 ? 1 : 0))];
    });
  }

  return {
    id: 'desktop',
    scene: camera.scene,
    look: grade,
    update(cue) {
      world.add(performer.group);
      set.update(cue.time);
      set.monitor.show(typed(cue.beat), cue.beat);
      if (cue.time < TUG) {
        dance(cue);
        type(cue);
      } else if (cue.time < RIDE) rope(cue);
      else run(cue);
    },
    camera(cue, view) {
      const { time } = cue;
      const at = performer.group.position;
      const through = (from: number, to: number) => (cue.soft ? 0.5 : clamp((time - from) / (to - from), 0, 1));
      let target: THREE.Vector3;
      if (time < timeOfBar(6)) {
        const opening = entrance(cue);
        view.position.copy(opening.eye);
        target = opening.target;
        lens(view, opening.fov);
        Object.assign(shot, { aperture: 0.62, tilt: 0, hold: 0.35 });
      } else if (time < TUG) {
        const k = through(timeOfBar(6), TUG);
        view.position.set(lerp(1.5, 0.6, k), lerp(3.9, 3.5, k), lerp(3.8, 4.1, k));
        target = v(lerp(0.4, -0.2, k), 0.55, -0.15);
        lens(view, 40);
        Object.assign(shot, { aperture: 1.25, tilt: 0.55, hold: 0.45 });
      } else if (time < RIDE) {
        const k = through(TUG, RIDE);
        const up = cue.soft ? 0.2 : 0.5 * at.y;
        // From over the print of the hand that let go, down to where the pulling is.
        const drop = cue.soft ? 0.6 : ramp(time, TUG + 0.1, MOUSE - 0.05);
        view.position.set(lerp(8.7, 5.0, drop), lerp(3.1, 0.74, drop) + 0.3 * up, lerp(5.6, 7.6, drop) - 0.7 * k);
        target = v(lerp(6.1, 5.2, drop), lerp(0.5, 0.88, drop) + up, 1.0);
        lens(view, 37);
        Object.assign(shot, { aperture: 1.0, tilt: 0, hold: 0.45 });
      } else if (time < JUMP) {
        const x = cue.soft ? lerp(at.x, 1.5, 0.3) : at.x;
        view.position.set(x + 1.9, 0.75, 7.6);
        target = v(x + 0.55, 0.98, 2.7);
        lens(view, 34);
        Object.assign(shot, { aperture: 1.05, tilt: 0, hold: 0.4 });
      } else {
        const k = through(JUMP, timeOfBar(9.25));
        // Down past the edge, looking back up: the lamp is the moon it jumps over.
        view.position.set(lerp(15.6, 16.6, k), lerp(0.35, -0.35, k), lerp(6.6, 7.4, k));
        const chase = cue.soft ? 0.5 : ramp(time, LEAP - 0.35, LEAP + 0.35);
        target = v(lerp(9.0, at.x - 0.5, chase), lerp(1.7, at.y + 0.5, chase), 2.4);
        lens(view, 36);
        Object.assign(shot, { aperture: 0.9, tilt: 0, hold: 0.6 });
      }
      view.lookAt(target);
      const ahead = target.clone().sub(view.position).normalize();
      camera.focus({ distance: Math.max(1, performer.globe.center.clone().add(at).multiplyScalar(0.5).sub(view.position).dot(ahead)), ...shot });
    },
    dispose() {
      performer.group.removeFromParent();
      keyboard.dispose();
      release(world);
      set.grain.dispose();
      light.dispose();
      camera.dispose();
    },
  };
};
