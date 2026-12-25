import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { patch } from '../../whitepill/stage/kit';
import { PALETTE } from '../act';

const W = 5.2;
const D = 3.8;
const H = 2.7;
/** The doorway: across the front, and how wide and high it is. */
export const DOOR = { x: 1.15, z: D / 2, wide: 1.05, high: 2.15 } as const;
/** The walls either side of the doorway, the others, and the floor, as boxes to walk against: middle and half size. */
export const WALLS = [
  { x: (DOOR.x - DOOR.wide / 2 - W / 2) / 2, z: D / 2, half: [(DOOR.x - DOOR.wide / 2 + W / 2) / 2, 0.09] },
  { x: (DOOR.x + DOOR.wide / 2 + W / 2) / 2, z: D / 2, half: [(W / 2 - DOOR.x - DOOR.wide / 2) / 2, 0.09] },
  { x: -W / 2, z: 0, half: [0.09, D / 2] },
  { x: W / 2, z: 0, half: [0.09, D / 2] },
  { x: 0, z: -D / 2, half: [W / 2, 0.09] },
] as const;
export const EAVES = H;
/** The front window. */
const pane = { x0: -2.0, x1: -0.15, y0: 0.95, y1: 2.1 };
/** The part of the front that has no way through it but the door: from the window to the corner, and up to the eaves. */
export const BLIND = { x: [pane.x1 + 0.08, W / 2 - 0.05], y: [0.02, H] } as const;
/** Half the floor, across and deep. */
export const FLOOR = [W / 2, D / 2] as const;
const SLOPE = Math.atan2(1.35, D / 2);
const COURSES = 9;
const RUN = (Math.hypot(1.35, D / 2) + 0.42) / COURSES;
/** Its slates, course by course from the ridge and out over the eaves: the middle of each, which way it falls, and half its size from above. */
export const ROOF = [-1, 1].flatMap((side) =>
  Array.from({ length: COURSES }, (_, i) => ({ side, y: H + 1.42 - Math.sin(SLOPE) * (i + 0.5) * RUN, z: side * Math.cos(SLOPE) * (i + 0.5) * RUN, half: [(W + 0.7) / 2, (Math.cos(SLOPE) * RUN) / 2] })),
);
/** Where its lamp hangs. */
const LAMP = new THREE.Vector3(0.1, 2.2, 0.1);
/** The lantern on the boards beside the door. */
const LANTERN = new THREE.Vector3(0.24, 1.9, D / 2 + 0.17);
/** The jukebox stands where the front window shows it to whoever comes up to the door. */
const BOX = { x: -1.2, z: -D / 2 + 0.36, wide: 0.86, high: 1.5, deep: 0.46 } as const;
/** Notes on their way out of the window at any time, and seconds each takes. */
const NOTES = 7;
const DRIFTS = 3.2;

const paint = (geometry: THREE.BufferGeometry, color: string) => {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  const c = new THREE.Color(color);
  flat.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: flat.getAttribute('position').count }, () => [c.r, c.g, c.b]).flat(), 3));
  flat.deleteAttribute('uv');
  return flat;
};
const box = (w: number, h: number, d: number, x: number, y: number, z: number, color: string, r = 0.02) => paint(new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2.1, h / 2.1, d / 2.1)).translate(x, y, z), color);

