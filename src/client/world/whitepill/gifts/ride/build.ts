import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Owner } from '../../../concert/owner';
import { buildCar } from '../../abundance/car';
import { FINISHES, painted, type PaintBox } from '../../abundance/paint';
import { ease } from '../../monuments/motion';
import { timeOfBeat, type Cue } from '../../score';
import { clamp01, pop } from '../../stage/kit';
import { TAU, type People, type Person } from '../people';
import { ON } from '../times';
import { CAR } from './car';
import { boarded, carAt, frame, GAP, kerb, kerbside, ROAD, roadAt, speedAt, travel } from './shape';

const { sin, cos, PI, max, min, floor, exp } = Math;
/** Metres of road between one plank of it and the next. */
const PLANK = 0.82;
const PLANKS = 170;
/** How far ahead of the car the road is laid, and how far behind it is let go. */
const LAID = 74;
const KEPT = 16;
/** A ring of droids stands across the road on each of these beats. */
const HOOPS = [219, 220, 221, 222, 223, 227, 228];
const RING = 12;
/** Guards that go along beside the car. The first four carry the owner's friends. */
export const GUARDS = [
  { side: 1, ahead: 2.4, wide: 3.6, high: 0.35 },
  { side: -1, ahead: 2.4, wide: 3.6, high: 0.35 },
  { side: 1, ahead: -3, wide: 3.1, high: 0.35 },
  { side: -1, ahead: -3, wide: 3.1, high: 0.35 },
  { side: 1, ahead: 9, wide: 5.4, high: 0.8 },
  { side: -1, ahead: 9, wide: 5.4, high: 0.8 },
  { side: 1, ahead: 16, wide: 6.6, high: 1.6 },
  { side: -1, ahead: 16, wide: 6.6, high: 1.6 },
  { side: 1, ahead: -9.5, wide: 4.6, high: 0.9 },
  { side: -1, ahead: -9.5, wide: 4.6, high: 0.9 },
];

function plank(): THREE.BufferGeometry {
  const parts = [painted(new THREE.BoxGeometry(ROAD.half * 2 - 0.3, 0.14, PLANK - 0.07), ['#ee9026', 0.4, 0.3, 0.07, 0.5], 1), painted(new THREE.BoxGeometry(0.34, 0.1, PLANK - 0.07).translate(0, 0.08, 0), ['#fff1c4', 0.3, 0, 0.6, 0], 1)];
  for (const side of [-1, 1]) parts.push(painted(new THREE.BoxGeometry(0.16, 0.3, PLANK).translate(side * (ROAD.half - 0.08), 0.06, 0), ['#ffd68a', 0.3, 0, 0.7, 0], 1));
  const all = mergeGeometries(parts)!;
  for (const part of parts) part.dispose();
  return all;
}

/** The part of the car's side that is a door, in its own metres: from here on out, up, back and forward. */
const DOOR = { out: 0.55, up: 0.38, back: -0.6, front: 0.34, hinge: 0.8 };
/** Lacquer that is only there inside the doorways, or only outside them, with a gap to see the door by. */
function sawn(box: PaintBox, door: boolean): THREE.Material {
  const material = box.paint({ key: door ? 'gift-door' : 'gift-doorway', declare: '', bend: '', uniforms: {} }, true);
  const paint = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    paint.call(material, shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <clipping_planes_fragment>',
      `#include <clipping_planes_fragment>
      {
        vec3 at = vGrainAt / 0.62;
        float in_ = min(min(abs(at.x) - ${DOOR.out.toFixed(2)}, at.y - ${DOOR.up.toFixed(2)}), min(at.z - ${DOOR.back.toFixed(2)}, ${DOOR.front.toFixed(2)} - at.z));
        if (${door ? 'in_ < 0.005' : 'in_ > -0.005'}) discard;
      }`,
    );
  };
  material.side = THREE.DoubleSide;
  return material;
}
/** The triangles of the body that a door on one side can be made of. */
function doorOf(body: THREE.BufferGeometry, side: number): THREE.BufferGeometry {
  const { position } = body.attributes;
  const index: number[] = [];
  const all = body.index!;
  for (let i = 0; i < all.count; i += 3) {
    const corners = [all.getX(i), all.getX(i + 1), all.getX(i + 2)];
    const x = corners.map((v) => position.getX(v) * side);
    const y = corners.map((v) => position.getY(v));
    const z = corners.map((v) => position.getZ(v));
    if (max(...x) > DOOR.out && max(...y) > DOOR.up && max(...z) > DOOR.back && min(...z) < DOOR.front) index.push(...corners);
  }
  const door = new THREE.BufferGeometry();
  for (const [name, attribute] of Object.entries(body.attributes)) door.setAttribute(name, attribute);
  door.setIndex(index);
  return door;
}

