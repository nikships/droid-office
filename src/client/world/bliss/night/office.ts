import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { laptopShell } from '../../concert/office/screens';
import { roundedBox } from '../../toon';
import { hazed } from '../office/macrohard';
import { CITY, DESK_LAMP } from '../office/nightfloor';
import { DESK } from '../performer';
import { DESKS, OFFICE, PROUD, ROOTS } from './way';

/** The street runs higher than the office, so whoever passes is seen over the desks. */
export const KERB = 0.62;

/** Desks, chairs, laptops and lamps, one of each at every place, with a switch for each lamp. */
export function furniture(envMap: THREE.Texture) {
  const group = new THREE.Group();
  const put = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, turn = 0) => {
    const mesh = new THREE.InstancedMesh(geo, mat, DESKS.length);
    const m = new THREE.Matrix4();
    for (const [i, { at }] of DESKS.entries()) mesh.setMatrixAt(i, m.makeRotationY(turn).setPosition(at.x + x, y, at.z + z));
    mesh.frustumCulled = false;
    group.add(mesh);
    return mesh;
  };
  const over = DESK.keys.z + 0.16;
  const top = new THREE.MeshStandardMaterial({ color: '#8d99b0', roughness: 0.3, envMap, envMapIntensity: 0.4 });
  const steel = new THREE.MeshStandardMaterial({ color: '#6c7890', roughness: 0.35, metalness: 0.8, envMap, envMapIntensity: 0.6 });
  const wool = new THREE.MeshStandardMaterial({ color: '#2f55a8', roughness: 0.85 });
  put(roundedBox(1.5, 0.045, 0.72, 0.02), top, 0, DESK.keys.y - 0.055, over);
  for (const x of [-0.66, 0.66]) {
    put(new THREE.CylinderGeometry(0.022, 0.028, DESK.keys.y - 0.08, 12), steel, x, (DESK.keys.y - 0.08) / 2, over);
    put(roundedBox(0.07, 0.03, 0.62, 0.014), steel, x, 0.016, over);
  }
  put(roundedBox(0.46, 0.07, 0.44, 0.03), wool, 0, DESK.seat - 0.045, 0);
  put(roundedBox(0.42, 0.42, 0.06, 0.03), wool, 0, DESK.seat + 0.32, -0.24);
  put(new THREE.CylinderGeometry(0.025, 0.025, DESK.seat - 0.1, 10), steel, 0, (DESK.seat - 0.1) / 2, 0);
  put(roundedBox(0.44, 0.03, 0.07, 0.014), steel, 0, 0.02, 0);
  put(roundedBox(0.07, 0.03, 0.44, 0.014), steel, 0, 0.02, 0);
  const shell = laptopShell();
  shell.scale(0.62, 0.62, 0.62);
  put(shell, new THREE.MeshStandardMaterial({ vertexColors: true, color: '#aab6cc', roughness: 0.35, envMap, envMapIntensity: 0.5 }), 0, DESK.keys.y - 0.03, DESK.keys.z + 0.06, Math.PI);

  const bell = (points: [number, number][]) => new THREE.LatheGeometry(new THREE.SplineCurve(points.map(([x, y]) => new THREE.Vector2(x, y))).getPoints(14), 28);
  const stem = [
    [0, 0, 0],
    [0.02, 0.2, 0],
    [0, 0.32, 0],
    [0, 0.36, -0.07],
    [0, 0.345, -0.13],
  ].map(([x, y, z]) => new THREE.Vector3(x, y, z));
  const parts = [
    bell([
      [0.001, 0.022],
      [0.06, 0.016],
      [0.07, 0],
    ]),
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(stem), 20, 0.008, 8),
    bell([
      [0.012, 0.045],
      [0.04, 0.035],
      [0.075, -0.03],
    ]).translate(0, 0.32, -0.15),
  ];
  put(mergeGeometries(parts), new THREE.MeshStandardMaterial({ color: '#2f6d58', roughness: 0.3, side: THREE.DoubleSide, envMap, envMapIntensity: 0.5 }), DESK_LAMP.x, DESK_LAMP.y, DESK_LAMP.z, 0.3);
  for (const part of parts) part.dispose();

  // What the screens and the lamps throw back over the desk, and into the haze behind whoever sits there.
  const on = new THREE.InstancedBufferAttribute(new Float32Array(DESKS.length), 1).setUsage(THREE.DynamicDrawUsage);
  const added = (geo: THREE.BufferGeometry, body: string, x: number, y: number, z: number) => {
    geo.setAttribute('on', on);
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: 'attribute float on; varying float vOn; varying vec2 vAt; void main() { vOn = on; vAt = position.xy + vec2(0.0, -position.z); gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }',
      fragmentShader: `varying float vOn; varying vec2 vAt; float soft(vec2 p, float k) { return exp(-dot(p, p) * k); }\nvoid main() { vec3 c = vec3(0.0); ${body} gl_FragColor = vec4(c * vOn, 1.0); }`,
    });
    put(geo, mat, x, y, z).renderOrder = 2;
  };
  added(
    new THREE.PlaneGeometry(1.48, 0.7).rotateX(-Math.PI / 2),
    /* glsl */ `
      vec2 lamp = vAt - vec2(${DESK_LAMP.x.toFixed(3)}, ${(over - DESK_LAMP.z + 0.13).toFixed(3)});
      vec2 rim = smoothstep(vec2(0.74, 0.35), vec2(0.7, 0.31), abs(vAt));
      c = (vec3(0.35, 0.6, 1.0) * 0.55 * soft(vAt - vec2(0.0, 0.08), 7.0) + vec3(1.0, 0.72, 0.4) * 1.1 * soft(lamp, 16.0)) * rim.x * rim.y;`,
    0,
    DESK.keys.y - 0.028,
    over,
  );
  added(
    new THREE.PlaneGeometry(2.6, 1.6),
    /* glsl */ `
      vec2 lid = max(abs(vAt - vec2(0.0, -0.05)) - vec2(0.3, 0.16), 0.0);
      float edge = smoothstep(1.3, 0.7, abs(vAt.x)) * smoothstep(0.8, 0.4, abs(vAt.y));
      c = (vec3(0.13, 0.3, 1.0) * 0.32 * soft(lid, 5.0)) * edge;`,
    0,
    DESK.keys.y + 0.27,
    -0.5,
  );
  added(
    new THREE.PlaneGeometry(1.1, 1.1),
    /* glsl */ `c = vec3(1.0, 0.68, 0.34) * (0.26 * soft(vAt, 14.0) + 1.5 * soft(vAt * vec2(1.0, 1.6), 900.0)) * smoothstep(0.55, 0.35, length(vAt));`,
    DESK_LAMP.x - 0.04,
    DESK_LAMP.y + 0.29,
    DESK_LAMP.z - 0.13,
  );
  return {
    group,
    light(levels: readonly number[]) {
      on.array.set(levels);
      on.needsUpdate = true;
    },
  };
}

