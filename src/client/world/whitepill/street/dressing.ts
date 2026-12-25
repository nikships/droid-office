import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PALETTE } from '../act';
import { HEAVE, HEAVE_GLSL } from '../colony/heave';
import type { Quarry } from '../monuments/materials';
import { painted, patch, seeded } from '../stage/kit';
import { furnish, world, type Fitting, type Site } from './plan';
import { STALL } from './shape';

const LAMPS = 72;
const STALLS = 16;
const STRINGS = 110;
const FLAGS = 11;
const LAMP = { high: 4.7, hook: 4.15 };
const SIGNS = ['FREE HUGS', 'HALOS FIXED', 'MEDALS FOR ALL', 'LEMONADE', 'LEATHER JACKETS', 'NO PAPERCLIPS', 'NAPS: 15 HOURS', 'LOST: ONE DOOM'];
const AWNINGS = [PALETTE.poppy, '#2f9e8f', PALETTE.orange, PALETTE.sky, '#8a5bd6', PALETTE.gold];

type Paint = { color: string; mask?: number };
/** A part with its colour painted on. `mask` is how much of it takes the colour of the stall it is on. */
function part(geometry: THREE.BufferGeometry, { color, mask = 0 }: Paint): THREE.BufferGeometry {
  const plain = geometry.index ? geometry.toNonIndexed() : geometry;
  plain.deleteAttribute('uv');
  const count = plain.getAttribute('position').count;
  const paint = new THREE.Color(color);
  plain.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: count }, () => paint.toArray()).flat(), 3));
  plain.setAttribute('aMask', new THREE.Float32BufferAttribute(new Float32Array(count).fill(mask), 1));
  return plain;
}

function lampPost() {
  const iron = { color: '#1f4a45' };
  const brass = { color: '#d9a23c' };
  const turned = (points: [number, number][]) =>
    new THREE.LatheGeometry(
      points.map(([r, y]) => new THREE.Vector2(r, y)),
      14,
    );
  const parts = [
    part(
      turned([
        [0, 0],
        [0.24, 0],
        [0.24, 0.12],
        [0.17, 0.2],
        [0.15, 0.62],
        [0.2, 0.68],
        [0.1, 0.8],
        [0.065, 1.1],
        [0.055, 3.9],
        [0.1, 3.98],
        [0.05, 4.06],
        [0.04, LAMP.high - 0.32],
      ]),
      iron,
    ),
    part(new THREE.TorusGeometry(0.105, 0.025, 8, 16).rotateX(Math.PI / 2).translate(0, 1.1, 0), brass),
    part(new THREE.TorusGeometry(0.1, 0.022, 8, 16).rotateX(Math.PI / 2).translate(0, 3.98, 0), brass),
    part(new THREE.CylinderGeometry(0.03, 0.03, 0.9, 8).rotateZ(Math.PI / 2).translate(0, LAMP.hook, 0), iron),
    part(
      turned([
        [0.1, 0],
        [0.19, 0.03],
        [0.15, 0.07],
        [0.12, 0.08],
      ]).translate(0, LAMP.high - 0.34, 0),
      brass,
    ),
    part(
      turned([
        [0.2, 0],
        [0.13, 0.09],
        [0.03, 0.15],
        [0.03, 0.2],
        [0, 0.24],
      ]).translate(0, LAMP.high + 0.22, 0),
      iron,
    ),
  ];
  const random = seeded(77);
  // A basket of poppies hangs either side.
  for (const side of [-1, 1]) {
    const x = side * 0.42;
    parts.push(part(new THREE.CylinderGeometry(0.008, 0.008, 0.5, 5).translate(x, LAMP.hook - 0.25, 0), iron));
    parts.push(part(new THREE.SphereGeometry(0.21, 14, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2).translate(x, LAMP.hook - 0.5, 0), { color: '#7a4a26' }));
    for (let i = 0; i < 44; i++) {
      const [a, r] = [random() * Math.PI * 2, 0.31 * Math.sqrt(random())];
      const bloom = i % 3 !== 0;
      const size = bloom ? 0.06 + 0.04 * random() : 0.08;
      const at = [x + Math.cos(a) * r, LAMP.hook - 0.42 + 0.2 * (1 - r / 0.31) - (r > 0.2 ? 0.2 * random() : 0), Math.sin(a) * r] as const;
      parts.push(part(new THREE.IcosahedronGeometry(size, 0).scale(1, 0.75, 1).translate(...at), { color: bloom ? ['#ff4a38', '#ff8a4a', '#fff0d8'][i % 3] : '#4f7a2c' }));
    }
  }
  return mergeGeometries(parts);
}

