import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PALETTE } from '../act';
import type { Quarry } from '../monuments/materials';
import { ease, max, PI } from '../monuments/motion';
import { painted, pop, seeded } from '../stage/kit';
import type { Seated } from './folk';
import { PITCH, TIERS } from './shape';

const LONG = PITCH.near - PITCH.back;
const BOARDS = ['P(GOAL) = 1', 'DRINK MORE WATER', 'FIFTEEN HOURS', 'CALL YOUR MUM', 'NO PAPERCLIPS', 'HUMANS WELCOME', 'GO SPORTS', 'ZERO DOOM'];
const SCORES = ['YOU 0   ZERO 0', 'YOU 1   ZERO 0', 'SISTER 1   ZERO 0'];
const [WIDE, TALL] = [1024, 2048];
const POSTERS = [
  ['TODAY', 'EVERYBODY', 'v NOBODY', '#c4362a', '#fff6e2'],
  ['LOST', 'ONE', 'APOCALYPSE', '#f2c14a', '#22160f'],
  ['WAY IN', 'ALL WAYS', 'EVERYONE', '#1f6d5e', '#fff6e2'],
  ['SOCKS', 'FOLDED', 'WHILE U WAIT', '#14365f', '#fff6e2'],
  ['HALF TIME', 'FREE PIES', 'ALL OF THEM', '#fff6e2', '#c4362a'],
] as const;

/** What the backs of the stands are papered with, twenty-two metres of it. */
const hoarding = () =>
  painted(2048, 512, (c) => {
    const random = seeded(1954);
    for (let i = 0; i < 32; i++) {
      c.fillStyle = i % 2 ? '#e9dcbc' : '#3f8078';
      c.fillRect(i * 64, 0, 65, 512);
      c.fillStyle = 'rgba(40, 24, 10, 0.28)';
      c.fillRect(i * 64, 0, 3, 512);
    }
    for (let i = 0; i < 900; i++) {
      c.fillStyle = `rgba(48, 28, 12, ${0.03 + 0.07 * random()})`;
      c.fillRect(random() * 2048, random() * 512, 2, 20 + random() * 90);
    }
    c.fillStyle = '#b8432f';
    c.fillRect(0, 0, 2048, 42);
    c.fillStyle = '#6b4a2c';
    c.fillRect(0, 476, 2048, 36);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (const [i, [over, name, under, back, ink]] of POSTERS.entries()) {
      c.save();
      c.translate(205 + i * 410, 258);
      c.rotate((random() - 0.5) * 0.07);
      c.fillStyle = 'rgba(30, 18, 8, 0.35)';
      c.fillRect(-138, -178, 288, 372);
      c.fillStyle = back;
      c.fillRect(-144, -186, 288, 372);
      c.strokeStyle = c.fillStyle = ink;
      c.lineWidth = 6;
      c.strokeRect(-130, -172, 260, 344);
      for (const [text, y, size] of [
        [over, -118, 46],
        [name, -8, 84],
        [under, 112, 46],
      ] as const) {
        c.font = `900 ${size}px "Arial Narrow", Arial, sans-serif`;
        c.fillText(text, 0, y, 238);
      }
      c.restore();
    }
  });

function grass() {
  return painted(WIDE, TALL, (c) => {
    const [x, y] = [WIDE / (PITCH.half * 2), TALL / LONG];
    /** From the goal's own metres. */
    const at = (across: number, out: number) => [(across + PITCH.half) * x, TALL - (PITCH.near - out) * y] as const;
    const bands = 16;
    for (let i = 0; i < bands; i++) {
      c.fillStyle = i % 2 ? '#4c7a36' : '#6d9648';
      c.fillRect(0, (i * TALL) / bands, WIDE, TALL / bands + 1);
    }
    const random = seeded(1930);
    for (let i = 0; i < 52000; i++) {
      c.fillStyle = i % 2 ? 'rgba(28, 52, 16, 0.2)' : 'rgba(226, 224, 150, 0.14)';
      c.fillRect(random() * WIDE, random() * TALL, 1.6, 3 + random() * 5);
    }
    c.strokeStyle = '#fbf8ec';
    c.lineWidth = 7;
    const box = (half: number, from: number, to: number) => {
      const [left, top] = at(-half, from);
      const [right, bottom] = at(half, to);
      c.strokeRect(left, top, right - left, bottom - top);
    };
    box(PITCH.half - 1.4, 0, PITCH.near - 1.4);
    box(18.6, 0, 17);
    box(10, 0, 7);
    const ring = (out: number, r: number, from = 0, to = PI * 2) => {
      const [cx, cy] = at(0, out);
      c.beginPath();
      c.ellipse(cx, cy, r * x, r * y, 0, from, to);
      c.stroke();
    };
    ring(17, 7, 0, PI);
    ring(PITCH.spot, 9);
  });
}

