import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { Owner } from '../../../concert/owner';
import { FINISHES, painted, type Model, type PaintBox } from '../../abundance/paint';
import { dust } from '../../monuments/dust';
import { flurry } from '../../monuments/flurry';
import { ease } from '../../monuments/motion';
import type { Cue } from '../../score';
import { clamp01, painted as canvas, pop, seeded, thud } from '../../stage/kit';
import { buildBricks, type Brick, type Site } from '../bricks';
import { about, facing, TAU, type People, type Person } from '../people';
import { beside, boarded, kerb, wayOut } from '../ride/shape';
import { CALLED, ON } from '../times';
import { ARCH, built, CASTLE, floorAt, knocks, lateOf, markAt, paving, risen, ROOF, ROOFS, stacked, stands, TOP, type Tower } from './shape';

const { sin, cos, PI, hypot, max, min, round, abs, exp } = Math;
const CREAM = ['#fffaf0', '#f7ead2', '#fff2dc', '#efe0c4', '#f9e7cb', '#e9dcc6'];
const COURSE = 0.5;
const [ARCH_SITE, WALL_SITE] = [12, 13];
/** The two sizes of tower that go up inside, by site. */
const INNER = [
  { site: 8, radius: 1.5, high: 4.6 },
  { site: 10, radius: 1.8, high: 6.4 },
];
/** Beats of the fanfare. */
const TOOTS = [213, 213.5, 213.75, 214, 215, 215.5];

function masons(random: () => number): Brick[] {
  const bricks: Brick[] = [];
  const cream = () => CREAM[Math.floor(random() * CREAM.length)];
  const ring = (site: number, radius: number, y: number, row: number, after: number, high = COURSE, deep = 1.1, outer?: number) => {
    const n = round((TAU * radius) / 1.04);
    for (let i = 0; i < n; i++) {
      const angle = ((i + (row % 2) / 2) / n) * TAU;
      // What faces into the hill of stones is never seen.
      if (outer !== undefined && cos(angle - outer) < -0.3) continue;
      bricks.push({ site, x: sin(angle) * (radius - 0.3), y: y + high / 2, z: cos(angle) * (radius - 0.3), yaw: angle, size: [(TAU * radius) / n / 0.985, high / 0.5, deep], after: after + 0.05 * random(), tint: cream() });
    }
  };
  const tower = (site: number, radius: number, high: number, below: number, outer?: number) => {
    for (let y = -below; y < 0; y += 1) ring(site, radius, y, y, -100, 1, 1.1, outer);
    const rows = round(high / COURSE);
    for (let r = 0; r < rows; r++) ring(site, radius, r * COURSE, r, 0.62 * (r / rows));
    // A lip for the roof to sit on.
    ring(site, radius + 0.28, high, 0, 0.64);
  };
  for (let i = 0; i < 8; i++) tower(i, i % 2 ? 2.7 : 3.3, i % 2 ? 5 : 8.5, TOP, PI - ((i + 0.5) / 8) * TAU);
  for (const { site, radius, high } of INNER) for (const n of [0, 1]) tower(site + n, radius, high, 0);

  // The arch: two legs, and a ring of stones over them that closes from both sides.
  const spring = 2.4;
  for (const side of [-1, 1])
    for (let r = 0; r * COURSE < ARCH.high; r++)
      for (const z of [-0.36, 0.36]) bricks.push({ site: ARCH_SITE, x: side * (ARCH.half + ARCH.leg / 2), y: (r + 0.5) * COURSE, z, size: [1.12, 1, 1.12], after: 0.5 * ((r * COURSE) / ARCH.high) + 0.03 * random(), tint: cream() });
  for (let i = 0; i < 11; i++) {
    const angle = ((i + 0.5) / 11 - 0.5) * PI;
    for (const z of [-0.36, 0.36])
      bricks.push({ site: ARCH_SITE, x: sin(angle) * (ARCH.half + 0.28), y: spring + cos(angle) * (ARCH.half + 0.28), z, roll: -angle, size: [0.84, 1.3, 1.16], after: 0.62 - 0.3 * abs(i - 5) * 0.2, tint: i === 5 ? '#ffd27a' : cream() });
  }
  for (let r = 0; r < 2; r++) for (let i = 0; i < 6; i++) bricks.push({ site: ARCH_SITE, x: -2.9 + i * 1.16, y: ARCH.high + (r + 0.5) * COURSE, z: 0, size: [1.18, 1, 2.3], after: 0.66 + 0.04 * i, tint: cream() });
  for (let i = 0; i < 4; i++) bricks.push({ site: ARCH_SITE, x: -2.7 + i * 1.8, y: ARCH.high + 1.4, z: 0, size: [0.9, 1.6, 2.3], after: 0.9 + 0.04 * i, tint: cream() });

  const n = 104;
  for (let r = 0; r < TOP; r++)
    for (let i = 0; i < n; i++) {
      const angle = ((i + (r % 2) / 2) / n) * TAU;
      const late = 0.1 * (r % 2) + 0.22 * random();
      bricks.push({ site: WALL_SITE, x: sin(angle) * (CASTLE.radius - 0.3), y: r + 0.5, z: cos(angle) * (CASTLE.radius - 0.3), yaw: angle, size: [1.5, 2, 1.9], after: ON.courses[Math.floor(r / 2)] + late, tint: cream() });
    }
  return bricks;
}

