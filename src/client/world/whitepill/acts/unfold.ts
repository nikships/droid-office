import * as THREE from 'three';
import { lens, look, PALETTE, release, type MakeAct } from '../act';
import type { ColonyLight } from '../colony';
import { buildCrew, crewSize } from '../colony/crew';
import { buildRaft, HERO, overboard } from '../colony/raft';
import { buildRigging } from '../colony/rigging';
import { titlePill } from '../colony/title';
import { openQuarry } from '../monuments/materials';
import { costume, Troupe } from '../monuments/troupe';
import { cueAt, ramp, timeOfBar, TITLE } from '../score';
import { capsule } from '../stage/capsule';
import { clamp01, mix } from '../stage/kit';

const BAR = { desks: timeOfBar(9), reveal: timeOfBar(11), dive: timeOfBar(12), under: timeOfBar(13), sun: timeOfBar(14), title: timeOfBar(15), out: timeOfBar(16.5) };
const SPEED = 15;
const DECK = 74;
const TOWER = { x: 47, z: -14, radius: 21 };
const PILL = { y: 112, z: -300, radius: 33, length: 206 };

/** Seconds of sailing. When the kick drops out the raft glides almost to a stop. */
const sailed = (time: number) => {
  const after = Math.max(0, time - BAR.title);
  return Math.min(time, BAR.title) - BAR.desks + 0.1 * after + 0.9 * 0.55 * (1 - Math.exp(-after / 0.55));
};
/** Leaves at once and arrives softly: 1 − 2^(−10x), rescaled to reach 1. */
const rush = (x: number) => (1 - 2 ** (-9 * clamp01(x))) / (1 - 2 ** -9);

const smooth = (keys: readonly (readonly [number, number, number])[]) =>
  new THREE.CatmullRomCurve3(
    keys.map((k) => new THREE.Vector3(...k)),
    false,
    'catmullrom',
    0.5,
  );
/** Half-bar keys in the boat's own space: under the stern, out past the port edge as the sun clears it, up level with the deck. */
const UNDER = {
  eye: smooth([
    [6.5, -7, 21],
    [-0.5, -7.2, 17.5],
    [-10.6, -7.2, 9],
    [-17, -1.5, 8.5],
    [-15.5, 6, 13],
  ]),
  aim: smooth([
    [1.6, 0.2, 9],
    [-1.6, -1, 8],
    [-6, 0.2, 0.5],
    [-4, 0.8, 0],
    [-1, 2.4, -1],
  ]),
};
/** Where on the sun-line the glare hangs, ahead of the boat. */
const SUN = { y: 260, ahead: 260 };

