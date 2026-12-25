import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { PALETTE } from '../act';
import type { Assets } from '../monuments/assets';
import { dust } from '../monuments/dust';
import { flurry } from '../monuments/flurry';
import { splice } from '../monuments/materials';
import type { Cue } from '../score';
import { painted, pop, seeded } from '../stage/kit';
import { COMES, comesDown, falls, LAST, SLAB, sinks, STRUCK, stands, TALLIES, tips } from './row';
import type { Street } from './shape';
import { ON } from './times';

const [ACROSS, DOWN] = [10, 9];
const [IVORY, INK] = ['#f4ead2', '#2a1a22'];
const COUNT = TALLIES - 1;

/** One number for every year the conjecture stood, cut and inked. */
function numbers(): THREE.CanvasTexture {
  const [w, h] = [204, 408];
  return painted(ACROSS * w, DOWN * h, (c) => {
    c.fillStyle = IVORY;
    c.fillRect(0, 0, ACROSS * w, DOWN * h);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (let i = 0; i < COUNT; i++) {
      const [x, y] = [(i % ACROSS) * w, Math.floor(i / ACROSS) * h];
      c.strokeStyle = c.fillStyle = i % 5 === 4 ? PALETTE.red : INK;
      c.lineWidth = 5;
      c.strokeRect(x + 16, y + 16, w - 32, h - 32);
      c.fillRect(x + 34, y + h / 2 - 4, w - 68, 8);
      c.font = '800 112px "Avenir Next", "Futura", sans-serif';
      c.fillText(String(i + 1), x + w / 2, y + h * 0.27);
      // The same year as a prisoner would count it, below the bar.
      const marks = (i % 5) + 1;
      c.lineWidth = 11;
      c.lineCap = 'round';
      for (let m = 0; m < Math.min(4, marks); m++) {
        c.beginPath();
        c.moveTo(x + 58 + m * 29, y + h * 0.6);
        c.lineTo(x + 54 + m * 29, y + h * 0.86);
        c.stroke();
      }
      if (marks < 5) continue;
      c.beginPath();
      c.moveTo(x + 40, y + h * 0.82);
      c.lineTo(x + 164, y + h * 0.64);
      c.stroke();
    }
  });
}

/** The last year fills the whole of its domino. The rings of its 8 are painted round the holes that are cut there. */
function eightySeven(): THREE.CanvasTexture {
  const each = 1024 / LAST.width;
  return painted(1024, Math.round(LAST.height * each), (c) => {
    c.fillStyle = IVORY;
    c.fillRect(0, 0, c.canvas.width, c.canvas.height);
    c.strokeStyle = PALETTE.red;
    c.lineWidth = 0.1 * each;
    c.strokeRect(0.3 * each, 0.3 * each, c.canvas.width - 0.6 * each, c.canvas.height - 0.6 * each);
    // From here on in metres, from the middle of its foot, up.
    c.setTransform(each, 0, 0, -each, c.canvas.width / 2, c.canvas.height);
    c.lineWidth = 0.78;
    const { ring, rings } = LAST;
    const [below, through] = rings;
    for (const y of rings) {
      c.beginPath();
      c.ellipse(ring.x, y, ring.half + 0.3, ring.long + 0.3, 0, 0, Math.PI * 2);
      c.stroke();
    }
    c.lineJoin = 'miter';
    c.beginPath();
    c.moveTo(0.35, through + ring.long + 0.24);
    c.lineTo(3.05, through + ring.long + 0.24);
    c.lineTo(1.3, below - ring.long - 0.65);
    c.stroke();
    // Seventeen fives and two, as a prisoner would count them.
    c.lineWidth = 0.13;
    c.lineCap = 'round';
    for (let n = 0; n < TALLIES; n++) {
      const [five, one] = [Math.floor(n / 5), n % 5];
      const [x, y] = [-3 + (five % 6) * 1.08, 3.35 - Math.floor(five / 6) * 1.2];
      c.beginPath();
      if (one < 4) c.moveTo(x + one * 0.2, y);
      else c.moveTo(x - 0.12, y + 0.16);
      if (one < 4) c.lineTo(x + one * 0.2 - 0.03, y + 0.86);
      else c.lineTo(x + 0.72, y + 0.7);
      c.stroke();
    }
  });
}

/** A slab with two rings cut out of it, on its foot, facing +z. */
function wall() {
  const { width, height, depth, ring, rings } = LAST;
  const [w, r] = [width / 2, 0.35];
  const shape = new THREE.Shape();
  shape.moveTo(-w + r, 0);
  shape.lineTo(w - r, 0).quadraticCurveTo(w, 0, w, r);
  shape.lineTo(w, height - r).quadraticCurveTo(w, height, w - r, height);
  shape.lineTo(-w + r, height).quadraticCurveTo(-w, height, -w, height - r);
  shape.lineTo(-w, r).quadraticCurveTo(-w, 0, -w + r, 0);
  for (const y of rings) shape.holes.push(new THREE.Path().absellipse(ring.x, y, ring.half, ring.long, 0, Math.PI * 2, true));
  const bevel = 0.04;
  return new THREE.ExtrudeGeometry(shape, { depth: depth - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 2, curveSegments: 28 }).translate(0, 0, bevel - depth / 2);
}

