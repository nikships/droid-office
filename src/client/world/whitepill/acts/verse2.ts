import * as THREE from 'three';
import { buildAbundance } from '../abundance';
import { buildRoad, roadFrame } from '../abundance/car';
import { CASTLE_BEATS } from '../abundance/castle';
import { lens, look, type MakeAct, release } from '../act';
import { beatAt, type Cue, ramp, sung } from '../score';
import { clamp01, mix } from '../stage/kit';

const at = (line: string, word: string) => beatAt(sung(line, word));
const CASTLE = 'Want a castle';
const ROYAL = "Everyone's royal";
const DRIVE = 'I drive you home';
const SAFER = 'Twenty times safer';
const TEACH = 'I teach your kid';
const WEEKS = 'Six weeks';
const CARE = 'Better care';
const JOB = 'Being a computer';

const ON = {
  castle: at(CASTLE, 'castle?'),
  built: beatAt(sung(CASTLE, 'a', 0)),
  royal: at(ROYAL, 'royal'),
  nobody: at(ROYAL, 'nobody'),
  vassal: at(ROYAL, 'vassal'),
  sunlight: at(DRIVE, 'sunlight'),
  hands: at(DRIVE, 'hands'),
  wheel: at(DRIVE, 'wheel'),
  twenty: at(SAFER, 'twenty'),
  safer: at(SAFER, 'safer'),
  do: at(SAFER, 'do'),
  deal: at(SAFER, 'deal'),
  teach: at(TEACH, 'teach'),
  kid: at(TEACH, 'kid'),
  never: at(TEACH, 'never'),
  cool: at(TEACH, 'cool'),
  six: at(WEEKS, 'six'),
  me: at(WEEKS, 'me'),
  two: at(WEEKS, 'two'),
  school: at(WEEKS, 'school'),
  better: at(CARE, 'better'),
  care: at(CARE, 'care'),
  richest: at(CARE, 'richest'),
  alive: at(CARE, 'alive'),
  being: at(JOB, 'being'),
  computer: at(JOB, 'computer'),
  nine: at(JOB, 'nine'),
} as const;

/** Shots are cut on beats of the bar; each has one idea. */
const SHOTS = [
  { id: 'castle', from: 0 },
  { id: 'crowns', from: 212 },
  { id: 'royals', from: 214 },
  { id: 'road', from: 216 },
  { id: 'cabin', from: 219.5 },
  { id: 'escort', from: 223 },
  { id: 'deal', from: 227 },
  { id: 'class', from: 230.5 },
  { id: 'cool', from: 233.75 },
  { id: 'calendar', from: 238 },
  { id: 'bed', from: 245.5 },
  { id: 'clock', from: 253.75 },
] as const;
type Shot = (typeof SHOTS)[number]['id'];
const shotAt = (beat: number) => {
  let i = SHOTS.length - 1;
  while (i > 0 && beat < SHOTS[i].from) i--;
  const until = SHOTS[i + 1]?.from ?? 262;
  return { id: SHOTS[i].id as Shot, k: clamp01((beat - Math.max(SHOTS[i].from, 205)) / (until - Math.max(SHOTS[i].from, 205))), since: beat - SHOTS[i].from };
};

const CASTLE_Z = -62;
const SCHOOL_Z = -40;
const BED_Z = -30;
const CLOCK_Z = -24;
const ease = (k: number) => k * k * (3 - 2 * k);
const out = (k: number) => 1 - (1 - k) ** 3;