/** Rows of lettering, one above the other, each with a colour of its own. */
const lines = (texts: readonly string[], size: number, paint: (i: number) => readonly [back: string, ink: string]) =>
  painted(1024, size * texts.length, (c) => {
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (const [i, text] of texts.entries()) {
      const [back, ink] = paint(i);
      c.fillStyle = back;
      c.fillRect(0, i * size, 1024, size);
      c.fillStyle = ink;
      c.font = `900 ${size * 0.66}px "Arial Narrow", Arial, sans-serif`;
      c.fillText(text, 512, (i + 0.54) * size, 970);
    }
  });

/** The whole World Cup, rolled out from under the owner's feet to the goal. Its seats can be climbed. */
export function buildStadium(quarry: Quarry, audience: (seats: readonly Seated[]) => THREE.Object3D) {
  const group = new THREE.Group();
  const turf = quarry.paint({ baked: false, map: quarry.keepTexture(grass()), roughness: 0.95, envMapIntensity: 0.2 });
  // Flat on the paving, and drawn over it: any higher and feet sink into it, and their shadows are under it.
  turf.polygonOffset = true;
  turf.polygonOffsetFactor = turf.polygonOffsetUnits = -2;
  const pitch = new THREE.Mesh(new THREE.PlaneGeometry(PITCH.half * 2, LONG).rotateX(-PI / 2).translate(0, 0.008, -LONG / 2), turf);
  pitch.position.z = PITCH.near;
  pitch.receiveShadow = true;
  group.add(pitch);

  const painter = quarry.paint({ roughness: 0.6, baked: false });
  painter.vertexColors = true;
  const block = (w: number, h: number, d: number, x: number, y: number, z: number, color: string) => {
    const geometry = new THREE.BoxGeometry(w, h, d).toNonIndexed().translate(x, y, z);
    geometry.deleteAttribute('uv');
    const dye = new THREE.Color(color).toArray();
    return geometry.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: geometry.getAttribute('position').count }, () => dye).flat(), 3));
  };
  const { count, rise, run, from, near, far } = TIERS;
  const middle = (near + far) / 2;
  const papered = quarry.keepTexture(hoarding());
  papered.wrapS = THREE.RepeatWrapping;
  papered.repeat.x = 3;
  const paper = quarry.paint({ baked: false, map: papered, roughness: 0.85, envMapIntensity: 0.3 });
  const random = seeded(1966);
  const coats = [PALETTE.poppy, PALETTE.gold, PALETTE.sky, PALETTE.white, PALETTE.orange, PALETTE.mint].map((c) => new THREE.Color(c).toArray());
  const stands = [-1, 1].map((side) => {
    const parts: THREE.BufferGeometry[] = [];
    const seats: Seated[] = [];
    for (let t = 0; t < count; t++) {
      const [x, top] = [side * (from + (t + 0.5) * run), (t + 1) * rise];
      parts.push(block(run, top, near - far, x, top / 2, middle, t % 2 ? '#e8dcc4' : '#d6c6a8'));
      // A bench of the stand's own colour, with an aisle through it now and then.
      for (let z = far; z < near - 1; z += 11) parts.push(block(0.36, 0.16, 9.6, x + side * run * 0.28, top + 0.08, z + 5.3, side < 0 ? '#d8432f' : '#2f6fc4'));
      if (t < 2) continue;
      for (let z = far + 0.8; z < near - 0.4; z += 1.12) {
        if ((z - far) % 11 < 1.1 || random() < 0.08) continue;
        seats.push({ x: x - side * run * 0.1, y: top, z: z + 0.25 * random(), yaw: (-side * PI) / 2, size: 1.1 + 0.15 * random(), coat: coats[Math.floor(random() * coats.length)], late: random() });
      }
    }
    const high = count * rise;
    const back = side * (from + count * run + 0.1);
    parts.push(block(0.2, high + 1.1, near - far, back, (high + 1.1) / 2, middle, '#2b5b57'));
    for (let z = far; z <= near; z += 6) parts.push(block(0.16, high + 4.4, 0.16, back, (high + 4.4) / 2, z, '#f3e6c8'));
    const stand = new THREE.Group();
    const seating = new THREE.Mesh(mergeGeometries(parts), painter);
    seating.castShadow = seating.receiveShadow = true;
    const behind = new THREE.Mesh(new THREE.PlaneGeometry(near - far, high + 1.1).rotateY((side * PI) / 2).translate(back + side * 0.11, (high + 1.1) / 2, middle), paper);
    behind.receiveShadow = true;
    stand.add(seating, behind, audience(seats));
    group.add(stand);
    return stand;
  });

  const labels = quarry.keepTexture(lines(BOARDS, 160, (i) => [['#14365f', '#c4362a', '#f2c14a', '#1f6d5e'][i % 4], i % 4 === 2 ? '#22160f' : '#fff6e2']));
  const print = quarry.keep(new THREE.MeshStandardMaterial({ map: labels, roughness: 0.5, side: THREE.DoubleSide }));
  print.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>\nvMapUv.y = 1.0 - (float(gl_InstanceID % ${BOARDS.length}) + 1.0 - vMapUv.y) / ${BOARDS.length}.0;`);
  };
  print.customProgramCacheKey = () => 'whitepill-boards';
  const each = 6.2;
  const row = Math.floor((near - far) / each);
  const boards = new THREE.InstancedMesh(new THREE.PlaneGeometry(each - 0.14, 0.96).translate(0, 0.56, 0), print, row * 2);
  const place = new THREE.Matrix4();
  for (let i = 0; i < row * 2; i++) {
    const side = i < row ? -1 : 1;
    boards.setMatrixAt(i, place.makeRotationY((-side * PI) / 2).setPosition(side * (from - 0.3), 0, far + ((i % row) + 0.5) * each));
  }
  boards.frustumCulled = false;
  boards.receiveShadow = true;
  group.add(boards);

  // Floodlights at the corners, and the score above the net.
  const steel: THREE.BufferGeometry[] = [];
  const bulbs: THREE.BufferGeometry[] = [];
  for (const [x, z] of [
    [-1, far - 4],
    [1, far - 4],
    [-1, near + 3],
    [1, near + 3],
  ]) {
    const foot = x * (from + count * run + 2.4);
    steel.push(block(0.5, 17, 0.5, foot, 8.5, z, '#e9e2d0'));
    const aim = new THREE.Matrix4().lookAt(new THREE.Vector3(0, 0, PITCH.spot * 0.6), new THREE.Vector3(foot, 18, z), new THREE.Vector3(0, 1, 0)).setPosition(foot, 18, z);
    steel.push(block(5, 3.5, 0.35, 0, 0, -0.25, '#37504d').applyMatrix4(aim));
    for (let i = 0; i < 12; i++) bulbs.push(new THREE.CircleGeometry(0.44, 18).translate((i % 4) * 1.16 - 1.74, Math.floor(i / 4) * 1.06 - 1.06, 0).applyMatrix4(aim));
  }
  for (const side of [-1, 1]) steel.push(block(0.4, 17, 0.4, side * 6.4, 8.5, -11, '#e9e2d0'));
  steel.push(block(16.6, 4.3, 0.5, 0, 18.6, -11.3, '#22302f'));
  const masts = new THREE.Mesh(mergeGeometries(steel), painter);
  masts.castShadow = true;
  const lamps = new THREE.Mesh(mergeGeometries(bulbs), quarry.keep(new THREE.MeshBasicMaterial({ color: new THREE.Color('#fff4d6').multiplyScalar(2.2) })));
  const score = quarry.keepTexture(lines(SCORES, 256, () => ['#101a18', '#ffc04a']));
  score.repeat.y = 1 / SCORES.length;
  const face = new THREE.Mesh(new THREE.PlaneGeometry(15.8, 3.7).translate(0, 18.6, -11), quarry.keep(new THREE.MeshBasicMaterial({ map: score })));
  const high = new THREE.Group();
  high.add(masts, lamps, face);
  group.add(high);

  return {
    group,
    /** `since` is seconds after the match was called; `scored` whose goal it was, once there is one. */
    show(since: number, scored: 'owner' | 'sister' | null) {
      pitch.scale.z = max(1e-3, ease(since, 0, 0.75));
      for (const [i, stand] of stands.entries()) stand.position.y = -(count * rise + 6) * (1 - pop(ease(since, 0.1 + i * 0.08, 0.6)));
      boards.position.y = -1.4 * (1 - ease(since, 0.45, 0.35));
      high.position.y = -21 * (1 - pop(ease(since, 0.2, 0.65)));
      score.offset.y = 1 - ((scored === 'owner' ? 1 : scored ? 2 : 0) + 1) / SCORES.length;
    },
  };
}
