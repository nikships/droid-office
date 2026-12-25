import * as THREE from 'three';
import { clamp01, patch } from '../../whitepill/stage/kit';
import { Line } from '../../concert/rides';
import { since, type Owner } from '../../concert/owner';
import type { Solid } from '../../concert/venue';
import { breathe, soon } from '../../concert/turns';
import type { Cue } from '../score';
import type { Rise } from './rise';
import { land, on, PERCH, springs } from './way';

const WIDE = 2.1;
const LONG = 2.94;
const THICK = 0.085;
/** From one card up to the next. Legs take 0.3 without a jump. */
const RISER = 0.285;
/** Seconds between two cards being dealt, and that one is in the air. */
const APART = 0.032;
const FLIGHT = 0.7;

const RANKS = ['K', 'Q', 'J', '10', '9', '8', '7', '6', '5', '4', '3', '2', 'A'] as const;
/** Black on red on black, as the game wants it. */
const SUITS = ['♠', '♥', '♣', '♦'] as const;
const CELL = { w: 156, h: 218 } as const;

/** Every face of the pack, a suit at a time, with the corner that shows on a stair the right way up for whoever climbs it. */
function* faces(): Generator<void, THREE.CanvasTexture> {
  const canvas = document.createElement('canvas');
  canvas.width = CELL.w * RANKS.length;
  canvas.height = CELL.h * SUITS.length;
  const c = canvas.getContext('2d')!;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  for (const [row, suit] of SUITS.entries()) {
    for (const [column, rank] of RANKS.entries()) {
      const [x, y] = [column * CELL.w, row * CELL.h];
      const ink = row % 2 ? '#d3142c' : '#10131c';
      c.fillStyle = '#fffefa';
      c.fillRect(x, y, CELL.w, CELL.h);
      c.strokeStyle = '#c9cedb';
      c.lineWidth = 3;
      c.beginPath();
      c.roundRect(x + 5, y + 5, CELL.w - 10, CELL.h - 10, 11);
      c.stroke();
      c.fillStyle = ink;
      for (const side of [x + 24, x + CELL.w - 24]) {
        c.font = '700 34px Tahoma, Verdana, sans-serif';
        c.fillText(rank, side, y + CELL.h - 52);
        c.font = '30px "Apple Symbols", "Segoe UI Symbol", serif';
        c.fillText(suit, side, y + CELL.h - 23);
      }
      c.font = '96px "Apple Symbols", "Segoe UI Symbol", serif';
      c.fillText(suit, x + CELL.w / 2, y + CELL.h * 0.42);
    }
    yield;
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** A card lying on its back with rounded corners. `map` is across and along it, 0 to 1, and its far end is at 1. */
function leaf(): THREE.BufferGeometry {
  const [w, l, r] = [WIDE / 2, LONG / 2, 0.13];
  const outline = new THREE.Shape();
  outline
    .moveTo(-w + r, -l)
    .lineTo(w - r, -l)
    .quadraticCurveTo(w, -l, w, -l + r)
    .lineTo(w, l - r)
    .quadraticCurveTo(w, l, w - r, l)
    .lineTo(-w + r, l)
    .quadraticCurveTo(-w, l, -w, l - r)
    .lineTo(-w, -l + r)
    .quadraticCurveTo(-w, -l, -w + r, -l);
  return new THREE.ExtrudeGeometry(outline, { depth: THICK, bevelEnabled: false, curveSegments: 5 }).rotateX(-Math.PI / 2).translate(0, -THICK, 0);
}

/** A run of cards laid up the west shoulder to the top of the slide, king first, as the game leaves them. */
export async function buildCards(rise: Rise) {
  const line = new Line([on(-27, 37), on(-31, 28, 1.6), new THREE.Vector3(-31, 9.2, 19), new THREE.Vector3(-26.5, 12.4, 10), new THREE.Vector3(PERCH.x - 1.2, PERCH.y, PERCH.z + 0.6)]);
  const [at, way, turn, up] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3(0, 1, 0)];
  line.at(0, at);
  line.way(0, way).setY(0).normalize();
  // The bottom one is a step up from the grass at its near end, which is the lower one.
  const first = land(at.x - (way.x * LONG) / 2, at.z - (way.z * LONG) / 2) - 0.06;
  const last = PERCH.y - 0.12;
  const count = Math.ceil((last - first) / RISER);
  const steps = Array.from({ length: count }, (_, i) => {
    const along = (line.length * (i + 0.5)) / count;
    line.at(along, at);
    line.way(along, way);
    return { at: at.clone().setY(first + ((i + 1) / count) * (last - first)), yaw: Math.atan2(-way.x, -way.z) };
  });
  await breathe();
  const map: { value: THREE.Texture | null } = { value: null };
  const painting = faces();
  const mesh = new THREE.InstancedMesh(
    leaf(),
    patch(
      new THREE.MeshPhysicalMaterial({ roughness: 0.32, clearcoat: 0.7, clearcoatRoughness: 0.16, envMapIntensity: 0.7 }),
      'bliss-card',
      { faces: map },
      {
        head: 'attribute vec2 face;\nvarying vec2 vFace;\nvarying vec3 vCard;',
        vertex: { begin_vertex: `vFace = face; vCard = vec3(position.x / ${WIDE.toFixed(2)} + 0.5, 0.5 - position.z / ${LONG.toFixed(2)}, normal.y);` },
        fragmentHead: 'uniform sampler2D faces;\nvarying vec2 vFace;\nvarying vec3 vCard;',
        fragment: {
          color_fragment: `if (vCard.z > 0.5) diffuseColor.rgb = texture2D(faces, (vFace + clamp(vCard.xy, 0.004, 0.996)) / vec2(${RANKS.length.toFixed(1)}, ${SUITS.length.toFixed(1)})).rgb;
  else if (vCard.z < -0.5) {
    vec2 q = abs(fract(vCard.xy * vec2(9.0, 13.0)) - 0.5);
    diffuseColor.rgb = mix(vec3(0.02, 0.09, 0.62), vec3(0.32, 0.55, 1.0), smoothstep(0.42, 0.5, q.x + q.y));
  }`,
          // From the meadow it is their backs and edges that show, and the grass throws light up at those.
          emissivemap_fragment: 'if (vCard.z < 0.5) totalEmissiveRadiance += diffuseColor.rgb * (vCard.z < -0.5 ? 0.5 : 0.22);',
        },
      },
    ),
    count,
  );
  const face = new Float32Array(count * 2);
  // The bottom row of the picture is the first in a texture.
  for (let i = 0; i < count; i++) face.set([i % RANKS.length, SUITS.length - 1 - (i % SUITS.length)], i * 2);
  mesh.geometry.setAttribute('face', new THREE.InstancedBufferAttribute(face, 2));
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.onBeforeRender = () => {
    map.value ??= soon(painting);
  };

  const lands = (i: number) => springs(PERCH.x, PERCH.z) - 0.35 + i * APART + FLIGHT;
  const solids = steps.map(({ at: { x, y, z }, yaw }): Solid => ({ x, z, top: y, bottom: y - THICK, half: [WIDE / 2, LONG / 2], yaw, footing: 'soft' }));
  const matrix = new THREE.Matrix4();
  const tilt = new THREE.Quaternion();
  const right = new THREE.Vector3(1, 0, 0);
  const size = new THREE.Vector3(1, 1, 1);
  return {
    mesh,
    /** The ones that can be stood on by now, at the height the ground has them. */
    dealt(time: number): Solid[] {
      steps.forEach(({ at: { x, y, z } }, i) => {
        solids[i].top = y + rise.at(x, z);
        solids[i].bottom = solids[i].top - THICK;
      });
      return solids.slice(0, Math.max(0, Math.floor((time - lands(0)) / APART) + 1));
    },
    update(cue: Cue, owner: Owner) {
      const step = owner.deeds.last('step');
      const trodden = owner.deeds.last('land');
      steps.forEach(({ at: to, yaw }, i) => {
        const k = clamp01(1 + (cue.time - lands(i)) / FLIGHT);
        // Off the top of the pile by the slide, over and over, and down on to the one before.
        at.set(PERCH.x, PERCH.y + 3, PERCH.z).lerp(to, k * k * (3 - 2 * k));
        at.y += 16 * k * (1 - k) + 0.5 * Math.abs(Math.sin((cue.time - lands(i)) * 9)) * Math.exp(-5 * Math.max(0, cue.time - lands(i))) * Number(k >= 1);
        // The kick runs up them, and each gives a little under a foot.
        const beat = cue.beat - i * 0.09;
        at.y += Number(cue.driving && k >= 1) * 0.05 * Math.exp(-5 * (beat - Math.floor(beat)));
        for (const foot of [step, trodden]) {
          const age = since(foot, cue);
          if (age < 1.2 && foot) at.y -= 0.09 * Math.exp(-5 * age) * Math.cos(16 * age) * Math.max(0, 1 - Math.hypot(foot.at.x - to.x, foot.at.z - to.z) / 1.6) * Number(Math.abs(foot.at.y - rise.at(to.x, to.z) - to.y) < 1.2);
        }
        turn.setFromAxisAngle(up, yaw).multiply(tilt.setFromAxisAngle(right, (1 - k) * Math.PI * 4 + 0.055));
        mesh.setMatrixAt(i, matrix.compose(at, turn, size.setScalar(k <= 0 ? 0 : 1)));
      });
      mesh.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      map.value?.dispose();
      mesh.dispose();
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    },
  };
}