export const verse2: MakeAct = async (kit) => {
  const { colony } = kit;
  const scene = new THREE.Scene();
  scene.fog = colony.fog;
  colony.useShadows(kit.host.renderer);
  const set = await buildAbundance(kit.host.renderer, kit.host.workers);
  const road = buildRoad(set.car, 20);
  set.castle.group.position.z = CASTLE_Z;
  set.schoolhouse.group.position.z = SCHOOL_Z;
  set.bed.group.position.z = BED_Z;
  set.nineToFive.group.position.z = CLOCK_Z;
  scene.add(set.castle.group, set.car.group, road.group, set.schoolhouse.group, set.bed.group, set.nineToFive.group);
  const grade = look({ bloom: 0.42, bloomThreshold: 1.15, saturation: 1.1, exposure: 1 });

  const frame = new THREE.Matrix4();
  const eye = new THREE.Vector3();
  const aim = new THREE.Vector3();
  const travel = (beat: number) => 24 + (beat - 216) * 17;
  const clearCastle = [{ x: 0, z: CASTLE_Z, radius: 31 }];
  const clearSchool = [
    { x: 0, z: SCHOOL_Z, radius: 6.5 },
    { x: 0, z: SCHOOL_Z + 7, radius: 4 },
  ];
  const clearBed = [
    { x: 0, z: BED_Z, radius: 4.2 },
    { x: 0, z: BED_Z + 5, radius: 2.6 },
  ];
  const clearClock = [
    { x: 0, z: CLOCK_Z, radius: 3.4 },
    { x: 0.6, z: CLOCK_Z + 4, radius: 2.4 },
  ];

  return {
    id: 'verse2',
    scene,
    look: grade,
    update(cue: Cue) {
      const { beat } = cue;
      const shot = shotAt(beat).id;
      if (colony.group.parent !== scene) scene.add(colony.group);
      const castle = shot === 'castle' || shot === 'crowns' || shot === 'royals';
      const driving = shot === 'road' || shot === 'cabin' || shot === 'escort' || shot === 'deal';
      const school = shot === 'class' || shot === 'cool' || shot === 'calendar';
      const gold = castle ? 0.42 : driving ? 0.55 : school ? 0.3 : shot === 'bed' ? 0.8 : 0.62;
      const where = travel(beat);
      const pulse = beat - Math.floor(beat);
      colony.update(cue, {
        day: 1,
        gold,
        wind: driving ? 0.7 : 0.4,
        path: castle ? 1.5 : driving ? 2.9 : 0,
        clear: castle ? clearCastle : school ? clearSchool : shot === 'bed' ? clearBed : shot === 'clock' ? clearClock : [],
        shadow: castle
          ? { x: 0, z: CASTLE_Z, reach: 27 }
          : driving
            ? { x: set.car.group.position.x, z: set.car.group.position.z, reach: 16 }
            : school
              ? { x: 0, z: SCHOOL_Z + 1.5, reach: 11 }
              : shot === 'bed'
                ? { x: 0, z: BED_Z, reach: 5 }
                : { x: 0, z: CLOCK_Z, reach: 4 },
        ripple: shot === 'bed' ? { x: 0, z: BED_Z, radius: 4 + 16 * pulse, strength: 0.75 * (1 - pulse) * ramp(beat, ON.care, ON.richest) } : undefined,
      });
      const show = (group: THREE.Group, on: boolean) => (group.visible = on);
      show(set.castle.group, castle);
      show(set.car.group, driving);
      show(road.group, driving);
      show(set.schoolhouse.group, school);
      show(set.bed.group, shot === 'bed');
      show(set.nineToFive.group, shot === 'clock');
      if (castle)
        set.castle.pose(clamp01((beat - 206) / CASTLE_BEATS), cue, {
          crowned: clamp01((beat - (ON.royal - 0.84)) / 1.25),
          bow: ramp(beat, ON.nobody + 0.1, ON.vassal - 0.2) * (1 - ramp(beat, 215.6, 216)),
        });
      if (driving) {
        const tip = where + 26 + 46 * clamp01((beat - 215) / 2) + 1500 * ramp(beat, 221.5, 227);
        road.pose(cue, where, tip, clamp01((beat - ON.twenty + 0.3) / (ON.safer - ON.twenty + 0.3)));
        const glove = ramp(beat, ON.do - 0.8, ON.deal - 1.2);
        const held = ramp(beat, ON.deal - 0.5, ON.deal);
        set.car.pose(1, cue, {
          roll: where / 0.3,
          steer: 0.34 * Math.sin(beat * 1.1) + 0.3 * ramp(beat, 218, 222),
          offer: ramp(beat, ON.deal - 2.6, ON.deal - 0.7),
          glove,
          shake: held * Math.cos((beat - ON.deal) * Math.PI * 2),
        });
      }
      if (school) {
        const pour = (beat - ON.teach - 0.4) * 0.8;
        set.schoolhouse.pose(1, cue, {
          open: clamp01((beat - 229.9) / 1.4),
          pour: Math.max(0, pour),
          mischief: clamp01((beat - ON.never) / (ON.cool - ON.never + 0.4)),
          cool: clamp01((beat - ON.cool + 0.7) / 1.1),
          weeks: clamp01((beat - ON.six + 0.25) / (ON.me - ON.six + 0.6)),
          years: ramp(beat, ON.two - 0.2, ON.two + 1) * (1 - ramp(beat, ON.school - 0.1, ON.school + 0.6)),
          graduate: clamp01((beat - ON.school + 0.5) / 1.1),
        });
      }
      if (shot === 'bed')
        set.bed.pose(1, cue, {
          tuck: clamp01((beat - ON.better) / (ON.care + 0.9 - ON.better)),
          crown: clamp01((beat - ON.richest + 0.9) / 1.3),
          vitals: ramp(beat, ON.care, ON.richest),
        });
      if (shot === 'clock')
        set.nineToFive.pose(1, cue, {
          arrive: clamp01((beat - 253.75) / (ON.computer + 0.7 - 253.75)),
          punch: clamp01(0.5 + (beat - ON.nine) / 3.2),
          proud: clamp01((beat - ON.nine - 1.1) / 1.5),
        });
      const hour = shot === 'bed' ? 0.86 : shot === 'cabin' || shot === 'deal' ? 0.7 : driving ? 0.86 : 1;
      // Inside the car everything is close, pale and in full sun.
      const inside = shot === 'cabin' || shot === 'deal';
      grade.bloom = inside ? 0.16 : driving ? 0.28 : 0.42;
      grade.exposure = hour * mix(1, 0.62, ramp(beat, 260, 262));
      grade.tint.setRGB(1, mix(1, 0.86, ramp(beat, 260, 262)), mix(1, 0.86, ramp(beat, 260, 262)));
      grade.vignette = 0.28 + 0.2 * ramp(beat, 260, 262);
    },
    camera(cue: Cue, camera) {
      const { beat } = cue;
      const { id, k, since } = shotAt(beat);
      const slow = cue.soft ? 0.35 : 1;
      switch (id) {
        case 'castle': {
          // Dead centre, rising with the walls.
          const rise = out(clamp01((beat - 205) / 7));
          camera.position.set(0, mix(2.6, 8.2, rise), CASTLE_Z + mix(39, 33, rise));
          aim.set(0, mix(5.5, 10.6, rise), CASTLE_Z);
          lens(camera, 44);
          break;
        }
        case 'crowns': {
          // One crane move: off the battlements and up, so every droid is in frame when the crowns land on "royal".
          const up = out(clamp01(since / 1.6));
          camera.position.set(0, mix(8.6, 13.4, up), CASTLE_Z + mix(19, 25, up));
          aim.set(0, mix(8.2, 7.6, up), CASTLE_Z + 7);
          lens(camera, 44);
          break;
        }
        case 'royals': {
          const back = out(k);
          camera.position.set(0, mix(13.4, 12, back), CASTLE_Z + mix(25, 37.5, back));
          aim.set(0, mix(7.6, 11, back), CASTLE_Z + mix(7, 0, back));
          lens(camera, 44);
          break;
        }
        case 'road': {
          const u = travel(beat);
          roadFrame(u + mix(8.5, 6.4, k), mix(-3.3, -2.4, k), mix(1.0, 1.5, k), frame);
          camera.position.setFromMatrixPosition(frame);
          roadFrame(u, 0, 0.95, frame);
          aim.setFromMatrixPosition(frame);
          lens(camera, 44);
          break;
        }
        case 'cabin': {
          const u = travel(beat);
          roadFrame(u, 0, 0, frame);
          camera.position.set(mix(0.12, -0.02, k), 1.52, mix(1.98, 1.78, k)).applyMatrix4(frame);
          aim.set(0, 1.1, -0.2).applyMatrix4(frame);
          camera.up.set(0, 1, 0).transformDirection(frame);
          lens(camera, 46);
          break;
        }
        case 'escort': {
          const u = travel(beat);
          const back = ease(k);
          roadFrame(u, 0, 0, frame);
          camera.position.set(0, mix(3.6, 7.6, back), mix(-9, -17, back)).applyMatrix4(frame);
          camera.up.set(0, 1, 0).transformDirection(frame);
          roadFrame(u + mix(10, 40, back), 0, mix(1, 8, back), frame);
          aim.setFromMatrixPosition(frame);
          lens(camera, mix(46, 56, back));
          break;
        }
        case 'deal': {
          const u = travel(beat);
          roadFrame(u, 0, 0, frame);
          camera.position.set(mix(-1.95, -1.7, k), mix(1.72, 1.6, k), mix(0.5, 0.34, k)).applyMatrix4(frame);
          aim.set(-0.25, 0.98, 0.2).applyMatrix4(frame);
          camera.up.set(0, 1, 0).transformDirection(frame);
          lens(camera, 40);
          break;
        }
        case 'class': {
          const push = ease(k) * slow;
          camera.position.set(mix(0.4, 0, push), mix(2.2, 1.8, push), SCHOOL_Z + mix(10.5, 5.8, push));
          aim.set(0, mix(2.2, 1.55, push), SCHOOL_Z - 0.6);
          lens(camera, 42);
          break;
        }
        case 'cool': {
          const push = ease(clamp01((beat - ON.cool + 1.2) / 2)) * slow;
          camera.position.set(mix(-0.1, 0.42, push), mix(1.75, 1.72, push), SCHOOL_Z + mix(3.5, 1.85, push));
          aim.set(mix(-0.02, 0.62, push), mix(1.35, 1.62, push), SCHOOL_Z - 0.6);
          lens(camera, 42);
          break;
        }
        case 'calendar': {
          const pull = out(clamp01(since / 2.2));
          camera.position.set(0, mix(1.8, 3.0, pull), SCHOOL_Z + mix(6, 17.5, pull) - 0.18 * since * slow);
          aim.set(0, mix(1.6, 5.1, pull), SCHOOL_Z);
          lens(camera, 44);
          break;
        }
        case 'bed': {
          const down = ease(clamp01(since / 6.5)) * slow;
          camera.position.set(mix(1.1, 0.3, down), mix(3.0, 2.18, down), BED_Z + mix(6.8, 3.7, down));
          aim.set(0, mix(1.75, 1.42, down), BED_Z - 0.3);
          lens(camera, 42);
          break;
        }
        case 'clock': {
          const push = ease(k) * slow;
          camera.position.set(mix(0.5, 0.42, push), mix(1.35, 1.5, push), CLOCK_Z + mix(5.0, 3.55, push));
          aim.set(mix(0.25, 0.42, push), mix(1.15, 1.3, push), CLOCK_Z);
          lens(camera, 40);
          break;
        }
      }
      eye.copy(aim);
      camera.lookAt(eye);
    },
    dispose() {
      colony.group.removeFromParent();
      set.dispose();
      release(scene);
    },
  };
};
