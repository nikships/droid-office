import * as THREE from 'three';
import { PALETTE } from '../act';
import { sung, type Cue } from '../score';
import { clamp01, mix, pop, seeded } from '../stage/kit';
import type { Assets } from '../monuments/assets';
import { flurry } from '../monuments/flurry';
import { newTurn, splice } from '../monuments/materials';
import { after, cos, ease, max, PI, ring, sin } from '../monuments/motion';
import { Troupe } from '../monuments/troupe';
import type { Owner } from '../../concert/owner';
import { PARADISE, ROSES, SWING } from './shape';
import { local, type Frame } from './plan';
import { breathe } from '../../concert/turns';

const BOWERS = 4;
const HIDING = new THREE.Vector3(4.4, 0, 3.7);
/** Even points on a shape's surface, the same ones every time. */
function scatter(geometry: THREE.BufferGeometry, random: () => number) {
  const corners = geometry.index ? geometry.toNonIndexed().getAttribute('position') : geometry.getAttribute('position');
  const triangle = new THREE.Triangle();
  const read = (i: number) => triangle.setFromAttributeAndIndices(corners, i * 3, i * 3 + 1, i * 3 + 2);
  const until: number[] = [];
  let total = 0;
  for (let i = 0; i < corners.count / 3; i++) until.push((total += read(i).getArea()));
  return (at: THREE.Vector3, out: THREE.Vector3) => {
    const want = random() * total;
    let lo = 0;
    let hi = until.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (until[mid] < want) lo = mid + 1;
      else hi = mid;
    }
    read(lo).getNormal(out);
    const [a, b] = [Math.sqrt(random()), random()];
    at.copy(triangle.a)
      .multiplyScalar(1 - a)
      .addScaledVector(triangle.b, a * (1 - b))
      .addScaledVector(triangle.c, a * b);
  };
}

const FEAR = "The Pope's";
const FATHER = 'Father, you had';

