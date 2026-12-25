import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Line } from '../../concert/rides';
import { patch } from '../../whitepill/stage/kit';
import { PALETTE } from '../act';

/** The screen saver's pipes, sawn open along the top: half pipes of clear candy with collars at every bend, on legs, running down a hill. */
export type Slide = {
  group: THREE.Group;
  /** 0 is candy, 1 is glass so clear that only its lips and collars are left, for when there is something behind it to see. */
  clear(amount: number): void;
  dispose(): void;
};
const WALL = 0.05;
/** A different candy between every two collars. */
const CANDY = [PALETTE.lemon, PALETTE.aqua, '#ff9ecb', PALETTE.lime, PALETTE.cloud, '#b79cff'];
const UP = new THREE.Vector3(0, 1, 0);

function trough(line: Line, radius: number, along: number, joints: number): THREE.BufferGeometry {
  // Once round the wall: down the outside from one lip, back up the inside, with rolled lips.
  const around: { x: number; y: number; nx: number; ny: number }[] = [];
  const half = Math.PI * 0.62;
  const arc = (r: number, from: number, to: number, side: number, n: number) => {
    for (let i = 0; i <= n; i++) {
      const a = from + ((to - from) * i) / n;
      around.push({ x: Math.sin(a) * r, y: -Math.cos(a) * r, nx: Math.sin(a) * side, ny: -Math.cos(a) * side });
    }
  };
  const lip = (a: number, from: number) => {
    const c = { x: Math.sin(a) * (radius + WALL / 2), y: -Math.cos(a) * (radius + WALL / 2) };
    for (let i = 0; i <= 8; i++) {
      const b = from + (i / 8) * Math.PI * 1.5;
      around.push({ x: c.x + Math.cos(b) * WALL * 0.9, y: c.y + Math.sin(b) * WALL * 0.9, nx: Math.cos(b), ny: Math.sin(b) });
    }
  };
  arc(radius + WALL, -half, half, 1, 22);
  lip(half, half - Math.PI);
  arc(radius, half, -half, -1, 22);
  lip(-half, -half);
  const position: number[] = [];
  const normal: number[] = [];
  const index: number[] = [];
  const color: number[] = [];
  const candy = CANDY.map((c) => new THREE.Color(c));
  const [at, ahead, side, up] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let j = 0; j <= along; j++) {
    line.at((line.length * j) / along, at);
    line.way((line.length * j) / along, ahead);
    side.crossVectors(ahead, UP).normalize();
    up.crossVectors(side, ahead);
    const c = candy[Math.min(joints - 1, Math.floor((j / along) * joints)) % candy.length];
    for (const p of around) {
      color.push(c.r, c.g, c.b);
      position.push(at.x + side.x * p.x + up.x * p.y, at.y + side.y * p.x + up.y * p.y, at.z + side.z * p.x + up.z * p.y);
      normal.push(side.x * p.nx + up.x * p.ny, side.y * p.nx + up.y * p.ny, side.z * p.nx + up.z * p.ny);
    }
  }
  const n = around.length;
  for (let j = 0; j < along; j++)
    for (let i = 0; i < n; i++) {
      const a = j * n + i;
      const b = j * n + ((i + 1) % n);
      index.push(a, b, a + n, b, b + n, a + n);
    }
  const made = new THREE.BufferGeometry();
  made.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  made.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  made.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  made.setIndex(index);
  return made;
}

/** `line` is the middle of the pipe, and `radius` its own in metres. */
export function buildSlide(line: Line, heightAt: (x: number, z: number) => number, radius: number): Slide {
  const group = new THREE.Group();
  const { length } = line;
  const joints = Math.max(2, Math.round(length / 7));
  const cleared = { value: 0 };
  const shell = new THREE.Mesh(
    trough(line, radius, Math.ceil(length * 3), joints),
    // Clear candy: it crosses the way up the hill, and whoever stops in front of it has to see the show through it. So does whoever rides in it.
    patch(
      new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.28, clearcoat: 0.5, clearcoatRoughness: 0.08, envMapIntensity: 0.45, side: THREE.DoubleSide, transparent: true, depthWrite: false, forceSinglePass: true }),
      'bliss-slide',
      { cleared },
      {
        fragmentHead: 'uniform float cleared;',
        fragment: {
          emissivemap_fragment: `totalEmissiveRadiance += diffuseColor.rgb * 0.34 * (1.0 - 0.7 * cleared);
  {
    float far = length(vViewPosition);
    float edge = 1.0 - abs(dot(normal, vViewPosition / far));
    diffuseColor.a = mix(0.2, 0.95, pow(edge, 2.2)) * mix(0.55, 1.0, smoothstep(2.0, 14.0, far)) * mix(1.0, 0.14 + 0.45 * pow(edge, 4.0), cleared);
  }`,
        },
      },
    ),
  );
  const parts: THREE.BufferGeometry[] = [];
  const [at, ahead] = [new THREE.Vector3(), new THREE.Vector3()];
  const turn = new THREE.Quaternion();
  for (let i = 0; i <= joints; i++) {
    const s = (length * i) / joints;
    line.at(s, at);
    line.way(s, ahead);
    const collar = new THREE.TorusGeometry(radius + WALL, 0.07, 10, 32, Math.PI * 1.24).rotateZ(-Math.PI * 1.12);
    collar.applyQuaternion(turn.setFromRotationMatrix(new THREE.Matrix4().lookAt(ahead, new THREE.Vector3(), UP))).translate(at.x, at.y, at.z);
    parts.push(collar.toNonIndexed());
    const ground = heightAt(at.x, at.z);
    const tall = at.y - radius - ground;
    if (tall > 0.3) parts.push(new THREE.CylinderGeometry(0.06, 0.08, tall + 0.4, 14).translate(at.x, ground + tall / 2 - 0.1, at.z).toNonIndexed());
  }
  const metal = new THREE.Mesh(mergeGeometries(parts)!, new THREE.MeshStandardMaterial({ color: PALETTE.cloud, roughness: 0.3, metalness: 0.1 }));
  metal.castShadow = metal.receiveShadow = true;
  group.add(shell, metal);
  return {
    group,
    clear(amount) {
      cleared.value = amount;
    },
    dispose() {
      for (const mesh of [shell, metal]) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
    },
  };
}
