import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import * as THREE from 'three';
import { EYE_HEIGHT } from '../src/client/player.js';
import { Body } from '../src/client/world/concert/body.js';
import { newOwner } from '../src/client/world/concert/owner.js';
import { depth, link, newGate, outside, type Link } from '../src/client/world/concert/seam.js';
import { buildCranes } from '../src/client/world/whitepill/paper/cranes.js';
import { paperLight } from '../src/client/world/whitepill/paper/light.js';
import { before, grow, grown, HULL, passed, type Room, share, span, type Stand, WALLS, wayOut } from '../src/client/world/whitepill/pill/nesting.js';

// Vite turns a model imported with ?url into its address. Node needs telling.
registerHooks({
  resolve: (specifier, context, next) => (specifier.endsWith('?url') ? { url: `data:text/javascript,export default ${encodeURIComponent(JSON.stringify(specifier))}`, format: 'module', shortCircuit: true } : next(specifier, context)),
});
type Pose = { at: THREE.Vector3; size: number };
type Way = ReturnType<typeof wayOut>;
const { hemmed } = await import('../src/client/world/whitepill/acts/pill.js');
const { LEADS } = await import('../src/client/world/whitepill/pill/growing.js');

test('the paper light releases its shadow pass without taking the cranes with it', () => {
  const light = paperLight();
  const { mesh, caster } = buildCranes(light.uniforms);
  light.casters.add(caster);
  const spent: string[] = [];
  caster.material.addEventListener('dispose', () => spent.push('shader'));
  caster.addEventListener('dispose', () => spent.push('instances'));
  mesh.geometry.addEventListener('dispose', () => spent.push('folds'));
  mesh.material.addEventListener('dispose', () => spent.push('paper'));
  light.dispose();
  assert.deepEqual(spent.sort(), ['instances', 'shader']);
});

test('a swimmer in the white pill can leave neither through its wall nor through the pill in the middle', () => {
  for (let i = 0; i < 4000; i++) {
    const at = new THREE.Vector3(Math.sin(i * 1.7) * 160, Math.sin(i * 2.3) * 70, Math.cos(i * 0.9) * 70).multiplyScalar((i % 40) / 40);
    const kept = at.clone();
    for (let step = 0; step < 400; step++) hemmed(kept);
    assert.ok(Math.hypot(kept.y, kept.z) < 64 * 0.7, `out through the wall from ${at.toArray()}`);
    const again = kept.clone();
    assert.equal(hemmed(again), false, `still inside the next pill from ${at.toArray()}`);
    assert.ok(again.distanceTo(kept) < 0.05, `never comes to rest from ${at.toArray()}`);
  }
});

test('the wall of the white pill never jerks somebody who arrives too far out', () => {
  for (let out = 30; out < 60; out += 0.5) {
    const at = new THREE.Vector3(-11, 0, out);
    const moved = at.clone();
    hemmed(moved);
    assert.ok(moved.distanceTo(at) < 0.35, `thrown ${moved.distanceTo(at)} m from ${out} m out`);
  }
});

const ROOM = { size: 1, floor: { x: 0, z: 0, half: [18, 13] as const } };
/** Somebody who grows out of a room towards a stand in the next, as the engine has them: frame by frame, in both rooms at once. */
function outgrow(wall: number, room: Room, at: THREE.Vector3, yaw: number, stand: Stand, see: (bar: number, here: Pose, there: Pose, way: Way, joined: Link) => void) {
  const way = wayOut(room, at, yaw, stand);
  const owner = newOwner(new Body());
  const shares: number[] = [];
  shares[wall] = share(room, way, at);
  const size = (bar: number) => [room.size * grown(bar, wall, shares), stand.size * grown(bar, wall + 1, shares)] as const;
  const [starts, ends] = [WALLS[wall] - LEADS[wall] / 4, WALLS[wall] + 0.75];
  owner.at.copy(at);
  owner.yaw = yaw;
  owner.size = size(starts)[0];
  const joined = link(owner, way.arrival, stand.pill, size(starts)[1], at.y, 0);
  const [feet, mapped] = [at.clone(), new THREE.Vector3()];
  let big = owner.size;
  for (let bar = starts; bar <= ends; bar += 1 / 240) {
    const [here, there] = size(bar);
    grow(feet, way.from, here / big);
    big = here;
    see(bar, { at: feet, size: here }, { at: mapped.copy(feet).applyMatrix4(joined.to), size: there }, way, joined);
  }
}
/** The colony is a pill already, and whoever grows out of it goes through its own hull. */
const COLONY: Room = { size: 44.7, floor: { x: 0, z: 0, half: [48, 280] }, shell: { at: new THREE.Vector3(0, 260, 0), yaw: 0 } };
/** All over the room and looking every way, and a few times out of a room for a giant into one for somebody ordinary. */
function* everywhere() {
  const stands: Stand[] = [
    { size: 1, pill: new THREE.Vector3(-1.8, 1.17, 3.2), yaw: Math.PI },
    { size: 8, pill: new THREE.Vector3(40, 9.4, -12), yaw: 0.7 },
  ];
  for (const size of [1, 8])
    for (const [i, x] of [-16, -5, -1.8, 4, 16].entries())
      for (const [j, z] of [-11, 0, 2.2, 11].entries())
        yield { room: { size, floor: { x: 0, z: 0, half: [18 * size, 13 * size] as const } }, at: new THREE.Vector3(x * size, 0, z * size), yaw: (i * 4 + j) * 1.3, stand: stands[(i + j) % 2] };
  for (const [i, x] of [-40, 0, 40].entries()) yield { room: COLONY, at: new THREE.Vector3(x, 0, x * 3), yaw: i * 1.9, stand: stands[0] };
}