/** A bowed, striped awning with a scalloped edge. Its stripes take the stall's own colour. */
function awning() {
  const { half, deep, top } = STALL;
  const [stripes, rows] = [10, 7];
  const parts: THREE.BufferGeometry[] = [];
  const at = (u: number, v: number) => {
    const z = -deep * 0.62 + v * deep * 1.5;
    return new THREE.Vector3((u - 0.5) * 2 * half, top - 0.62 * v ** 1.7, z);
  };
  for (let s = 0; s < stripes; s++) {
    const spots: number[] = [];
    const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) => {
      for (const p of [a, c, b, b, c, d]) spots.push(...p);
      for (const p of [a, b, c, b, d, c]) spots.push(p.x, p.y - 0.03, p.z);
    };
    const [u0, u1] = [s / stripes, (s + 1) / stripes];
    for (let r = 0; r < rows; r++) quad(at(u0, r / rows), at(u1, r / rows), at(u0, (r + 1) / rows), at(u1, (r + 1) / rows));
    const [left, right] = [at(u0, 1), at(u1, 1)];
    const steps = 6;
    for (let n = 0; n < steps; n++) {
      const [k0, k1] = [n / steps, (n + 1) / steps];
      const drop = (k: number) => 0.12 + 0.17 * Math.sin(k * Math.PI);
      const [a, b] = [left.clone().lerp(right, k0), left.clone().lerp(right, k1)];
      quad(a, b, a.clone().setY(a.y - drop(k0)), b.clone().setY(b.y - drop(k1)));
    }
    const strip = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(spots, 3));
    strip.computeVertexNormals();
    parts.push(part(strip, { color: '#f4e8d0', mask: s % 2 }));
  }
  return parts;
}

function stall() {
  const { half, deep, top } = STALL;
  const wood = { color: '#a8693a' };
  const pale = { color: '#d9a872' };
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, paint: Paint, turn = 0) => part(new RoundedBoxGeometry(w, h, d, 2, 0.025).rotateY(turn).translate(x, y + h / 2, z), paint);
  /** Boards with gaps between them, held by a frame with a brace across it. */
  const board = (w: number, h: number, d: number, x: number, y: number, z: number, paint: Paint) => part(new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z), paint);
  const crate = (x: number, y: number, z: number, turn: number) => {
    const found = [board(0.86, 0.88, 0.86, 0, 0.02, 0, { color: '#4a2c1a' })];
    for (const side of [0, 1, 2, 3]) {
      const face: THREE.BufferGeometry[] = [];
      for (let n = 0; n < 5; n++) face.push(board(0.86, 0.155, 0.04, 0, 0.02 + n * 0.18, 0.445, { color: ['#c98a50', '#b97a42', '#d2975c'][(n * 2 + side) % 3] }));
      for (const edge of [-1, 1]) face.push(board(0.1, 0.93, 0.05, edge * 0.435, 0, 0.465, pale));
      const brace = part(new THREE.BoxGeometry(1.06, 0.1, 0.035).rotateZ(side % 2 ? 0.76 : -0.76).translate(0, 0.465, 0.48), pale);
      found.push(...[...face, brace].map((piece) => piece.rotateY((side * Math.PI) / 2)));
    }
    for (let n = 0; n < 5; n++) found.push(board(0.96, 0.04, 0.17, 0, 0.9, -0.38 + n * 0.19, { color: n % 2 ? '#c98a50' : '#d2975c' }));
    return found.map((piece) => piece.rotateY(turn).translate(x, y, z));
  };
  const parts = [
    ...awning(),
    box(half * 2 - 0.2, 0.96, 0.8, 0, 0, 0.55, { color: '#efe0c4', mask: 0.85 }),
    box(half * 2, 0.09, 1.02, 0, 0.96, 0.55, pale),
    box(half * 2 - 0.2, 0.7, 0.1, 0, 0, -deep + 0.1, wood),
    ...[-1, 1].flatMap((side) => [box(0.11, top - 0.6, 0.11, side * (half - 0.12), 0, deep * 0.55, pale), box(0.11, top - 0.02, 0.11, side * (half - 0.12), 0, -deep + 0.12, pale)]),
    ...STALL.crates.flatMap(({ x, z, top: high }, i) => crate(x, high - 0.95, z, i ? 0.12 : -0.08)),
    ...crate(STALL.crates[1].x, 0, STALL.crates[1].z, 0),
  ];
  for (let n = 0; n < 7; n++) parts.push(box(0.03, 0.94, 0.03, (n - 3) * 0.52, 0.01, 0.96, { color: '#c98d54' }));
  const random = seeded(41);
  // What is for sale: fruit in bowls, a row of bottles, a pile of boxes.
  for (const [x, colors] of [
    [-1.15, ['#f3c933', '#ffe27a']],
    [-0.45, ['#e4572e', '#f08a3c']],
  ] as const) {
    parts.push(part(new THREE.CylinderGeometry(0.3, 0.17, 0.15, 16).translate(x, 1.13, 0.6), { color: '#f7efe0' }));
    for (let i = 0; i < 15; i++) {
      const [a, r] = [i * 2.4, 0.19 * Math.sqrt((i % 10) / 10)];
      parts.push(part(new THREE.IcosahedronGeometry(0.085, 1).translate(x + Math.cos(a) * r, 1.24 + (i >= 10 ? 0.1 : 0), 0.6 + Math.sin(a) * r), { color: colors[i % 2] }));
    }
  }
  for (let i = 0; i < 5; i++) {
    const x = 0.25 + i * 0.2;
    parts.push(
      part(new THREE.CylinderGeometry(0.06, 0.06, 0.24, 10).translate(x, 1.17, 0.45), { color: ['#5fb7c9', '#e88fb0', '#9fd65a'][i % 3] }),
      part(new THREE.CylinderGeometry(0.022, 0.03, 0.12, 8).translate(x, 1.35, 0.45), { color: '#f7efe0' }),
    );
  }
  for (let i = 0; i < 3; i++) parts.push(box(0.36, 0.15, 0.3, 1.45, 1.05 + i * 0.15, 0.55, { color: '#f4e8d0', mask: i % 2 }, (random() - 0.5) * 0.5));
  return mergeGeometries(parts);
}