/** The office at the end of the show: one white boarded room with a slate roof, a desk by one window, a jukebox playing and the door standing open, with the hill in the other window behind it. Faces +z, floor at y = 0. */
export function buildOffice() {
  const group = new THREE.Group();
  const wall = '#f3f0e6';
  const trim = '#ffffff';
  const parts: THREE.BufferGeometry[] = [];
  const front = D / 2;
  const boards = (x0: number, x1: number, y0: number, y1: number, z: number) => {
    const n = Math.max(1, Math.round((y1 - y0) / 0.18));
    for (let i = 0; i < n; i++) parts.push(box(x1 - x0, (y1 - y0) / n - 0.012, 0.08, (x0 + x1) / 2, y0 + ((i + 0.5) * (y1 - y0)) / n, z, i % 2 ? wall : '#efebdf', 0.012));
    // Behind the boards, so the lamp doesn't shine out between them.
    parts.push(box(x1 - x0, y1 - y0, 0.04, (x0 + x1) / 2, (y0 + y1) / 2, z - Math.sign(z) * 0.03, wall));
  };
  const [d0, d1] = [DOOR.x - DOOR.wide / 2, DOOR.x + DOOR.wide / 2];
  boards(-W / 2, pane.x0, 0, H, front);
  boards(pane.x0, pane.x1, 0, pane.y0, front);
  boards(pane.x0, pane.x1, pane.y1, H, front);
  boards(pane.x1, d0, 0, H, front);
  boards(d0, d1, DOOR.high, H, front);
  boards(d1, W / 2, 0, H, front);
  const view = { x0: 0.5, x1: 1.8, y0: 0.9, y1: 2.05 };
  boards(-W / 2, view.x0, 0, H, -front);
  boards(view.x0, view.x1, 0, view.y0, -front);
  boards(view.x0, view.x1, view.y1, H, -front);
  boards(view.x1, W / 2, 0, H, -front);
  for (const x of [view.x0, view.x1]) parts.push(box(0.08, view.y1 - view.y0 + 0.1, 0.16, x, (view.y0 + view.y1) / 2, -front, trim));
  for (const y of [view.y0, view.y1]) parts.push(box(view.x1 - view.x0 + 0.1, 0.08, 0.16, (view.x0 + view.x1) / 2, y, -front, trim));
  parts.push(box(0.045, view.y1 - view.y0, 0.05, (view.x0 + view.x1) / 2, (view.y0 + view.y1) / 2, -front, trim), box(view.x1 - view.x0 + 0.24, 0.05, 0.24, (view.x0 + view.x1) / 2, view.y0 - 0.03, -front + 0.12, trim));
  for (const side of [-1, 1]) {
    for (let i = 0; i < 15; i++) parts.push(box(0.08, H / 15 - 0.012, D, (side * W) / 2, ((i + 0.5) * H) / 15, 0, i % 2 ? wall : '#efebdf', 0.012));
    parts.push(box(0.04, H, D, side * (W / 2 - 0.03), H / 2, 0, wall));
    const gable = new THREE.Shape([new THREE.Vector2(-D / 2 - 0.02, 0), new THREE.Vector2(D / 2 + 0.02, 0), new THREE.Vector2(0, 1.35)]);
    parts.push(paint(new THREE.ExtrudeGeometry(gable, { depth: 0.08, bevelEnabled: false }).rotateY(Math.PI / 2).translate((side * W) / 2 - 0.04, H, 0), wall));
    parts.push(box(0.14, H, 0.14, (side * W) / 2, H / 2, front, trim), box(0.14, H, 0.14, (side * W) / 2, H / 2, -front, trim));
  }
  ROOF.forEach(({ side, y, z, half }, i) => parts.push(paint(new RoundedBoxGeometry(half[0] * 2, 0.07, RUN + 0.05, 2, 0.02).rotateX(side * (SLOPE - 0.05)).translate(0, y, z), (i % COURSES) % 2 ? '#41597c' : '#384e70')));
  parts.push(box(W + 0.76, 0.12, 0.2, 0, H + 1.47, 0, '#30435f'));
  // Window and door trim, the sill, the step.
  for (const x of [pane.x0, (pane.x0 + pane.x1) / 2, pane.x1]) parts.push(box(0.08, pane.y1 - pane.y0 + 0.1, 0.14, x, (pane.y0 + pane.y1) / 2, front, trim));
  for (const y of [pane.y0, (pane.y0 + pane.y1) / 2, pane.y1]) parts.push(box(pane.x1 - pane.x0 + 0.1, 0.07, 0.14, (pane.x0 + pane.x1) / 2, y, front, trim));
  parts.push(box(pane.x1 - pane.x0 + 0.3, 0.07, 0.3, (pane.x0 + pane.x1) / 2, pane.y0 - 0.06, front + 0.08, trim));
  for (const x of [d0 - 0.05, d1 + 0.05]) parts.push(box(0.12, DOOR.high + 0.08, 0.16, x, DOOR.high / 2, front, trim));
  parts.push(
    box(DOOR.wide + 0.22, 0.12, 0.16, DOOR.x, DOOR.high + 0.05, front, trim),
    box(1.6, 0.16, 0.7, DOOR.x, 0.02, front + 0.4, '#c9c4b6', 0.04),
    box(W + 0.1, 0.5, D + 0.1, 0, -0.24, 0, '#a7a294', 0.04),
    box(W - 0.1, 2.9, D - 0.1, 0, -1.75, 0, '#6f6a5e', 0.04),
  );
  // Where the hill falls away behind it, it stands on field stones.
  const stones = ['#a39d8e', '#b4ae9f', '#948e80', '#aaa08c'];
  for (let course = 0; course < 9; course++) {
    const y = -0.63 - course * 0.3;
    for (const [along, out, turn] of [
      [W, D / 2, 0],
      [W, D / 2, 2],
      [D, W / 2, 1],
      [D, W / 2, 3],
    ]) {
      let x = -along / 2 - 0.02;
      for (let i = 0; x < along / 2 - 0.05; i++) {
        const dice = (course * 7 + i * 13 + turn * 5) % 11;
        const wide = Math.min(0.42 + 0.045 * dice + (i ? 0 : 0.16 * (course % 2)), along / 2 + 0.02 - x);
        const stone = new RoundedBoxGeometry(wide - 0.02, 0.28, 0.14 + 0.006 * dice, 1, 0.035);
        parts.push(paint(stone.translate(x + wide / 2, y, out - 0.03).rotateY((turn * Math.PI) / 2), stones[(dice * 3 + course) % 4]));
        x += wide;
      }
    }
  }
  // Inside: a floor, a ceiling, a rug, a desk with a chair pushed back, a computer that is off, and a plant in the window.
  parts.push(box(W - 0.1, 0.04, D - 0.1, 0, 0.03, 0, '#c99a62'), box(W - 0.1, 0.04, D - 0.1, 0, H - 0.03, 0, '#ffdccf'), box(1.5, 0.025, 2.1, 1.1, 0.06, -0.1, '#d9572b'), box(1.2, 0.028, 1.8, 1.1, 0.062, -0.1, '#f0c25a'));
  parts.push(box(1.3, 0.06, 0.75, -1.75, 0.78, front - 0.7, '#b87d45'), paint(new THREE.CylinderGeometry(0.1, 0.075, 0.17, 20).translate(1.55, view.y0 + 0.08, -front + 0.14), '#d9572b'));
  for (let i = 0; i < 9; i++) {
    const leaf = new THREE.SphereGeometry(1, 10, 8).scale(0.028, 0.15, 0.05).translate(0, 0.14, 0);
    parts.push(
      paint(
        leaf
          .rotateZ(0.25 + 0.45 * (i % 3))
          .rotateY(i * 2.4)
          .translate(1.55, view.y0 + 0.15, -front + 0.14),
        i % 2 ? '#4f9a2e' : '#6cb83b',
      ),
    );
  }
  for (const x of [-2.3, -1.2]) for (const z of [front - 1.0, front - 0.4]) parts.push(box(0.06, 0.76, 0.06, x, 0.4, z, '#8d5e33'));
  parts.push(box(0.62, 0.46, 0.4, -1.8, 1.08, front - 0.72, '#e6e1d3', 0.06), box(0.5, 0.05, 0.5, -1.9, 0.5, front - 1.45, '#3a6fd0'), box(0.5, 0.55, 0.05, -1.9, 0.82, front - 1.7, '#3a6fd0'));
  // On the wall by the door: a shelf with the duck on it and three books, the cursor in a frame, and a coat hook with a cap.
  const side = W / 2 - 0.05;
  parts.push(box(0.26, 0.04, 1.3, side - 0.13, 1.22, -0.55, '#b87d45'));
  for (const z of [-1.05, -0.05]) parts.push(box(0.16, 0.14, 0.03, side - 0.08, 1.13, z, '#8d5e33'));
  [PALETTE.luna, PALETTE.lime, '#d9572b'].forEach((color, i) => parts.push(box(0.17, 0.26 - 0.03 * i, 0.05, side - 0.14, 1.37 - 0.015 * i, -1.08 + 0.06 * i, color, 0.008)));
  parts.push(
    paint(new THREE.SphereGeometry(1, 24, 16).scale(0.1, 0.085, 0.14).translate(side - 0.14, 1.32, -0.3), PALETTE.lemon),
    paint(new THREE.SphereGeometry(0.075, 20, 14).translate(side - 0.14, 1.45, -0.22), PALETTE.lemon),
    paint(new THREE.SphereGeometry(1, 14, 10).scale(0.035, 0.016, 0.04).translate(side - 0.14, 1.44, -0.14), '#ee6018'),
    box(0.04, 0.66, 0.54, side - 0.02, 1.86, -0.6, '#30435f', 0.012),
    box(0.045, 0.56, 0.44, side - 0.025, 1.86, -0.6, '#8fc7f2', 0.008),
  );
  const arrow = new THREE.Shape(
    [
      [0, 0.2],
      [0, -0.13],
      [0.075, -0.06],
      [0.125, -0.17],
      [0.175, -0.15],
      [0.125, -0.04],
      [0.225, -0.04],
    ].map(([x, y]) => new THREE.Vector2(x - 0.1, y)),
  );
  parts.push(paint(new THREE.ExtrudeGeometry(arrow, { depth: 0.012, bevelEnabled: false }).rotateY(-Math.PI / 2).translate(side - 0.05, 1.86, -0.6), trim));
  // The bracket of the lantern, and the jukebox: the one from their own office, a size smaller.
  parts.push(box(0.05, 0.05, 0.2, LANTERN.x, LANTERN.y + 0.17, front + 0.1, '#30435f'), box(0.16, 0.03, 0.16, LANTERN.x, LANTERN.y + 0.13, LANTERN.z, '#30435f'), box(0.16, 0.03, 0.16, LANTERN.x, LANTERN.y - 0.13, LANTERN.z, '#30435f'));
  for (const x of [-0.065, 0.065]) for (const z of [-0.065, 0.065]) parts.push(box(0.014, 0.25, 0.014, LANTERN.x + x, LANTERN.y, LANTERN.z + z, '#30435f', 0.004));
  const round = BOX.wide / 2;
  const cabinet = new THREE.Shape()
    .moveTo(-round, 0)
    .lineTo(round, 0)
    .lineTo(round, BOX.high - round)
    .absarc(0, BOX.high - round, round, 0, Math.PI, false)
    .lineTo(-round, 0);
  parts.push(paint(new THREE.ExtrudeGeometry(cabinet, { depth: BOX.deep, bevelEnabled: true, bevelThickness: 0.025, bevelSize: 0.025, bevelSegments: 3, curveSegments: 32 }).translate(BOX.x, 0.05, BOX.z - BOX.deep / 2), '#1c1c1c'));
  const face = BOX.z + BOX.deep / 2 + 0.03;
  for (let i = 0; i < 5; i++) parts.push(box(0.6, 0.03, 0.03, BOX.x, 0.3 + i * 0.085, face, '#3a3a3a'));

  const lit = { value: 0 };
  const thump = { value: 0 };
  const beat = { value: 0 };
  const body = new THREE.Mesh(
    mergeGeometries(parts)!,
    patch(
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72 }),
      'bliss-office',
      { lit, thump },
      {
        head: 'varying vec3 vRoom, vFaces;',
        vertex: { begin_vertex: 'vRoom = position; vFaces = normal;' },
        fragmentHead: 'uniform float lit, thump;\nvarying vec3 vRoom, vFaces;',
        fragment: {
          // One lamp for one room, that costs the rest of the hill nothing.
          emissivemap_fragment: `{
    vec3 to = vec3(${LAMP.toArray()
      .map((v) => v.toFixed(2))
      .join(', ')}) - vRoom;
    float inside = step(abs(vRoom.x), ${(W / 2 - 0.03).toFixed(2)}) * step(abs(vRoom.z), ${(D / 2 - 0.035).toFixed(3)}) * step(0.0, vRoom.y) * step(vRoom.y, ${(H + 1.2).toFixed(2)});
    float falls = max(0.12, dot(normalize(vFaces), normalize(to)));
    vec3 near = vec3(${LANTERN.toArray()
      .map((v) => v.toFixed(2))
      .join(', ')}) + vec3(0.0, 0.0, 0.18) - vRoom;
    float outside = step(${(D / 2 + 0.005).toFixed(3)}, vRoom.z) * max(0.0, dot(normalize(vFaces), normalize(near)));
    totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.6, 0.26) * outside * lit * 0.62 / (0.3 + dot(near, near));
    // What the jukebox throws on the floor and the wall behind it.
    vec3 juke = vec3(${BOX.x.toFixed(2)}, 0.9, ${(BOX.z + 0.5).toFixed(2)}) - vRoom;
    totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.36, 0.1) * inside * thump * max(0.1, dot(normalize(vFaces), normalize(juke))) / (0.35 + 1.4 * dot(juke, juke));
    totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.66, 0.32) * inside * falls * lit / (0.6 + 0.35 * dot(to, to));
  }`,
        },
      },
    ),
  );
  body.castShadow = body.receiveShadow = true;
  const hinge = new THREE.Group();
  // On the side away from the window, so that standing open it hides neither the jukebox nor the notes.
  hinge.position.set(d1, 0, front + 0.02);
  const leaf = new THREE.Mesh(
    mergeGeometries([
      box(DOOR.wide, DOOR.high, 0.06, -DOOR.wide / 2, DOOR.high / 2, 0, PALETTE.luna, 0.02),
      box(DOOR.wide * 0.68, 0.72, 0.08, -DOOR.wide / 2, 0.55, 0, '#1f4fbf', 0.02),
      box(DOOR.wide * 0.68, 0.8, 0.08, -DOOR.wide / 2, 1.5, 0, '#1f4fbf', 0.02),
      paint(new THREE.SphereGeometry(0.045, 16, 12).translate(0.1 - DOOR.wide, 1.02, 0.08), PALETTE.lemon),
    ])!,
    new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.3, clearcoat: 0.8, clearcoatRoughness: 0.15 }),
  );
  leaf.castShadow = true;
  hinge.add(leaf);
  const glass = new THREE.Mesh(
    new THREE.PlaneGeometry(pane.x1 - pane.x0, pane.y1 - pane.y0).translate((pane.x0 + pane.x1) / 2, (pane.y0 + pane.y1) / 2, front),
    new THREE.MeshPhysicalMaterial({ color: '#cfe8ff', roughness: 0.03, transparent: true, opacity: 0.35, depthWrite: false }),
  );
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.13, 20, 14), new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffd9a0').multiplyScalar(2.4) }));
  bulb.position.copy(LAMP);
  const flame = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.1, 6, 16), bulb.material);
  flame.position.copy(LANTERN);
  const tubes = new THREE.Mesh(
    mergeGeometries([
      new THREE.TorusGeometry(round - 0.08, 0.034, 12, 48, Math.PI).translate(BOX.x, BOX.high - round + 0.05, face),
      ...[-1, 1].map((side) => new THREE.CylinderGeometry(0.034, 0.034, BOX.high - round - 0.2, 12).translate(BOX.x + side * (round - 0.08), (BOX.high - round + 0.3) / 2, face)),
    ])!,
    new THREE.MeshBasicMaterial({ color: '#ee6018' }),
  );
  const screen = new THREE.Mesh(
    new THREE.PlaneGeometry(0.58, 0.32).translate(BOX.x, BOX.high - round - 0.02, face + 0.012),
    new THREE.ShaderMaterial({
      uniforms: { beat, thump },
      vertexShader: 'varying vec2 vAt; void main() { vAt = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      // The tune, as bars that jump with it.
      fragmentShader: `uniform float beat, thump; varying vec2 vAt;
void main() {
  float n = floor(vAt.x * 9.0);
  float across = abs(fract(vAt.x * 9.0) - 0.5);
  float high = 0.16 + 0.34 * abs(sin(n * 2.3 + beat * 1.57)) + 0.4 * thump * abs(cos(n * 1.7 + floor(beat)));
  float bar = step(across, 0.34) * step(0.1, vAt.y) * step(vAt.y, 0.1 + high * 0.85);
  gl_FragColor = vec4(mix(vec3(0.012), mix(vec3(1.1, 0.3, 0.05), vec3(1.5, 1.2, 0.8), vAt.y), bar), 1.0);
}`,
    }),
  );
  const head = new THREE.Shape().absellipse(0, 0, 0.09, 0.065, 0, Math.PI * 2, false, 0.35);
  const stem = new THREE.Shape([
    new THREE.Vector2(0.062, 0.02),
    new THREE.Vector2(0.09, 0.02),
    new THREE.Vector2(0.09, 0.27),
    new THREE.Vector2(0.2, 0.17),
    new THREE.Vector2(0.19, 0.24),
    new THREE.Vector2(0.09, 0.38),
    new THREE.Vector2(0.062, 0.38),
  ]);
  const notes = new THREE.InstancedMesh(
    new THREE.ExtrudeGeometry([head, stem], { depth: 0.03, bevelEnabled: false, curveSegments: 16 }),
    new THREE.MeshStandardMaterial({ roughness: 0.4, emissive: '#ffffff', emissiveIntensity: 0.12 }),
    NOTES,
  );
  notes.frustumCulled = false;
  for (let i = 0; i < NOTES; i++) notes.setColorAt(i, new THREE.Color(['#ee6018', '#ffffff', '#f0c25a'][i % 3]));
  const [matrix, turn, at, size, euler] = [new THREE.Matrix4(), new THREE.Quaternion(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Euler()];
  group.add(body, hinge, glass, bulb, flame, tubes, screen, notes);
  return {
    group,
    /** `door` runs 0 shut to 1 open, and `lamp` 0 off to 1 on. `since` is seconds since the jukebox started, in time with `kick`. */
    update({ door, lamp, since, kick, beat: now }: { door: number; lamp: number; since: number; kick: number; beat: number }) {
      beat.value = now;
      thump.value = 0.35 + 1.1 * kick;
      tubes.material.color.set('#ff6a1c').multiplyScalar(0.75 + 1.5 * kick);
      for (let i = 0; i < NOTES; i++) {
        const age = since - (i * DRIFTS) / NOTES;
        const k = age < 0 ? 0 : (age % DRIFTS) / DRIFTS;
        // Out through the open half of the window, then up past the eaves on the wind.
        const out = 1 - (1 - k) ** 2;
        at.set(-0.62 + 0.5 * Math.sin(i * 2.1) * out + 0.12 * Math.sin(since * 2.4 + i), 1.5 + 2.9 * k * k + 0.12 * kick, D / 2 - 0.5 + 1.5 * out);
        size.setScalar(age < 0 ? 0 : 1.15 * Math.min(1, k * 6) * Math.min(1, (1 - k) * 4) * (1 + 0.25 * kick));
        notes.setMatrixAt(i, matrix.compose(at, turn.setFromEuler(euler.set(0, 0.5 * Math.sin(since + i), 0.3 * Math.sin(since * 1.9 + i * 1.3))), size));
      }
      notes.instanceMatrix.needsUpdate = true;
      hinge.rotation.y = door * 1.92;
      lit.value = 1.7 * lamp;
      bulb.visible = lamp > 0;
    },
    dispose() {
      for (const mesh of [body, leaf, glass, bulb, flame, tubes, screen, notes]) {
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
      }
      notes.dispose();
    },
  };
}