test('growing out of a pill is one exact similarity: the pill never moves in their view, and they come to rest in front of it', () => {
  const [eye, toPill, was] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (const { room, at, yaw, stand } of everywhere()) {
    let last: Pose | null = null;
    was.set(0, 0, 0);
    outgrow(1, room, at, yaw, stand, (_, here, there, way, joined) => {
      const spot = `from ${at.toArray()} looking ${yaw}`;
      toPill.subVectors(way.from, eye.copy(here.at).setY(here.at.y + EYE_HEIGHT * here.size)).normalize();
      if (was.lengthSq()) assert.ok(toPill.distanceTo(was) < 1e-6, `slides across their view ${spot}`);
      was.copy(toPill);
      assert.ok(way.from.clone().applyMatrix4(joined.to).distanceTo(way.to) < 1e-6 * stand.size, `the two rooms disagree about it ${spot}`);
      last = { at: there.at.clone(), size: there.size };
    });
    assert.ok(Math.abs(last!.size / stand.size - 1) < 1e-9);
    assert.ok(last!.at.distanceTo(before(stand)) < 1e-6 * stand.size, `comes to rest ${last!.at.distanceTo(before(stand))} m off`);
  }
});

test('their eyes go through the glass on the bar, wherever they stand', () => {
  const eye = new THREE.Vector3();
  for (const { room, at, yaw, stand } of [...everywhere(), { room: ROOM, at: new THREE.Vector3(-1.8, 0, 2.2), yaw: Math.PI, stand: { size: 1, pill: new THREE.Vector3(-1.8, 1.17, 3.2), yaw: Math.PI } }]) {
    const crossed: number[] = [];
    let within = true;
    outgrow(0, room, at, yaw, stand, (bar, here, _, way) => {
      const hull = { at: way.at, normal: way.along, radius: HULL.radius * room.size, half: new THREE.Vector2(HULL.half * room.size, 0) };
      const inside = outside(hull, eye.copy(here.at).setY(here.at.y + EYE_HEIGHT * here.size)) < 0;
      if (within && !inside) crossed.push(bar);
      assert.ok(within || !inside, 'back in through the glass');
      within = inside;
    });
    const spot = `from ${at.toArray()} looking ${yaw}`;
    assert.equal(crossed.length, 1, `never leaves ${spot}`);
    const off = crossed[0] - WALLS[0];
    assert.ok(Math.abs(off) < 0.01, `through ${off} bars late ${spot}`);
  }
});

test('they stand still between one wall and the next', () => {
  for (const [wall, bar] of WALLS.entries()) {
    const [begins, rest] = span(wall);
    assert.ok(begins >= bar - LEADS[wall] / 4, `grows before the glass is there at ${bar}`);
    assert.ok(rest < bar + 0.6);
    assert.equal(passed(rest + 0.01), wall + 1);
    assert.equal(grown(rest + 0.01, wall + 1), 1);
  }
  assert.equal(passed(WALLS[0] - 1), 0);
});

test('what is cut away in front of the glass is never the glass', () => {
  const camera = new THREE.PerspectiveCamera(62, 1.6);
  const at = new THREE.Vector3(3, 1, -2);
  const skin = new THREE.Vector3();
  const seen = new THREE.Vector3();
  let nearer = 0;
  for (let i = 0; i < 300; i++) {
    const normal = new THREE.Vector3(Math.cos(i), 0, Math.sin(i));
    const hull = { ...newGate(), at, normal, radius: 6, half: new THREE.Vector2(6.5, 0) };
    const away = 14 + (i % 50) * 3;
    camera.position
      .set(Math.sin(i * 1.3), 0.1 + 0.5 * Math.abs(Math.sin(i * 0.7)), Math.cos(i * 1.3))
      .multiplyScalar(away)
      .add(at);
    camera.lookAt(at.x + 9 * Math.sin(i * 2.1), at.y, at.z + 9 * Math.cos(i * 2.1));
    camera.updateMatrixWorld(true);
    const cut = depth(hull, camera);
    if (cut > 0.45 * outside(hull, camera.position) + 1e-6) nearer++;
    for (let n = 0; n < 200; n++) {
      skin.setFromSphericalCoords(hull.radius, Math.acos(1 - (2 * (n + 0.5)) / 200), n * 2.4);
      skin
        .addScaledVector(normal, Math.sign(skin.dot(normal)) * hull.half.x)
        .add(at)
        .applyMatrix4(camera.matrixWorldInverse);
      const { x, y } = seen.copy(skin).applyMatrix4(camera.projectionMatrix);
      if (skin.z > 0 || Math.max(Math.abs(x), Math.abs(y)) > 1) continue;
      assert.ok(-skin.z > cut - 1e-6, `the glass begins ${-skin.z} m ahead and the picture ${cut} m`);
    }
  }
  assert.ok(nearer > 250, 'whoever looks at the hull has the view begin at its front');
});