/** "The Pope's afraid of paradise": the gates were never locked. */
export async function buildParadise({ quarry, droid, model, shape }: Assets) {
  const outer = new THREE.Group();
  const group = new THREE.Group();
  group.name = 'paradise';
  group.scale.setScalar(PARADISE.scale);
  outer.add(group);
  const turn = newTurn(24);
  turn.turn.value = 1;
  const stone = quarry.stone(turn, { scale: 1.2, light: '#ecdcc0' });
  const bark = quarry.paint({ color: '#8a5a34', roughness: 0.8 });
  const wood = quarry.paint({ color: '#c08548', roughness: 0.6 });
  const tin = quarry.paint({ color: '#7fb6b0', metalness: 0.7, roughness: 0.35 });
  const place = model('paradise', {
    Stone: stone,
    Inlay: quarry.inlay(turn),
    Gilt: quarry.paint({ color: '#d99a35', metalness: 1, roughness: 0.3, envMapIntensity: 1.15 }),
    Enamel: quarry.paint({ color: '#f3ead6', roughness: 0.25, clearcoat: 0.8 }),
    Red: quarry.paint({ color: PALETTE.red, roughness: 0.35 }),
    Green: quarry.paint({ color: '#2f7d5b', roughness: 0.35 }),
    Zinc: quarry.paint({ color: '#b9b2ac', metalness: 1, roughness: 0.35 }),
    Porcelain: quarry.porcelain(),
    Cream: quarry.paint({ color: '#e9dcc6', roughness: 0.55, sheen: 0.4 }),
    Onyx: quarry.paint({ color: '#2a1c22', roughness: 0.15, clearcoat: 1 }),
    Bark: bark,
    Tin: tin,
    Petal: stone,
    Leaf: stone,
    Trellis: stone,
  });
  const part = (name: string) => place.getObjectByName(name)!;
  for (const name of ['Trellis', 'Bower', 'Dome', 'Rose', 'Sprig', 'Can', 'Ladder', 'Tub']) part(name).removeFromParent();

  const bloom = { value: 1 };
  const open = (key: string) => ({ vertexHead: 'uniform float uBloom;', vertex: key === 'rose' ? 'transformed *= uBloom;' : '' });
  const petals = splice(
    quarry.keep(new THREE.MeshPhysicalMaterial({ color: '#fff3e4', roughness: 0.6, sheen: 0.6, sheenColor: new THREE.Color('#ffd9c2'), side: THREE.DoubleSide, vertexColors: true, envMap: quarry.sky, envMapIntensity: 0.4 })),
    'rose',
    { uBloom: bloom },
    {
      ...open('rose'),
      color: 'diffuseColor.rgb *= mix(vec3(0.96, 0.74, 0.62), vec3(1.0), smoothstep(0.05, 0.8, vColor.r));',
    },
  );
  const leaves = quarry.paint({ color: '#4f7a36', roughness: 0.55, side: THREE.DoubleSide, baked: false });

  const random = seeded(77);
  const spots: { at: THREE.Matrix4; rose: boolean }[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  const grow = (name: string, roses: number, sprigs: number, moves: readonly THREE.Matrix4[], size: number) => {
    const sample = scatter(shape('paradise', name), random);
    const [at, out] = [new THREE.Vector3(), new THREE.Vector3()];
    for (const move of moves)
      for (let i = 0; i < roses + sprigs; i++) {
        sample(at, out);
        const rose = i < roses;
        out.add(new THREE.Vector3(random() - 0.5, random() * 0.5, random() - 0.3)).normalize();
        at.addScaledVector(out, rose ? 0.1 : -0.15);
        const facing = new THREE.Quaternion().setFromUnitVectors(up, out).multiply(new THREE.Quaternion().setFromAxisAngle(up, random() * 7));
        spots.push({ rose, at: new THREE.Matrix4().compose(at, facing, new THREE.Vector3().setScalar(size * (0.65 + 0.7 * random()))).premultiply(move) });
      }
  };
  await breathe();
  const move = (x: number, z: number, y = 0) => new THREE.Matrix4().makeTranslation(x, y, z);
  grow('Trellis', 560, 1300, [move(0, 0)], 1.2);
  // His hiding place is all leaf, so a white mitre shows against it.
  await breathe();
  grow('Dome', 0, 150, [move(HIDING.x, HIDING.z).scale(new THREE.Vector3(0.86, 0.72, 0.86))], 0.8);
  grow('Dome', 30, 70, [move(-HIDING.x, HIDING.z)], 0.7);
  await breathe();
  grow(
    'Bower',
    64,
    130,
    Array.from({ length: BOWERS }, (_, i) => move(0, -13 - i * 11)),
    1.25,
  );
  const plant = (rose: boolean, geometry: THREE.BufferGeometry, material: THREE.Material) => {
    const mine = spots.filter((s) => s.rose === rose);
    const mesh = new THREE.InstancedMesh(geometry, material, mine.length);
    for (const [i, { at }] of mine.entries()) mesh.setMatrixAt(i, at);
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    group.add(mesh);
  };
  await breathe();
  plant(true, shape('paradise', 'Rose'), petals);
  plant(false, shape('paradise', 'Sprig'), leaves);
  for (const side of [-1, 1]) {
    const tub = new THREE.Mesh(shape('paradise', 'Tub'), stone);
    tub.position.set(side * HIDING.x, 0, HIDING.z);
    if (side > 0) tub.scale.set(0.86, 0.72, 0.86);
    tub.castShadow = tub.receiveShadow = true;
    group.add(tub);
  }

  const pope = new THREE.Group();
  const face = new THREE.Group();
  const [mitre, brows, eyes] = [part('Mitre'), part('PopeBrows'), part('PopeEyes')];
  face.add(eyes, brows);
  pope.add(part('Pope'), face, mitre);
  pope.scale.setScalar(1.7);
  const sign = new THREE.Group();
  const [plate, chain] = [part('Sign'), part('Chain')];
  sign.add(plate, chain);
  const gates = [part('GateL'), part('GateR')];
  gates[0].add(sign);
  sign.position.set(8.35, 0, 0.3);
  const ladder = new THREE.Mesh(shape('paradise', 'Ladder'), wood);
  ladder.position.set(-9.6, 0, 3.2);
  ladder.castShadow = true;
  const cans = [0, 1].map(() => new THREE.Mesh(shape('paradise', 'Can'), tin));
  const can = cans[0];
  can.matrixAutoUpdate = false;
  const troupe = new Troupe(4, droid, quarry);
  const fall = flurry(quarry, { shape: 'petal', count: 520, colors: ['#fff6ea', '#ffe9dc', '#fffaf2'], box: [30, 8, 14], size: 0.42, throw: [3, 3.5], fall: 1.7, over: 2.6, seed: 5 });
  fall.mesh.position.set(0, 13, -4);
  const glow = new THREE.Mesh(
    new THREE.PlaneGeometry(34, 34),
    quarry.keep(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: { uGlow: { value: 0 } },
        vertexShader: 'varying vec2 vAt; void main() { vAt = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: `varying vec2 vAt; uniform float uGlow; void main() {
          float a = atan(vAt.y + 0.1, vAt.x), r = length(vAt * vec2(1.25, 1.0));
          float rays = 0.72 + 0.28 * sin(a * 17.0) * sin(a * 9.0 + 1.3);
          gl_FragColor = vec4(vec3(1.0, 0.80, 0.50) * uGlow * rays * pow(max(0.0, 1.0 - r), 1.7), 1.0); }`,
      }),
    ),
  );
  glow.position.set(0, 9, -9);
  group.add(place, pope, ladder, can, troupe.mesh, fall.mesh, glow);

  const at = { pope: sung(FEAR, "Pope's"), afraid: sung(FEAR, 'afraid'), fear: sung(FEAR, 'paradise'), father: sung(FATHER, 'Father'), had: sung(FATHER, 'had'), open: sung(FATHER, 'paradise') };
  const held = new THREE.Matrix4();
  const grip = new THREE.Matrix4().makeRotationX(0.5).setPosition(0.24, 0.42, 0.2);
  const shine = glow.material as THREE.ShaderMaterial;

  // The big ones are three roses deep, so they are full from close to, and the wheat side has leaves under them.
  const LAYERS = [
    { size: 1.5, y: 0.03, tall: 1.5, turn: 0, color: '#ff9c8c' },
    { size: 1.14, y: 0.12, tall: 1.9, turn: 0.9, color: '#ff6a5e' },
    { size: 0.76, y: 0.22, tall: 2.3, turn: 2.1, color: '#e8323a' },
    { size: 0.4, y: 0.34, tall: 2.4, turn: 0.4, color: '#ffc861' },
  ];
  const big = new THREE.InstancedMesh(shape('paradise', 'Rose'), petals, ROSES.length * LAYERS.length);
  const under = new THREE.InstancedMesh(shape('paradise', 'Sprig'), leaves, ROSES.length * 9);
  for (const mesh of [big, under]) {
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    outer.add(mesh);
  }
  const dye = new THREE.Color();
  for (let i = 0; i < ROSES.length; i++) for (const [n, { color }] of LAYERS.entries()) big.setColorAt(i * LAYERS.length + n, dye.set(color));
  const petal = new THREE.Matrix4();
  const stretch = new THREE.Vector3();
  const touched = new THREE.Vector3();
  const splay = new THREE.Euler(1.32, 0, 0, 'YXZ');
  function roses({ time, kick }: Cue, owner: Owner, frame: Frame, grown: number) {
    const bounces = owner.deeds.all('bounce').slice(-6);
    for (const [i, { x, z }] of ROSES.entries()) {
      let squash = 0;
      for (const { at: where, time: when } of bounces) {
        local(frame, touched.copy(where));
        if (Math.hypot(touched.x - x, touched.z - z) < PARADISE.rose + 0.2) squash += ring(time, when - 0.03, 17, 4.2);
      }
      const up = pop(clamp01(grown * 1.7 - i * 0.045));
      for (const [n, layer] of LAYERS.entries()) {
        const wide = Math.max(1e-3, layer.size * up * (1 + 0.22 * squash + 0.03 * kick));
        petal.makeRotationY(layer.turn + i * 1.7).scale(stretch.set(wide, Math.max(1e-3, up * layer.size * layer.tall * (1 - 0.6 * squash)), wide));
        big.setMatrixAt(i * LAYERS.length + n, petal.setPosition(x, layer.y * up * (1 - 0.7 * squash), z));
      }
      for (let n = 0; n < 9; n++) {
        const angle = (n / 9) * PI * 2 + i;
        splay.y = angle;
        petal.makeRotationFromEuler(splay).scale(stretch.setScalar(Math.max(1e-3, up * 0.62)));
        under.setMatrixAt(i * 9 + n, petal.setPosition(x + sin(angle) * 0.8, 0.05, z + cos(angle) * 0.8));
      }
    }
    big.instanceMatrix.needsUpdate = under.instanceMatrix.needsUpdate = true;
  }

  type State = { up: number; shake: number; calm: number; walk: number; open: number; flip: number; bloom: number; petals: number; shine: number };
  function show(cue: Cue, s: State) {
    for (const [i, gate] of gates.entries()) gate.rotation.y = (i ? -1 : 1) * s.open * 1.42;
    plate.rotation.y = s.flip * PI;
    sign.rotation.z = 0.05 * sin(cue.time * 2) + 0.2 * sin(s.flip * PI);
    bloom.value = mix(0.62, 1, s.bloom);
    shine.uniforms.uGlow.value = 0.55 * s.open * s.shine;
    glow.visible = s.open * s.shine > 0.01;
    fall.set(s.petals);
    const step = s.walk * 16;
    const hop = Math.abs(sin(step * PI * 0.5)) * (s.walk > 0 && s.walk < 1 ? 1 : 0);
    pope.position.set(mix(HIDING.x, 0, ease(s.walk, 0, 0.35)), -3.4 * (1 - s.up) + hop * 0.55, mix(HIDING.z - 2.4, -16, clamp01((s.walk - 0.12) / 0.88)) + 0.4 * sin(clamp01(s.walk * 3) * PI));
    pope.rotation.set(0, -0.35 * (1 - s.calm) + PI * ease(s.walk, 0.1, 0.3) * (s.walk > 0 ? 1 : 0), s.shake * 0.025 * sin(cue.time * 47) + 0.09 * hop * sin(step * PI * 0.25));
    face.position.set(0.05 * sin(cue.time * 1.7) * (1 - s.calm), 0, 0);
    eyes.scale.y = cue.time % 2.9 < 0.1 ? 0.15 : 1;
    eyes.position.y = eyes.scale.y < 1 ? 1.58 : 0;
    brows.position.y = 0.05 * s.calm - 0.02 + 0.03 * s.shake;
    mitre.rotation.z = s.shake * 0.05 * sin(cue.time * 47 + 1) - 0.06 * hop;
    mitre.position.y = 2.06 + hop * 0.14;

    const sway = sin(cue.beat * PI);
    // On the ladder with roses to tie in; watering; and two who heard the gates.
    troupe.set(
      0,
      { x: -9.5, y: 3.05, z: 3.3, turn: PI, size: 1.7, color: '#ee6018' },
      { armL: [-2.5 + 0.18 * sway, 0, -0.1], armR: [-2.3 - 0.22 * sway, 0, 0.1], forearmL: [-0.5, 0, 0], forearmR: [-0.7, 0, 0], thighL: [-0.5, 0, 0], shinL: [0.7, 0, 0], neck: [-0.3, 0.1 * sway, 0] },
    );
    troupe.set(
      1,
      { x: -HIDING.x - 2.5, y: 0, z: HIDING.z + 0.4, turn: 1.45, size: 1.7, color: '#35c6e6' },
      { body: [0.1, 0, 0.03 * sway], armR: [-1.15 + 0.08 * sway, 0, 0], armL: [-0.3, 0, -0.2], forearmR: [-0.35, 0, 0], neck: [0.25, 0, 0] },
    );
    can.matrix.copy(
      troupe
        .joint(1, 'forearmR', held)
        .multiply(grip)
        .multiply(new THREE.Matrix4().makeRotationY(-PI / 2)),
    );
    const joy = s.open;
    for (const [slot, side] of [
      [2, -1],
      [3, 1],
    ])
      troupe.set(
        slot,
        { x: side * 13.5, y: 0, z: 5.4, turn: -side * (0.5 + 0.7 * joy), size: 1.7, color: side < 0 ? '#ffc861' : '#a673ff' },
        { armL: [-0.5 - 2.1 * joy, 0, -0.25], armR: [-0.5 - 2.1 * joy, 0, 0.25], forearmL: [-0.9 + 0.4 * joy, 0, 0.3], forearmR: [-0.9 + 0.4 * joy, 0, -0.3], lift: 0.12 * joy * Math.abs(cos(cue.beat * PI)), neck: [-0.1, 0.12 * sway, 0] },
      );
    troupe.commit();
  }

  return {
    group: outer,
    show(cue: Cue, owner: Owner, frame: Frame, since: number) {
      const { time } = cue;
      // Up to look; down again when he hears where he is; up as far as the eyes.
      const look = pop(after(time, at.pope - 0.25, 0.3)) - 0.85 * ease(time, at.afraid + 0.05, 0.16) + 0.62 * ease(time, at.fear + 0.1, 0.5) + 0.23 * ease(time, at.father, 0.4);
      const wide = after(time, SWING, 1.15);
      roses(cue, owner, frame, after(time, since + 0.25, 1));
      show(cue, {
        shine: (0.45 + 0.55 * ease(time, at.open - 0.3, 0.4)) * (1 - ease(time, at.open + 0.9, 1.2)),
        up: max(0, look),
        shake: ease(time, at.afraid, 0.1) * (1 - ease(time, at.father, 0.5)),
        calm: ease(time, at.father, 0.4),
        walk: after(time, at.had, 1.5),
        open: ease(wide, 0, 0.8) + 0.06 * ring(time, SWING + 0.77, 7, 3.4),
        flip: ease(time, SWING - 0.38, 0.34),
        bloom: ease(time, at.open - 0.4, 0.9),
        petals: time - at.open + 0.35,
      });
    },
    dispose() {
      troupe.dispose();
    },
  };
}
