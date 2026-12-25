import * as THREE from 'three';
import { type Page, pageChunk } from './page';
import type { Stroke } from './sketch';

const SIDES = 14;
export const PLUCKS = 5;

/** Evenly spaced points along a path, with the way it goes at each and a direction across it that never twists. */
function walk(path: readonly THREE.Vector3[], step: number) {
  const run = [0];
  for (let i = 1; i < path.length; i++) run.push(run[i - 1] + path[i].distanceTo(path[i - 1]));
  const long = run[run.length - 1];
  const count = Math.max(4, Math.ceil(long / step));
  const at: THREE.Vector3[] = [];
  for (let i = 0, j = 1; i <= count; i++) {
    const want = (i / count) * long;
    while (j < path.length - 1 && run[j] < want) j++;
    at.push(new THREE.Vector3().lerpVectors(path[j - 1], path[j], run[j] > run[j - 1] ? (want - run[j - 1]) / (run[j] - run[j - 1]) : 0));
  }
  const way = at.map((_, i) =>
    at[Math.min(count, i + 1)]
      .clone()
      .sub(at[Math.max(0, i - 1)])
      .normalize(),
  );
  const across: THREE.Vector3[] = [];
  let last = Math.abs(way[0].y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  for (const along of way) {
    last = last.clone().addScaledVector(along, -last.dot(along)).normalize();
    across.push(last);
  }
  return { at, way, across, long, step: long / count };
}

/** Where a point of the line is right now: `run` is how far along its stroke, the stroke, and half its thickness. */
const bentChunk = (count: number, words: number) => /* glsl */ `
attribute vec3 run;
// How far the end has got, how far the start has been taken up again, and for writing how high the thing it is on has come.
uniform vec3 uTips[${count}];
// Over the last few metres before its end, the line they ride leans this far out of its way.
uniform vec3 uCurious;
// Whoever stands on it bends it this far out of its way, and how far along they are.
uniform vec4 uRider;
// The page has gone from under it, from a point outwards (x, z), so many seconds ago.
uniform vec3 uGone;
// Where it was struck, and how long ago. How hard.
uniform vec4 uPlucks[${PLUCKS}];
uniform float uForce[${PLUCKS}];
vec3 bent(vec3 p) {
  int i = int(run.y + 0.5);
  if (i == 0) {
    float near = 1.0 - clamp((uTips[0].x - run.x) / 7.0, 0.0, 1.0);
    float under = (run.x - uRider.w) / 4.5;
    p += uCurious * near * near + uRider.xyz * exp(-under * under);
  }
  // Writing stays with what it is written on.
  if (i >= ${words}) return p + vec3(0.0, uTips[i].z, 0.0);
  for (int k = 0; k < ${PLUCKS}; k++) {
    if (uForce[k] <= 0.0) continue;
    float front = distance(p, uPlucks[k].xyz) - uPlucks[k].w * 46.0;
    p.y += uForce[k] * 0.5 * exp(-uPlucks[k].w * 2.6) * exp(-front * front * 0.05) * sin(front * 1.5) * step(run.z, 0.5);
  }
  float falls = max(0.0, uGone.z - distance(p.xz, uGone.xy) / 38.0);
  p.y -= 9.0 * falls * falls;
  return p;
}
// The way it goes there once it is bent, for the one they ride. The others only shake.
vec3 heading(vec3 along) {
  if (run.y > 0.5) return along;
  float near = 1.0 - clamp((uTips[0].x - run.x) / 7.0, 0.0, 1.0);
  float under = (run.x - uRider.w) / 4.5;
  return normalize(along + uCurious * near * step(near, 0.999) * 2.0 / 7.0 - uRider.xyz * exp(-under * under) * under * 2.0 / 4.5);
}
// Half a ball at either end.
vec2 ends() {
  int i = int(run.y + 0.5);
  vec2 k = vec2(1.0) - clamp(vec2(uTips[i].x - run.x, run.x - uTips[i].y) / run.z, 0.0, 1.0);
  return k;
}`;

/** All of the strokes in one piece, polished or painted, each drawing itself. `tips` is for `update` to fill: end, start and height of every stroke. */
export function buildInk(page: Page, strokes: readonly Stroke[]) {
  const position: number[] = [];
  const away: number[] = [];
  const way: number[] = [];
  const run: number[] = [];
  const paint: number[] = [];
  const index: number[] = [];
  const flat = { position: [] as number[], way: [] as number[], run: [] as number[], side: [] as number[], index: [] as number[] };
  const color = new THREE.Color();
  const longs = strokes.map(({ path, thick, paint: painted }, n) => {
    const line = walk(path, Math.min(0.5, thick * 0.32));
    const first = position.length / 3;
    color.set(painted?.color ?? '#ffffff');
    line.at.forEach((at, i) => {
      const [along, across] = [line.way[i], line.across[i]];
      const up = along.clone().cross(across);
      for (let s = 0; s < SIDES; s++) {
        const a = (s / SIDES) * Math.PI * 2;
        position.push(...at.toArray());
        away.push(...across.clone().multiplyScalar(Math.cos(a)).addScaledVector(up, Math.sin(a)).toArray());
        way.push(...along.toArray());
        run.push(i * line.step, n, thick);
        paint.push(color.r, color.g, color.b, painted?.kind ?? 0);
        if (i === line.at.length - 1) continue;
        const [p, q] = [first + i * SIDES + s, first + i * SIDES + ((s + 1) % SIDES)];
        index.push(p, q, p + SIDES, q, q + SIDES, p + SIDES);
      }
    });
    // Light throws no shadow, and what is far off has none that anybody sees.
    if (painted?.kind !== 2) {
      const from = flat.position.length / 3;
      const every = 3;
      const spots = line.at.filter((_, i) => i % every === 0 || i === line.at.length - 1);
      spots.forEach((at, j) => {
        const i = Math.min(line.at.length - 1, j * every);
        for (const side of [-1, 1]) {
          flat.position.push(...at.toArray());
          flat.way.push(...line.way[i].toArray());
          flat.run.push(i * line.step, n, thick);
          flat.side.push(side);
        }
        if (j) flat.index.push(from + j * 2 - 2, from + j * 2 - 1, from + j * 2, from + j * 2 - 1, from + j * 2 + 1, from + j * 2);
      });
    }
    return line.long;
  });
  const solid = new THREE.BufferGeometry();
  for (const [name, list, size] of [
    ['position', position, 3],
    ['away', away, 3],
    ['way', way, 3],
    ['run', run, 3],
    ['paint', paint, 4],
  ] as const)
    solid.setAttribute(name, new THREE.Float32BufferAttribute(list, size));
  solid.setIndex(index);
  const shade = new THREE.InstancedBufferGeometry();
  for (const [name, list, size] of [
    ['position', flat.position, 3],
    ['way', flat.way, 3],
    ['run', flat.run, 3],
    ['side', flat.side, 1],
  ] as const)
    shade.setAttribute(name, new THREE.Float32BufferAttribute(list, size));
  shade.setIndex(flat.index);
  shade.instanceCount = page.casting.copies;

  const uniforms = {
    ...page.uniforms,
    uTips: { value: strokes.map(() => new THREE.Vector3()) },
    uCurious: { value: new THREE.Vector3() },
    uRider: { value: new THREE.Vector4() },
    uGone: { value: new THREE.Vector3(0, 0, -1) },
    uPlucks: { value: Array.from({ length: PLUCKS }, () => new THREE.Vector4()) },
    uForce: { value: new Array<number>(PLUCKS).fill(0) },
  };
  const chunk = bentChunk(
    strokes.length,
    strokes.findIndex(({ on }) => on !== undefined),
  );
  const cast = (mirror: 1 | -1) =>
    new THREE.Mesh(
      solid,
      new THREE.ShaderMaterial({
        uniforms: { ...uniforms, uMirror: { value: mirror } },
        side: mirror < 0 ? THREE.BackSide : THREE.FrontSide,
        vertexShader: /* glsl */ `
attribute vec3 away, way;
attribute vec4 paint;
uniform float uMirror;
varying vec3 vPlace, vNormal;
varying vec4 vPaint;
varying float vEnd;
${chunk}
void main() {
  vec2 k = ends();
  float wide = sqrt(max(0.0, 1.0 - k.x * k.x)) * sqrt(max(0.0, 1.0 - k.y * k.y));
  // Its roundness turns with it, or a sharp bend would squash it flat.
  vec3 to = heading(way), axle = cross(way, to);
  vec3 round_ = away * dot(way, to) + cross(axle, away) + axle * dot(axle, away) / max(0.1, 1.0 + dot(way, to));
  vNormal = normalize(round_ * max(wide, 0.02) + to * (k.x - k.y));
  // Whatever is past the end is folded up into it.
  float past = max(0.0, run.x - uTips[int(run.y + 0.5)].x) + min(0.0, run.x - uTips[int(run.y + 0.5)].y);
  vec3 place = bent(position) - to * clamp(past, -run.z, run.z) + round_ * wide * run.z;
  place.y *= uMirror;
  vNormal.y *= uMirror;
  vPlace = place;
  vPaint = paint;
  vEnd = run.y < 0.5 ? smoothstep(1.6, 0.0, uTips[0].x - run.x) : 0.0;
  gl_Position = projectionMatrix * viewMatrix * vec4(place, 1.0);
}`,
        fragmentShader: /* glsl */ `
varying vec3 vPlace, vNormal;
varying vec4 vPaint;
varying float vEnd;
uniform float uMirror;
${pageChunk}
void main() {
  vec3 place = vec3(vPlace.x, vPlace.y * uMirror, vPlace.z);
  vec3 eye = normalize(vPlace - cameraPosition);
  vec3 n = normalize(vNormal);
  eye.y *= uMirror;
  n.y *= uMirror;
  float facing = max(-dot(eye, n), 0.0);
  vec3 c = around(place, reflect(eye, n)) * vec3(0.92, 0.95, 1.0);
  // A black card either side of the lens, as a photographer of silver on white would hang.
  c *= mix(0.03, 1.0, smoothstep(0.12, 0.74, facing));
  c += vec3(0.5, 0.75, 1.0) * vEnd * 0.5 * facing;
  if (vPaint.a > 1.5) c = vPaint.rgb * (1.15 + 0.5 * facing);
  else if (vPaint.a > 0.5) c = mix(vPaint.rgb * (0.42 + 0.5 * smoothstep(-0.6, 0.9, n.y) + 0.25 * facing), c, 0.1 + 0.4 * pow(1.0 - facing, 3.0) * step(0.2, facing));
  if (uMirror < 0.0) c = mix(c, uPaper, smoothstep(0.0, 9.0, place.y) * 0.7);
  gl_FragColor = vec4(c, 1.0);
}`,
      }),
    );
  const line = cast(1);
  const mirrored = cast(-1);
  mirrored.renderOrder = -2;
  const shadow = new THREE.Mesh(
    shade,
    new THREE.ShaderMaterial({
      ...page.casting.state,
      uniforms,
      vertexShader: /* glsl */ `
attribute vec3 way;
attribute float side;
${page.casting.chunk}
${chunk}
void main() {
  vec3 p = bent(position);
  vec2 at = fallen(p);
  vec2 d = fallen(p + way * 0.2) - at;
  float reach = length(d);
  d = reach > 1e-4 ? d / reach : vec2(1.0, 0.0);
  vec2 k = ends();
  gl_Position = onFloor(at + vec2(-d.y, d.x) * side * run.z * step(max(k.x, k.y), 0.999));
}`,
      fragmentShader: page.casting.fragmentShader,
    }),
  );
  page.casters.add(shadow);
  for (const mesh of [line, mirrored, shadow]) mesh.frustumCulled = false;
  return {
    line,
    mirrored,
    /** How long each stroke is, in metres. */
    longs,
    uniforms,
    dispose() {
      solid.dispose();
      shade.dispose();
      for (const { material } of [line, mirrored, shadow]) material.dispose();
    },
  };
}
