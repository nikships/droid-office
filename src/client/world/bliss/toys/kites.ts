import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clamp01, mix, patch, pop, seeded } from '../../whitepill/stage/kit';
import { PALETTE } from '../act';
import type { Cue } from '../score';

const WIDE = 1.6;
const HIGH = 1.2;
const BOWS = 9;
const LINKS = 26;

function tinted(geometry: THREE.BufferGeometry, color: string | null, glow = 0) {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  const n = flat.getAttribute('position').count;
  const c = new THREE.Color(color ?? '#ffffff');
  flat.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: n }, () => [c.r, c.g, c.b]).flat(), 3));
  // 1 takes the kite's own colour, 0 keeps the painted one.
  flat.setAttribute('own', new THREE.Float32BufferAttribute(new Float32Array(n).fill(color ? 0 : 1), 1));
  flat.setAttribute('glow', new THREE.Float32BufferAttribute(new Float32Array(n).fill(glow), 1));
  flat.deleteAttribute('uv');
  return flat;
}
const box = (w: number, h: number, d: number, x: number, y: number, z = 0, r = 0.02) => new RoundedBoxGeometry(w, h, d, 1, r).translate(x, y, z);

/** A window with nothing in it but sky: a glossy title bar, three candy buttons, a silver frame and a spar behind. */
function frameGeometry(): THREE.BufferGeometry {
  const bar = 0.2;
  return mergeGeometries([
    tinted(box(WIDE, bar, 0.09, 0, HIGH / 2 - bar / 2, 0, 0.04), null),
    tinted(box(0.06, HIGH - bar, 0.06, -WIDE / 2 + 0.03, -bar / 2), PALETTE.silver),
    tinted(box(0.06, HIGH - bar, 0.06, WIDE / 2 - 0.03, -bar / 2), PALETTE.silver),
    tinted(box(WIDE, 0.06, 0.06, 0, -HIGH / 2 + 0.03), PALETTE.silver),
    tinted(box(0.12, 0.12, 0.05, WIDE / 2 - 0.13, HIGH / 2 - bar / 2, 0.04), '#e64f9c'),
    tinted(box(0.12, 0.12, 0.05, WIDE / 2 - 0.29, HIGH / 2 - bar / 2, 0.04), PALETTE.cloud),
    tinted(box(0.12, 0.12, 0.05, WIDE / 2 - 0.45, HIGH / 2 - bar / 2, 0.04), PALETTE.cloud),
    tinted(new THREE.CylinderGeometry(0.012, 0.012, Math.hypot(WIDE, HIGH) * 0.94, 6).rotateZ(Math.atan2(WIDE, HIGH)).translate(0, 0, -0.05), '#f2e6c8'),
    tinted(new THREE.CylinderGeometry(0.012, 0.012, Math.hypot(WIDE, HIGH) * 0.94, 6).rotateZ(-Math.atan2(WIDE, HIGH)).translate(0, 0, -0.05), '#f2e6c8'),
  ])!;
}
/** Two cloth triangles knotted in the middle. */
function bowGeometry(): THREE.BufferGeometry {
  const made = new THREE.BufferGeometry();
  const w = 0.17;
  const h = 0.085;
  made.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, w, h, 0.02, w, -h, -0.02, 0, 0, 0, -w, -h, 0.02, -w, h, -0.02], 3));
  made.computeVertexNormals();
  return made;
}

function threadMaterial() {
  const material = new THREE.LineBasicMaterial({ color: '#f4f7fb', transparent: true, depthWrite: false });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = `attribute float along;\nvarying float vThread;\n${shader.vertexShader}`.replace(
      '#include <project_vertex>',
      '#include <project_vertex>\n  vThread = (0.42 * exp(-along * 5.0) + 0.1 * smoothstep(0.8, 1.0, along)) * (1.0 - smoothstep(10.0, 38.0, -mvPosition.z));',
    );
    shader.fragmentShader = `varying float vThread;\n${shader.fragmentShader}`.replace('#include <color_fragment>', 'diffuseColor.a *= vThread;');
  };
  material.customProgramCacheKey = () => 'bliss-thread';
  return material;
}