/** A breath of dust for every domino, where its head comes down. */
function puffs(quarry: Assets['quarry']) {
  const EACH = 3;
  const geometry = new THREE.PlaneGeometry(1, 1);
  const spots = new THREE.InstancedBufferAttribute(new Float32Array(COUNT * EACH * 4), 4);
  spots.setUsage(THREE.DynamicDrawUsage);
  const kinds = new Float32Array(COUNT * EACH * 4);
  const random = seeded(87);
  for (let i = 0; i < COUNT * EACH; i++) kinds.set([random() - 0.5, random(), random(), random()], i * 4);
  geometry.setAttribute('aSpot', spots);
  geometry.setAttribute('aKind', new THREE.InstancedBufferAttribute(kinds, 4));
  const uniforms = { uNow: { value: 0 } };
  const material = quarry.keep(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms,
      vertexShader: /* glsl */ `
        attribute vec4 aSpot, aKind; uniform float uNow; varying vec2 vAt; varying float vThin, vKey;
        void main() {
          float t = uNow - aSpot.w, big = aSpot.z;
          float blown = 1.0 - exp(-3.0 * max(t, 0.0));
          vec3 p = vec3(aSpot.x, 0.0, aSpot.y) + big * vec3(aKind.x * (0.6 + 1.1 * blown), 0.08 + blown * 0.5 * aKind.y, (aKind.z - 0.5) * (0.4 + 0.9 * blown));
          vec4 view = modelViewMatrix * vec4(p, 1.0);
          view.xy += position.xy * big * (0.35 + 0.85 * blown) * (0.6 + 0.5 * aKind.w) * step(0.0, t);
          gl_Position = projectionMatrix * view;
          vAt = position.xy * 2.0; vKey = aKind.w * 20.0;
          vThin = smoothstep(0.0, 0.05, t) * exp(-2.6 * max(t, 0.0)) * 0.42;
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vAt; varying float vThin, vKey;
        void main() {
          float r = length(vAt) + 0.16 * sin(atan(vAt.y, vAt.x) * 3.0 + vKey) + 0.08 * sin(atan(vAt.y, vAt.x) * 7.0 - vKey);
          float a = smoothstep(1.0, 0.1, r) * vThin;
          if (a < 0.004) discard;
          gl_FragColor = vec4(vec3(0.84, 0.66, 0.44) * (0.75 + 0.35 * vAt.y), a);
        }`,
    }),
  );
  const mesh = new THREE.InstancedMesh(geometry, material, COUNT * EACH);
  const still = new THREE.Matrix4();
  for (let i = 0; i < COUNT * EACH; i++) mesh.setMatrixAt(i, still);
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  return {
    mesh,
    set(i: number, x: number, z: number, big: number, since: number) {
      for (let n = 0; n < EACH; n++) spots.setXYZW(i * EACH + n, x, z, big, since);
    },
    commit(time: number) {
      uniforms.uNow.value = time;
      spots.needsUpdate = true;
    },
  };
}

