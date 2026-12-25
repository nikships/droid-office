import * as THREE from 'three';
import type { Owner } from '../../concert/owner';
import type { Assets } from '../monuments/assets';
import { dust } from '../monuments/dust';
import { splice } from '../monuments/materials';
import { after, ease, max, PI, ring, sin } from '../monuments/motion';
import { cheer, jog, Troupe, type Pose } from '../monuments/troupe';
import type { Cue } from '../score';
import { clamp01, mix, seeded } from '../stage/kit';
import { football } from './ball';
import { buildFlags, buildGoal } from './goal';
import { PANICKED, panic } from './panic';
import { goalFor, local, turned, world, type Frame } from './plan';
import { BALL, fallsIn, flight, type Street } from './shape';
import { buildStadium } from './stadium';
import { ON } from './times';

const FANS = 14;
const KITS = ['#ee6018', '#4d7cff', '#ffc861', '#c4141c', '#9fd65a', '#35c6e6', '#ff6399', '#e8e4da'];
const SISTER = '#ff6399';
/** Metres every fan keeps from the owner, who runs right through where they stood after the ball. */
const ROOM = 3;
const BOARD = { x: 8.6, y: 2.75, z: 1.4, width: 9.8, height: 5.95, scale: 0.55, yaw: -0.42 };

