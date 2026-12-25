import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import * as THREE from 'three';

// Vite turns a model imported with ?url into its address. Node needs telling.
registerHooks({
  resolve: (specifier, context, next) => (specifier.endsWith('?url') ? { url: `data:text/javascript,export default ${encodeURIComponent(JSON.stringify(specifier))}`, format: 'module', shortCircuit: true } : next(specifier, context)),
});
const { Slots } = await import('../src/client/world/sky/shaders.js');
const { buildCrowd } = await import('../src/client/world/whitepill/crowd.js');
const { seat } = await import('../src/client/world/concert/crowd/seating.js');
const { makeKeepsakes } = await import('../src/client/world/whitepill/endings/keepsakes.js');
const { grow } = await import('../src/client/world/whitepill/endings/tree.js');
const { seeded } = await import('../src/client/world/whitepill/stage/kit.js');
const { Lease } = await import('../src/client/world/concert/office/lease.js');
const { atOnce } = await import('../src/client/world/concert/turns.js');
const { Page } = await import('../src/client/world/whitepill/paper/page.js');
const { poseAt } = await import('../src/client/world/whitepill/performer/moves.js');
const { cueAt, timeOfBar } = await import('../src/client/world/whitepill/score.js');
const rail = await import('../src/client/world/whitepill/timeline/rail.js');
const { Deeds, newOwner } = await import('../src/client/world/concert/owner.js');
const { Body } = await import('../src/client/world/concert/body.js');

const MOVES = ['idle', 'groove', 'point', 'spin', 'jump', 'float', 'present', 'reach', 'sleep', 'walk', 'kneel', 'crouch', 'stomp', 'conduct', 'hoist', 'carry', 'cup', 'raise', 'offer', 'soar', 'skim'] as const;
type Pose = ReturnType<typeof poseAt>;
const LIMBS = [
  ['left', 'upper'],
  ['left', 'fore'],
  ['right', 'upper'],
  ['right', 'fore'],
] as const;
const unit = (v: readonly number[]) => v.map((c) => c / Math.hypot(...v));
const apart = (a: readonly number[], b: readonly number[]) => Math.hypot(...a.map((v, i) => v - b[i]));

function sound(pose: Pose, what: string) {
  for (const [side, bone] of LIMBS) assert.ok(Math.hypot(...pose[side][bone]) > 0.3, `${what}: ${side} ${bone} points nowhere`);
  for (const leg of [pose.legL, pose.legR]) assert.ok(leg.ball[1] > -0.02, `${what}: a foot is ${leg.ball[1]} m into the floor`);
}

test('the headliner always knows where its limbs point, keeps its feet above the floor and never jumps between frames', () => {
  for (const move of MOVES)
    for (const soft of [false, true]) {
      let last: Pose | null = null;
      for (let time = timeOfBar(39); time < timeOfBar(43); time += 1 / 60) {
        const pose = poseAt(time, { move, blend: 1, energy: 1, soft });
        const what = `${move}${soft ? ' (reduced motion)' : ''} at ${time.toFixed(2)}`;
        sound(pose, what);
        if (last) {
          assert.ok(apart(pose.root, last.root) < 0.12, `${what}: the body jumps ${apart(pose.root, last.root)} m`);
          // A disco arm snaps through 35 degrees in a frame. Much more would read as a glitch.
          for (const [side, bone] of LIMBS) assert.ok(apart(unit(pose[side][bone]), unit(last[side][bone])) < 0.65, `${what}: ${side} ${bone} jumps`);
        }
        last = pose;
      }
    }
});

test('changing move starts from the old one, ends on the new one and never swaps in a frame', () => {
  const time = timeOfBar(40.3);
  for (const was of MOVES)
    for (const move of MOVES) {
      if (was === move) continue;
      const at = (blend: number) => poseAt(time, { move, was, blend, energy: 1, soft: false });
      const from = poseAt(time, { move: was, blend: 1, energy: 1, soft: false });
      const to = poseAt(time, { move, blend: 1, energy: 1, soft: false });
      assert.ok(apart(at(0).root, from.root) < 1e-6 && apart(at(1).root, to.root) < 1e-6, `${was} to ${move}`);
      let last = at(0);
      for (let blend = 0.02; blend <= 1; blend += 0.02) {
        const pose = at(blend);
        assert.ok(apart(pose.root, last.root) < 0.12, `${was} to ${move} at ${blend}: the body jumps`);
        assert.ok(Math.abs(pose.yaw - last.yaw) < 0.4, `${was} to ${move} at ${blend}: it whips round`);
        last = pose;
      }
    }
});

test('holding a pill pinches the hand whatever the move', () => {
  for (const move of MOVES) assert.equal(poseAt(90, { move, blend: 1, energy: 0.7, soft: false, pinch: true }).right.pinch, 1);
});

