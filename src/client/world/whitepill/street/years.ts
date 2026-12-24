import * as THREE from 'three';
import { PALETTE } from '../act';
import { sung, timeOfBar, type Cue } from '../score';
import { clamp01, mix, painted, pop, seeded, thud } from '../stage/kit';
import type { Assets } from '../monuments/assets';
import { dust } from '../monuments/dust';
import { newTurn, type Shade } from '../monuments/materials';
import { after, cos, ease, max, PI, sin } from '../monuments/motion';
import type { Monument } from '../monuments/monument';
import { parasols } from './parasol';
import { Troupe, type Pose } from '../monuments/troupe';

const DOOM = 'By twenty-thirty I could';
const WEEK = 'By twenty-thirty, fifteen';
const STEPS = 5;
const RISE = 2.5;
const TREAD = 3.6;
/** The working week stands this far behind the stair. */
export const WEEK_Z = -74;
const DAY = 6.2;
const FOOT = 3.8;
const HOUR = 2.18;
const WORKDAYS = 5;
const HOURS = 8;
const KEPT = 3;

/** One droid carrying something long and pointed, and the same droid once it opens. */
function menace(): THREE.Texture {
  return painted(
    1024,
    1024,
    (c) => {
      c.globalCompositeOperation = 'lighter';
      const body = () => {
        c.beginPath();
        c.roundRect(330, 330, 364, 230, 96);
        c.roundRect(300, 404, 40, 90, 18);
        c.roundRect(684, 404, 40, 90, 18);
        c.roundRect(388, 580, 248, 200, 70);
        c.roundRect(404, 770, 88, 254, 30);
        c.roundRect(532, 770, 88, 254, 30);
        c.roundRect(502, 270, 20, 70, 6);
        c.fill();
        c.beginPath();
        c.arc(512, 262, 26, 0, 7);
        c.fill();
        c.lineWidth = 58;
        c.lineCap = c.lineJoin = 'round';
        c.beginPath();
        c.moveTo(410, 620);
        c.lineTo(300, 720);
        c.lineTo(318, 850);
        c.moveTo(620, 620);
        c.lineTo(740, 690);
        c.lineTo(806, 590);
        c.stroke();
        c.fillRect(796, 120, 20, 904);
      };
      c.filter = 'blur(3px)';
      c.fillStyle = c.strokeStyle = '#f00';
      body();
      c.beginPath();
      c.moveTo(806, 20);
      c.bezierCurveTo(840, 160, 866, 300, 852, 420);
      c.lineTo(760, 420);
      c.bezierCurveTo(746, 300, 772, 160, 806, 20);
      c.fill();
      c.fillStyle = c.strokeStyle = '#0f0';
      body();
      c.beginPath();
      c.moveTo(806, 40);
      c.bezierCurveTo(660, 60, 520, 150, 470, 262);
      for (let i = 0; i < 6; i++) c.quadraticCurveTo(470 + (i + 0.5) * 112, 222, 470 + (i + 1) * 112, 262);
      c.bezierCurveTo(1092, 150, 952, 60, 806, 40);
      c.fill();
    },
    false,
  );
}

const lounge = (beat: number, i: number): Pose => ({
  body: [-0.42, 0, 0],
  neck: [0.2 + 0.07 * sin(beat * PI + i), 0.2 * sin(i * 2.4), 0],
  armL: [0.55, 0, -0.5],
  armR: [0.55, 0, 0.5],
  forearmL: [-0.35, 0, 0],
  forearmR: [-0.35, 0, 0],
  thighL: [-1.2, 0, -0.1],
  thighR: [-1.2, 0, 0.1],
  shinL: [1.35 + 0.3 * sin(beat * PI + i), 0, 0],
  shinR: [1.35 - 0.3 * sin(beat * PI + i), 0, 0],
  eyes: i % 3 ? 1 : 0.1,
});