export type Kite = {
  /** Where the string is held. */
  hand: THREE.Vector3;
  /** Metres of string let out. */
  line: number;
  /** Radians the string leans off level, and its compass bearing about y. */
  lift: number;
  bearing: number;
  scale: number;
  color: string;
};
export type Kites = {
  group: THREE.Group;
  /** World position of kite `i` after `update`, to aim a camera or a gaze at. */
  at(i: number): THREE.Vector3;
  /** `out` runs 0 to 1 for each kite: shut and in the hand, then thrown open and at the end of its string. */
  update(cue: Cue, flight: { wind: number; shadows?: boolean; out(i: number): number }): void;
  dispose(): void;
};

const COLORS = [PALETTE.luna, PALETTE.start, PALETTE.lemon, PALETTE.aqua, '#d8456b', '#7b5bd6', PALETTE.luna, PALETTE.lime];
/** Hands scattered over a disc of ground, all downwind of whoever is watching. */
export function flyers(count: number, center: THREE.Vector3, spread: number, heightAt: (x: number, z: number) => number, seed = 5): Kite[] {
  const random = seeded(seed);
  return Array.from({ length: count }, (_, i) => {
    const a = i * 2.39996;
    const r = spread * Math.sqrt((i + 0.6) / count);
    const [x, z] = [center.x + Math.cos(a) * r, center.z + Math.sin(a) * r];
    return { hand: new THREE.Vector3(x, heightAt(x, z) + 1.5, z), line: 12 + random() * 26, lift: 0.62 + random() * 0.42, bearing: (random() - 0.5) * 0.9, scale: 1.1 + random() * 1.5, color: COLORS[i % COLORS.length] };
  });
}

/** From the hand to the kite. Each climbs on its own gusts and leans the way it is sliding. */
export function flown(kite: Kite, i: number, time: number, lively: number, out: number, to: THREE.Vector3): THREE.Vector3 {
  const sway = Math.sin(time * 0.9 + i * 1.7) * 0.6 + Math.sin(time * 2.1 + i * 4.1) * 0.25;
  const bearing = kite.bearing + 0.16 * sway * lively;
  const lift = kite.lift + 0.09 * Math.sin(time * 1.3 + i * 2.3) * lively;
  const reach = kite.line * (1 - (1 - out) ** 3);
  return to.set(Math.cos(lift) * Math.cos(bearing) * reach, Math.sin(lift) * reach, Math.cos(lift) * Math.sin(bearing) * reach);
}

