import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { PALETTE } from '../act';
import type { Assets } from '../monuments/assets';
import { splice } from '../monuments/materials';
import type { Cue } from '../score';
import { painted, pop } from '../stage/kit';
import { lean, stands, TALLIES, TALLY, tips, type Street } from './shape';

const [ACROSS, DOWN] = [10, 9];
/** Width and depth of a domino, against its height. */
export const SLAB = { width: 0.5, depth: 0.14 };

/** One number for every year the conjecture stood, cut and inked. */
function numbers(): THREE.CanvasTexture {
  const [w, h] = [204, 408];
  return painted(ACROSS * w, DOWN * h, (c) => {
    c.fillStyle = '#f4ead2';
    c.fillRect(0, 0, ACROSS * w, DOWN * h);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (let i = 0; i < TALLIES; i++) {
      const [x, y] = [(i % ACROSS) * w, Math.floor(i / ACROSS) * h];
      c.strokeStyle = c.fillStyle = i % 5 === 4 || i === TALLIES - 1 ? PALETTE.red : '#2a1a22';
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

/** "Eighty-seven years, it didn't last": a line of dominoes from knee high to as tall as a house. */
export function buildTallies({ quarry }: Assets) {
  const geometry = new RoundedBoxGeometry(SLAB.width, 1, SLAB.depth, 4, 0.03).translate(0, 0.5, 0);
  const cell = new Float32Array(TALLIES * 2);
  for (let i = 0; i < TALLIES; i++) cell.set([i % ACROSS, DOWN - 1 - Math.floor(i / ACROSS)], i * 2);
  geometry.setAttribute('aCell', new THREE.InstancedBufferAttribute(cell, 2));
  const ink = { value: quarry.keepTexture(numbers()) };
  const ivory = splice(
    quarry.keep(new THREE.MeshPhysicalMaterial({ roughness: 0.34, clearcoat: 0.6, clearcoatRoughness: 0.2, envMap: quarry.sky, envMapIntensity: 0.45 })),
    'tallies',
    { tInk: ink },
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
  const mesh = new THREE.InstancedMesh(geometry, ivory, TALLIES);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  const matrix = new THREE.Matrix4();
  const hinge = new THREE.Matrix4();
  const size = new THREE.Vector3();

  return {
    group: mesh,
    show({ time }: Cue, street: Street) {
      const { topple } = street;
      for (const [i, { x, z, height }] of TALLY.entries()) {
        const up = pop(stands(i, time));
        const way = i < topple.from ? 1 : -1;
        const over = lean(tips(topple, i), time);
        const foot = (way * height * SLAB.depth) / 2;
        // It goes over about the edge it leans on, not about its middle.
        matrix
          .makeTranslation(x, 0, z + foot)
          .multiply(hinge.makeRotationX(way * over))
          .multiply(hinge.makeTranslation(0, 0, -foot))
          .scale(size.setScalar(Math.max(1e-3, height * up)));
        mesh.setMatrixAt(i, matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}