/** "Eighty-seven years, it didn't last": a loop of dominoes that sets out from the owner's hand and comes back at them as tall as a house. */
export function buildTallies({ quarry }: Assets) {
  const geometry = new RoundedBoxGeometry(SLAB.width, 1, SLAB.depth, 4, 0.03).translate(0, 0.5, 0);
  const cell = new Float32Array(COUNT * 2);
  for (let i = 0; i < COUNT; i++) cell.set([i % ACROSS, DOWN - 1 - Math.floor(i / ACROSS)], i * 2);
  geometry.setAttribute('aCell', new THREE.InstancedBufferAttribute(cell, 2));
  const glaze = { roughness: 0.34, clearcoat: 0.6, clearcoatRoughness: 0.2, envMap: quarry.sky, envMapIntensity: 0.45 };
  const ivory = splice(
    quarry.keep(new THREE.MeshPhysicalMaterial(glaze)),
    'tallies',
    { tInk: { value: quarry.keepTexture(numbers()) } },
    {
      vertexHead: 'attribute vec2 aCell; varying vec2 vCell; varying vec3 vSpot, vOut;',
      vertex: 'vCell = aCell; vSpot = position; vOut = normal;',
      head: 'uniform sampler2D tInk; varying vec2 vCell; varying vec3 vSpot, vOut;',
      color: /* glsl */ `
        vec2 face = vec2(vSpot.x * sign(vOut.z) / ${SLAB.width.toFixed(2)} + 0.5, vSpot.y);
        vec2 one = 1.0 / vec2(${ACROSS}.0, ${DOWN}.0);
        vec2 inside = clamp(face, 0.02, 0.98) * one;
        vec3 inked = textureGrad(tInk, vCell * one + inside, dFdx(face * one), dFdy(face * one)).rgb;
        diffuseColor.rgb = mix(vec3(0.90, 0.81, 0.62), inked, smoothstep(0.6, 0.95, abs(vOut.z)));`,
    },
  );
  const row = new THREE.InstancedMesh(geometry, ivory, COUNT);
  row.frustumCulled = false;
  const last = new THREE.Mesh(
    wall(),
    splice(
      quarry.keep(new THREE.MeshPhysicalMaterial(glaze)),
      'eighty-seven',
      { tInk: { value: quarry.keepTexture(eightySeven()) } },
      {
        vertexHead: 'varying vec3 vSpot, vOut;',
        vertex: 'vSpot = position; vOut = normal;',
        head: 'uniform sampler2D tInk; varying vec3 vSpot, vOut;',
        color: /* glsl */ `
        vec3 inked = texture2D(tInk, vec2(vSpot.x / ${LAST.width.toFixed(2)} + 0.5, vSpot.y / ${LAST.height.toFixed(2)})).rgb;
        diffuseColor.rgb = mix(vec3(0.90, 0.81, 0.62), inked, smoothstep(0.8, 0.98, abs(vOut.z)));`,
      },
    ),
  );
  last.rotation.order = 'YXZ';
  for (const mesh of [row, last]) mesh.castShadow = mesh.receiveShadow = true;
  const breath = puffs(quarry);
  const [rising, landing] = [dust(quarry, LAST.width, 1.2, 40, 31, 0.9), dust(quarry, LAST.width, LAST.height, 90, 87, 1.7)];
  const tickets = flurry(quarry, { shape: 'paper', count: 260, colors: [IVORY, IVORY, PALETTE.red, PALETTE.gold], box: [LAST.width, 0.4, LAST.height], size: 0.26, throw: [6, 11], fall: 1.7, over: 0.15, clear: 1.2, seed: 87 });
  const group = new THREE.Group();
  group.add(row, last, breath.mesh, rising.mesh, landing.mesh, tickets.mesh);

  const matrix = new THREE.Matrix4();
  const hinge = new THREE.Matrix4();
  const size = new THREE.Vector3();
  const foot = LAST.depth / 2;

  return {
    group,
    show({ time }: Cue, street: Street) {
      const { topple } = street;
      const { tallies, last: at, over: leaning } = street.dominoes()!;
      for (const [i, { x, z, yaw, height }] of tallies.entries()) {
        const up = pop(stands(i, time));
        const way = i < topple.from ? 1 : -1;
        const tipped = tips(topple, i);
        const edge = (way * height * SLAB.depth) / 2;
        // It goes over about the edge it leans on, not about its middle.
        matrix
          .makeTranslation(x, -height * 1.1 * sinks(i, time), z)
          .multiply(hinge.makeRotationY(yaw))
          .multiply(hinge.makeTranslation(0, 0, edge))
          .multiply(hinge.makeRotationX(way * leaning[i]))
          .multiply(hinge.makeTranslation(0, 0, -edge))
          .scale(size.setScalar(Math.max(1e-3, height * up)));
        row.setMatrixAt(i, matrix);
        const out = way * height * 0.8;
        breath.set(i, x + Math.sin(yaw) * out, z + Math.cos(yaw) * out, height, tipped + falls(i));
      }
      row.instanceMatrix.needsUpdate = true;
      breath.commit(time);

      const [s, c] = [Math.sin(at.yaw), Math.cos(at.yaw)];
      const up = pop(stands(TALLIES - 1, time));
      last.visible = up > 0;
      const over = time < STRUCK ? 0 : comesDown(time);
      // Its front edge stays where it is, and the rest goes over that.
      const slid = foot * (1 - Math.cos(over));
      last.position.set(at.x + s * slid, foot * Math.sin(over) - LAST.height * (1 - up), at.z + c * slid);
      last.rotation.set(over, at.yaw, 0);
      const middle = foot + LAST.height / 2;
      for (const { mesh } of [landing, tickets]) {
        mesh.position.set(at.x + s * middle, 0, at.z + c * middle);
        mesh.rotation.y = at.yaw;
      }
      rising.mesh.position.set(at.x, 0, at.z);
      rising.mesh.rotation.y = at.yaw;
      rising.set(time - COMES);
      landing.set(time - ON.fallen);
      tickets.set(time - ON.fallen);
    },
  };
}