test('the paper town folds the same way however a moment is come to, and never throws up whoever stands on it', () => {
  const body = new Body(false);
  const owner = newOwner(body);
  const page = atOnce(Page.make());
  const [from, to] = [timeOfBar(82.9), timeOfBar(90)];
  const still = { yaw: 0.4, pitch: 0, size: 1, grounded: true };
  for (let time = from; time < to; time += 1 / 60) owner.trail.note({ time, at: new THREE.Vector3(3, 0, -2), ...still });
  const drawn = () => (page.texture.image.data as Float32Array).slice();
  const seen = new Map<number, Float32Array>();
  let under = Number.NaN;
  for (let time = from; time < to; time += 1 / 60) {
    page.pose(time, owner);
    const high = page.height(3, -2);
    assert.ok(Number.isFinite(high), `nothing underfoot at ${time}`);
    // Faster than this a fold would be a kick, and those are asked for in `play`.
    if (!Number.isNaN(under)) assert.ok(high - under < 0.5, `up ${high - under} m in a frame at ${time}`);
    under = high;
    if (Math.round((time - from) * 60) % 37 === 0) seen.set(time, drawn());
  }
  for (const [time, before] of [...seen].reverse()) {
    page.pose(time, owner);
    assert.deepEqual(drawn(), before, `another shape at ${time}`);
  }
});

test('whatever an act changes in the office is put back exactly, newest first', () => {
  const lease = new Lease();
  const office = new THREE.Group();
  const lamp = new THREE.PointLight('#ffcc88', 3);
  const guest = new THREE.Group();
  const elsewhere = new THREE.Group();
  const stranger = new THREE.Group();
  elsewhere.add(stranger);
  lamp.position.set(1, 2, 3);
  office.add(lamp);
  const slots = new Slots(2, 3);
  slots.set(0, 1, 2, 3);
  slots.set(1, 4, 5, 6);
  const before = { ...lamp.position, color: lamp.color.getHex(), slots: slots.data.slice(), children: office.children.slice() };

  lease.set(lamp, 'intensity', 0);
  lease.set(lamp, 'intensity', 9);
  lease.copy(lamp.position, new THREE.Vector3(7, 8, 9));
  lease.copy(lamp.color, new THREE.Color('#ff0000'));
  lease.hide(lamp);
  lease.add(office, guest);
  lease.slot(slots, 3, 1, 9, 9, 9);
  lease.slot(slots, 3, 0, 8, 8, 8);
  assert.ok(lease.open && !lamp.visible && lamp.intensity === 9 && guest.parent === office && slots.data[0] === 8);
  // A guest the act has since handed to another scene stays there.
  elsewhere.add(guest);
  lease.restore();

  assert.equal(lease.open, false);
  assert.equal(lamp.intensity, 3);
  assert.equal(lamp.visible, true);
  assert.deepEqual({ ...lamp.position }, { x: before.x, y: before.y, z: before.z });
  assert.equal(lamp.color.getHex(), before.color);
  assert.deepEqual(slots.data, before.slots);
  assert.deepEqual(office.children, before.children);
  assert.equal(guest.parent, elsewhere);
  assert.equal(stranger.parent, elsewhere);
});

/** Lets the crowd choose who to draw for one view, the way the renderer does, and counts it. */
function drawn(crowd: ReturnType<typeof buildCrowd>, camera: THREE.PerspectiveCamera) {
  camera.updateMatrixWorld();
  crowd.group.updateMatrixWorld();
  let triangles = 0;
  let calls = 0;
  crowd.group.traverse((item) => {
    if (item instanceof THREE.LOD) item.update(camera);
  });
  crowd.group.traverseVisible((item) => {
    if (!(item instanceof THREE.Mesh)) return;
    const { index, instanceCount } = item.geometry as THREE.InstancedBufferGeometry;
    if (!instanceCount) return;
    calls++;
    triangles += (index!.count / 3) * instanceCount;
  });
  return { triangles, calls };
}

test('thirty thousand droids fit the budget from anywhere in the field and in the weightless tube', () => {
  const crowd = buildCrowd([{ name: 'Ada', color: '#ee6018' }], false);
  const camera = new THREE.PerspectiveCamera(46, 1.6, 0.05, 4000);
  const cue = cueAt(timeOfBar(45));
  crowd.update(cue, { shape: 'field', present: 1, hype: 1, lights: 1, clear: 24, land: false });
  let most = 0;
  for (const [x, y, z] of [
    [0, 1.65, 46],
    [-7, 1.6, 66],
    [0, 7, 84],
    [60, 44, 20],
    [0, 140, 34],
  ]) {
    camera.position.set(x, y, z);
    camera.lookAt(0, 14, 0);
    const { triangles, calls } = drawn(crowd, camera);
    most = Math.max(most, triangles);
    assert.ok(triangles < 700_000, `${triangles} triangles from ${x}, ${y}, ${z}`);
    assert.ok(calls <= 16, `${calls} draw calls`);
  }
  assert.ok(most > 50_000, 'nobody came');

  crowd.update(cue, { shape: 'float', present: 1, hype: 1, center: new THREE.Vector3(), clear: 6, tube: 240, lane: { to: new THREE.Vector3(0, 0, -400), radius: 5, wide: 60 } });
  for (let z = 60; z > -240; z -= 25) {
    camera.position.set(0, 0, z);
    camera.lookAt(0, 0, -400);
    const { triangles } = drawn(crowd, camera);
    assert.ok(triangles > 5_000 && triangles < 700_000, `${triangles} triangles at ${z}`);
  }
  crowd.update(cue, { shape: 'field', present: 0, hype: 0 });
  assert.equal(drawn(crowd, camera).triangles, 0);
  crowd.dispose();
});

