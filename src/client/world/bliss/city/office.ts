import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { seeded } from '../../concert/crowd/seating';
import { ramp } from '../score';
import { buildDroid, lighting } from './droid';
import { FIRST_OUT } from './plan';

export type Office = {
  group: THREE.Group;
  /** `beat` counts from the start of the act; the lamp goes out on `FIRST_OUT`. */
  update(beat: number, sky: { air: THREE.Color; high: THREE.Color }, soft: boolean): void;
};

/** How much bigger than life the droid is, to suit the storey. */
const SIZE = 1.36;
const DESK = { y: 0.98, z: -1.15 };
const STAND = new THREE.Vector3(-0.1, 0.06, -1.9);

/** The first room to go dark. The middle of the glass is at x 0, z 0; the floor is at y 0 and the room runs back along -z. */
export function buildOffice(droid: THREE.BufferGeometry, color: THREE.ColorRepresentation): Office {
  const random = seeded(404);
  const parts: THREE.BufferGeometry[] = [];
  const add = (geometry: THREE.BufferGeometry, paint: THREE.ColorRepresentation, glow = 0) => {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    const c = new THREE.Color(paint);
    const n = g.attributes.position.count;
    g.deleteAttribute('uv');
    g.setAttribute('aColor', new THREE.Float32BufferAttribute(Array.from({ length: n }, () => [c.r, c.g, c.b, glow]).flat(), 4));
    parts.push(g);
  };
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, paint: THREE.ColorRepresentation, turn = 0) => add(new THREE.BoxGeometry(w, h, d).rotateY(turn).translate(x, y, z), paint);
  const turned = (profile: readonly (readonly [number, number])[], x: number, y: number, z: number, paint: THREE.ColorRepresentation, glow = 0) =>
    add(
      new THREE.LatheGeometry(
        profile.map(([r, h]) => new THREE.Vector2(r, h)),
        28,
      ).translate(x, y, z),
      paint,
      glow,
    );

  const [L, R, TOP, BACK] = [-2.3, 2.3, 3.35, -4.4];
  // Walls, with the floor in boards and a rail round the room.
  for (let x = L; x < R - 0.01; x += 0.23) box(0.222, 0.05, -BACK, x + 0.115, -0.025, BACK / 2, new THREE.Color('#9a6236').multiplyScalar(0.75 + 0.4 * random()));
  box(R - L, TOP, 0.06, 0, TOP / 2, BACK, '#e9c98f');
  box(0.06, TOP, -BACK, L, TOP / 2, BACK / 2, '#dcb981');
  box(0.06, TOP, -BACK, R, TOP / 2, BACK / 2, '#dcb981');
  box(R - L, 0.06, -BACK, 0, TOP, BACK / 2, '#f2ead8');
  box(R - L, 0.92, 0.05, 0, 0.46, BACK + 0.05, '#7fa7a0');
  box(R - L, 0.06, 0.09, 0, 0.95, BACK + 0.06, '#f3ead6');
  box(R - L, 0.12, 0.08, 0, 0.06, BACK + 0.09, '#f3ead6');
  for (const x of [L + 0.05, R - 0.05]) box(0.05, 0.92, -BACK, x, 0.46, BACK / 2, '#78a099');
  // Reveal and sill of the window itself.
  for (const side of [-1, 1]) box(0.09, 2.5, 0.34, side * 1.15, 1.92, -0.13, '#cfd6e2');
  box(2.4, 0.09, 0.34, 0, 3.12, -0.13, '#cfd6e2');
  box(2.4, 0.07, 0.46, 0, 0.7, -0.17, '#e4e9f1');
  // A blind, run up nearly to the top.
  for (let i = 0; i < 6; i++) add(new THREE.BoxGeometry(2.16, 0.012, 0.07).rotateX(0.5).translate(0, 3.05 - i * 0.05, -0.2), '#eef1f6');

  // Shelves of box files.
  const SHELF = { x: 1.35, w: 1.5, z: BACK + 0.24 };
  for (let s = 0; s < 4; s++) {
    const y = 1.12 + s * 0.52;
    box(SHELF.w, 0.045, 0.36, SHELF.x, y, SHELF.z, '#80512b');
    if (s === 3) continue;
    let x = SHELF.x - SHELF.w / 2 + 0.08;
    while (x < SHELF.x + SHELF.w / 2 - 0.12) {
      const w = 0.05 + 0.06 * random();
      const h = 0.27 + 0.15 * random();
      if (random() > 0.14) {
        const paint = ['#3f8fe8', '#8fbf2f', '#d8456b', '#7b5bd6', '#f1ede2', '#35a8a0', '#e9c93c'][Math.floor(random() * 7)];
        add(new THREE.BoxGeometry(w * 0.92, h, 0.26).rotateZ(random() > 0.85 ? 0.14 : 0).translate(x + w / 2, y + 0.022 + h / 2, SHELF.z), paint);
        box(w * 0.55, 0.06, 0.004, x + w / 2, y + 0.12 + h * 0.4, SHELF.z + 0.133, '#f7f4ec');
      }
      x += w;
    }
  }
  for (const side of [-1, 1]) box(0.05, 1.7, 0.36, SHELF.x + (side * SHELF.w) / 2, 1.9, SHELF.z, '#744826');
  // A picture of somewhere with grass.
  box(1.15, 0.84, 0.05, -1.05, 1.95, BACK + 0.06, '#f6f2e8');
  box(1.0, 0.69, 0.02, -1.05, 1.95, BACK + 0.09, '#59aef0');
  const hill = new THREE.Shape();
  hill.moveTo(-0.5, -0.345);
  for (let i = 0; i <= 20; i++) hill.lineTo(-0.5 + i * 0.05, -0.12 + 0.13 * Math.sin(i * 0.17 + 0.2));
  hill.lineTo(0.5, -0.345);
  add(new THREE.ShapeGeometry(hill).translate(-1.05, 1.95, BACK + 0.104), '#54b32f');
  // Clock.
  add(new THREE.CylinderGeometry(0.2, 0.2, 0.05, 32).rotateX(Math.PI / 2).translate(0.2, 2.62, BACK + 0.07), '#4d5a70');
  add(new THREE.CylinderGeometry(0.17, 0.17, 0.02, 32).rotateX(Math.PI / 2).translate(0.2, 2.62, BACK + 0.095), '#fbfaf4');
  box(0.014, 0.13, 0.006, 0.2, 2.68, BACK + 0.11, '#1c2432');
  add(
    new THREE.BoxGeometry(0.02, 0.09, 0.006)
      .translate(0, 0.045, 0)
      .rotateZ(-2.2)
      .translate(0.2, 2.62, BACK + 0.112),
    '#1c2432',
  );
  // The desk and what is on it.
  box(2.3, 0.06, 0.82, 0, DESK.y, DESK.z, '#b9783f');
  box(2.24, 0.62, 0.035, 0, DESK.y - 0.34, DESK.z + 0.3, '#99602f');
  for (const side of [-1, 1]) box(0.07, DESK.y, 0.7, side * 1.08, DESK.y / 2, DESK.z, '#8a552a');
  add(
    new THREE.BoxGeometry(0.56, 0.31, 0.022)
      .translate(0, 0.155, 0)
      .rotateX(0.32)
      .translate(-0.4, DESK.y + 0.045, DESK.z + 0.16),
    '#c9d2df',
  );
  add(new THREE.CylinderGeometry(0.04, 0.04, 0.008, 20).rotateX(Math.PI / 2 + 0.32).translate(-0.4, DESK.y + 0.19, DESK.z + 0.222), '#8e9bb0');
  box(0.56, 0.022, 0.38, -0.4, DESK.y + 0.042, DESK.z - 0.05, '#aab5c5');
  turned(
    [
      [0, 0],
      [0.055, 0],
      [0.062, 0.02],
      [0.062, 0.13],
      [0.054, 0.13],
      [0.05, 0.03],
      [0, 0.03],
    ],
    0.52,
    DESK.y + 0.03,
    DESK.z + 0.12,
    '#3f8fe8',
  );
  add(new THREE.TorusGeometry(0.036, 0.01, 8, 18).translate(0.595, DESK.y + 0.1, DESK.z + 0.12), '#3f8fe8');
  for (let i = 0; i < 5; i++) box(0.32, 0.012, 0.23, -0.92 + 0.012 * random(), DESK.y + 0.037 + i * 0.013, DESK.z + 0.08, i % 2 ? '#f4f1e8' : '#e2e7ee', (random() - 0.5) * 0.24);
  // A plant that has seen better light.
  const plant = (x: number, y: number, z: number, size: number, leaves: number, pot: string) => {
    turned(
      [
        [0, 0],
        [0.13 * size, 0],
        [0.17 * size, 0.24 * size],
        [0.19 * size, 0.25 * size],
        [0.19 * size, 0.29 * size],
        [0.15 * size, 0.29 * size],
        [0.14 * size, 0.25 * size],
        [0, 0.25 * size],
      ],
      x,
      y,
      z,
      pot,
    );
    for (let i = 0; i < leaves; i++) {
      const long = size * (0.55 + 0.4 * random());
      const leaf = new THREE.PlaneGeometry(0.15 * size, long, 4, 9).translate(0, long / 2, 0);
      const p = leaf.attributes.position;
      const droop = 0.7 + 0.7 * random();
      for (let v = 0; v < p.count; v++) {
        const t = p.getY(v) / long;
        const wide = Math.sin(Math.PI * Math.min(1, t * 0.92 + 0.08) ** 0.75);
        const bend = droop * t;
        p.setXYZ(v, p.getX(v) * wide, (Math.sin(bend) / droop) * long, ((1 - Math.cos(bend)) / droop) * long + Math.abs(p.getX(v)) * wide * 0.45);
      }
      leaf.rotateX(0.18 + 0.3 * random()).rotateY(i * 2.4);
      leaf.computeVertexNormals();
      add(leaf.translate(x, y + 0.25 * size, z), new THREE.Color('#3d9a34').multiplyScalar(0.7 + 0.6 * random()));
    }
  };
  plant(-1.75, 0, -3.35, 1.65, 16, '#e8edf4');
  plant(0.86, DESK.y + 0.03, DESK.z - 0.02, 0.5, 11, '#d8456b');

  // The lamp, and the cord that hangs from it.
  const lampAt = new THREE.Vector3(0.28, 2.38, -1.75);
  const shade = [
    [0.05, 0.3],
    [0.09, 0.28],
    [0.13, 0.2],
    [0.36, 0.02],
    [0.375, 0],
    [0.35, 0.0],
    [0.12, 0.17],
    [0.04, 0.26],
  ] as const;
  turned(shade, lampAt.x, lampAt.y, lampAt.z, '#2f8a78');
  box(0.018, TOP - lampAt.y - 0.28, 0.018, lampAt.x, (TOP + lampAt.y + 0.28) / 2, lampAt.z, '#2a3040');
  add(new THREE.SphereGeometry(0.085, 20, 14).translate(lampAt.x, lampAt.y + 0.05, lampAt.z), '#ffffff', 1);

  const furniture = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  const light = lighting();
  const on = { value: 1 };
  const heads = { value: [new THREE.Vector4(), new THREE.Vector4()] };
  const room = new THREE.Mesh(
    furniture,
    new THREE.ShaderMaterial({
      uniforms: { ...light, uOn: on, uHeads: heads, uFrom: { value: lampAt } },
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
attribute vec4 aColor; varying vec4 vC; varying vec3 vN, vP, vEye;
void main() { vC = aColor; vN = normal; vP = position; vEye = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
varying vec4 vC; varying vec3 vN, vP, vEye;
uniform vec3 uFrom, uLow, uHighlight, uLampColor;
uniform float uOn;
uniform vec4 uHeads[2];
void main() {
  vec3 eye = normalize(vEye - vP);
  vec3 n = normalize(vN);
  if (dot(n, eye) < 0.0) n = -n;
  vec3 to = uFrom - vP;
  float far = length(to);
  to /= far;
  // The shade keeps the lamp's light off the ceiling, and whoever stands under it casts a soft shadow.
  float open1 = mix(0.13, 1.0, smoothstep(-0.12, 0.32, to.y));
  for (int i = 0; i < 2; i++) {
    float t = dot(uHeads[i].xyz - vP, to);
    float d = length(vP + to * t - uHeads[i].xyz);
    float blur = 0.03 + 0.16 * max(t, 0.0);
    open1 *= mix(1.0, smoothstep(uHeads[i].w - blur, uHeads[i].w + blur, d), 0.8 * step(0.05, t) * step(t, far));
  }
  if (vP.y < ${(DESK.y - 0.04).toFixed(2)}) {
    vec2 q = vP.xz + to.xz * ((${DESK.y.toFixed(2)} - vP.y) / max(to.y, 0.05));
    vec2 in1 = vec2(1.15, 0.41) - abs(q - vec2(0.0, ${DESK.z.toFixed(2)}));
    open1 *= 1.0 - 0.85 * smoothstep(-0.08, 0.14, min(in1.x, in1.y));
  }
  // Corners gather a little dark.
  vec3 wall = min(vec3(vP.x + 2.3, vP.y, -vP.z), vec3(2.3 - vP.x, 3.35 - vP.y, vP.z + 4.4));
  float tuck = 1.0;
  for (int i = 0; i < 3; i++) tuck *= mix(1.0, 0.62 + 0.38 * smoothstep(0.0, 0.7, wall[i]), 1.0 - abs(n[i]));
  vec3 lamp = uLampColor / (0.7 + far * far);
  vec3 bounce = uLampColor * vec3(1.0, 0.86, 0.66) * 0.075 * (0.7 + 0.3 * n.y);
  vec3 c = vC.rgb * (mix(uLow, uHighlight, 0.5 + 0.5 * n.z) * exp(vP.z * 0.35) + bounce * tuck + lamp * open1 * max(0.0, dot(n, to)) * mix(tuck, 1.0, 0.5));
  c += lamp * open1 * 0.12 * pow(max(0.0, dot(n, normalize(to + eye))), 32.0);
  gl_FragColor = vec4(mix(c, vec3(1.0, 0.8, 0.5) * (0.05 + 5.0 * uOn), vC.a), 1.0);
}`,
    }),
  );
  const cord = new THREE.Mesh(
    mergeGeometries([new THREE.CylinderGeometry(0.006, 0.006, 1, 6).translate(0, 0.5, 0), new THREE.SphereGeometry(0.035, 14, 10).scale(1, 1, 1)]),
    new THREE.ShaderMaterial({
      uniforms: { uOn: on },
      vertexShader: /* glsl */ `uniform float uOn; varying vec3 vN; void main() { vN = normal; float long1 = length(modelMatrix[1].xyz); vec3 p = position; if (p.y < 0.2) p.y /= long1; gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }`,
      fragmentShader: /* glsl */ `uniform float uOn; varying vec3 vN; void main() { gl_FragColor = vec4(vec3(0.95, 0.9, 0.8) * (0.03 + uOn * (0.4 + 0.5 * max(0.0, vN.y))), 1.0); }`,
    }),
  );
  const worker = buildDroid(droid, color, light);
  worker.mesh.scale.setScalar(SIZE);
  worker.mesh.position.copy(STAND);
  worker.mesh.rotation.y = 0.08;
  const group = new THREE.Group();
  group.add(room, worker.mesh, cord);

  const mix = (a: number, b: number, k: number) => a + (b - a) * k;
  const at = new THREE.Vector3();
  const stance = (reach: number, tug: number, beat: number, nod: number) => {
    worker.pose(
      {
        body: [mix(0.06, -0.05, reach), mix(0, -0.12, reach), mix(0, 0.05, reach)],
        head: [mix(0.2 + nod, -0.3, reach), mix(0, 0.22, reach), mix(0, -0.1, reach)],
        armR: [mix(-0.5, -2.72 + 0.16 * tug, reach), 0, mix(0.1, 0.18, reach)],
        foreR: [mix(-1.15, -0.32 - 0.3 * tug, reach), 0, 0],
        armL: [-0.5, 0, -0.1],
        foreL: [-1.15 + 0.08 * Math.max(0, Math.sin(beat * Math.PI * 4)) * (1 - reach), 0, 0],
        lids: Math.abs(beat - 0.42) < 0.07 ? 0.1 : 1,
        glance: [mix(0, 0.012, reach), mix(-0.012, 0.022, reach)],
      },
      beat,
    );
    return worker.hand('R', at).applyMatrix4(worker.mesh.matrix);
  };
  worker.mesh.updateMatrix();
  const knob = stance(1, 0, 0, 0).clone();
  // Hung from the rim of the shade, to end where the hand will be.
  const hook = new THREE.Vector3(lampAt.x + 0.02, lampAt.y + 0.05, lampAt.z + 0.05);
  const up = new THREE.Vector3(0, 1, 0);
  const line = new THREE.Vector3();
  return {
    group,
    update(beat, { air, high }, soft) {
      const reach = ramp(beat, 0.7, 2.35);
      const tug = ramp(beat, FIRST_OUT - 0.22, FIRST_OUT) * (1 - ramp(beat, FIRST_OUT + 0.15, FIRST_OUT + 0.7));
      const hand = stance(reach, tug, beat, soft ? 0 : 0.03 * Math.exp(-(beat % 1) * 4));
      cord.position.copy(knob);
      if (reach > 0.98) cord.position.copy(hand);
      line.subVectors(hook, cord.position);
      cord.scale.set(1, line.length(), 1);
      cord.quaternion.setFromUnitVectors(up, line.normalize());
      const since = beat - FIRST_OUT;
      on.value = since < 0 ? 1 : 0.1 * Math.exp(-since * 3) + 0.9 * Math.exp(-since * 30);
      group.updateWorldMatrix(true, false);
      light.uLampAt.value.copy(lampAt).applyMatrix4(group.matrixWorld);
      light.uLampColor.value.setRGB(1, 0.74, 0.42).multiplyScalar(5.6 * on.value);
      light.uLow.value.copy(air).multiplyScalar(0.18);
      light.uHighlight.value.copy(air).multiplyScalar(0.42).add(high);
      light.uEdge.value.copy(air).multiplyScalar(0.8);
      light.uEyes.value = 1.5;
      heads.value[0].set(STAND.x, 1.13 * SIZE, STAND.z, 0.26 * SIZE);
      heads.value[1].set(STAND.x, 0.8 * SIZE, STAND.z, 0.2 * SIZE);
    },
  };
}
