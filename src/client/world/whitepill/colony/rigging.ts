import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SANS } from '../../../fonts';
import { toonUnique } from '../../toon';
import { cloth } from '../monuments/cloth';
import type { Quarry } from '../monuments/materials';
import { timeOfBar, type Cue } from '../score';
import { clamp01, mix, painted } from '../stage/kit';
import { bake, painting, TIPS } from './raft';
import { seeded } from './survey';

const MAST = { x: 0, z: -6.2, top: 10.6 };
/** The waste bin at the masthead that a lookout stands in. */
export const NEST = { x: 0, y: 7.75, z: -5.65 };
export const TABLE = { x: -4.6, z: -2.2, reach: 1.95 };
export const HELM = { x: 0, y: 1.12, z: 8.05 };
/** Both go over on a clap. */
export const OVERBOARD = { chair: timeOfBar(13.25), jug: timeOfBar(13.75) };

const GRAVITY = 7;
/** How far the wheel is over, in radians. */
export const wheel = (cue: Cue) => 0.8 * Math.sin(cue.beat * Math.PI * 0.25) + 0.12 * Math.sin(cue.beat * Math.PI);
/** The ball crosses once a beat and is struck on it. */
export function rally(beat: number) {
  const side = Math.floor(beat) % 2 ? 1 : -1;
  const k = beat - Math.floor(beat);
  // It touches down three fifths of the way over.
  const high = k < 0.6 ? 0.34 * (1 - k / 0.6) + 1.5 * (k / 0.6) * (1 - k / 0.6) : 0.34 * ((k - 0.6) / 0.4) + 0.9 * ((k - 0.6) / 0.4) * (1 - (k - 0.6) / 0.4);
  return { side, k, x: TABLE.x + side * mix(-1.45, 1.45, k), y: 0.86 + high, z: TABLE.z + 0.35 * Math.sin(Math.floor(beat) * 2.4 + k * 1.3) };
}

function board() {
  return painted(1536, 860, (c) => {
    c.fillStyle = '#c9c6bd';
    c.fillRect(0, 0, 1536, 860);
    // The ghosts of older meetings.
    c.globalAlpha = 0.12;
    c.fillStyle = '#4a5a80';
    c.font = `600 58px ${SANS}`;
    for (const [i, line] of ['Q3 PLAN', 'more walls?', 'parking', 'quieter gong'].entries()) c.fillText(line, 90 + (i % 2) * 940, 110 + i * 200);
    c.globalAlpha = 1;
    c.fillStyle = '#b5300a';
    c.textAlign = 'center';
    c.font = `900 400px ${SANS}`;
    c.save();
    c.translate(768, 470);
    c.rotate(-0.035);
    c.fillText('SHIP IT', 0, 0, 1330);
    c.restore();
    c.strokeStyle = '#1d2f5c';
    c.lineWidth = 16;
    c.lineCap = 'round';
    c.beginPath();
    for (let x = 130; x <= 1406; x += 8) c.lineTo(x, 640 + 26 * Math.sin(x * 0.03));
    c.stroke();
    c.beginPath();
    c.moveTo(620, 640);
    c.lineTo(670, 760);
    c.lineTo(870, 760);
    c.lineTo(920, 640);
    c.moveTo(770, 640);
    c.lineTo(770, 545);
    c.stroke();
    for (const [i, color] of ['#c98a1e', '#2f8a86', '#b8433c'].entries()) {
      c.fillStyle = color;
      c.fillRect(110 + i * 128, 690 - (i % 2) * 14, 104, 104);
    }
  });
}