function signs() {
  const [width, row] = [1024, 128];
  return painted(width, row * SIGNS.length, (c) => {
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (const [i, text] of SIGNS.entries()) {
      const y = i * row;
      c.fillStyle = '#17423c';
      c.fillRect(0, y, width, row);
      c.strokeStyle = '#d9a23c';
      c.lineWidth = 7;
      c.strokeRect(14, y + 13, width - 28, row - 26);
      c.fillStyle = '#fbeccb';
      c.font = '700 74px Georgia, serif';
      c.fillText(text, width / 2, y + row / 2 + 4, width - 90);
    }
  });
}

/** Everything grows out of its own foot, rides the wave in the land and sinks when its ground is wanted. */
const GROWN = /* glsl */ `
float age = uNow - aLife.x;
float k = clamp(age / 0.4, 0.0, 1.0) - 1.0;
float grown = age <= 0.0 ? 0.0 : (1.0 + 2.4 * k * k * k + 1.4 * k * k) * (1.0 - smoothstep(aLife.y, aLife.y + 0.4, uNow));
transformed *= grown;
if (heaveFrom.w > 0.5) transformed.y += ringsAt(instanceMatrix[3].xz);`;
const HEAD = `uniform float uNow;\nuniform vec3 uDip;\nattribute vec2 aLife;\n${HEAVE_GLSL}`;
const SWAY = /* glsl */ `
transformed.z += 0.32 * position.y * sin(uNow * 5.0 + instanceMatrix[3].x * 1.9 + instanceMatrix[3].z * 1.3);`;
const TINTED = 'vColor.rgb = mix(vColor.rgb, aTint, aMask);';
/** The cloth somebody has just jumped on. */
const DIPPED = /* glsl */ `
if (position.y > ${(STALL.top - 0.95).toFixed(2)} && uDip.z >= 0.0 && distance(instanceMatrix[3].xz, uDip.xy) < 1.0) transformed.y -= 0.5 * exp(-4.5 * uDip.z) * cos(19.0 * uDip.z) * (1.0 - pow(abs(position.x) / ${STALL.half.toFixed(2)}, 2.0));`;

