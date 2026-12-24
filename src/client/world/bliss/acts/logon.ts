import * as THREE from 'three';
import type { Lamp } from '../../concert/office/set';
import { bearing, footprint, type Owner } from '../../concert/owner';
import { mix } from '../../whitepill/stage/kit';
import { look, type MakeAct, release } from '../act';
import { CAPS, capNamed, KEY_TOP, MONITOR, SMALL, toOffice, TOP_AT, TURNED } from '../desk/place';
import { openRoom } from '../desk/room';
import { openStage, WELCOME } from '../desk/stage';
import { buildGrab, hanging } from '../office/arrow';
import { clearDesk, ownDesk } from '../office/desk';
import { carried, HEADED, LANDING, LIFT, sizeAt } from '../office/lift';
import { HOUR, openMorning } from '../office/morning';
import { colourOf, RUSH, Steps } from '../office/steps';
import { ramp, timeOfBar, timeOfBeat } from '../score';

/** By the jukebox, which is where people start a concert. */
const DOOR = { at: new THREE.Vector3(14.2, 0, 4.6), yaw: Math.PI / 2 };
/** The machine arrives on the desk a piece at a time, on the beat. */
const PLUGGED = (piece: number) => timeOfBeat(4 + Math.min(piece, 4) + Math.max(0, piece - 4) * 0.25);
/** What there is to look at before anything has come for them. */
const HOLD = new THREE.Vector3(0, 2.2, 0);
const SCREEN = new THREE.Vector3(MONITOR.x, 5, MONITOR.z).applyMatrix4(toOffice);
const ARROW = { comes: timeOfBar(2.5), here: timeOfBar(3.2), draws: timeOfBar(3.25), drawn: timeOfBar(3.48) } as const;
/** In the middle of the letters, where somebody who comes down at the end of them sees all of it. */
const WAITS = CAPS[capNamed('G')];
const turned = (from: number, to: number, k: number) => from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * k;

