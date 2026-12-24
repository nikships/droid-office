import * as THREE from 'three';
import type { Cue } from '../score';
import { clamp01, mix, painted as canvas, pop, seeded, thud } from '../stage/kit';
import { FINISHES, painted, type PaintBox } from './paint';
import { Troupe } from './troupe';

const { sin, cos, PI, floor, min, max } = Math;
const smooth = THREE.MathUtils.smoothstep;
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const FACE = '"Helvetica Neue", Arial, sans-serif';

export function blackboard() {
  return canvas(1550, 730, (c) => {
    const ground = c.createLinearGradient(0, 0, 1550, 730);
    ground.addColorStop(0, '#2b5347');
    ground.addColorStop(1, '#1f4238');
    c.fillStyle = ground;
    c.fillRect(0, 0, 1550, 730);
    const random = seeded(9);
    // Last week's lesson, not quite wiped off.
    for (let i = 0; i < 26; i++) {
      c.strokeStyle = `rgba(235,245,235,${0.015 + random() * 0.03})`;
      c.lineWidth = 30 + random() * 70;
      c.beginPath();
      c.arc(random() * 1550, random() * 1100, 200 + random() * 500, random() * 6, random() * 6 + 1);
      c.stroke();
    }
    const chalk = (color: string, width: number, draw: () => void) => {
      c.strokeStyle = c.fillStyle = color;
      c.lineCap = c.lineJoin = 'round';
      for (let k = 0; k < 3; k++) {
        c.save();
        c.translate(random() * 2.4 - 1.2, random() * 2.4 - 1.2);
        c.globalAlpha = 0.42;
        c.lineWidth = width;
        draw();
        c.restore();
      }
    };
    const write = (text: string, x: number, y: number, size: number, color = '#f6f3e4') =>
      chalk(color, 3, () => {
        c.font = `600 ${size}px "Chalkboard SE", "Marker Felt", "Comic Sans MS", ${FACE}`;
        c.fillText(text, x, y);
      });
    write('Today:', 70, 118, 76, '#ffd98a');
    write('everything', 330, 118, 76);
    chalk('#ffd98a', 6, () => {
      c.beginPath();
      c.moveTo(332, 142);
      c.quadraticCurveTo(520, 158, 722, 138);
      c.stroke();
    });
    write('1 + 1 = 2', 80, 270, 84);
    write('a² + b² = c²', 80, 400, 84);
    chalk('#ff9b86', 6, () => {
      c.beginPath();
      c.moveTo(110, 640);
      c.lineTo(110, 480);
      c.lineTo(330, 640);
      c.closePath();
      c.stroke();
      c.strokeRect(110, 612, 28, 28);
    });
    // A solar system the planets lift out of.
    chalk('#ffd98a', 6, () => {
      c.beginPath();
      c.arc(1090, 360, 46, 0, 7);
      c.fill();
    });
    for (const [r, a] of [
      [105, 0.6],
      [165, 2.4],
      [230, 4.2],
      [300, 5.6],
    ] as const) {
      chalk('#dfeee6', 3.5, () => {
        c.beginPath();
        c.ellipse(1090, 360, r, r * 0.62, 0, 0, 7);
        c.stroke();
      });
      chalk('#8fd0ea', 4, () => {
        c.beginPath();
        c.arc(1090 + r * cos(a), 360 + r * 0.62 * sin(a), 15, 0, 7);
        c.fill();
      });
    }
    write('no such thing as', 420, 560, 52, '#cfe7da');
    write('a silly question', 420, 628, 52, '#cfe7da');
  });
}

