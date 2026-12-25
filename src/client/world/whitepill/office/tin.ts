import * as THREE from 'three';
import { PRINT } from './shell';

const hash = (i: number, k: number) => {
  const v = Math.sin(i * 91.7 + k * 47.3) * 24634.6345;
  return v - Math.floor(v);
};
const ROWS = 8;
/** Furthest somebody's head is from a strip that still gets out of its way, across the floor. */
const REACH = 3.4;

/**
 * What the card tore out of the roof, hanging down round the hole, each strip still joined at the edge: wrapping paper on
 * the side that was outside, tin on the other. `rim` is the edge of the hole, in x and z.
 */
export function buildTin(rim: readonly THREE.Vector2[]) {
  const at = { position: [] as number[], normal: [] as number[], hinge: [] as number[], inward: [] as number[], laid: [] as number[], strip: [] as number[] };
  const index: number[] = [];
  const [along, inward] = [new THREE.Vector2(), new THREE.Vector2()];
  for (const [i, p] of rim.entries()) {
    const q = rim[(i + 1) % rim.length];
    const [mx, mz] = [(p.x + q.x) / 2, (p.y + q.y) / 2];
    along.subVectors(q, p);
    const half = along.length() / 2;
    along.divideScalar(half * 2);
    inward.set(-along.y, along.x);
    if (inward.x * mx + inward.y * mz > 0) inward.negate();
    const long = 0.4 + hash(i, 8) * 0.8;
    // Bent down sharply where it tore, then curling on back under the roof, or a little up again.
    const [bent, curl] = [1.05 + 0.35 * hash(i, 9), (hash(i, 10) - 0.25) * 1.5];
    const twist = (hash(i, 11) - 0.5) * 0.5;
    const tip = (hash(i, 12) - 0.5) * 1.1;
    let [into, down] = [0, 0];
    for (let row = 0; row <= ROWS; row++) {
      const s = row / ROWS;
      const angle = bent * Math.min(1, s * 3.2) + curl * s * s;
      if (row) void ((into += (Math.cos(angle) * long) / ROWS), (down += (Math.sin(angle) * long) / ROWS));
      const wide = half * (1 - s) ** 0.8 * (row && row < ROWS ? 0.86 + 0.28 * hash(i * 17 + row, 13) : 1);
      const middle = tip * half * s * s;
      for (const side of [-1, 0, 1]) {
        const x = middle + side * wide;
        // The middle stands proud, so it catches the light in two halves.
        const proud = side ? 0 : 0.045 * Math.sin(Math.PI * Math.min(1, s * 1.6));
        const turned = twist * s * x;
        at.position.push(mx + along.x * x + inward.x * (into + proud), -down - turned, mz + along.y * x + inward.y * (into + proud));
        const [nx, nn] = [side * 0.34, Math.sin(angle)];
        at.normal.push(inward.x * nn + along.x * nx, Math.cos(angle), inward.y * nn + along.y * nx);
        at.hinge.push(mx, 0, mz);
        at.inward.push(inward.x, inward.y);
        at.laid.push(mx + along.x * x + inward.x * s * long, mz + along.y * x + inward.y * s * long);
        at.strip.push(s, side, wide);
      }
      if (!row) continue;
      const n = at.position.length / 3 - 6;
      for (const k of [n, n + 1]) index.push(k, k + 1, k + 3, k + 1, k + 4, k + 3);
    }
  }
  const torn = new THREE.BufferGeometry();
  for (const [name, values] of Object.entries(at)) torn.setAttribute(name, new THREE.Float32BufferAttribute(values, name === 'inward' || name === 'laid' ? 2 : 3));
  torn.setIndex(index);
  const uniforms = { light: { value: new THREE.Color(1, 1, 1) }, head: { value: new THREE.Vector3(0, -99, 0) } };
  const mesh = new THREE.Mesh(
    torn,
    new THREE.ShaderMaterial({
      uniforms,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        attribute vec3 hinge, strip;
        attribute vec2 inward, laid;
        uniform vec3 head;
        varying vec3 vN, vW, vStrip;
        varying vec2 vLaid;
        void main() {
          vec3 h = (modelMatrix * vec4(hinge, 1.0)).xyz;
          vec3 way = mat3(modelMatrix) * vec3(inward.x, 0.0, inward.y);
          vec3 o = mat3(modelMatrix) * (position - hinge);
          vec3 n = mat3(modelMatrix) * normal;
          // Up and out over the edge, tip first, before anybody has it in their face.
          float near = smoothstep(h.y - 2.3, h.y - 0.9, head.y) * (1.0 - smoothstep(${(REACH - 1.4).toFixed(1)}, ${REACH.toFixed(1)}, distance(h.xz, head.xz)));
          float turn = near * mix(1.5, 2.7, strip.x);
          vec2 cs = vec2(cos(turn), sin(turn));
          float a = dot(o, way), b = dot(n, way);
          o += way * (a * cs.x + o.y * cs.y - a) + vec3(0.0, o.y * cs.x - a * cs.y - o.y, 0.0);
          n += way * (b * cs.x + n.y * cs.y - b) + vec3(0.0, n.y * cs.x - b * cs.y - n.y, 0.0);
          vN = n;
          vW = h + o;
          vStrip = strip;
          vLaid = laid;
          gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 light;
        varying vec3 vN, vW, vStrip;
        varying vec2 vLaid;
        ${PRINT}
        void main() {
          vec3 v = normalize(cameraPosition - vW);
          vec3 n = normalize(vN);
          bool outer = dot(n, v) > 0.0;
          if (!outer) n = -n;
          // The day falls in from above, and what it falls on throws some of it back.
          float sun = max(dot(n, normalize(vec3(-0.55, 0.75, 0.35))), 0.0);
          vec3 day = vec3(0.5, 0.47, 0.5) + vec3(0.95, 0.76, 0.5) * sun;
          vec3 c;
          if (outer) c = paper(vLaid) * day;
          else {
            // Its underside only has what light comes round the edges and up off the card.
            float rib = 0.5 + 0.5 * cos(vLaid.y * 62.0);
            float round = abs(vStrip.y);
            c = vec3(0.2, 0.23, 0.29) * (0.55 + 0.45 * rib) * (0.75 + 0.9 * round * round + 0.6 * vStrip.x) + vec3(0.2, 0.13, 0.05) * max(-n.y, 0.0);
          }
          // Bare metal where it tore.
          float edge = min((1.0 - abs(vStrip.y)) * vStrip.z, (1.0 - vStrip.x) * 0.5);
          c = mix(c, vec3(1.55, 1.35, 1.05), 1.0 - smoothstep(0.006, 0.016, edge));
          gl_FragColor = vec4(c * light, 1.0);
        }`,
    }),
  );
  mesh.frustumCulled = false;
  return { mesh, uniforms };
}