/** The roof, folded down behind the back seat and strapped: they stand up in this car. */
function softTop(): THREE.BufferGeometry {
  const parts = [painted(new RoundedBoxGeometry(1.36, 0.06, 0.62, 2, 0.025).translate(0, 0.84, -1.3), FINISHES.Linen, 0.7)];
  for (const [y, z, thick, color] of [
    [0.86, -1.21, 0.09, '#dcc69d'],
    [0.88, -1.36, 0.1, '#c9b083'],
    [0.94, -1.27, 0.08, '#e2cda6'],
  ] as const)
    parts.push(
      painted(
        new THREE.CapsuleGeometry(thick, 1.1, 8, 20)
          .rotateZ(PI / 2)
          .scale(1, 0.72, 1.25)
          .translate(0, y, z),
        [color, 0.85, 0, 0, 0.3],
        1,
      ),
    );
  for (const x of [-0.42, 0.42]) {
    parts.push(
      painted(
        new THREE.TorusGeometry(0.19, 0.016, 8, 32)
          .rotateY(PI / 2)
          .scale(1.6, 0.72, 1.12)
          .translate(x, 0.89, -1.28),
        FINISHES.Poppy,
        1,
      ),
    );
    parts.push(painted(new RoundedBoxGeometry(0.07, 0.02, 0.055, 2, 0.008).translate(x, 1.03, -1.27), FINISHES.Gold, 1));
  }
  const all = mergeGeometries(parts)!;
  for (const part of parts) part.dispose();
  return all;
}

/** Eight gores of silk and the strings they hang from. */
function parachute(): THREE.BufferGeometry {
  const colors = ['#ef5a45', '#fff6e4', '#f4b53c', '#fff6e4', '#4f9fd8', '#fff6e4', '#59b596', '#fff6e4'];
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 8; i++) {
    const gore = new THREE.SphereGeometry(4.6, 8, 12, (i / 8) * TAU, TAU / 8, 0, 1.25);
    const at = gore.attributes.position;
    for (let v = 0; v < at.count; v++) {
      const bulge = 1 + 0.07 * sin(gore.attributes.uv.getX(v) * PI) * (1 - gore.attributes.uv.getY(v));
      at.setXYZ(v, at.getX(v) * bulge, at.getY(v) * 0.86, at.getZ(v) * bulge);
    }
    gore.computeVertexNormals();
    parts.push(painted(gore, [colors[i], 0.7, 0, 0.1, 0.1], 1));
    const angle = (i / 8) * TAU;
    const [x, z] = [-cos(angle) * 4.35, sin(angle) * 4.35];
    const [from, to] = [new THREE.Vector3(x, 1.25, z), new THREE.Vector3(x * 0.2, -4.4, z * 0.3)];
    const string = new THREE.CylinderGeometry(0.014, 0.014, from.distanceTo(to), 5).rotateX(PI / 2);
    string.lookAt(new THREE.Vector3().subVectors(to, from));
    string.translate(...from.add(to).multiplyScalar(0.5).toArray());
    parts.push(painted(string, FINISHES.White, 1));
    gore.dispose();
    string.dispose();
  }
  const all = mergeGeometries(parts)!;
  for (const part of parts) part.dispose();
  return all;
}