/** Twenty-four month leaves and six weekly covers, on one sheet. */
function calendar() {
  return canvas(2048, 2048, (c) => {
    const w = 2048 / 6;
    const h = 2048 / 5;
    const days = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    let first = 4;
    for (let i = 0; i < 30; i++) {
      c.save();
      c.translate((i % 6) * w, floor(i / 6) * h);
      c.beginPath();
      c.rect(0, 0, w, h);
      c.clip();
      c.fillStyle = '#fffaf0';
      c.fillRect(0, 0, w, h);
      const cover = i >= 24;
      c.fillStyle = cover ? '#c4141c' : i < 12 ? '#cf1f26' : '#1f5aa6';
      c.fillRect(0, 0, w, cover ? h : 104);
      c.textAlign = 'center';
      c.fillStyle = '#fffaf0';
      if (cover) {
        c.strokeStyle = '#fffaf0';
        c.lineWidth = 7;
        c.strokeRect(20, 54, w - 40, h - 78);
        c.font = `800 62px ${FACE}`;
        c.fillText('WEEK', w / 2, 142);
        c.font = `800 236px ${FACE}`;
        c.fillText(String(i - 23), w / 2, 352);
      } else {
        c.font = `800 66px ${FACE}`;
        c.fillText(MONTHS[i % 12], w / 2, 86);
        c.fillStyle = '#3a2350';
        c.font = `600 30px ${FACE}`;
        for (let d = 0; d < days[i % 12]; d++) {
          const cell = (first % 7) + d;
          c.fillText(String(d + 1), 40 + (cell % 7) * 43.5, 158 + floor(cell / 7) * 46);
        }
        first += days[i % 12];
      }
      c.fillStyle = 'rgba(58,35,80,0.55)';
      for (const x of [0.25, 0.75]) {
        c.beginPath();
        c.arc(w * x, 21, 10, 0, 7);
        c.fill();
      }
      c.restore();
    }
  });
}

function pagesSheet() {
  return canvas(1024, 512, (c) => {
    const random = seeded(77);
    for (let i = 0; i < 4; i++) {
      c.save();
      c.translate(i * 256, 0);
      c.fillStyle = '#fffaf0';
      c.fillRect(0, 0, 256, 512);
      c.fillStyle = '#4c3a5c';
      if (i === 0) {
        c.font = `800 170px ${FACE}`;
        c.fillText('Aa', 22, 180);
      } else if (i === 1) {
        c.fillStyle = '#f0523a';
        c.beginPath();
        c.arc(128, 122, 76, 0, 7);
        c.fill();
        c.fillStyle = '#5d9a48';
        c.fillRect(120, 28, 14, 44);
      } else if (i === 2) {
        c.strokeStyle = '#1f5aa6';
        c.lineWidth = 9;
        c.beginPath();
        for (let x = 0; x < 200; x++) c.lineTo(28 + x, 116 - 62 * sin(x / 21));
        c.stroke();
      } else {
        c.fillStyle = '#e9aa35';
        c.beginPath();
        c.moveTo(128, 34);
        c.lineTo(222, 192);
        c.lineTo(34, 192);
        c.fill();
      }
      c.fillStyle = 'rgba(76,58,92,0.65)';
      for (let y = 232; y < 480; y += 26) c.fillRect(24, y, 150 + random() * 58, 9);
      c.restore();
    }
  });
}

export const WORLDS = ['#ffb347', '#d98a4e', '#63b2dc', '#e2563c', '#e8c48a', '#f0dca0', '#8fd6d2', '#4d7cff'];

export type SchoolShow = {
  /** The front of the house swings open like a book. */
  open?: number;
  /** Seconds the blackboard has been pouring. */
  pour?: number;
  /** The pupil's mischief, 0 to 1: a paper plane straight at the teacher. */
  mischief?: number;
  /** Sunglasses drop onto the teacher. */
  cool?: number;
  /** The six weekly covers arrive in the sky. */
  weeks?: number;
  /** They fan out into two years of months. */
  years?: number;
  /** The pupil's mortarboard lands. */
  graduate?: number;
};