/** 'By twenty-thirty I could kill you all?' ... 'fifteen-hour weeks, that's all.' */
export function buildYears({ quarry, droid, model, shape }: Assets) {
  const group = new THREE.Group();
  group.name = 'years';
  const turn = newTurn(16);
  const pale = newTurn(30);
  pale.turn.value = 1;
  const shade: Shade = { tShade: { value: quarry.keepTexture(menace()) }, uShadeBox: { value: new THREE.Vector4(0, 0, 20, 14) }, uShade: { value: 0 }, uShadeOpen: { value: 0 } };
  const stair = quarry.stone(turn, { scale: 1.3, dark: '#cdb0b6', shade });
  const week = quarry.stone(pale, { scale: 1.1, light: '#efdfc2' });
  const feather = quarry.paint({ color: '#f1e8d6', roughness: 0.6, side: THREE.DoubleSide });
  const yard = model('years', { Stone: stair, Inlay: quarry.inlay(turn), Feather: feather });
  const steps = Array.from({ length: STEPS }, (_, i) => yard.getObjectByName(`Y${2026 + i}`)!);
  const gilt = quarry.inlay(pale);
  for (const name of ['Shift', ...Array.from({ length: 7 }, (_, i) => `Day${i}`)])
    yard.getObjectByName(name)!.traverse((node) => {
      if (node instanceof THREE.Mesh) node.material = node.material === stair ? week : gilt;
    });
  for (const name of ['Hour', 'Wing']) yard.getObjectByName(name)!.removeFromParent();
  const drums = new THREE.InstancedMesh(shape('years', 'Hour'), week, WORKDAYS * HOURS);
  const wings = new THREE.InstancedMesh(shape('years', 'Wing'), feather, WORKDAYS * (HOURS - KEPT) * 2);
  for (const mesh of [drums, wings]) {
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
  }
  const puffs = steps.map((_, i) => {
    const puff = dust(quarry, 17, TREAD, 30, 20 + i);
    puff.mesh.position.z = -i * TREAD;
    return puff;
  });
  const troupe = new Troupe(8, droid, quarry);
  const shades = parasols(quarry, 3, [PALETTE.red, '#f3e6cc']);
  group.add(yard, drums, wings, troupe.mesh, shades.group, ...puffs.map((p) => p.mesh));

  const random = seeded(31);
  const flights = Array.from({ length: WORKDAYS * HOURS }, () => ({ late: random(), side: random() - 0.5, spin: random() - 0.5 }));
  const beat = (n: number) => timeOfBar(20 + n / 4);
  const at = { kill: sung(DOOM, 'kill'), all: sung(DOOM, 'all'), open: sung(WEEK, 'twenty'), fifteen: sung(WEEK, 'fifteen'), weeks: sung(WEEK, 'weeks'), rest: sung(WEEK, "that's") };
  const place = new THREE.Matrix4();
  const flap = new THREE.Matrix4();
  const euler = new THREE.Euler();
  const hold = new THREE.Matrix4();

  type State = { week: boolean; step(i: number): number; menace: number; loom: number; open: number; gone(late: number, hour: number): number; rest: number };
  const weekly = [drums, wings, ...['Shift', ...Array.from({ length: 7 }, (_, i) => `Day${i}`)].map((name) => yard.getObjectByName(name)!)];
  function show(cue: Cue, state: State) {
    for (const part of weekly) part.visible = state.week;
    for (const [i, step] of steps.entries()) step.position.y = -(RISE * (i + 1) + 0.6) * (1 - state.step(i));
    shade.uShade.value = state.menace * 0.94;
    shade.uShadeOpen.value = clamp01(state.open);
    shade.uShadeBox.value.set(0, 0, mix(8, 19, state.loom), mix(6, 15, state.loom));
    turn.ember.value = (1.7 + 0.5 * cue.bass) * (1 - 0.78 * state.menace);

    for (let day = 0; day < WORKDAYS; day++)
      for (let hour = 0; hour < HOURS; hour++) {
        const i = day * HOURS + hour;
        const { late, side, spin } = flights[i];
        const away = hour < KEPT ? 0 : state.gone(late, hour);
        const x = (day - 3) * DAY;
        const flying = clamp01(away * 5);
        const lift = away * away * 34 + away * 7 + flying * (hour - KEPT) * 0.9;
        const beatOf = cos(cue.time * 15 + late * 9);
        euler.set(spin * 0.5 * flying, spin * away * 2, side * 0.6 * flying);
        place.makeRotationFromEuler(euler).setPosition(x + side * away * 26, FOOT + hour * HOUR + lift + beatOf * 0.22 * flying, WEEK_Z + (late - 0.35) * away * 26);
        drums.setMatrixAt(i, place);
        if (hour >= KEPT)
          for (const s of [0, 1]) {
            flap.makeRotationFromEuler(euler.set(0, s ? PI : 0, (beatOf * 0.75 + 0.15) * flying - 1.2 * (1 - flying)));
            flap.scale(new THREE.Vector3(1.7, 1.7, 1.7).multiplyScalar(max(0.001, pop(flying))));
            flap.setPosition(s ? -1.9 : 1.9, 1.3, 0);
            wings.setMatrixAt((day * (HOURS - KEPT) + hour - KEPT) * 2 + s, flap.premultiply(place));
          }
      }
    drums.instanceMatrix.needsUpdate = wings.instanceMatrix.needsUpdate = true;

    const top = RISE * STEPS - (RISE * STEPS + 0.6) * (1 - state.step(STEPS - 1));
    const wag = 0.05 * sin(cue.beat * PI);
    troupe.set(0, { x: 0, y: top, z: -TREAD * (STEPS - 1) + 0.6, size: 2, color: '#35c6e6' }, { body: [0, 0, wag], neck: [0.1, 0, -wag * 2], armL: [-0.1, 0, -0.2], armR: [-1.15, 0, 0.25], forearmR: [-0.65, 0, 0], forearmL: [-0.2, 0, 0] });
    hold
      .makeRotationZ(wag)
      .setPosition(0.95, top, -TREAD * (STEPS - 1) + 1.5)
      .scale(new THREE.Vector3(1.55, 1.55, 1.55));
    shades.set(0, hold, state.open);
    for (let i = 0; i < 7; i++) {
      const weekday = i < WORKDAYS;
      const y = FOOT + (weekday ? KEPT * HOUR : 0);
      const size = 1.75 * pop(clamp01(state.rest * 1.8 - i * 0.12));
      const x = (i - 3) * DAY;
      troupe.set(i + 1, { x, y: y - 0.84 * size * 0.5, z: WEEK_Z + (weekday ? 1.3 : 1.7), size, color: ['#ee6018', '#35c6e6', '#a673ff', '#ff6399', '#9fd65a', '#ffc861', '#4d7cff'][i] }, lounge(cue.beat * 0.5, i));
      if (!weekday)
        shades.set(
          i - WORKDAYS + 1,
          hold
            .makeRotationZ(i === 5 ? 0.12 : -0.12)
            .setPosition(x + (i === 5 ? 1.5 : -1.5), y, WEEK_Z - 0.6)
            .scale(new THREE.Vector3().setScalar(max(0.001, 1.5 * clamp01(state.rest * 1.5)))),
          pop(clamp01(state.rest * 2 - 0.6)),
        );
    }
    troupe.commit();
  }

  return {
    group,
    play(cue: Cue) {
      const { time } = cue;
      const landed = (i: number) => beat(i + 1);
      show(cue, {
        week: time > at.open + 0.25,
        step: (i) => pop(after(time, landed(i) - 0.12, 0.3)),
        menace: ease(time, at.kill - 0.35, 0.4) * (1 - ease(time, at.open + 0.9, 0.5)),
        loom: ease(time, at.kill - 0.35, at.all - at.kill + 0.5),
        open: pop(after(time, at.open + 0.1, 0.35)),
        gone: (late, hour) => after(time, at.fifteen + (HOURS - 1 - hour) * 0.1 + late * 0.22, 2.3),
        rest: after(time, at.weeks + 0.25, 1),
      });
      turn.turn.value = ease(time, at.open, 0.7);
      for (const [i, puff] of puffs.entries()) puff.set(time - landed(i));
    },
    pose(k: number, cue: Cue) {
      show(cue, { week: true, step: () => 1, menace: 1 - clamp01(k * 1.5), loom: 1, open: thud(k), gone: (late) => (k <= 0 ? 0 : clamp01(k * 1.4 - late * 0.4)), rest: k });
      turn.turn.value = k;
      for (const puff of puffs) puff.set(-1);
    },
    dispose() {
      troupe.dispose();
    },
  } satisfies Monument & Record<string, unknown>;
}