export const unfold: MakeAct = async (kit) => {
  const { soft, host, colony } = kit;
  const scene = new THREE.Scene();
  scene.fog = colony.fog;
  colony.useShadows(host.renderer);
  const light = (time: number): ColonyLight => ({
    day: 0.92,
    gold: mix(0.35, 0.8, ramp(time, BAR.reveal, BAR.under)) - 0.45 * ramp(time, BAR.title - 0.05, BAR.title + 0.05),
    haze: time < BAR.title ? 1 : 0.7,
    clouds: time < BAR.title ? 1 : 0.55,
    wind: time < BAR.title ? 0.7 : mix(0.7, 0.2, ramp(time, BAR.title, BAR.title + 1.2)),
  });
  const env = colony.reflections(host.renderer, cueAt(BAR.under), light(BAR.under), new THREE.Vector3(0, DECK, 0));
  scene.environment = env.texture;
  scene.environmentIntensity = 0.7;

  const raft = await buildRaft();
  const quarry = openQuarry(host.renderer);
  const droid = await costume();
  const troupe = new Troupe(crewSize(raft), droid, quarry);
  const rigging = buildRigging(quarry, soft);
  const crew = buildCrew(raft, troupe, host.workers.length ? host.workers.map((w) => w.color) : ['#ee6018', '#35c6e6', '#ffc861']);
  const ship = new THREE.Group();
  ship.add(raft.group, raft.wreck, troupe.mesh, rigging.group);

  const towers = [capsule(PALETTE.red, '101'), capsule(PALETTE.blue, '303')];
  for (const [i, tower] of towers.entries()) {
    tower.group.scale.setScalar(TOWER.radius);
    tower.group.position.set((i ? 1 : -1) * TOWER.x, -6, TOWER.z);
  }
  const pill = titlePill(TITLE, PILL.radius, PILL.length);
  pill.mesh.position.set(0, PILL.y, PILL.z);

  const flock = 46;
  const wing = new THREE.BufferGeometry();
  wing.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, -0.35, 0, 0, 0.35, 1.5, 0.35, 0.25, 0, 0, 0.35, 0, 0, -0.35, -1.5, 0.35, 0.25], 3));
  wing.computeVertexNormals();
  const birds = new THREE.InstancedMesh(wing, new THREE.MeshBasicMaterial({ color: PALETTE.white, side: THREE.DoubleSide }), flock);
  birds.frustumCulled = false;
  const bird = new THREE.Object3D();

  const eye = new THREE.Vector3();
  const aim = new THREE.Vector3();
  const from = new THREE.Vector3();
  const sun = new THREE.Vector3();
  const ray = new THREE.Vector3();
  const inverse = new THREE.Matrix4();
  return {
    id: 'unfold',
    scene,
    look: look({ bloom: 0.55, saturation: 1.06 }),
    update(cue) {
      const { time } = cue;
      const flow = sailed(time);
      scene.add(colony.group, ship, ...towers.map((t) => t.group), pill.mesh, birds, ...rigging.flare);
      ship.position.set(0, DECK + 0.7 * Math.sin(flow * 0.8), 150 - SPEED * flow);
      const heave = soft ? 0.2 : 1;
      ship.rotation.set(0.016 * Math.sin(flow * 0.93 + 1) * heave, 0.02 * Math.sin(flow * 0.5) * heave, 0.022 * Math.sin(flow * 0.71) * heave);
      ship.updateMatrixWorld(true);
      colony.update(cue, { ...light(time), path: 2.2, clear: towers.map((t) => ({ x: t.group.position.x, z: TOWER.z, radius: TOWER.radius + 3 })), shadow: { x: 0, y: DECK, z: ship.position.z, reach: 19 } });
      raft.update(flow, time - BAR.desks);
      crew.update(cue);
      rigging.update(cue, flow, crew.hold);
      pill.mesh.visible = time >= BAR.title;
      // The title rolls up into the light and settles on the beat after the drop-out.
      const roll = rush((time - BAR.title) / (timeOfBar(15.5) - BAR.title));
      pill.mesh.rotation.set(soft ? 0.02 : mix(0.95, 0.02, roll), 0, 0.012 * Math.sin(time * 0.6));
      // Still arriving until the cut, so the shot never sits.
      pill.mesh.position.set(0, PILL.y + 1.5 * Math.sin(time * 0.5), PILL.z + (soft ? 25 : 62 * ramp(time, BAR.title, BAR.out + 0.8)));
      for (let i = 0; i < flock; i++) {
        const lane = (i * 0.618) % 1;
        const turn = time * (0.22 + 0.12 * lane) + i * 0.41;
        const reach = 34 + lane * 26;
        const side = i % 2 ? 1 : -1;
        bird.position.set(side * TOWER.x + Math.cos(turn * side) * reach, 88 + lane * 42 + 3 * Math.sin(turn * 2 + i), TOWER.z + Math.sin(turn * side) * reach);
        bird.rotation.set(0, -turn * side + (side > 0 ? Math.PI : 0), 0.35 * side, 'YXZ');
        const flap = Math.sin(time * (7 + 3 * lane) + i * 2.4) * 0.5 + 0.5;
        bird.scale.set(1, 0.2 + 2.2 * flap, 1);
        bird.updateMatrix();
        birds.setMatrixAt(i, bird.matrix);
      }
      birds.instanceMatrix.needsUpdate = true;
    },
    camera(cue, camera) {
      const { time } = cue;
      camera.near = 0.08;
      // Soft mode holds one framing for each beat of the story.
      if (time < BAR.under) {
        // One take: over a droid's shoulder, round to the faces, back and up until the world is in frame, then down at the deck.
        const creep = soft ? Number(time >= timeOfBar(10)) : 0.9 * ramp(time, timeOfBar(9.5), timeOfBar(10.75)) + 0.1 * clamp01((time - BAR.desks) / (BAR.reveal - BAR.desks));
        const pull = soft ? Number(time >= BAR.reveal) : rush((time - BAR.reveal) / 3.9) * ramp(time, BAR.reveal - 0.15, BAR.reveal + 0.6);
        const over = clamp01((time - BAR.reveal) / (BAR.under - BAR.reveal));
        const dive = soft ? Number(time >= BAR.dive) : 1 - (1 - clamp01((time - BAR.dive) / (BAR.under - BAR.dive))) ** 2.4;
        from.set(HERO.x + mix(2.25, 4.5, creep), mix(1.5, 1.32, creep), HERO.z + mix(2.5, 0.55, creep));
        eye.set(soft ? 0 : mix(-9, 4, over), 18, 41).lerp(ray.set(7.5, 6.4, 18.5), dive);
        eye.lerpVectors(from, eye, pull);
        eye.y += 5 * Math.sin(pull * Math.PI);
        aim.set(HERO.x + mix(0.95, 0.5, creep), mix(1.12, 1, creep), HERO.z + mix(0.1, 0.05, creep)).lerp(from.set(0, 6, -40).lerp(ray.set(-1.2, 2.3, -3), dive), pull);
        lens(camera, mix(36, 50, pull));
      } else if (time < BAR.title) {
        const k = soft ? (time < BAR.sun ? 0.16 : 0.92) : clamp01((time - BAR.under) / (BAR.title - BAR.under));
        UNDER.eye.getPoint(k, eye);
        UNDER.aim.getPoint(k, aim);
        lens(camera, 58);
      } else {
        // Low behind the droids at the bow, who are the bottom of the frame.
        const k = soft ? 0.5 : clamp01((time - BAR.title) / (BAR.out + 0.4 - BAR.title));
        const settle = soft ? 1 : rush((time - BAR.title) / 1.2);
        eye.set(mix(-0.35, 0.1, k), mix(0.7, 1.25, settle) + 0.25 * k, mix(-9.2, -10.3, settle) - 0.5 * k);
        aim.set(0, mix(9, 5.8, settle), -60);
        lens(camera, 46);
      }
      camera.position.copy(eye).applyMatrix4(ship.matrixWorld);
      camera.lookAt(aim.applyMatrix4(ship.matrixWorld));

      // The glare is hidden exactly while the floor is between the lens and the sun.
      sun.set(0, SUN.y, ship.position.z - SUN.ahead);
      inverse.copy(ship.matrixWorld).invert();
      eye.copy(camera.position).applyMatrix4(inverse);
      ray.copy(sun).applyMatrix4(inverse).sub(eye);
      const clear = eye.y > -0.4 ? 1 : overboard(eye.x + (ray.x * (-0.4 - eye.y)) / ray.y, eye.z + (ray.z * (-0.4 - eye.y)) / ray.y) + 0.3;
      const under = time >= BAR.under && time < BAR.title ? clamp01(clear) : 0;
      const burst = soft ? 0.35 : 0.5 + 0.9 * Math.exp(-Math.max(0, time - BAR.sun) * 2.2);
      rigging.shine(sun, sun.distanceTo(camera.position), under * burst);
    },
    dispose() {
      colony.group.removeFromParent();
      rigging.dispose();
      raft.dispose();
      troupe.dispose();
      droid.dispose();
      quarry.dispose();
      env.dispose();
      pill.press.dispose();
      ship.clear();
      release(scene);
    },
  };
};