export async function buildRide(box: PaintBox, colors: readonly (readonly number[])[], soft: boolean) {
  const group = new THREE.Group();
  const car = await buildCar(box, '#ffffff');
  // Nobody at the wheel, and no roof: they stand up in it.
  car.troupe.mesh.visible = false;
  for (const name of ['Canopy', 'Rails']) car.group.getObjectByName(name)!.visible = false;
  const seat = new THREE.Group();
  seat.matrixAutoUpdate = false;
  seat.add(car.group);
  // Whoever stands up in the back would have the headrests in their eyes.
  const cabin = car.group.getObjectByName('Cabin')!.getObjectByName('Paint') as THREE.Mesh;
  const { position, aPaint } = cabin.geometry.attributes;
  const corners = [...cabin.geometry.index!.array];
  // Cream on steel posts, over seats that have hardly any blue in them.
  const headrest = (v: number) => position.getY(v) > 1.05 && position.getZ(v) < -0.93 && aPaint.getZ(v) > 0.3;
  cabin.geometry.setIndex(corners.filter((_, i) => !headrest(corners[i - (i % 3)])));
  const top = new THREE.Mesh(softTop(), box.paint());
  top.castShadow = top.receiveShadow = true;
  car.group.getObjectByName('Body')!.add(top);
  // A door each side, sawn out of the body and hinged at the front.
  const shell = car.group.getObjectByName('Body')!;
  const skin = shell.getObjectByName('Paint') as THREE.Mesh;
  skin.material = sawn(box, false);
  const wood = sawn(box, true);
  const doors = [-1, 1].map((side) => {
    const door = new THREE.Group();
    const leaf = new THREE.Mesh(doorOf(skin.geometry, side), wood);
    leaf.castShadow = leaf.receiveShadow = true;
    const card = painted(new RoundedBoxGeometry(0.03, 0.3, 0.78, 2, 0.012).translate(side * 0.7, 0.58, (DOOR.back + DOOR.front) / 2), FINISHES.Seat, 1);
    const handle = painted(new THREE.CapsuleGeometry(0.018, 0.12, 6, 12).rotateX(PI / 2).translate(side * 0.67, 0.66, DOOR.back + 0.24), FINISHES.Gold, 1);
    door.add(leaf, new THREE.Mesh(mergeGeometries([card, handle])!, box.paint()));
    for (const part of door.children) part.position.set(-side * DOOR.hinge, 0, -DOOR.front);
    door.position.set(side * DOOR.hinge, 0, DOOR.front);
    shell.add(door);
    return { door, side };
  });
  const planks = new THREE.InstancedMesh(plank(), box.paint(), PLANKS);
  const guards = new THREE.InstancedMesh(car.guard, car.material, GUARDS.length);
  const hoops = new THREE.InstancedMesh(painted(new THREE.TorusGeometry(4.7, 0.09, 10, 72), ['#ffd36b', 0.25, 0.4, 0.9, 0]), box.paint(), HOOPS.length);
  const open = { value: 0 };
  const silk = box.paint({ key: 'silk', declare: 'uniform float uOpen;', bend: 'transformed.xz *= mix(0.12, 1.0, uOpen); transformed.y *= mix(0.7, 1.0, uOpen);', uniforms: { uOpen: open } });
  const chute = new THREE.Mesh(parachute(), silk);
  silk.side = THREE.DoubleSide;
  chute.matrixAutoUpdate = false;
  for (const mesh of [planks, guards, hoops, chute]) {
    mesh.frustumCulled = false;
    mesh.castShadow = mesh.receiveShadow = true;
  }
  group.add(seat, planks, guards, hoops, chute);

  const road = frame();
  const [m, p, s] = [new THREE.Matrix4(), new THREE.Vector3(), new THREE.Vector3()];
  const [left, turn, tip] = [new THREE.Vector3(), new THREE.Matrix4(), new THREE.Quaternion()];
  const X = new THREE.Vector3(1, 0, 0);
  const hidden = new THREE.Matrix4().makeScale(1e-6, 1e-6, 1e-6);
  const basis = ({ at, right, up, ahead }: { at: THREE.Vector3; right: THREE.Vector3; up: THREE.Vector3; ahead: THREE.Vector3 }, out: THREE.Matrix4) => out.makeBasis(left.copy(right).negate(), up, ahead).setPosition(at);
  const who: Person = { x: 0, y: 0, z: 0, yaw: 0, coat: [1, 1, 1] };

  return {
    group,
    show(cue: Cue, owner: Owner, level: number, people: People) {
      const { time, beat } = cue;
      group.visible = time > ON.drive - 0.7 && time < ON.off + 0.4;
      if (!group.visible) return;
      const start = boarded(owner) ?? kerb(owner);
      const at = carAt(owner, time, level);
      const { u } = at;
      const bump = 0.05 * sin(beat * TAU) * min(1, speedAt(time) / 10);
      p.copy(at.at).addScaledVector(at.up, bump + 0.06);
      basis({ ...at, at: p }, seat.matrix).scale(s.setScalar(CAR.size));
      seat.matrixWorldNeedsUpdate = true;
      roadAt(u + 9, start, road);
      const steer = THREE.MathUtils.clamp((road.ahead.x * at.ahead.z - road.ahead.z * at.ahead.x) * -3, -0.9, 0.9);
      const glove = ease(time, ON.deal - 0.25, 0.3) * (1 - ease(time, ON.teach + 0.1, 0.3));
      car.pose(1, cue, { roll: (u + 34 * (time - ON.drive)) / 0.42, steer: steer + 0.25 * sin(beat * PI * 0.5), glove, shake: sin((time - ON.deal) * 14) * glove });
      seat.visible = true;
      // The one beside them opens as it stops, and shuts behind them.
      const ajar = ease(time, ON.aboard - 0.42, 0.3) * (1 - ease(time, ON.aboard + 0.45, 0.22));
      for (const { door, side } of doors) door.rotation.y = side === kerbside(owner) ? side * 1.25 * ajar : 0;

      // The planks fly up into their places ahead of them, and fall off again behind.
      const laid = min(ROAD.length + 6, time < ON.aboard - 0.2 ? 0 : (u + LAID) * ease(time, ON.aboard - 0.2, 1.3));
      const first = max(0, floor((u - KEPT - 26) / PLANK));
      for (let i = 0; i < PLANKS; i++) {
        const along = (first + i) * PLANK;
        const k = clamp01((laid - along) / 9);
        const gone = max(0, u - KEPT - along + 6 * sin(along * 7.3));
        if (k <= 0 || along > ROAD.length + 5 || (along > GAP[0] && along < GAP[1]) || gone > 26) {
          planks.setMatrixAt(i, hidden);
          continue;
        }
        roadAt(along, start, road);
        const up = pop(k);
        const side = (first + i) % 2 ? 1 : -1;
        p.copy(road.at).addScaledVector(road.up, -0.02 - (1 - up) * 7 + 0.05 * exp(-3 * cue.phase) * sin(along * 0.4 - beat * TAU));
        p.y -= 0.045 * gone * gone;
        basis({ ...road, at: p }, m);
        m.multiply(turn.makeRotationFromQuaternion(tip.setFromAxisAngle(X, (1 - k) * 2.6 * side + gone * 0.13 * side)));
        m.scale(s.setScalar(min(1, k * 4)));
        planks.setMatrixAt(i, m);
      }
      planks.instanceMatrix.needsUpdate = true;

      const hung = clamp01((time - ON.leap - 0.05) / 0.3) * (1 - clamp01((time - ON.lands + 0.12) / 0.25));
      open.value = pop(hung);
      chute.visible = hung > 0;
      p.copy(at.at).addScaledVector(at.up, 6.3 + 0.25 * sin(time * 9));
      basis({ ...at, at: p }, chute.matrix).multiply(turn.makeRotationZ(0.12 * sin(time * 5)));
      chute.matrixWorldNeedsUpdate = true;

      // The guards come up from under the wall and stay beside the car until the school.
      const joined = ease(time, ON.aboard - 0.3, 1.1) * (1 - ease(time, ON.parked - 1.1, 0.7));
      const riding = time < ON.parked;
      for (const [i, { side, ahead, wide, high }] of GUARDS.entries()) {
        const friend = i < 4;
        const here = friend ? ease(time, ON.aboard - 0.3, 0.6) * (1 - ease(time, ON.eject, 0.3)) : joined;
        if (here <= 0) {
          guards.setMatrixAt(i, hidden);
          continue;
        }
        const far = max(0.2, u + ahead);
        roadAt(far, start, road);
        const out = side * (wide + (friend ? 0 : (1 - here) * 26));
        const float = 0.16 * sin(beat * PI + i * 1.7);
        p.copy(road.at)
          .addScaledVector(road.right, out)
          .addScaledVector(road.up, high - (friend ? 0.35 : 0) + float * (friend ? 0.3 : 1) - (1 - here) * 7);
        basis({ ...road, at: p }, m);
        m.multiply(turn.makeRotationZ(-side * 0.1 * sin(beat * PI * 0.5 + i))).scale(s.setScalar(friend ? 0.86 : 1.1));
        guards.setMatrixAt(i, m);
        if (friend || !riding) continue;
        Object.assign(who, {
          x: p.x,
          y: p.y + 1.18,
          z: p.z,
          yaw: Math.atan2(road.ahead.x, road.ahead.z) - side * 0.5,
          size: 1.1,
          coat: colors[(i * 5) % colors.length],
          arms: 0.55 + 0.45 * sin(beat * PI * 0.5 + i),
          sit: 1,
          late: i * 0.13,
          crown: 0,
        });
        people.add(who);
      }
      guards.instanceMatrix.needsUpdate = true;

      for (const [i, on] of HOOPS.entries()) {
        const when = timeOfBeat(on);
        const along = travel(when);
        const k = clamp01((time - when + 2.3) / 0.5);
        const passed = time - when;
        if (k <= 0 || passed > 0.9 || time < ON.aboard) {
          hoops.setMatrixAt(i, hidden);
          continue;
        }
        roadAt(along, start, road);
        const size = pop(k) * (1 + (soft ? 0.03 : 0.1) * exp(-4 * cue.phase));
        p.copy(road.at).addScaledVector(road.up, 1.5);
        basis({ ...road, at: p }, m).scale(s.setScalar(size));
        hoops.setMatrixAt(i, m);
        const spin = 0.35 * beat * (i % 2 ? 1 : -1);
        const yaw = Math.atan2(-road.ahead.x, -road.ahead.z);
        for (let n = 0; n < RING; n++) {
          const angle = (n / RING) * TAU + spin;
          const [cx, cy] = [cos(angle), sin(angle)];
          const reach = 5.25 * size;
          const away = max(0, passed) * 9;
          Object.assign(who, {
            x: p.x + (road.right.x * cx + road.up.x * cy) * (reach + away),
            y: p.y + (road.right.y * cx + road.up.y * cy) * (reach + away) - 0.7 * 1.05,
            z: p.z + (road.right.z * cx + road.up.z * cy) * (reach + away),
            yaw,
            size: 1.05 * min(1, k * 2),
            coat: colors[(n + i) % colors.length],
            roll: angle - PI / 2,
            star: 0.75,
            arms: 0.6,
            sit: 0,
            late: 0,
            crown: null,
          });
          people.add(who);
        }
      }
      hoops.instanceMatrix.needsUpdate = true;
    },
    dispose: () => car.dispose(),
  };
}