/** 'You watched the World Cup, my sister did the math': a ball ten metres across, and somebody working out where it goes. */
export function buildCup(assets: Assets, audience: Parameters<typeof buildStadium>[1]) {
  const { quarry, prints, droid, shape } = assets;
  const near = new THREE.Group();
  const far = new THREE.Group();
  const loose = new THREE.Group();
  const ball = football(assets, BALL.radius);
  const goal = buildGoal(quarry);
  const flags = buildFlags(quarry);
  const stadium = buildStadium(quarry, audience);
  far.add(goal.group, stadium.group);
  loose.add(ball.mesh);

  const oak = quarry.paint({ color: '#a8713c', roughness: 0.55 });
  const desk = new THREE.Group();
  desk.position.set(BOARD.x, 0, BOARD.z);
  desk.rotation.y = BOARD.yaw;
  desk.scale.setScalar(BOARD.scale);
  const easel = new THREE.Mesh(shape('conjecture', 'Easel'), oak);
  easel.position.y = 1.75;
  const written = { value: 0 };
  const slate = splice(
    quarry.keep(new THREE.MeshStandardMaterial({ map: prints.blackboard, roughness: 0.92, emissive: '#ffffff', emissiveIntensity: 0.12, emissiveMap: prints.blackboard })),
    'slate',
    { uWritten: written },
    {
      head: 'uniform float uWritten;',
      color: /* glsl */ `
      vec4 chalk = texture2D(map, vMapUv);
      float row = floor((1.0 - vMapUv.y) * 7.0);
      float done = step((row + vMapUv.x) / 7.0, uWritten);
      vec3 bare = vec3(0.014, 0.046, 0.036) * (0.9 + 0.35 * sin(vMapUv.x * 9.0 + vMapUv.y * 4.0) * sin(vMapUv.y * 7.0));
      diffuseColor.rgb = mix(bare, chalk.rgb, done);`,
      emissive: 'totalEmissiveRadiance *= done;',
    },
  );
  const board = new THREE.Mesh(new THREE.PlaneGeometry(BOARD.width, BOARD.height), slate);
  board.position.set(0, BOARD.y + 2, 0.02);
  for (const mesh of [easel, board]) mesh.castShadow = mesh.receiveShadow = true;
  desk.add(easel, board);
  const troupe = new Troupe(FANS + 1, droid, quarry);
  const landing = dust(quarry, BALL.radius * 1.3, BALL.radius * 1.3, 40, 7);
  near.add(desk, troupe.mesh, landing.mesh);

  const random = seeded(48);
  const fans = Array.from({ length: FANS }, (_, i) => {
    const side = i % 2 ? 1 : -1;
    const n = Math.floor(i / 2);
    return { x: side * (6.6 + (n % 4) * 1.3 + random() * 0.4), z: -4.5 - Math.floor(n / 4) * 1.8 - random(), step: random() * 0.3, size: 1.15 + random() * 0.15 };
  });
  const spot = new THREE.Vector3();
  const before = new THREE.Vector3();
  const way = new THREE.Vector3();
  const spin = new THREE.Quaternion();
  const feet = new THREE.Vector3();

  return {
    near,
    far,
    loose,
    flags: flags.mesh,
    show(cue: Cue, owner: Owner, street: Street) {
      const { time, soft } = cue;
      const cup = street.cup!;
      const kick = street.kick!;
      const net: Frame = goalFor(cup);
      const scored = time - kick.time - BALL.flight * 0.96;

      // In the air it rolls the way it is going; on the ground it sits with one panel square to whoever it fell in front of.
      const flown = time - kick.time;
      if (flown < 0) ball.mesh.position.set(cup.x, fallsIn(time), cup.z);
      else ball.mesh.position.copy(flight(cup, kick, time, spot));
      const squash = 0.16 * ring(time, ON.world, 21, 6) + 0.12 * ring(time, kick.time, 24, 7);
      ball.mesh.scale.set(BALL.radius * (1 + squash * 0.5), BALL.radius * (1 - squash), BALL.radius * (1 + squash * 0.5));
      ball.mesh.quaternion.setFromAxisAngle(way.set(0, 1, 0), cup.yaw);
      if (!soft && flown > 0) {
        way.copy(flight(cup, kick, kick.time + BALL.flight, before)).sub(kick.from);
        ball.mesh.quaternion.premultiply(spin.setFromAxisAngle(way.set(way.z, 0, -way.x).normalize(), Math.min(flown, BALL.flight) * 6.5));
      }
      ball.set(after(time, ON.math - 0.08, 0.95));
      ball.mesh.visible = time > ON.world - 0.9;
      landing.set(time - ON.world);

      written.value = after(time, cup.since + 0.2, ON.math - cup.since - 0.2);
      const row = Math.floor(written.value * 7);
      const across = written.value * 7 - row;
      const busy = written.value > 0 && written.value < 1 ? 1 : 0;
      // If nobody else has kicked it by the time the sum comes out, she does.
      const runs = kick.mine ? 0 : ease(time, ON.sister + 0.25, ON.math - ON.sister - 0.25);
      const swing = kick.mine ? 0 : ring(time, ON.math - 0.12, 8, 5);
      const done = ease(time, ON.math + 0.1, 0.4);
      const sums: Pose = { armR: [-1.95 - 0.7 * (1 - row / 7) + 0.1 * sin(time * 21) * busy, 0, -0.5 + 0.9 * across], forearmR: [-0.35, 0, 0], armL: [0.1, 0, -0.35], forearmL: [-0.9, 0, 0.5], neck: [-0.18, 0, 0.05] };
      const her: Pose = done > 0.5 ? cheer(cue.beat, 1) : runs > 0.05 ? { ...jog(cue.beat * 2, 1), thighR: [-1.6 * swing, 0, 0] } : sums;
      troupe.set(FANS, { x: mix(BOARD.x - 1.2 + across * 0.6 * busy, 2.2, runs), y: 0, z: mix(BOARD.z + 1.5, 4.6, runs), turn: mix(PI + BOARD.yaw, PI * 0.86, runs) - done * PI * 0.8, size: 1.3, color: SISTER }, her);

      local(cup, feet.copy(owner.at));
      const { run: flee, bearing } = panic(street, cup, owner, time);
      const parts = kick.mine ? ease(flown, 0, 0.5) : 0;
      turned(-cup.yaw, way.copy(kick.way).setY(0)).normalize();
      for (const [i, fan] of fans.entries()) {
        const up = ease(time, ON.world - 0.1 + fan.step, 0.25);
        const joy = clamp01(max(ease(scored, 0, 0.25), up * (1 - ease(time, ON.sister, 0.5))));
        const facing = scored > 0 ? Math.atan2(feet.x - fan.x, feet.z - fan.z) : Math.atan2(-fan.x, 6 - fan.z);
        const y = -1.8 * (1 - ease(time, cup.since + fan.step, 0.4));
        // They open up to let the ball through and the owner after it, and then keep out of the owner's face.
        const off = fan.x * way.z - fan.z * way.x;
        const aside = (Math.sign(off) * Math.hypot(off, ROOM) - off) * parts;
        spot.set(fan.x + way.z * aside, y, fan.z - way.x * aside);
        const near = Math.hypot(spot.x - feet.x, spot.z - feet.z);
        const room = Math.hypot(near, ROOM) / max(0.01, near);
        spot.set(feet.x + (spot.x - feet.x) * room, y, feet.z + (spot.z - feet.z) * room);
        const scared = flee(spot, fan.step);
        const pose: Pose = scared > 0 ? { ...jog(cue.beat * 2 + fan.step, 1), ...PANICKED } : parts > 0 && parts < 1 && Math.abs(aside) > 0.5 ? jog(cue.beat * 2 + fan.step, 1) : cheer(cue.beat + fan.step, joy);
        troupe.set(i, { x: spot.x, y, z: spot.z, turn: mix(facing, bearing, scared), size: fan.size, color: KITS[i % KITS.length] }, pose);
      }
      troupe.commit();

      local(net, spot.copy(flight(cup, kick, kick.time + BALL.flight, spot)));
      goal.show(after(time, cup.since + 0.1, 0.7), spot.x, spot.y, scored);
      stadium.show(time - cup.since, scored > 0 ? (kick.mine ? 'owner' : 'sister') : null);
      local(net, feet.copy(owner.at));
      flags.mesh.position.set(net.x, 0, net.z);
      flags.mesh.rotation.y = net.yaw;
      const years = street.find('dominoes');
      const { x, z } = local(net, years ? world(years, spot.set(1.5, 0, -15)) : spot);
      flags.show(time, scored, ease(time, ON.last + 0.3, 1.2), { x: feet.x, z: feet.z, r: 4 + 8 * ease(time, ON.last, 1.2) }, years && { x, z, r: 19 * ease(time, years.since, 0.6) });
    },
    dispose: () => troupe.dispose(),
  };
}
