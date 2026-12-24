import * as THREE from 'three';
import { PALETTE } from '../act';
import type { Cue } from '../score';
import { mix, patch } from './kit';

/** A flattened knitted tube: hangs from y = 0 down to about -1.6, toe towards +x. */
export function sock() {
  const spine = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, -0.45, 0),
    new THREE.Vector3(0, -0.9, 0),
    new THREE.Vector3(0.03, -1.18, 0),
    new THREE.Vector3(0.24, -1.36, 0),
    new THREE.Vector3(0.52, -1.37, 0),
    new THREE.Vector3(0.84, -1.37, 0),
  ]);
  const rows = 40;
  const around = 20;
  const positions: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= rows; i++) {
    const t = i / rows;
    const at = spine.getPoint(t);
    const along = spine.getTangent(t);
    const cuff = t < 0.09 ? 1.12 : 1;
    const heel = 1 + 0.32 * Math.exp(-(((t - 0.62) / 0.1) ** 2));
    const close = Math.sqrt(Math.max(0, 1 - Math.max(0, (t - 0.82) / 0.18) ** 2.4));
    const wide = 0.27 * cuff * heel * close;
    const thin = 0.085 * cuff * close;
    for (let j = 0; j < around; j++) {
      const a = (j / around) * Math.PI * 2;
      positions.push(at.x - along.y * Math.cos(a) * wide, at.y + along.x * Math.cos(a) * wide, Math.sin(a) * thin);
      if (i === rows) continue;
      const k = i * around + j;
      const n = i * around + ((j + 1) % around);
      index.push(k, n, k + around, n, n + around, k + around);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

export function wool() {
  const uniforms = { uFold: { value: 0 } };
  const cloth = patch(new THREE.MeshStandardMaterial({ roughness: 0.92, side: THREE.DoubleSide }), 'sock', uniforms, {
    head: 'uniform float uFold; attribute float aOrder; varying vec3 vSock; varying float vPair;',
    fragmentHead: 'varying vec3 vSock; varying float vPair;',
    vertex: {
      begin_vertex: /* glsl */ `
        vSock = position; vPair = aOrder;
        float f = smoothstep(0.0, 1.0, clamp(uFold * 1.8 - fract(aOrder * 0.5) * 0.2 - aOrder * 0.03, 0.0, 1.0)) * 3.0;
        float hinge = -0.72;
        if (transformed.y < hinge) {
          vec2 q = vec2(transformed.y - hinge, transformed.z);
          float a = min(f, 3.0);
          transformed.y = hinge + q.x * cos(a) - q.y * sin(a);
          transformed.z = q.x * -sin(a) + q.y * cos(a) + 0.14 * sin(a * 0.5);
        }`,
    },
    fragment: {
      color_fragment: /* glsl */ `
        vec3 wool = vec3(0.94, 0.88, 0.76);
        float cuff = step(-0.16, vSock.y);
        float band = step(0.5, fract(vSock.y * 5.5 + 0.1)) * step(vSock.y, -0.2) * step(-0.74, vSock.y);
        float toe = step(0.66, vSock.x);
        float heel = step(length(vSock.xy - vec2(-0.26, -1.42)), 0.36);
        float dye = max(max(cuff, band), max(toe, heel));
        float knit = 0.93 + 0.07 * sin(vSock.x * 150.0 + sin(vSock.y * 150.0) * 1.1);
        diffuseColor.rgb = mix(diffuseColor.rgb, wool, dye) * knit;`,
    },
  });
  return { cloth, uniforms };
}

export type Laundry = {
  group: THREE.Group;
  /** `fold` 0 hanging, 1 folded in half with its twin. `present` drops the line in from above. */
  update(cue: Cue, fold: number, present: number): void;
};

/** A washing line of paired socks in the workers' colours, `width` metres across, socks `size` metres long. */
export function laundry(colors: readonly string[], width: number, size: number, sag: number, pairs = 9): Laundry {
  const count = pairs * 2;
  const { cloth, uniforms } = wool();
  const socks = new THREE.InstancedMesh(sock(), cloth, count);
  socks.frustumCulled = false;
  const order = new Float32Array(count);
  const c = new THREE.Color();
  for (let i = 0; i < count; i++) {
    order[i] = i;
    socks.setColorAt(i, c.set(colors[Math.floor(i / 2) % colors.length]));
  }
  socks.geometry.setAttribute('aOrder', new THREE.InstancedBufferAttribute(order, 1));
  const pegs = new THREE.InstancedMesh(new THREE.BoxGeometry(0.08, 0.34, 0.24), new THREE.MeshStandardMaterial({ color: PALETTE.straw, roughness: 0.8 }), count);
  pegs.frustumCulled = false;
  const height = (x: number) => -sag * (1 - (x / (width / 2)) ** 2);
  const curve = new THREE.CatmullRomCurve3(Array.from({ length: 25 }, (_, i) => new THREE.Vector3((i / 24 - 0.5) * width, height((i / 24 - 0.5) * width), 0)));
  const rope = new THREE.Mesh(new THREE.TubeGeometry(curve, 80, size * 0.02, 6), new THREE.MeshStandardMaterial({ color: PALETTE.cream, roughness: 0.9 }));
  const group = new THREE.Group();
  group.add(rope, socks, pegs);
  const m = new THREE.Object3D();
  return {
    group,
    update(cue, fold, present) {
      uniforms.uFold.value = fold;
      group.visible = present > 0.001;
      for (let i = 0; i < count; i++) {
        const pair = Math.floor(i / 2);
        const twin = i % 2;
        const x = ((pair + 0.5) / pairs - 0.5) * width * 0.9 + (twin - 0.5) * size * mix(0.62, 0.1, fold);
        // Swing on the beat, neighbours in opposition, dying away as each pair folds.
        const swing = Math.sin(cue.beat * Math.PI + pair * 0.9) * mix(0.17, 0.03, fold) * (cue.soft ? 0.3 : 1);
        m.position.set(x, height(x) + (1 - present) * size * 7 * (1 + 0.2 * Math.sin(pair * 2.4)), twin * 0.14 * size * fold);
        m.rotation.set(0.1 * Math.sin(cue.beat * Math.PI * 0.5 + i), mix((twin - 0.5) * 0.25, 0, fold), swing);
        m.scale.setScalar(size / 1.6);
        m.updateMatrix();
        socks.setMatrixAt(i, m.matrix);
        pegs.setMatrixAt(i, m.matrix);
      }
      rope.position.y = (1 - present) * size * 7;
      socks.instanceMatrix.needsUpdate = true;
      pegs.instanceMatrix.needsUpdate = true;
    },
  };
}