/** A radial glow with fine rays, drawn once and tinted by its material. */
const glare = () =>
  painted(512, 512, (c) => {
    c.fillStyle = '#000';
    c.fillRect(0, 0, 512, 512);
    c.globalCompositeOperation = 'lighter';
    const soft = c.createRadialGradient(256, 256, 0, 256, 256, 256);
    for (const [k, a] of [
      [0, 1],
      [0.06, 0.75],
      [0.18, 0.22],
      [0.5, 0.05],
      [1, 0],
    ])
      soft.addColorStop(k, `rgba(255,255,255,${a})`);
    c.fillStyle = soft;
    c.fillRect(0, 0, 512, 512);
    c.translate(256, 256);
    const random = seeded(8);
    for (let i = 0; i < 26; i++) {
      const long = 90 + random() * 160;
      const ray = c.createLinearGradient(0, 0, long, 0);
      ray.addColorStop(0, 'rgba(255,255,255,0.28)');
      ray.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = ray;
      c.rotate(random() * 1.7);
      c.beginPath();
      c.moveTo(0, -3);
      c.lineTo(long, 0);
      c.lineTo(0, 3);
      c.fill();
    }
  });

/** Everything that makes a floor a boat: mast, whiteboard sail, chair for a wheel, and what falls off it. */
export function buildRigging(quarry: Quarry, soft: boolean) {
  const group = new THREE.Group();
  const mine = new Set<{ dispose(): void }>();
  const own = <T extends { dispose(): void }>(thing: T) => (mine.add(thing), thing);
  const paint = own(toonUnique('#ffffff', 'paint'));
  paint.vertexColors = true;
  const random = seeded(77);

  const tint = (hex: string) => new THREE.Color(hex);
  const parts: THREE.BufferGeometry[] = [];
  const add = (geometry: THREE.BufferGeometry, color: string) => void parts.push(painting(geometry, tint(color)));
  add(new THREE.CylinderGeometry(0.09, 0.14, MAST.top, 14).translate(MAST.x, MAST.top / 2, MAST.z), '#8a4a24');
  add(new THREE.CylinderGeometry(0.32, 0.4, 0.3, 16).translate(MAST.x, 0.15, MAST.z), '#3a3a40');
  for (const y of [2.92, 7.3]) add(new THREE.CylinderGeometry(0.07, 0.07, 8.6, 10).rotateZ(Math.PI / 2).translate(MAST.x, y, MAST.z + 0.14), '#8a4a24');
  for (const y of [3.02, 7.2]) add(new THREE.BoxGeometry(7.76, 0.12, 0.16).translate(MAST.x, y, MAST.z + 0.32), '#8d9298');
  for (const x of [-3.88, 3.88]) add(new THREE.BoxGeometry(0.12, 4.3, 0.16).translate(x, 5.11, MAST.z + 0.32), '#8d9298');
  add(new THREE.CylinderGeometry(0.5, 0.4, 0.62, 18, 1, true).translate(NEST.x, NEST.y + 0.3, NEST.z), '#33565a');
  add(new THREE.CylinderGeometry(0.5, 0.4, 0.62, 18, 1, true).scale(-0.97, 1, 0.97).translate(NEST.x, NEST.y + 0.3, NEST.z), '#25393d');
  add(new THREE.CylinderGeometry(0.4, 0.4, 0.05, 18).translate(NEST.x, NEST.y, NEST.z), '#25393d');
  const notes = ['#d69a2a', '#d4572a', '#2f8f8a', '#c25a78', '#7ba03c'];
  for (const [x, z, bunting] of [
    [-9.5, -3.4, false],
    [9.5, -3.4, false],
    [-9.4, 10.3, true],
    [9.4, 10.3, true],
  ] as const) {
    const from = new THREE.Vector3(0, 8.6, MAST.z);
    const rope = new THREE.QuadraticBezierCurve3(from, new THREE.Vector3(x * 0.52, bunting ? 2.7 : 4, mix(MAST.z, z, 0.52)), new THREE.Vector3(x, 0.05, z));
    add(new THREE.TubeGeometry(rope, 24, 0.032, 5), bunting ? '#2f5f9a' : '#d4572a');
    if (!bunting) continue;
    for (let i = 1; i < 20; i++) {
      const p = rope.getPoint(i / 21);
      // Low ones would hang in the lens of the opening shot.
      if (p.y < 3.6) continue;
      add(
        new THREE.BoxGeometry(0.36, 0.36, 0.012)
          .translate(0, -0.2, 0)
          .rotateX((random() - 0.5) * 0.5)
          .rotateY(Math.atan2(x, z) * 0.4 + (random() - 0.5) * 0.4)
          .translate(p.x, p.y, p.z),
        notes[i % notes.length],
      );
    }
  }
  // Somebody saved the ping-pong table.
  add(new THREE.BoxGeometry(2.74, 0.06, 1.52).translate(TABLE.x, 0.8, TABLE.z), '#17604a');
  for (const z of [-0.74, 0, 0.74]) add(new THREE.BoxGeometry(2.74, 0.004, 0.03).translate(TABLE.x, 0.834, TABLE.z + z), '#a8a498');
  for (const x of [-1.35, 1.35]) add(new THREE.BoxGeometry(0.03, 0.004, 1.52).translate(TABLE.x + x, 0.834, TABLE.z), '#a8a498');
  add(new THREE.BoxGeometry(0.02, 0.2, 1.7).translate(TABLE.x, 0.93, TABLE.z), '#8d9298');
  for (const x of [-1.05, 1.05]) for (const z of [-0.6, 0.6]) add(new THREE.BoxGeometry(0.07, 0.8, 0.07).translate(TABLE.x + x, 0.4, TABLE.z + z), '#2a2a2e');
  add(new THREE.BoxGeometry(0.56, 1.05, 0.56).translate(-9.2, 0.525, 3), '#9a958c');
  add(new THREE.BoxGeometry(0.3, 0.16, 0.06).translate(-8.92, 0.78, 3).rotateY(0), '#d4572a');
  const fittings = new THREE.Mesh(own(mergeGeometries(parts)!), paint);
  fittings.castShadow = fittings.receiveShadow = true;

  const writing = own(board());
  const sail = new THREE.Group();
  const sheet = own(new THREE.PlaneGeometry(7.66, 4.1));
  const enamel = own(new THREE.MeshLambertMaterial({ map: writing, color: '#d8d4ca' }));
  for (const side of [1, -1]) {
    const face = new THREE.Mesh(sheet, enamel);
    face.position.set(MAST.x, 5.11, MAST.z + 0.32 + side * 0.05);
    face.rotation.y = side > 0 ? 0 : Math.PI;
    face.castShadow = side > 0;
    face.receiveShadow = true;
    sail.add(face);
  }
  const colours = own(
    painted(512, 288, (c) => {
      c.fillStyle = '#d2400c';
      c.fillRect(0, 0, 512, 288);
      c.translate(256, 144);
      c.rotate(-0.5);
      c.fillStyle = '#e6e0d4';
      c.beginPath();
      c.roundRect(-140, -52, 280, 104, 52);
      c.fill();
      c.fillStyle = '#8f1016';
      c.beginPath();
      c.roundRect(-140, -52, 140, 104, [52, 0, 0, 52]);
      c.fill();
    }),
  );
  const flag = cloth(quarry, 3.4, 1.9, 'flag', { map: colours });
  own(flag.mesh.geometry);
  flag.mesh.position.set(MAST.x, MAST.top, MAST.z);
  flag.mesh.rotation.y = -0.75;

  // Two loose chairs: one is the ship's wheel, the other is about to leave.
  const { solid, lamp } = bake('task-chair');
  lamp?.dispose();
  const chairs = own(new THREE.InstancedMesh(own(solid), paint, 2));
  chairs.frustumCulled = false;
  chairs.castShadow = true;
  const bottle = own(
    painting(
      new THREE.LatheGeometry(
        [
          [0.01, 0],
          [0.25, 0.02],
          [0.27, 0.12],
          [0.245, 0.2],
          [0.27, 0.28],
          [0.27, 0.5],
          [0.2, 0.62],
          [0.08, 0.68],
          [0.08, 0.8],
          [0.01, 0.8],
        ].map(([x, y]) => new THREE.Vector2(x, y)),
        20,
      ),
      tint('#4f9dc4'),
    ),
  );
  const jug = new THREE.Mesh(bottle, paint);
  jug.castShadow = true;
  const drops = own(new THREE.InstancedMesh(own(new THREE.IcosahedronGeometry(0.07, 1)), own(new THREE.MeshLambertMaterial({ color: '#8fcbe0', emissive: '#28586c' })), 44));
  drops.frustumCulled = false;
  const falls = Array.from({ length: 44 }, () => ({ late: random() * 0.75, x: (random() - 0.5) * 1.1, y: random() * 1.2, z: (random() - 0.5) * 1.1, size: 0.5 + random() * 1.1 }));

  const ball = new THREE.Mesh(own(new THREE.SphereGeometry(0.085, 14, 10)), own(new THREE.MeshLambertMaterial({ color: '#e8762c', emissive: '#6a2606' })));
  const bat = own(
    mergeGeometries([painting(new THREE.CylinderGeometry(0.17, 0.17, 0.03, 18).rotateX(Math.PI / 2).translate(0, -0.42, 0), tint('#b3201a')), painting(new THREE.BoxGeometry(0.05, 0.2, 0.04).translate(0, -0.2, 0), tint('#8a5a34'))])!,
  );
  const bats = own(new THREE.InstancedMesh(bat, paint, 2));
  bats.frustumCulled = false;

  const PER = 16;
  const sparks = own(new THREE.InstancedMesh(own(new THREE.OctahedronGeometry(0.05, 0).scale(0.55, 2.4, 0.55)), own(new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffb45e').multiplyScalar(3) })), TIPS.length * PER));
  sparks.frustumCulled = false;

  const rod = new THREE.Mesh(
    own(
      mergeGeometries([
        painting(new THREE.CylinderGeometry(0.012, 0.035, 3.4, 6).translate(0, 1.7, 0).rotateX(1.05), tint('#8a4a24')),
        painting(new THREE.CylinderGeometry(0.012, 0.012, 7, 4).translate(0, 1.69 - 3.5, 2.95), tint('#cfc3a8')),
        painting(new THREE.SphereGeometry(0.16, 12, 8).translate(0, -5.4, 2.95), tint('#c4141c')),
        // The catch of the day is somebody's keyboard.
        painting(new THREE.BoxGeometry(0.5, 1.3, 0.06).rotateZ(0.12).translate(0.02, -6.35, 2.95), tint('#3a3a40')),
        ...Array.from({ length: 24 }, (_, i) => painting(new THREE.BoxGeometry(0.09, 0.12, 0.05).translate(-0.17 + (i % 4) * 0.115, -5.9 - Math.floor(i / 4) * 0.17, 2.99), tint(i === 9 ? '#d4572a' : '#9a958c'))),
      ])!,
    ),
    paint,
  );
  rod.position.set(-10.35, 0.12, -1.6);
  group.add(fittings, sail, flag.mesh, chairs, jug, drops, ball, bats, sparks, rod);

  const halo = own(glare());
  const flares = [
    [1, '#fff2d8'],
    [0.32, '#ffd9a0'],
  ].map(([size, color]) => {
    const material = own(new THREE.SpriteMaterial({ map: halo, color: color as string, blending: THREE.AdditiveBlending, transparent: true, depthTest: false, depthWrite: false, fog: false }));
    const sprite = new THREE.Sprite(material);
    sprite.renderOrder = 20;
    return { sprite, material, size: size as number, tone: new THREE.Color(color as string) };
  });

  const o = new THREE.Object3D();
  const turn = new THREE.Matrix4();
  const matrix = new THREE.Matrix4();
  const hand = new THREE.Vector3();
  return {
    group,
    flare: flares.map((f) => f.sprite),
    update(cue: Cue, flow: number, hold: (player: 0 | 1, into: THREE.Matrix4) => THREE.Matrix4) {
      const { time, beat } = cue;
      flag.set(1, flow);
      rod.rotation.set(0, -Math.PI / 2, 0.03 * Math.sin(beat * Math.PI));

      matrix
        .makeTranslation(HELM.x, HELM.y, HELM.z)
        .multiply(turn.makeRotationX(-Math.PI / 2))
        .multiply(turn.makeRotationY(wheel(cue)))
        .multiply(turn.makeScale(1.55, 1.55, 1.55));
      chairs.setMatrixAt(0, matrix);
      const gone = time - OVERBOARD.chair;
      const rolling = clamp01(1 + gone / 0.7);
      const t = Math.max(0, gone);
      o.position.set(-2.5 - 0.3 * t, -0.5 * GRAVITY * t * t, 9.7 + 1.5 * rolling * rolling + 2.4 * t);
      o.rotation.set(2.1 * t, 0.5 + 1.4 * rolling + 1.2 * t, 0.7 * t);
      o.scale.setScalar(t < 3 ? 1 : 0);
      o.updateMatrix();
      chairs.setMatrixAt(1, o.matrix);
      chairs.instanceMatrix.needsUpdate = true;

      const spilt = time - OVERBOARD.jug;
      const tip = clamp01(1 + spilt / 0.6) ** 2;
      const s = Math.max(0, spilt);
      jug.visible = s < 3;
      jug.position.set(-9.2 - 1.3 * tip - 1.6 * s, 1.05 + 0.18 * Math.sin(tip * Math.PI) - 0.5 * GRAVITY * s * s, 3 + 0.2 * s);
      jug.rotation.set(0.5 * s, 0, 1.3 * tip + 2.6 * s);
      for (const [i, drop] of falls.entries()) {
        const age = s - drop.late;
        const b = drop.late;
        o.position.set(-10.5 - 1.6 * b - (1.6 + drop.x) * age, 1.05 - 0.5 * GRAVITY * b * b + (drop.y - GRAVITY * b) * age - 0.5 * GRAVITY * age * age, 3 + 0.2 * b + drop.z * age);
        o.rotation.set(0, 0, 0);
        o.scale.setScalar(age > 0 && age < 2.2 ? drop.size * (1 - age * 0.3) : 0);
        o.updateMatrix();
        drops.setMatrixAt(i, o.matrix);
      }
      drops.instanceMatrix.needsUpdate = true;

      const shot = rally(beat);
      ball.position.set(shot.x, shot.y, shot.z);
      for (const player of [0, 1] as const) bats.setMatrixAt(player, hold(player, matrix));
      bats.instanceMatrix.needsUpdate = true;

      // A short in the network: each cable spits on its own beats.
      const [count, phase] = [Math.floor(beat), beat - Math.floor(beat)];
      for (const [c, tip3] of TIPS.entries())
        for (let i = 0; i < PER; i++) {
          const seed = seeded(1 + count * 97 + c * 13 + i * 1009);
          const lit = cue.driving && !soft && (count + c) % 2 === 0;
          const [a, up, out] = [seed() * 6.283, seed() * 2.6, 0.6 + seed() * 2.4];
          const life = phase / (0.35 + seed() * 0.6);
          const age = phase * 0.48;
          hand.set(Math.cos(a) * out, up - 9 * age, Math.sin(a) * out);
          o.position.set(tip3.x + hand.x * age, tip3.y - 0.14 + up * age - 4.5 * age * age, tip3.z + hand.z * age);
          o.quaternion.setFromUnitVectors(o.up, hand.normalize());
          o.scale.setScalar(lit && life < 1 ? 1.3 * (1 - life * life) : 0);
          o.updateMatrix();
          sparks.setMatrixAt(c * PER + i, o.matrix);
        }
      sparks.instanceMatrix.needsUpdate = true;
    },
    /** Hang the sun's glare at a point, `strength` 0 for none. */
    shine(where: THREE.Vector3, distance: number, strength: number) {
      for (const { sprite, material, size, tone } of flares) {
        sprite.visible = strength > 0.001;
        sprite.position.copy(where);
        sprite.scale.setScalar(distance * size * (0.9 + 0.25 * strength));
        material.color.copy(tone).multiplyScalar(strength);
      }
    },
    dispose() {
      for (const thing of mine) thing.dispose();
      group.removeFromParent();
      for (const { sprite } of flares) sprite.removeFromParent();
    },
  };
}
export type Rigging = ReturnType<typeof buildRigging>;