export async function buildSchool(box: PaintBox, colors: readonly [teacher: string, pupil: string]) {
  const [model, letters] = await Promise.all([box.model('abundance-school'), box.model('abundance-letters')]);
  const group = new THREE.Group();
  group.name = 'Schoolhouse';
  const random = seeded(66);
  const house = new THREE.Group();
  for (const id of ['House', 'Room', 'Slate', 'FrontL', 'FrontR', 'Bell', 'Globe']) house.add(model.node(id));
  const slate = model.part('Slate', 'Board');
  const lesson = blackboard();
  lesson.flipY = false;
  slate.material = new THREE.MeshStandardMaterial({ map: lesson, roughness: 0.94, emissive: '#ffffff', emissiveMap: lesson, emissiveIntensity: 0.3 });
  const troupe = new Troupe(box, colors);
  const mortar = model.node('Mortar');
  const shades = model.node('Shades');
  mortar.matrixAutoUpdate = shades.matrixAutoUpdate = false;
  // Paint the globe: seas, then land from the same grain as the stone.
  const globe = model.part('Globe');
  globe.material = new THREE.MeshPhysicalMaterial({
    roughness: 0.35,
    clearcoat: 0.8,
    envMap: box.room.texture,
    envMapIntensity: 0.5,
    map: canvas(512, 256, (c) => {
      c.fillStyle = '#3f97c9';
      c.fillRect(0, 0, 512, 256);
      const r = seeded(4);
      for (let i = 0; i < 9; i++) {
        const x = r() * 512;
        const y = 50 + r() * 150;
        c.fillStyle = ['#d8a94c', '#7fa04a', '#c98a45'][i % 3];
        for (let j = 0; j < 14; j++)
          for (const wrap of [-512, 0, 512]) {
            c.beginPath();
            c.arc(x + wrap + (r() - 0.5) * 80, y + (r() - 0.5) * 60, 8 + r() * 20, 0, 7);
            c.fill();
          }
      }
    }),
  });
  const sphere = new THREE.SphereGeometry(0.2, 40, 24);
  globe.geometry.dispose();
  globe.geometry = sphere;
  house.add(troupe.mesh, mortar, shades);

  const pages = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.34, 0.5, 6, 4), new THREE.MeshStandardMaterial({ map: pagesSheet(), roughness: 0.9, side: THREE.DoubleSide, envMap: box.room.texture, envMapIntensity: 0.6 }), 110);
  const which = new Float32Array(110);
  which.forEach((_, i) => (which[i] = i % 4));
  pages.geometry.setAttribute('aPage', new THREE.InstancedBufferAttribute(which, 1));
  const paper = { value: 0 };
  const flutter = pages.material as THREE.MeshStandardMaterial;
  flutter.onBeforeCompile = (shader) => {
    shader.uniforms.uPaper = paper;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aPage; uniform float uPaper;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvMapUv = vec2((uv.x + aPage) / 4.0, uv.y);')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.z += 0.07 * sin(position.x * 9.0 + uPaper * 9.0 + aPage * 2.0 + instanceMatrix[3].x) * (0.4 + position.y);');
  };
  flutter.customProgramCacheKey = () => 'wp-pages';
  const glyphs = Array.from({ length: 12 }, (_, i) => {
    const mesh = new THREE.InstancedMesh(letters.part(`Glyph${i}`).geometry, box.paint(), 4);
    mesh.castShadow = true;
    return mesh;
  });
  const orb = new THREE.SphereGeometry(1, 32, 20);
  const ring = new THREE.TorusGeometry(1.75, 0.22, 8, 56).scale(1, 1, 0.12);
  const planets = new THREE.InstancedMesh(painted(orb, ['#ffffff', 0.55, 0, 0, 0.9]), box.paint(), 1);
  planets.geometry.dispose();
  planets.dispose();
  const worlds = WORLDS.map((color, i) => {
    const world = new THREE.Group();
    world.add(new THREE.Mesh(painted(orb, [color, 0.6, 0, i === 0 ? 0.9 : 0.03, 1]), box.paint()));
    if (i === 5) {
      const band = new THREE.Mesh(painted(ring, ['#d8b26a', 0.6, 0, 0, 0.6]), box.paint());
      band.rotation.x = 1.2;
      world.add(band);
    }
    for (const child of world.children) child.castShadow = true;
    return world;
  });
  orb.dispose();
  ring.dispose();
  for (const thing of [pages, ...glyphs]) thing.frustumCulled = false;
  pages.castShadow = true;

  const LEAF_W = 1.5;
  const LEAF_H = 1.8;
  const leaf = new THREE.BoxGeometry(LEAF_W, LEAF_H, 0.035).translate(0, -LEAF_H / 2, 0);
  const tile = new Float32Array(60);
  for (let i = 0; i < 30; i++) tile.set([i % 6, floor(i / 6)], i * 2);
  leaf.setAttribute('aTile', new THREE.InstancedBufferAttribute(tile, 2));
  const leaves = new THREE.InstancedMesh(leaf, new THREE.MeshStandardMaterial({ map: calendar(), roughness: 0.82, envMap: box.room.texture, envMapIntensity: 0.7, emissive: '#fff4dc', emissiveIntensity: 0.05 }), 30);
  const print = leaves.material as THREE.MeshStandardMaterial;
  print.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aTile;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvec2 sheet = abs(normal.z) > 0.5 ? uv : vec2(0.03, 0.5);\nvMapUv = vec2((sheet.x + aTile.x) / 6.0, 1.0 - (1.0 - sheet.y + aTile.y) / 5.0);');
  };
  print.customProgramCacheKey = () => 'wp-calendar';
  leaves.castShadow = true;
  leaves.frustumCulled = false;
  // Six brass pegs that the leaves turn on.
  const pegs = new THREE.InstancedMesh(painted(new THREE.CylinderGeometry(0.075, 0.075, 0.5, 20).rotateX(PI / 2), FINISHES.Brass), box.paint(), 12);
  pegs.frustumCulled = false;
  // A paper plane, folded from one sheet.
  const dart = new THREE.BufferGeometry();
  dart.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.26, -0.15, 0.035, -0.2, 0, 0, -0.2, 0, 0, 0.26, 0, 0, -0.2, 0.15, 0.035, -0.2, 0, 0, 0.26, 0, -0.075, -0.2, 0.012, 0, -0.2], 3));
  dart.computeVertexNormals();
  const plane = new THREE.Mesh(dart, new THREE.MeshStandardMaterial({ color: '#fffaf0', roughness: 0.9, side: THREE.DoubleSide, emissive: '#fff4dc', emissiveIntensity: 0.15 }));
  plane.castShadow = true;
  const lamp = new THREE.PointLight('#ffdca0', 9, 7, 1.6);
  lamp.position.set(0, 2.55, 0.4);
  group.add(house, lamp, pages, ...glyphs, ...worlds, leaves, pegs, plane);

  const flights = Array.from({ length: 160 }, () => ({ a: random(), b: random(), c: random(), d: random(), late: random() }));
  const m = new THREE.Matrix4();
  const p = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const s = new THREE.Vector3();
  const spin = new THREE.Quaternion();
  /** The stream leaves the board, parts round the teacher and pupil, then climbs in a widening helix over the roof. */
  const stream = (f: (typeof flights)[number], age: number, spread: number) => {
    const t = age * 0.36;
    const out = 1 - (1 - min(1, t)) ** 2;
    const climb = max(0, t - 0.22);
    const a = f.a * PI * 2 + climb * (1.2 + f.b);
    const r = (0.35 + 2.9 * smooth(climb, 0, 1.2) * (0.35 + f.c)) * spread;
    const side = f.a < 0.5 ? -1 : 1;
    const past = smooth(t, 0.55, 0.95);
    // Two streams along the walls, and every third sheet over their heads.
    const lane = f.d < 0.34 ? side * f.c * 0.9 : side * (1.78 + 0.3 * f.c);
    const high = f.d < 0.34 ? 2.72 + 0.12 * f.b : 1.2 + f.b * 1.35;
    return p.set(
      mix(mix(side * (0.5 + f.c), lane, smooth(t, 0, 0.16)), cos(a) * r, past),
      mix(1.95, high, smooth(t, 0, 0.16)) + 0.1 * sin(t * 4 + f.d * 6) + 5.2 * climb * (0.6 + 0.5 * f.d),
      -1.55 + 6.2 * out + sin(a) * r * 0.55 * smooth(t, 0.2, 0.7),
    );
  };
  return {
    group,
    troupe,
    pose(k: number, cue: Cue, show: SchoolShow = {}) {
      group.visible = k > 0;
      const rise = pop(clamp01(k * 1.15));
      // Builds like a pop-up book: up from flat.
      house.scale.set(rise, max(0.001, k < 1 ? thud(clamp01(k) * 1.5) : 1), rise);
      const open = show.open ?? 1;
      const swing = pop(clamp01(open));
      model.node('FrontL').rotation.y = -2.0 * swing;
      model.node('FrontR').rotation.y = 2.0 * swing;
      model.node('Bell').rotation.x = 0.55 * sin(cue.beat * PI) * clamp01(open * 2);
      model.node('Globe').rotation.y = cue.beat * 0.6;
      lamp.intensity = 5.5 * smooth(open, 0.1, 0.7);
      const pour = show.pour ?? cue.time % 60;
      paper.value = cue.time;
      const b = cue.beat;
      const hit = exp4(cue.phase);
      const cool = show.cool ?? 1;
      const mischief = show.mischief ?? 0;
      const graduate = show.graduate ?? 1;
      const calm = smooth(cool, 0, 0.5);
      const point = 0.5 + 0.5 * sin(b * PI * 0.5);
      // Teacher at the board: points, turns, nods. Nothing moves faster than half time.
      troupe.pose(0, {
        at: [0.72, 0.24, -0.62],
        yaw: mix(-0.42 + 0.22 * sin(b * PI * 0.25), -0.1, calm),
        scale: 1.42,
        hips: 0.575 - 0.02 * hit,
        lean: 0.02,
        roll: 0.03 * sin(b * PI * 0.5),
        armL: [-0.45 - 0.15 * point, 0, -0.35],
        elbowL: [-1.35, 0, 0.55],
        armR: [mix(-0.9 - 0.25 * point, 0.35, calm), 0, mix(1.15 + 0.2 * point, 0.5, calm)],
        elbowR: [mix(-0.25, -1.9, calm), 0, mix(0, -0.75, calm)],
        head: [mix(0.18, 0.02, calm) + 0.05 * hit, mix(-0.2, 0.05, calm), 0.06 * sin(b * PI * 0.5)],
        eyes: 0.85,
        brow: 0.16,
        smile: 0.9,
        rotor: b * 0.125,
      });
      // Pupil: a small droid with a big head, hopping with it.
      const bounce = Math.abs(sin(b * PI));
      const grown = graduate;
      const throwing = smooth(mischief, 0, 0.25) * (1 - smooth(mischief, 0.35, 0.7));
      troupe.pose(1, {
        at: [-1.0, 0.24 + 0.34 * bounce * clamp01(grown), mix(0.02, 1.35, clamp01(grown))],
        yaw: mix(0.85, 0.15, smooth(grown, 0, 0.4)),
        scale: mix(0.92, 1.05, clamp01(grown)),
        hips: 0.585 - 0.06 * (1 - bounce),
        lean: 0.06,
        armL: [mix(-0.5, -2.8, clamp01(grown)), 0, -0.35],
        armR: [mix(mix(-0.5, -2.3, 0.5 + 0.5 * sin(b * PI)), -2.8, clamp01(grown)) - 0.6 * throwing, 0, 0.3],
        elbowR: [-0.4 - 1.2 * throwing, 0, 0],
        head: [-0.25, 0.1 * sin(b * PI), 0.08 * sin(b * PI)],
        smile: 1.3,
        brow: 0.28,
        rotor: b * 0.5,
      });
      const dropped = thud(clamp01(cool) * 1.5);
      shades.visible = cool > 0;
      shades.matrix.copy(troupe.head(0)).multiply(m.makeTranslation(0, 0.13 + (1 - dropped) * 1.6, 0.192));
      shades.matrix.multiply(m.makeRotationZ((1 - dropped) * 3)).multiply(m.makeScale(1.02, 1.12, 1));
      shades.matrixWorldNeedsUpdate = true;
      const capped = thud(clamp01(graduate) * 1.5);
      mortar.visible = graduate > 0;
      mortar.matrix
        .copy(troupe.head(1))
        .multiply(m.makeTranslation(0, 0.255 + (1 - capped) * 2.4, 0))
        .multiply(m.makeRotationY((1 - capped) * 5 + 0.2));
      mortar.matrixWorldNeedsUpdate = true;

      // The dart leaves the pupil, loops the teacher once and is ignored.
      const fly = smooth(mischief, 0.25, 1);
      plane.visible = mischief > 0.24 && mischief < 1;
      const around = -2.4 + fly * 6.2;
      plane.position.set(0.78 + cos(around) * mix(1.5, 0.75, fly), 1.35 + 0.75 * sin(fly * PI), -0.45 - sin(around) * mix(1.4, 0.8, fly));
      plane.rotation.set(-0.2, -around, 0.5);

      for (let i = 0; i < pages.count; i++) {
        const f = flights[i];
        const age = pour - f.late * 7;
        stream(f, max(0, age), 1.1);
        q.setFromEuler(e.set(f.a * 6 + age * (0.5 + f.b), f.b * 6 + age * 0.8, f.c * 6));
        const size = age > 0 ? smooth(age, 0, 0.5) * (1.1 + f.c) * (1 - smooth(age, 8, 9.5)) : 0;
        pages.setMatrixAt(i, m.compose(p, q, s.setScalar(max(1e-4, size))));
      }
      pages.instanceMatrix.needsUpdate = true;
      glyphs.forEach((mesh, g) => {
        for (let i = 0; i < mesh.count; i++) {
          const f = flights[(g * 4 + i + 40) % flights.length];
          const age = pour - ((g * 5 + i * 12) % 48) * 0.13;
          stream(f, max(0, age), 0.95);
          q.setFromEuler(e.set(0.35 * sin(age * 1.3 + f.a * 6), 0.7 * sin(age + f.b * 6), 0.5 * sin(age * 0.8 + f.c * 6)));
          const size = age > 0 ? smooth(age, 0, 0.6) * (0.42 + 0.3 * f.d) * (1 + 0.1 * hit) * (1 - smooth(age, 8, 9.5)) : 0;
          mesh.setMatrixAt(i, m.compose(p, q, s.setScalar(max(1e-4, size))));
        }
        mesh.instanceMatrix.needsUpdate = true;
      });
      worlds.forEach((world, i) => {
        // Planets come out in order and keep an orbit over the roof.
        const age = pour - 0.4 - i * 0.28;
        const leave = smooth(age, 0, 2.2);
        const a = age * (0.55 - i * 0.035) + i * 2.1;
        const r = i === 0 ? 0 : 2.6 + i * 0.62;
        world.position.set(mix(0.6, cos(a) * r, leave), mix(1.7, 7.4 + 0.25 * sin(a) * i, leave) + 0.5 * sin(leave * PI), mix(-1.5, 0.4 + sin(a) * r * 0.55, leave) + 4.2 * sin(leave * PI));
        world.scale.setScalar(max(1e-4, smooth(age, 0, 0.8) * mix(0.3, 1, smooth(leave, 0.4, 1)) * [0.7, 0.22, 0.34, 0.28, 0.62, 0.5, 0.36, 0.33][i]));
        world.rotation.set(0.3, age * 0.8, 0.2);
        world.visible = age > 0;
      });

      const weeks = show.weeks ?? 0;
      const years = show.years ?? 0;
      leaves.visible = pegs.visible = weeks > 0;
      for (let i = 0; i < 30; i++) {
        const cover = i >= 24;
        const stack = cover ? i - 24 : floor(i / 4);
        const layer = cover ? 0 : 1 + (i % 4);
        const land = thud(clamp01(weeks * 6 - stack) * 1.5);
        const x = (stack - 2.5) * 2.15;
        const y = 7.7 - 0.1 * x * x + (1 - land) * 9;
        const fan = cover ? 0 : years * (layer - 2.5) * 0.46;
        // The cover shrinks to a label on its peg while four months spread under it like a hand of cards.
        const size = cover ? 1 - 0.5 * years : 1 + 0.12 * years;
        q.setFromEuler(e.set(-0.06 + 0.03 * sin(b * PI * 0.5 + stack), 0, fan + 0.03 * sin(b * PI * 0.5 + i)));
        p.set(x, y, 3.0 - layer * 0.05 + (cover ? 0.06 : 0));
        leaves.setMatrixAt(i, m.compose(p, q, s.setScalar(clamp01(weeks * 6 - stack) > 0 ? size : 1e-4)));
        if (cover)
          for (const [j, side] of [-1, 1].entries()) {
            q.identity();
            pegs.setMatrixAt(stack * 2 + j, m.compose(p.set(x + side * LEAF_W * 0.25 * (1 - years * 0.5), y - 0.09, 2.95), spin, s.setScalar(clamp01(weeks * 6 - stack) > 0 ? 1 : 1e-4)));
          }
      }
      leaves.instanceMatrix.needsUpdate = pegs.instanceMatrix.needsUpdate = true;
    },
    dispose: () => troupe.dispose(),
  };
}
const exp4 = (x: number) => Math.exp(-4 * x);
export type School = Awaited<ReturnType<typeof buildSchool>>;