test('nobody in the audience stands on the stage', () => {
  for (const shape of ['ring', 'field'] as const) {
    const seats = seat(shape, 3600, 24);
    for (let i = 0; i < seats.length; i += 4) assert.ok(Math.hypot(seats[i], seats[i + 2]) >= 23.5, `${shape}: seat ${i / 4} is on stage`);
  }
});

test('every limb of the tree of endings grows out of the one before it', () => {
  const branches = grow(seeded(4));
  assert.ok(branches.length > 1000);
  branches.forEach((branch, i) => {
    assert.ok(branch.parent < i);
    if (branch.parent < 0) return;
    const parent = branches[branch.parent];
    assert.ok(Math.min(...parent.points.map((p) => p.distanceTo(branch.points[0]))) < 1e-6, `branch ${i} hangs in the air`);
    assert.ok(branch.wide < parent.wide && branch.level === parent.level + 1);
  });
});

test('the keepsakes that return for the finale are light and stand on the ground', () => {
  const { shapes, dispose } = makeKeepsakes();
  for (const [name, geometry] of Object.entries(shapes)) {
    geometry.computeBoundingBox();
    const { min, max } = geometry.boundingBox!;
    assert.ok(geometry.getAttribute('position').count / 3 < 20_000 || geometry.index!.count / 3 < 20_000, `${name} is heavy`);
    assert.ok(min.y > -5 && min.y < 0.1 && max.y > 2, `${name} stands from ${min.y} to ${max.y}`);
  }
  dispose();
});

test('the one good branch carries whoever is on it to its end on the last note, and never drops, stops or jerks them', () => {
  const { T, LENGTH, FAST, HIGH, HOP } = rail;
  // As fast as the line goes, and a hop's own speed on top.
  const most = FAST + (4 * HIGH) / HOP;
  assert.ok(Math.abs(rail.metres(T.off, false) - LENGTH) < 1e-6);
  assert.ok(rail.metres(T.end + 1, true) < LENGTH - 20, 'the slow ride runs out of rail');
  for (const soft of [false, true])
    for (const hops of [[], [T.light + 0.2, T.mine - 0.3, T.baby - 0.05], [T.mine, T.mine + 0.66, T.mine + 1.32]]) {
      const last = new THREE.Vector3();
      const f = rail.frame();
      const feet = (time: number) => {
        const s = rail.metres(time, soft);
        const at = rail.frameAt(s, f).at.clone();
        at.y += rail.height(
          s,
          rail.hopping(
            time,
            hops.findLast((hop) => hop <= time),
            soft,
          ),
        );
        return at;
      };
      last.copy(feet(T.start));
      for (let time = T.start + 1 / 120; time < T.off; time += 1 / 120) {
        const at = feet(time);
        const speed = at.distanceTo(last) * 120;
        assert.ok(speed > 5 && speed < most, `${speed.toFixed(1)} m/s at ${time.toFixed(2)}`);
        assert.ok(at.y > rail.frameAt(rail.metres(time, soft), f).at.y - 0.7, `dropped at ${time.toFixed(2)}`);
        last.copy(at);
      }
    }
});

test('the light on the good branch starts under their boots and always reaches ahead of them', () => {
  for (const soft of [false, true]) {
    const { T } = rail;
    assert.deepEqual(rail.lit(T.light, soft)[0], rail.lit(T.light, soft)[1]);
    for (let time = T.light + 0.15; time < T.off; time += 0.02) {
      const [from, to] = rail.lit(time, soft);
      const s = rail.metres(time, soft);
      assert.ok(from < s && to > s + 3, `in the dark at ${time.toFixed(2)}`);
    }
  }
});

test('a lean is the same whichever frames it is asked for, and comes back when they let go', () => {
  const deeds = new Deeds();
  const at = new THREE.Vector3();
  deeds.note('lean', 10, at, at, 1);
  deeds.note('lean', 11, at, at, 0);
  assert.equal(rail.leaning(deeds.all('lean'), 9.9), 0);
  assert.ok(rail.leaning(deeds.all('lean'), 10.9) > 0.95);
  assert.ok(rail.leaning(deeds.all('lean'), 12) < 0.05);
  assert.equal(rail.leaning(deeds.all('lean'), 10.5), rail.leaning(deeds.all('lean').slice(0, 1), 10.5));
});