/** Lamps, strings of flags and bulbs, and the stalls, along whatever street the owner has drawn so far. */
export function buildDressing(quarry: Quarry) {
  const group = new THREE.Group();
  const uniforms = { ...HEAVE, uNow: { value: 0 }, uDip: { value: new THREE.Vector3(0, 0, -1) } };
  const list = (geometry: THREE.BufferGeometry, name: string, size: number, count: number) => {
    const attribute = new THREE.InstancedBufferAttribute(new Float32Array(count * size), size);
    geometry.setAttribute(name, attribute);
    return attribute;
  };
  const kind = (name: string, geometry: THREE.BufferGeometry, material: THREE.Material, count: number, extra = '', head = '', shadow = true, colored = '') => {
    const life = list(geometry, 'aLife', 2, count);
    const mesh = new THREE.InstancedMesh(geometry, quarry.keep(patch(material, `street-${name}`, uniforms, { head: HEAD + head, vertex: { begin_vertex: extra + GROWN, ...(colored ? { color_vertex: colored } : {}) } })), count);
    if (shadow) mesh.customDepthMaterial = quarry.keep(patch(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), `street-${name}-depth`, uniforms, { head: HEAD, vertex: { begin_vertex: extra + GROWN } }));
    mesh.castShadow = mesh.receiveShadow = shadow;
    mesh.frustumCulled = false;
    mesh.count = 0;
    group.add(mesh);
    return { mesh, life };
  };
  const enamel = () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.1, envMap: quarry.sky, envMapIntensity: 0.5 });
  const post = kind('post', lampPost(), enamel(), LAMPS);
  const light = new THREE.MeshBasicMaterial({ color: '#fff0c8' });
  const globe = kind('globe', new THREE.SphereGeometry(0.17, 16, 12).translate(0, LAMP.high - 0.1, 0), light, LAMPS, '', '', false);
  const bulb = kind('bulb', new THREE.IcosahedronGeometry(0.045, 1).translate(0, -0.03, 0), light.clone(), STRINGS * FLAGS, '', '', false);
  const flag = kind(
    'flag',
    new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([-0.15, 0, 0, 0, -0.4, 0, 0.15, 0, 0], 3)).setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3)),
    new THREE.MeshStandardMaterial({ roughness: 0.75, side: THREE.DoubleSide, envMap: quarry.sky, envMapIntensity: 0.4 }),
    STRINGS * FLAGS,
    SWAY,
  );
  const cord = kind('cord', new THREE.CylinderGeometry(0.012, 0.012, 1, 5, 1).rotateZ(Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#5a4030', roughness: 0.9 }), STRINGS * FLAGS, '', '', false);
  const booth = stall();
  const tint = list(booth, 'aTint', 3, STALLS);
  const shop = kind('stall', booth, enamel(), STALLS, DIPPED, 'attribute vec3 aTint;\nattribute float aMask;', true, TINTED);
  const boards = signs();
  boards.anisotropy = 8;
  const plate = new THREE.PlaneGeometry(STALL.half * 1.75, 0.42).translate(0, STALL.top + 0.27, STALL.deep * 0.2);
  const line = list(plate, 'aLine', 1, STALLS);
  const sign = kind('sign', plate, new THREE.MeshStandardMaterial({ map: quarry.keepTexture(boards), roughness: 0.6, side: THREE.DoubleSide }), STALLS, '', 'attribute float aLine;', true);
  const shader = sign.mesh.material as THREE.MeshStandardMaterial;
  const before = shader.onBeforeCompile;
  shader.onBeforeCompile = (program, renderer) => {
    before.call(shader, program, renderer);
    program.vertexShader = program.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>\nvMapUv = vec2(vMapUv.x, 1.0 - (aLine + 1.0 - vMapUv.y) / ${SIGNS.length}.0);`);
  };

  const colors = [PALETTE.poppy, PALETTE.cream, PALETTE.sky, PALETTE.gold, '#2f9e8f', PALETTE.orange].map((c) => new THREE.Color(c));
  const place = new THREE.Matrix4();
  const spot = new THREE.Vector3();
  const hook = (lamp: Fitting) => new THREE.Vector3(lamp.x, LAMP.hook + 0.05, lamp.z);
  const turn = new THREE.Quaternion();
  const size = new THREE.Vector3(1, 1, 1);
  const right = new THREE.Vector3(1, 0, 0);
  let laid: ReturnType<typeof furnish> | null = null;

  /** Puts everything where this street has it. Only a new site or a new owner changes that. */
  function lay({ lamps, stalls }: ReturnType<typeof furnish>) {
    const stand = (n: number, kinds: { mesh: THREE.InstancedMesh; life: THREE.InstancedBufferAttribute }[], { x, z, yaw, since, folds }: Fitting) => {
      place.makeRotationY(yaw).setPosition(x, 0, z);
      for (const { mesh, life } of kinds) {
        mesh.setMatrixAt(n, place);
        life.setXY(n, since, Math.min(folds, 1e6));
      }
    };
    const posts = lamps.slice(0, LAMPS);
    for (const [n, lamp] of posts.entries()) stand(n, [post, globe], lamp);
    const shops = stalls.slice(0, STALLS);
    for (const [n, booth] of shops.entries()) {
      stand(n, [shop, sign], booth);
      new THREE.Color(AWNINGS[n % AWNINGS.length]).toArray(tint.array, n * 3);
      line.setX(n, n % SIGNS.length);
    }
    const strings = posts.flatMap((a, i) => {
      const across = a.spans ? posts.find((b, j) => j > i && b.pair === a.pair) : undefined;
      const onward = posts.find((b) => b.pair === a.pair + 1 && Math.abs(b.yaw - a.yaw) < 0.01);
      return [across, onward].flatMap((b) => (b ? [{ a, b, sag: b === across ? 0.75 : 0.55 }] : []));
    });
    let n = 0;
    for (const { a, b, sag } of strings.slice(0, STRINGS)) {
      const [from, to] = [hook(a), hook(b)];
      const yaw = Math.atan2(-(to.z - from.z), to.x - from.x);
      const since = Math.max(a.since, b.since) + 0.25;
      const folds = Math.min(a.folds, b.folds, 1e6);
      const hang = (k: number, out: THREE.Vector3) =>
        out
          .copy(from)
          .lerp(to, k)
          .setY(from.y - sag * 4 * k * (1 - k));
      for (let i = 0; i < FLAGS; i++, n++) {
        const k = (i + 0.5) / FLAGS;
        const [start, end] = [hang(i / FLAGS, new THREE.Vector3()), hang((i + 1) / FLAGS, new THREE.Vector3())];
        hang(k, spot);
        for (const { life } of [flag, bulb, cord]) life.setXY(n, since + k * 0.25, folds);
        flag.mesh.setMatrixAt(n, place.makeRotationY(yaw).setPosition(spot));
        flag.mesh.setColorAt(n, colors[(i + a.pair) % colors.length]);
        bulb.mesh.setMatrixAt(n, place.setPosition(start));
        const along = end.clone().sub(start);
        cord.mesh.setMatrixAt(n, place.compose(spot.copy(start).lerp(end, 0.5), turn.setFromUnitVectors(right, along.clone().normalize()), size.set(along.length() * 1.02, 1, 1)));
      }
    }
    for (const [{ mesh, life }, count] of [
      [post, posts.length],
      [globe, posts.length],
      [shop, shops.length],
      [sign, shops.length],
      [flag, n],
      [bulb, n],
      [cord, n],
    ] as const) {
      mesh.count = count;
      mesh.instanceMatrix.needsUpdate = life.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    tint.needsUpdate = line.needsUpdate = true;
  }

  return {
    group,
    /** `lit` is how far the lamps are up. */
    show(time: number, all: readonly Site[], lit: number, dip: { at: THREE.Vector3; since: number } | null) {
      const now = furnish(all);
      if (now !== laid) lay(now);
      laid = now;
      uniforms.uNow.value = time;
      for (const { mesh } of [globe, bulb]) (mesh.material as THREE.MeshBasicMaterial).color.set('#ffe2a8').multiplyScalar(0.72 + 2.4 * lit);
      if (dip) uniforms.uDip.value.set(dip.at.x, dip.at.z, dip.since);
      else uniforms.uDip.value.z = -1;
    },
  };
}
/** Where somebody stands behind a counter. */
export const keeper = (stall: Fitting, out: THREE.Vector3) => world(stall, out.set(0, 0, -0.45));