/** The long windows, the pavement outside them, and a city all round with somebody still up in it. */
export function outside(envMap: THREE.Texture) {
  const group = new THREE.Group();
  const { glass, far, back } = OFFICE;
  const uniforms = { shown: { value: 1 }, bright: { value: 1 } };
  const city = new THREE.Mesh(
    new THREE.CylinderGeometry(90, 90, 440, 96, 1, true).translate(0, 205, 0),
    new THREE.ShaderMaterial({
      uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: 'varying vec3 vAt; void main() { vAt = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
        varying vec3 vAt;
        uniform float shown, bright;
        ${CITY}
        void main() {
          float a = atan(vAt.z, vAt.x) * 66.0;
          float y = vAt.y * 0.733;
          vec3 c = dusk(y) * shown * bright;
          vec2 s = vec2(a, y) * 0.55;
          float star = h(dot(floor(s), vec2(1.0, 57.0)));
          c += vec3(0.8, 0.9, 1.0) * step(0.965, star) * smoothstep(0.16, 0.0, length(fract(s) - 0.5)) * mix(1.0, smoothstep(18.0, 36.0, y), shown * bright) * mix(1.0, mix(0.3, 0.9, bright), shown);
          for (int k = 0; k < 3; k++) {
            float f = float(k), wide = 9.0 - f * 1.8, column = a / wide + f * 7.3, id = floor(column);
            float top = (6.0 + h(id + f * 31.0) * (12.0 - f * 3.4) - f) * shown;
            vec2 cell = vec2(fract(column) * 7.0, y * 0.95);
            vec2 q = abs(fract(cell) - 0.5);
            float lit = step(0.72, h(dot(floor(cell), vec2(1.0, 17.0)) + id * 3.0)) * step(q.x, 0.24) * step(q.y, 0.3);
            vec3 house = mix(vec3(0.12, 0.17, 0.42), vec3(0.03, 0.045, 0.14), f / 2.0) + lit * vec3(1.0, 0.82, 0.5) * (0.35 + 0.18 * f);
            c = mix(c, house * shown * mix(0.085, 1.0, bright), step(y, top));
          }
          gl_FragColor = vec4(c, 1.0);
        }`,
    }),
  );
  city.position.z = -14;
  city.renderOrder = -1;
  const room = new THREE.Group();
  const long = back - far;
  const middle = (back + far) / 2;
  const pavement = new THREE.Mesh(new THREE.PlaneGeometry(6, long).rotateX(-Math.PI / 2).translate(glass + 3.1, KERB, middle), new THREE.MeshStandardMaterial({ color: '#5a6684', roughness: 0.6 }));
  const frame = new THREE.MeshStandardMaterial({ color: '#3b4660', roughness: 0.4, metalness: 0.6, envMap, envMapIntensity: 0.5 });
  const bays = Math.ceil(long / 3.2) + 1;
  const posts = new THREE.InstancedMesh(roundedBox(0.16, 6.4, 0.12, 0.03).translate(0, 3.2, 0), frame, bays * 2);
  for (let i = 0; i < bays * 2; i++) posts.setMatrixAt(i, new THREE.Matrix4().makeTranslation(i % 2 ? glass : -glass, 0, back - (i >> 1) * 3.2));
  const rails = [0.1, 3.4, 6.4].flatMap((y) => [-glass, glass].map((x) => new THREE.Mesh(roundedBox(0.2, 0.14, long, 0.04).translate(x, y, middle), frame)));
  room.add(pavement, posts, ...rails);
  group.add(city, room);
  return { group, room, uniforms };
}

/** The cables the owner climbs over, from the record the ground is made from. */
export function roots(clock: THREE.IUniform<number>) {
  const uniforms = { gain: { value: 1.5 } };
  const jacket = hazed(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42 }), clock, 'roots');
  const colors = ['#30343c', '#4a5564', '#2c56a8', '#3a3f49', '#6d7684'].map((c) => new THREE.Color(c));
  const tubes = ROOTS.map(({ thick, along }, i) => {
    const curve = new THREE.CatmullRomCurve3(
      along.map(([x, z]) => new THREE.Vector3(x, thick * PROUD, z)),
      false,
      'catmullrom',
      0.2,
    );
    const rings = Math.round(curve.getLength() * 14);
    const tube = new THREE.TubeGeometry(curve, rings, thick, 28);
    const paint = new Float32Array(tube.getAttribute('position').count * 3);
    const tint = new THREE.Color();
    for (let v = 0; v < paint.length / 3; v++) {
      const ring = Math.floor(v / 29);
      tint.copy(colors[i]).multiplyScalar(ring % 14 < 1 ? 0.35 : 0.9 + 0.1 * Math.cos((ring / 14) * Math.PI * 2));
      tint.toArray(paint, v * 3);
    }
    tube.setAttribute('color', new THREE.BufferAttribute(paint, 3));
    return tube;
  });
  const mesh = new THREE.Mesh(mergeGeometries(tubes), jacket);
  for (const tube of tubes) tube.dispose();
  mesh.castShadow = mesh.receiveShadow = true;
  const lines = ROOTS.map(({ thick, along }, i) => {
    const curve = new THREE.CatmullRomCurve3(
      along.map(([x, z]) => new THREE.Vector3(x, thick * PROUD, z)),
      false,
      'catmullrom',
      0.2,
    );
    const long = curve.getLength();
    const line = new THREE.TubeGeometry(curve, Math.round(long * 8), thick + 0.006, 40);
    const run = new Float32Array(line.getAttribute('position').count * 2);
    for (let v = 0; v < run.length / 2; v++) run.set([line.getAttribute('uv').getX(v) * long, i], v * 2);
    return line.setAttribute('run', new THREE.BufferAttribute(run, 2));
  });
  const running = new THREE.Mesh(
    mergeGeometries(lines),
    new THREE.ShaderMaterial({
      uniforms: { clock, gain: uniforms.gain },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: 'attribute vec2 run; varying vec2 vRun; varying float vUp; void main() { vRun = run; vUp = normal.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      // Everything the machine is told arrives along these, so the lights lead to it.
      fragmentShader: /* glsl */ `
        uniform float clock, gain;
        varying vec2 vRun;
        varying float vUp;
        void main() {
          float line = exp(-pow((vUp - 0.86) * 34.0, 2.0)) + 0.16 * exp(-pow((vUp - 0.86) * 7.0, 2.0));
          float at = fract((vRun.x + clock * (2.6 + 0.7 * vRun.y)) / 3.1 + vRun.y * 0.37);
          float pulse = 0.05 + smoothstep(0.0, 0.03, at) * exp(-at * 7.0);
          vec3 tint = mix(vec3(0.25, 0.62, 1.0), vec3(0.3, 1.0, 0.75), step(2.5, vRun.y));
          gl_FragColor = vec4(tint * line * pulse * gain, 1.0);
        }`,
    }),
  );
  for (const line of lines) line.dispose();
  const group = new THREE.Group();
  group.add(mesh, running);
  return { group, uniforms };
}