export const logon: MakeAct = async (kit) => {
  const { host, performer, ex } = kit;
  const morning = await openMorning(kit);
  const stage = await openStage(kit);
  const room = await openRoom(kit);
  const { set } = morning;
  const { scene } = set;
  const own = ownDesk(set);
  const steps = new Steps();
  const grab = buildGrab(kit);
  const guests = new THREE.Group();
  guests.add(steps.group, grab.group);
  const grade = look({ film: 0, bloom: 0.36, grain: 0.012, vignette: 0.16, saturation: 1.12 });
  const foot: Lamp = { at: new THREE.Vector3(), reach: 5, color: new THREE.Color(), power: 0 };
  const then = footprint();
  const waits = new THREE.Vector3(WAITS.x, KEY_TOP, WAITS.z).applyMatrix4(toOffice);
  const land = new THREE.Vector3();
  const ahead = new THREE.Vector3();
  let heard = 0;

  /** Where they were when the arrow took hold. Somebody dropped into the middle of it was by the jukebox. */
  const taken = (owner: Owner) => owner.deeds.last('lift')?.at ?? DOOR.at;
  /** The box is drawn square to what they are looking at, and turns the way it is going. */
  const pull = (owner: Owner, time: number) => turned(owner.trail.when(ARROW.comes, then)?.yaw ?? owner.yaw, bearing(carried(taken(owner), Math.min(time, HEADED), ahead), LANDING), ramp(time, LIFT.up, LIFT.dive));

  return {
    id: 'logon',
    scene,
    look: grade,
    spawn: ({ time }) => (time > LIFT.up ? { at: carried(DOOR.at, time, new THREE.Vector3()), yaw: 0 } : DOOR),
    // The desk as it grows, and then the length of it, with somebody waiting there.
    focus: ({ time }, out) => (time < ARROW.comes ? out.copy(HOLD) : out.lerpVectors(SCREEN, waits, ramp(time, LIFT.dive + 0.3, LIFT.land - 0.35))),
    venue: ({ time }) => ({ ...set.venue, size: sizeAt(time) }),
    play(cue, owner) {
      const { deeds, body } = owner;
      if (!deeds.last('wake')) deeds.note('wake', cue.time, owner.at);
      const step = deeds.log.findLast(({ kind }) => kind === 'step' || kind === 'land');
      if (step && step.id !== heard && cue.time - step.time < 0.1) host.sound('chime', Math.min(1, 0.35 + step.strength * 0.1));
      heard = step?.id ?? 0;
      if (cue.time < LIFT.up) return;
      if (!deeds.last('lift')) {
        deeds.note('lift', cue.time, cue.time < LIFT.up + 0.1 ? owner.at : DOOR.at);
        host.sound('whoosh', 1);
      }
      body.hold(carried(taken(owner), cue.time, land));
    },
    grip: ({ time }, owner) => (time > LIFT.up ? hanging(owner.at, owner.size, pull(owner, time)) : null),
    update(cue, owner) {
      const { time, soft } = cue;
      set.begin();
      set.guard(() => {
        set.lease.add(scene, guests, stage.group, performer.group, ex.group);
        const from = owner.deeds.last('wake')?.at ?? owner.at;
        const trod = owner.deeds.log.findLast(({ kind, time: at }) => (kind === 'step' || kind === 'land' || kind === 'jump') && at <= time);
        const age = trod ? time - trod.time : 9;
        if (trod) {
          foot.at.copy(trod.at).y += 0.45;
          foot.color.copy(colourOf(trod));
        }
        foot.power = 6 * Math.exp(-age * 3.2) * (owner.size > 0.5 ? 1 : 0);
        const day = morning.show(cue, { from, eye: owner.eye, stir: (x, z) => (soft ? 0.3 : 1) * Steps.stir(cue, owner, x, z) }, foot);
        steps.show(cue, owner, from, (time - HOUR.welcome) * RUSH, day);

        // The show's desk is standing there from the first piece on.
        const plugged = (piece: number) => {
          const since = time - PLUGGED(piece);
          if (since <= 0) return 0;
          return soft ? ramp(since, 0, 0.3) : 1 - Math.exp(-7 * since) * Math.cos(12 * since);
        };
        stage.group.visible = plugged(0) > 0;
        stage.group.position.copy(TOP_AT);
        stage.group.scale.setScalar(SMALL);
        stage.group.rotation.y = TURNED;
        if (stage.group.visible) {
          clearDesk(set, own, ramp(time, PLUGGED(0), HOUR.bar3));
          stage.reflect(room.mirrors[0], mix(1, WELCOME, ramp(time, LIFT.up, LIFT.dive + 0.3)), TURNED);
          stage.rise(plugged);
          stage.sleep();
          stage.mouse.glow.visible = false;
          stage.monitor.show('', cue.beat);
          stage.keyboard.press((key) => [0, 0.5 * Math.exp(-(((Math.hypot(key.x, key.z) - (time - PLUGGED(1)) * 3) / 0.4) ** 2))]);
        }

        const { group } = performer;
        group.visible = plugged(1) > 0.5;
        group.position.copy(waits);
        group.scale.setScalar(SMALL);
        group.rotation.set(0, bearing(owner.at, waits), 0);
        performer.update(cue, { move: 'groove', energy: 0.8, gaze: owner.eye, sun: 1, room: 0.85, glow: 0.14 });

        const away = 14 * (1 - ramp(time, ARROW.comes, ARROW.here)) ** 2 + (time < ARROW.comes ? 60 : 0);
        grab.show(cue, { at: owner.at, size: owner.size, toward: pull(owner, time), drawn: ramp(time, ARROW.draws, ARROW.drawn), held: ramp(time, ARROW.drawn, LIFT.up + 0.12), away, light: 1 });
        ex.studio.sky.set('#a9d2ff');
        ex.studio.ground.set('#6b7f95');
        ex.studio.key.set('#ffffff').multiplyScalar(1.5 * day);
        ex.studio.glow.set('#5f8fd8').multiplyScalar(0.25);
        grade.bloom = mix(0.55, 0.3, day);
      });
    },
    drawn: () => set.end(),
    dispose() {
      grab.dispose();
      release(guests);
      room.dispose();
      stage.dispose();
      morning.dispose();
    },
  };
};