function pennant() {
  return canvas(512, 256, (c) => {
    c.fillStyle = '#ffffff';
    c.fillRect(0, 0, 512, 256);
    c.translate(200, 128);
    c.rotate(-0.6);
    c.fillStyle = 'rgba(40,20,40,0.86)';
    c.beginPath();
    c.roundRect(-92, -38, 184, 76, 38);
    c.fill();
    c.fillStyle = '#ffffff';
    c.beginPath();
    c.roundRect(-82, -28, 164, 56, 28);
    c.fill();
    c.fillStyle = 'rgba(40,20,40,0.86)';
    c.fillRect(-4, -28, 8, 56);
  });
}

/** Cloth on poles. Each flies from its left edge, and is as long as it is scaled. */
export function buildFlags(box: PaintBox, most: number) {
  const clock = { value: 0 };
  const geometry = new THREE.PlaneGeometry(1, 1, 12, 3).translate(0.5, 0, 0);
  const material = new THREE.MeshStandardMaterial({ map: pennant(), roughness: 0.75, side: THREE.DoubleSide, envMap: box.room.texture, envMapIntensity: 0.5 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uClock = clock;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float uClock;').replace(
      '#include <begin_vertex>',
      `float along = position.x, own = instanceMatrix[3].x + instanceMatrix[3].z;
      vec3 transformed = position;
      transformed.y *= 1.0 - 0.55 * along;
      transformed.z += (sin(along * 7.0 - uClock * 9.0 + own) * 0.12 + sin(along * 12.0 - uClock * 14.0 + own) * 0.04) * along;
      transformed.y += (sin(along * 4.0 - uClock * 6.0 + own) * 0.12 - 0.12) * along;`,
    );
  };
  material.customProgramCacheKey = () => 'gift-flags';
  box.shared.add(material);
  const mesh = new THREE.InstancedMesh(geometry, material, most);
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  const [m, p, q, s] = [new THREE.Matrix4(), new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3()];
  const up = new THREE.Vector3(0, 1, 0);
  return {
    mesh,
    color: (i: number, color: THREE.ColorRepresentation) => mesh.setColorAt(i, new THREE.Color(color)),
    set(i: number, x: number, y: number, z: number, yaw: number, size: number) {
      mesh.setMatrixAt(i, m.compose(p.set(x, y, z), q.setFromAxisAngle(up, yaw), s.set(size * 1.9, size, size)));
    },
    fly(time: number) {
      clock.value = time;
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}

/** A flagstone: a worn edge round the top, and no underside, as there are over a thousand of them. */
function flagstone(): THREE.BufferGeometry {
  const [half, worn] = [CASTLE.flag / 2 - 0.0125, 0.06];
  const position: number[] = [];
  const normal: number[] = [];
  const index: number[] = [0, 1, 2, 0, 2, 3];
  const inner = half - worn;
  for (const [x, z] of [
    [-1, 1],
    [1, 1],
    [1, -1],
    [-1, -1],
  ]) {
    position.push(x * inner, 0, z * inner);
    normal.push(0, 1, 0);
  }
  for (let side = 0; side < 4; side++) {
    const [sx, sz] = [
      [0, 1],
      [1, 0],
      [0, -1],
      [-1, 0],
    ][side];
    const first = position.length / 3;
    for (const [out, y, up] of [
      [inner, 0, 1],
      [half, -worn, 0.15],
      [half, -2, 0],
      [half, -3.4, 0],
    ])
      for (const end of [-1, 1]) {
        position.push(sx * out + sz * end * out, y, sz * out - sx * end * out);
        normal.push(sx * (1 - up), up, sz * (1 - up));
      }
    for (let row = 0; row < 3; row++) {
      const a = first + row * 2;
      index.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setIndex(index);
  geometry.normalizeNormals();
  return geometry;
}

/** Rows of round tiles, and a gold ball at the tip. One metre high and one across at the eaves. */
function spire(color: string): THREE.BufferGeometry {
  const points: THREE.Vector2[] = [new THREE.Vector2(0.94, -0.03)];
  const rows = 9;
  for (let i = 0; i < rows; i++) {
    const [a, b] = [i / rows, (i + 1) / rows];
    const flare = (k: number) => (1 - k) ** 1.12;
    points.push(new THREE.Vector2(flare(a) + 0.03, a), new THREE.Vector2(flare(b) + 0.035, b - 0.02));
  }
  points.push(new THREE.Vector2(0, 1));
  const raw = new THREE.LatheGeometry(points, 28);
  const cone = painted(raw.toNonIndexed(), [color, 0.42, 0, 0, 0.35]);
  raw.dispose();
  cone.computeVertexNormals();
  const { aPaint, position } = cone.attributes;
  const shade = cone.attributes.aShade;
  for (let i = 0; i < position.count; i++) {
    const k = position.getY(i) * rows;
    const row = Math.floor(k + 0.05);
    const tile = 0.9 + 0.16 * abs(sin(row * 12.9 + Math.floor((Math.atan2(position.getX(i), position.getZ(i)) / TAU) * 24 + row * 0.5) * 7.3));
    aPaint.setXYZ(i, aPaint.getX(i) * tile, aPaint.getY(i) * tile, aPaint.getZ(i) * tile);
    shade.setX(i, k - row < 0.4 ? 1 : 0.72);
  }
  return cone;
}

export function buildCastle(box: PaintBox, model: Model, colors: readonly (readonly number[])[], soft: boolean) {
  const group = new THREE.Group();
  const random = seeded(209);
  const stone = model.part('Stone0').geometry;
  const bricks = buildBricks(box, stone, masons(random));
  group.add(bricks.mesh);

  // The floor, a flagstone at a time.
  const reach = Math.ceil(CASTLE.radius / CASTLE.flag);
  const flags: { i: number; j: number }[] = [];
  for (let i = -reach; i <= reach; i++) for (let j = -reach; j <= reach; j++) if (hypot(i, j) * CASTLE.flag < CASTLE.radius - 0.35) flags.push({ i, j });
  const slab = painted(flagstone(), FINISHES.Stone, 1);
  const shades = slab.attributes.aShade;
  for (let v = 0; v < shades.count; v++) shades.setX(v, clamp01(1 + slab.attributes.position.getY(v) * 0.5) * 0.7 + 0.3);
  const lifts = new THREE.InstancedBufferAttribute(new Float32Array(flags.length), 1);
  lifts.setUsage(THREE.DynamicDrawUsage);
  slab.setAttribute('aLift', lifts);
  const paved = { key: 'gift-floor', declare: 'attribute float aLift;', bend: 'transformed.y += aLift;', dye: '\n#ifdef USE_INSTANCING_COLOR\nvPaint.rgb *= instanceColor;\n#endif\n' };
  const floor = new THREE.InstancedMesh(slab, box.paint(paved), flags.length);
  floor.customDepthMaterial = box.depth(paved);
  floor.frustumCulled = false;
  floor.castShadow = floor.receiveShadow = true;
  const [m, p, q, s] = [new THREE.Matrix4(), new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3()];
  const [e, tint, up] = [new THREE.Euler(), new THREE.Color(), new THREE.Vector3(0, 1, 0)];
  flags.forEach(({ i, j }, n) => {
    floor.setMatrixAt(n, m.makeTranslation(i * CASTLE.flag, 0, j * CASTLE.flag));
    const out = hypot(i, j) * CASTLE.flag;
    const pattern = out > 19.4 && out < 20.7 ? '#d9725c' : out > 10 && out < 11.2 ? '#6fa6c2' : (i + j) % 2 ? '#ece0c8' : '#d8c6a2';
    floor.setColorAt(n, tint.set(pattern).multiplyScalar(0.93 + 0.09 * lateOf(j, i)));
  });
  group.add(floor);

  // The battlements, all round, and out of the way where the road goes.
  const merlons = new THREE.InstancedMesh(painted(new RoundedBoxGeometry(1.7, 1.25, 1.1, 2, 0.07).translate(0, 0.62, 0), FINISHES.Stone, 1), box.paint(), 47);
  const lid = new THREE.InstancedMesh(painted(new RoundedBoxGeometry(1.9, 0.2, 1.3, 2, 0.06).translate(0, 1.3, 0), ['#f6dfb4', 0.7, 0, 0, 0.4], 1), box.paint(), 47);
  const roofs = ROOFS.map((color) => new THREE.InstancedMesh(spire(color), box.paint(), 6));
  const balls = new THREE.InstancedMesh(painted(new THREE.SphereGeometry(0.24, 20, 14), FINISHES.Gold), box.paint(), 12);
  const poles = new THREE.InstancedMesh(painted(new THREE.CylinderGeometry(0.035, 0.05, 2.6, 8).translate(0, 1.3, 0), FINISHES.Gold), box.paint(), 24);
  const windows = new THREE.InstancedMesh(model.part('Window').geometry, box.paint(), 16);
  const panes = new THREE.InstancedMesh(model.part('Pane').geometry, box.paint(), 16);
  const cloth = buildFlags(box, 24);
  for (let i = 0; i < 24; i++) cloth.color(i, ['#ef5a45', '#3f8fce', '#f4b53c', '#fff3dc', '#59b596'][i % 5]);
  const loads = new THREE.InstancedMesh(stone, box.paint(), 40);
  const horn: THREE.Vector2[] = [];
  for (let i = 0; i <= 16; i++) horn.push(new THREE.Vector2(0.075 + 0.34 * (i / 16) ** 3.4, (i / 16) * 0.72));
  const bells = new THREE.InstancedMesh(
    painted(new THREE.LatheGeometry([...horn, new THREE.Vector2(0.4, 0.7), ...horn.toReversed().map(({ x, y }) => new THREE.Vector2(x - 0.02, y))], 28).rotateX(PI / 2), FINISHES.Gold),
    box.paint(undefined, true),
    6,
  );
  const own = new THREE.Mesh(model.part('Crown').geometry, box.paint(undefined, true));
  own.scale.setScalar(0.86);
  const solid = [merlons, lid, ...roofs, balls, poles, windows, panes, loads, bells];
  for (const mesh of solid) {
    mesh.frustumCulled = false;
    mesh.castShadow = mesh.receiveShadow = true;
  }
  const quarry = { keep: <M extends THREE.Material>(material: M) => (box.shared.add(material), material), sky: box.room.texture };
  // One under every tower, for its first stones and then for its roof, and two that take turns at the wall.
  const puffs = Array.from({ length: ARCH_SITE + 1 }, (_, i) => {
    const wide = i < 8 ? 6 : i === ARCH_SITE ? 8 : 3.4;
    return dust(quarry, wide, i === ARCH_SITE ? 2 : wide, i < 8 ? 30 : 26, 40 + i, i < 8 ? 0.85 : 0.6, '#fff3da');
  });
  const shaken = [0, 1].map((i) => dust(quarry, CASTLE.radius * 2, CASTLE.radius * 2, 110, 60 + i, 0.8, '#fff3da'));
  const paper = flurry(quarry, { shape: 'paper', count: 420, colors: ['#ffcf5c', '#ef5a45', '#fff6e4', '#59a9dc', '#7fcfae'], box: [15, 1, 15], size: 0.13, throw: [5, 9], fall: 1.7, over: 0.35, seed: 5 });
  group.add(...solid, cloth.mesh, own, paper.mesh, ...[...puffs, ...shaken].map(({ mesh }) => mesh));

  /** The rest of the crew: who stands on the wall, and who runs about with stones. */
  const wall = Array.from({ length: 30 }, (_, i) => ({ angle: ((i + 0.5) / 30) * TAU + 0.05 * (random() - 0.5), late: random(), size: 1.1 + 0.2 * random(), coat: colors[i % colors.length] }));
  const spotFor = () => {
    const [angle, out] = [random() * TAU, 5 + 15.5 * Math.sqrt(random())];
    return { x: sin(angle) * out, z: cos(angle) * out };
  };
  const crew = Array.from({ length: 40 }, (_, i) => ({ stops: Array.from({ length: 5 }, spotFor), late: random(), size: 1.08 + 0.24 * random(), coat: colors[(i * 3 + 1) % colors.length] }));
  const who: Person = { x: 0, y: 0, z: 0, yaw: 0, coat: [1, 1, 1] };
  const GOLD = [1, 0.62, 0.14];
  const [spot, tip] = [new THREE.Vector3(), new THREE.Vector3()];
  const hidden = m.clone().makeScale(1e-6, 1e-6, 1e-6);
  const sites: (Site | null)[] = Array.from({ length: WALL_SITE + 1 }, () => null);
  sites[WALL_SITE] = { x: 0, z: 0, yaw: 0, since: 0, base: 0 };

  return {
    group,
    show(cue: Cue, owner: Owner, people: People) {
      const { time, beat } = cue;
      const near = hypot(owner.at.x, owner.at.z) < 190;
      group.visible = near;
      if (!near) return;
      const now = floorAt(owner, time, soft);
      const level = risen(time, soft);
      const leaves = boarded(owner);
      const from = leaves ?? (time > CALLED ? kerb(owner) : null);
      const road = from ? (x: number, z: number) => beside(from, x, z) : null;
      const { towers, arch, keep } = built(owner, time);

      // Its shadows are out of reach of the light that draws them.
      bricks.mesh.castShadow = floor.castShadow = hypot(owner.at.x, owner.at.z) < 72;
      const away = time > ON.aboard + 1.5;
      if (!away) {
        for (const [n, { i, j }] of flags.entries()) lifts.setX(n, paving(now, i * CASTLE.flag, j * CASTLE.flag) - 0.1 * (1 - ease(time, ON.courses[0], 0.1)));
        lifts.needsUpdate = true;
      }

      // Towers, and everything that sits on them.
      const taken = [0, 0];
      const heads: { tower: Tower; site: number; base: number }[] = [];
      for (let i = 0; i < ARCH_SITE; i++) sites[i] = null;
      for (const [i, tower] of towers.entries()) {
        const kind = INNER.findIndex(({ radius }) => radius === tower.radius);
        const site = i < 8 ? i : INNER[kind].site + taken[kind]++;
        const base = level - (1 - stands(tower, time, road)) * (tower.high + tower.roof + 3);
        sites[site] = { x: tower.x, z: tower.z, yaw: 0, since: tower.since, base };
        heads.push({ tower, site, base });
      }
      sites[ARCH_SITE] = arch ? { x: arch.x, z: arch.z, yaw: arch.yaw, since: arch.since, base: level - (1 - stands({ ...arch, radius: ARCH.half + ARCH.leg }, time, road)) * 9 } : null;
      bricks.set(time, sites);

      const counts = [0, 0, 0];
      let [hung, top] = [0, 0];
      const hit = knocks(owner, time);
      for (const { set } of puffs) set(-1);
      for (const [i, { mesh, set }] of shaken.entries()) {
        const beats = ON.courses.filter((_, n) => n % 2 === i);
        set(time - (beats.findLast((at) => at <= time) ?? Infinity));
        mesh.position.y = level;
      }
      if (arch) {
        puffs[ARCH_SITE].set(time - arch.since);
        puffs[ARCH_SITE].mesh.position.set(arch.x, level, arch.z);
        puffs[ARCH_SITE].mesh.rotation.y = arch.yaw;
      }
      for (const { tower, base, site } of heads) {
        const { x, z, radius, high, roof, roofColor } = tower;
        const since = time - tower.since - 0.74;
        const drop = thud(clamp01(since / 0.3) * 1.5);
        const y = base + high + COURSE + (1 - drop) * 14;
        const on = since > 0;
        const squash = 1 + 0.1 * exp(-6 * since) * sin(since * 22);
        // Hit it, and its hat flies off, goes round once and comes down where it was.
        const knock = on ? hit.findLast((one) => one.x === x && one.z === z) : undefined;
        const flown = knock ? clamp01((time - knock.time) / ROOF.off) : 1;
        const off = 4 * flown * (1 - flown);
        const settles = knock && flown === 1 ? time - knock.time - ROOF.off : 9;
        q.setFromEuler(e.set(0.5 * off, TAU * flown, 0.3 * off, 'YXZ'));
        const tall = roof * squash * (1 - 0.16 * exp(-7 * settles) * cos(settles * 24));
        p.set(x, y + 3.4 * off, z);
        roofs[roofColor].setMatrixAt(counts[roofColor]++, on ? m.compose(p, q, s.set(radius * 1.22, tall, radius * 1.22)) : hidden);
        tip.set(0, tall, 0).applyQuaternion(q).add(p);
        balls.setMatrixAt(top, on ? m.compose(tip, q, s.setScalar(1)) : hidden);
        poles.setMatrixAt(top, on ? m.compose(tip, q, s.setScalar(1)) : hidden);
        const puff = puffs[site];
        const crowned = time - tower.since > ROOF.lands;
        puff.set(settles < 3 ? settles : time - tower.since - (crowned ? ROOF.lands : 0));
        puff.mesh.position.set(x, crowned ? y : base, z);
        tip.y += 2.05;
        cloth.set(top, tip.x, tip.y, tip.z, -0.5 + 0.2 * sin(time * 0.7 + top), on ? 1.15 * pop(clamp01((since - 0.35) * 3)) + 1e-4 : 1e-4);
        top++;
        if (site >= 8) continue;
        const pointing = facing(x, z, { x: 0, z: 0 });
        for (const side of [0, 1]) {
          const angle = pointing + side * PI;
          const row = high * (side ? 0.3 : 0.62);
          const there = stacked(tower.since, high, time) > row + 1;
          m.compose(p.set(x + sin(angle) * (radius - 0.06), base + row, z + cos(angle) * (radius - 0.06)), q.setFromAxisAngle(up, angle), s.setScalar(there ? 1 : 1e-6));
          windows.setMatrixAt(hung, m);
          panes.setMatrixAt(hung++, m);
        }
      }
      for (const [i, mesh] of roofs.entries()) mesh.count = counts[i];
      balls.count = top;

      const exit = from ? wayOut(from) : 0;
      for (let i = 0; i < 47; i++) {
        const angle = ((i + 0.5) / 47) * TAU;
        const at = ON.courses[0] + 0.3 + 0.5 * clamp01(0.5 + 0.5 * lateOf(i, 7));
        const k = clamp01((time - at) / 0.35);
        // Down goes the bit of wall that the road starts from.
        const [mx, mz] = [sin(angle) * (CASTLE.radius - 0.55), cos(angle) * (CASTLE.radius - 0.55)];
        const gate = from && (abs(about(PI - angle - exit)) < 0.2 || hypot(mx - from.x, mz - from.z) < 5) ? ease(time, ON.drive, 0.35) : 0;
        const y = level - 0.12 + (1 - thud(k * 1.5)) * 8 - gate * 2.2;
        m.compose(p.set(sin(angle) * (CASTLE.radius - 0.55), y, cos(angle) * (CASTLE.radius - 0.55)), q.setFromAxisAngle(up, angle), s.setScalar(k > 0 ? 1 : 1e-6));
        merlons.setMatrixAt(i, m);
        lid.setMatrixAt(i, m);
        if (i % 4 === 1 && top < 24) {
          const k2 = pop(clamp01((time - at - 0.3) * 3));
          poles.setMatrixAt(top, m.compose(p.set(sin(angle) * (CASTLE.radius - 0.55), y + 1.35, cos(angle) * (CASTLE.radius - 0.55)), q.identity(), s.setScalar(max(1e-6, k2))));
          cloth.set(top, p.x, y + 1.35 + 2.05 * k2, p.z, -0.5 + 0.2 * sin(time * 0.8 + i), max(1e-4, k2 * 0.95));
          top++;
        }
      }
      poles.count = cloth.mesh.count = top;
      cloth.fly(time);
      for (const mesh of [merlons, lid, ...roofs, balls, poles, windows, panes]) mesh.instanceMatrix.needsUpdate = true;

      // Everybody.
      const crown = time - ON.crown;
      const looked = owner.deeds.last('bow');
      const nod = looked ? time - looked.time : -1;
      const bowed = (late: number) => {
        const theirs = ease(time, ON.vassal - 0.35 + 0.12 * late, 0.25) * (1 - ease(time, ON.drive - 0.05 + 0.2 * late, 0.3));
        const back = nod > 0 ? ease(nod, 0.1 + 0.2 * late, 0.2) * (1 - ease(nod, 0.9 + 0.2 * late, 0.3)) : 0;
        return max(theirs, back);
      };
      const crownOver = (late: number) => {
        const since = crown - 0.15 * late;
        return since < -0.45 ? null : 5 * (1 - thud(clamp01((since + 0.45) / 0.5) * 1.5));
      };
      const { x: ox, z: oz } = owner.at;
      const outOfTheWay = (x: number, z: number) => {
        spot.set(x, 0, z);
        for (const tower of towers) {
          const [dx, dz] = [spot.x - tower.x, spot.z - tower.z];
          const d = hypot(dx, dz) || 1;
          const room = tower.radius + 0.8;
          if (d < room && time > tower.since - 0.6) spot.set(tower.x + (dx / d) * room, 0, tower.z + (dz / d) * room);
        }
        const [dx, dz] = [spot.x - ox, spot.z - oz];
        const d = hypot(dx, dz) || 1;
        const room = Math.sqrt(d * d + 9) / d;
        spot.set(ox + dx * room, 0, oz + dz * room);
        const out = hypot(spot.x, spot.z);
        if (out > CASTLE.radius - 1.9) spot.multiplyScalar((CASTLE.radius - 1.9) / out);
        if (road) {
          const gap = road(spot.x, spot.z);
          if (gap < 4) {
            const side = spot.x >= from!.x ? 1 : -1;
            spot.x += side * (4 - gap) * ease(time, CALLED, 0.5);
          }
        }
        return spot;
      };

      for (const { angle, late, size, coat } of wall) {
        const [x, z] = [sin(angle) * (CASTLE.radius - 2.1), cos(angle) * (CASTLE.radius - 2.1)];
        const ducks = road && road(x, z) < 3.6 ? ease(time, CALLED, 0.4) : 0;
        const up = ease(time, ON.courses[0] + 0.3 + late * 0.4, 0.3) * (1 - ducks);
        if (up <= 0 || hypot(x - ox, z - oz) < 2.4) continue;
        const throwing = (((beat + late * 0.4) % 1) + 1) % 1;
        const works = 1 - ease(time, ON.crown - 0.2, 0.3);
        Object.assign(who, { x, z, y: paving(now, x, z) - 1.6 * (1 - up), yaw: facing(x, z, owner.at), size, coat, late: late * 0.4, run: 0, sit: 0, star: 0, hand: 0, tumble: 0, roll: 0 });
        who.arms = max(works * (throwing < 0.5 ? 1 : 0.3), ease(time, ON.drive, 0.4)) * (1 - bowed(late));
        who.bow = bowed(late);
        who.crown = crownOver(late);
        people.add(who);
      }

      let carried = 0;
      for (const [n, { stops, late, size, coat }] of crew.entries()) {
        const at = (time - ON.courses[0]) / 1.05 + late;
        const works = time < ON.crown - 0.1;
        const leg = min(3, max(0, Math.floor(at)));
        const k = works || at < 4 ? clamp01((at - leg) / 0.86) : 1;
        const [a, b] = [stops[leg], stops[leg + 1]];
        const g = k * k * (3 - 2 * k);
        const born = ease(time, ON.courses[0] + 0.15 + 0.4 * late, 0.3);
        if (born <= 0) continue;
        const running = k > 0.02 && k < 0.98 ? min(1, 8 * k, 8 * (1 - k)) : 0;
        const { x, z } = outOfTheWay(a.x + (b.x - a.x) * g, a.z + (b.z - a.z) * g);
        const y = paving(now, x, z) - 1.6 * (1 - born);
        const going = facing(a.x, a.z, b);
        const toYou = facing(x, z, owner.at);
        const bow = bowed(late);
        Object.assign(who, { x, y, z, yaw: toYou + about(going - toYou) * running, size, coat, late: late * 0.5, sit: 0, star: 0, tumble: 0, roll: 0 });
        const cheers = ease(time, ON.drive, 0.4);
        const holding = works && n % 2 === 0 && running > 0.3;
        who.run = running;
        who.hand = !works && n % 3 === 0 ? 1 - bow : 0;
        who.arms = holding ? 1 : max(cheers, works ? 0.4 : 0.15) * (1 - bow) * (1 - running * 0.6);
        who.bow = bow;
        who.crown = crownOver(late);
        people.add(who);
        if (holding) loads.setMatrixAt(carried++, m.compose(p.set(x, y + 1.72 * size + 0.04 * sin(beat * TAU * 2), z), q.setFromAxisAngle(up, who.yaw), s.setScalar(running)));
      }
      loads.count = carried;
      loads.instanceMatrix.needsUpdate = true;

      // The fanfare: one droid blows, the other one is the trumpet.
      const blown = ease(time, ON.crown - 0.7, 0.4) * (1 - ease(time, ON.drive + 0.1, 0.4));
      bells.visible = blown > 0;
      if (blown > 0) {
        const toot = max(...TOOTS.map((at) => (beat >= at ? exp(-5 * (beat - at)) : 0)));
        const mark = time < ON.crown ? markAt(owner, time) : keep;
        for (let i = 0; i < 6; i++) {
          const side = i % 2 ? 1 : -1;
          const angle = -mark.way + side * (0.5 + 0.42 * Math.floor(i / 2));
          const [x, z] = [mark.x + sin(angle) * 6.6, mark.z - cos(angle) * 6.6];
          const lost = hypot(x, z) > CASTLE.radius - 2.4 || towers.some((t) => hypot(t.x - x, t.z - z) < t.radius + 1) || hypot(x - ox, z - oz) < 3.6;
          if (lost) {
            bells.setMatrixAt(i, hidden);
            continue;
          }
          const y = paving(now, x, z) - 3 * (1 - blown);
          const yaw = facing(x, z, mark) + side * 0.5;
          const rise = 0.42 + 0.12 * toot;
          Object.assign(who, { x, y, z, yaw, size: 1.25, coat: colors[(i * 2 + 3) % colors.length], late: 0, run: 0, sit: 0, star: 0, hand: 0, bow: -0.12 * toot, arms: 0.52, tumble: 0, roll: 0 });
          who.crown = crownOver(0);
          people.add(who);
          const ahead = 1.28;
          const [tx, tz] = [x + sin(yaw) * ahead, z + cos(yaw) * ahead];
          Object.assign(who, { x: tx, y: y + 0.86, z: tz, coat: GOLD, size: 1.0, bow: 0, arms: 0, crown: null, tumble: PI / 2 - rise });
          people.add(who);
          p.set(tx + sin(yaw) * cos(rise) * 0.62, y + 0.86 + 0.7 + sin(rise) * 0.62, tz + cos(yaw) * cos(rise) * 0.62);
          bells.setMatrixAt(i, m.compose(p, q.setFromEuler(e.set(-rise, yaw, 0, 'YXZ')), s.set(1 + 0.25 * toot, 1 + 0.25 * toot, 1 + 0.12 * toot)));
        }
        bells.instanceMatrix.needsUpdate = true;
      }

      // Their own crown comes down past their eyes and stays there, just in sight.
      const worn = thud(clamp01((crown + 0.42) / 0.5) * 1.5);
      own.visible = crown > -0.42 && time < ON.eject;
      own.rotation.set(owner.pitch * worn - 0.06, owner.yaw + 4 * (1 - worn), 0, 'YXZ');
      own.position.set(0, 0.185, 0.03).applyEuler(own.rotation).add(owner.eye);
      own.position.y += 3.2 * (1 - worn);
      paper.mesh.position.set(keep.x, TOP + 0.5, keep.z);
      paper.set(crown - 0.05);
    },
  };
}
export type Castle = ReturnType<typeof buildCastle>;