export function buildKites(kites: readonly Kite[], soft: boolean): Kites {
  const group = new THREE.Group();
  const clock = { value: 0 };
  const count = kites.length;
  const flutter = /* glsl */ `
  #ifdef USE_INSTANCING
    float phase = instanceMatrix[3].x * 0.7 + instanceMatrix[3].z;
    transformed.z += 0.05 * sin(clock * 7.0 + position.x * 3.4 + phase) * (0.4 + abs(position.x)) - 0.10 * position.x * position.x;
  #endif`;
  const frames = new THREE.InstancedMesh(
    frameGeometry(),
    patch(
      new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.24, clearcoat: 1, clearcoatRoughness: 0.08 }),
      'bliss-kite',
      { clock },
      {
        head: 'uniform float clock; attribute float own; attribute float glow;',
        vertex: { begin_vertex: flutter, color_vertex: '#ifdef USE_INSTANCING_COLOR\n  vColor.rgb = mix(color, instanceColor, own);\n#endif' },
      },
    ),
    count,
  );
  const panes = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(WIDE - 0.1, HIGH - 0.24, 8, 4).translate(0, -0.09, 0),
    patch(
      new THREE.MeshPhysicalMaterial({ color: '#d9f1ff', roughness: 0.04, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false }),
      'bliss-kite-pane',
      { clock },
      { head: 'uniform float clock;', vertex: { begin_vertex: flutter } },
    ),
    count,
  );
  const bows = new THREE.InstancedMesh(bowGeometry(), new THREE.MeshStandardMaterial({ roughness: 0.7, side: THREE.DoubleSide }), count * BOWS);
  const strings = new THREE.LineSegments(new THREE.BufferGeometry(), threadMaterial());
  const thread = new THREE.BufferAttribute(new Float32Array(count * LINKS * 2 * 3), 3).setUsage(THREE.DynamicDrawUsage);
  strings.geometry.setAttribute('position', thread);
  // Plain near the hand, then lost against the sky.
  const along = Array.from({ length: count * LINKS * 2 }, (_, n) => (Math.floor((n % (LINKS * 2)) / 2) + (n % 2)) / LINKS);
  strings.geometry.setAttribute('along', new THREE.Float32BufferAttribute(along, 1));
  const color = new THREE.Color();
  kites.forEach((kite, i) => {
    frames.setColorAt(i, color.set(kite.color));
    for (let b = 0; b < BOWS; b++) bows.setColorAt(i * BOWS + b, color.set(b % 2 ? PALETTE.cloud : kite.color));
  });
  for (const mesh of [frames, panes, bows, strings]) {
    mesh.frustumCulled = false;
    group.add(mesh);
  }

  const places = kites.map(() => new THREE.Vector3());
  const matrix = new THREE.Matrix4();
  const turn = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const size = new THREE.Vector3();
  const spot = new THREE.Vector3();
  const gone = new THREE.Matrix4().makeScale(0, 0, 0);
  return {
    group,
    at: (i) => places[i],
    update(cue, { wind, shadows = true, out }) {
      frames.castShadow = shadows;
      const t = cue.time;
      clock.value = t * (soft ? 0.35 : 1);
      const lively = (soft ? 0.3 : 1) * wind;
      kites.forEach((kite, i) => {
        const k = clamp01(out(i));
        const at = places[i];
        const reach = flown(kite, i, t, lively, k, at).length();
        const bearing = Math.atan2(at.z, at.x);
        at.add(kite.hand);
        const open = kite.scale * pop(clamp01(k * 3));
        for (let l = 0; l < LINKS; l++)
          for (const end of [0, 1]) {
            const s = (l + end) / LINKS;
            spot.lerpVectors(kite.hand, at, s);
            thread.setXYZ((i * LINKS + l) * 2 + end, spot.x, spot.y - Math.sin(s * Math.PI) * reach * 0.07, spot.z);
          }
        if (open < 0.001) {
          frames.setMatrixAt(i, gone);
          panes.setMatrixAt(i, gone);
          for (let b = 0; b < BOWS; b++) bows.setMatrixAt(i * BOWS + b, gone);
          return;
        }
        euler.set(-0.42 + 0.12 * Math.sin(t * 2.4 + i) * lively, -bearing - Math.PI / 2 + Math.PI, (0.32 * Math.cos(t * 0.9 + i * 1.7) + 0.05 * cue.kick) * lively, 'YXZ');
        turn.setFromEuler(euler);
        matrix.compose(at, turn, size.set(open, open * mix(0.12, 1, pop(clamp01(k * 3 - 0.4))), open));
        frames.setMatrixAt(i, matrix);
        panes.setMatrixAt(i, matrix);
        for (let b = 0; b < BOWS; b++) {
          const s = (b + 1) / BOWS;
          const wave = Math.sin(t * 4.2 - s * 5.5 + i * 2) * s;
          spot.set(Math.cos(bearing) * s * 1.5 - Math.sin(bearing) * wave * 0.55, -HIGH / 2 - s * 2.5, Math.sin(bearing) * s * 1.5 + Math.cos(bearing) * wave * 0.55);
          spot.multiplyScalar(open).add(at);
          euler.set(0.3 * wave, t * 1.4 + b, 0.7 * wave);
          matrix.compose(spot, turn.setFromEuler(euler), size.setScalar(open));
          bows.setMatrixAt(i * BOWS + b, matrix);
        }
      });
      for (const mesh of [frames, panes, bows]) mesh.instanceMatrix.needsUpdate = true;
      thread.needsUpdate = true;
    },
    dispose() {
      for (const mesh of [frames, panes, bows]) mesh.dispose();
      for (const mesh of [frames, panes, bows, strings]) {
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
      }
    },
  };
}
