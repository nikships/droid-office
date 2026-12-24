import * as THREE from 'three';
import type { Night } from './night';
import { block, enamel, lathe, tube, workshop } from './solids';

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
/** The seat's top. */
export const SEAT = 0.36;
export const LAPTOPS = [new THREE.Vector3(-0.5, 0.535, -0.42), new THREE.Vector3(0.52, 0.535, -0.5)] as const;
/** The far edge of the roof, toward the city. */
const EDGE = -3.4;

function furniture() {
  const { add, done } = workshop();
  const [slate, steel, dark, wood] = ['#27386a', '#8c9bbd', '#121a38', '#33406e'];
  // The seat is the lid of an old air unit, dressed with a folded blanket.
  add(block(2.9, 0.28, 0.86, 0.12, 0.16, 0.02, 0.04), '#3a4c80', 0, (p) => 0.55 + p.y);
  add(block(3.04, 0.07, 0.98, 0.12, SEAT - 0.035, 0.02, 0.03), '#5a6da3');
  for (const z of [-0.44, 0.48]) for (let i = 0; i < 7; i++) add(block(2.5, 0.016, 0.03, 0.12, 0.07 + i * 0.032, z, 0.006), '#17214a');
  add(block(0.9, 0.03, 0.78, -0.5, SEAT + 0.002, 0.03, 0.014), '#e9eefc');
  for (let i = 0; i < 4; i++) add(block(0.05, 0.034, 0.785, -0.8 + i * 0.2, SEAT + 0.002, 0.03, 0.012), '#4d7cff');
  // A door laid over two milk crates, for a desk.
  add(block(1.95, 0.05, 0.5, 0.02, 0.51, -0.5, 0.02), '#5a6da3');
  for (const at of [-0.72, 0.76]) {
    for (const y of [0.05, 0.24, 0.43]) add(block(0.34, 0.06, 0.4, at, y, -0.52, 0.02), wood);
    for (const x of [-0.14, 0, 0.14]) for (const z of [-0.17, 0.17]) add(block(0.05, 0.44, 0.05, at + x, 0.24, -0.52 + z, 0.015), wood);
  }
  // Two mugs and the pot.
  const mug = [
    [0, 0],
    [0.036, 0],
    [0.042, 0.01],
    [0.043, 0.09],
    [0.039, 0.092],
    [0.037, 0.02],
    [0, 0.018],
  ] as const;
  for (const [x, z, c] of [
    [-1.2, 0.1, '#7fe3f5'],
    [-1.08, -0.12, '#f4f6fb'],
  ] as const) {
    add(lathe(mug, 24).translate(x, SEAT, z), c);
    add(new THREE.TorusGeometry(0.026, 0.007, 8, 18).translate(x - 0.05, SEAT + 0.046, z), c);
  }
  // Parapet with a coping, a low rail and its posts.
  add(block(40, 0.62, 0.34, 0, 0.31, EDGE, 0.03), slate, 0, (p) => 0.5 + 0.7 * p.y);
  add(block(40, 0.09, 0.5, 0, 0.66, EDGE, 0.03), '#4a5c92');
  for (const x of [-1, 1]) add(block(0.34, 0.62, 30, x * 13, 0.31, 6, 0.03), slate);
  for (let i = -6; i <= 6; i++) add(new THREE.CylinderGeometry(0.018, 0.018, 0.46, 10).translate(i * 2.1, 0.92, EDGE), steel, 1);
  add(new THREE.CylinderGeometry(0.022, 0.022, 27, 10).rotateZ(Math.PI / 2).translate(0, 1.15, EDGE), steel, 1);

  // A water tank on legs, left of the couple.
  const tank = v(-6.2, 0, -1.7);
  const staves = 34;
  for (let i = 0; i < staves; i++) {
    const a = (i / staves) * Math.PI * 2;
    add(
      block(0.265, 2.5, 0.07, 0, 0, 0, 0.02)
        .rotateY(Math.PI / 2 - a)
        .translate(tank.x + Math.cos(a) * 1.4, 4.15, tank.z + Math.sin(a) * 1.4),
      i % 3 ? '#2b3664' : '#323e70',
    );
  }
  for (const y of [3.05, 3.7, 4.4, 5.1]) add(new THREE.TorusGeometry(1.45, 0.022, 6, 48).rotateX(Math.PI / 2).translate(tank.x, y, tank.z), dark, 0.6);
  add(new THREE.ConeGeometry(1.72, 0.95, 40).translate(tank.x, 5.88, tank.z), '#243060');
  add(
    lathe(
      [
        [0, 0.22],
        [0.08, 0.2],
        [0.11, 0.1],
        [0.05, 0],
      ],
      16,
    ).translate(tank.x, 6.32, tank.z),
    steel,
    1,
  );
  add(block(3.3, 0.14, 3.3, tank.x, 2.82, tank.z), dark);
  for (const x of [-1, 1])
    for (const z of [-1, 1]) {
      add(block(0.13, 2.8, 0.13, tank.x + x * 1.25, 1.4, tank.z + z * 1.25), dark);
      const [a, b] = [v(tank.x + x * 1.25, 0.3, tank.z - 1.25 * z), v(tank.x + x * 1.25, 2.6, tank.z + 1.25 * z)];
      add(tube([a, a.clone().lerp(b, 0.5), b], 0.028, 2, 6), dark, 0.4);
      const [c, d] = [v(tank.x - 1.25 * z, 0.3, tank.z + x * 1.25), v(tank.x + 1.25 * z, 2.6, tank.z + x * 1.25)];
      add(tube([c, c.clone().lerp(d, 0.5), d], 0.028, 2, 6), dark, 0.4);
    }
  // Aerials, a dish and two mushroom vents on the right.
  for (const [x, z, h] of [
    [8.6, -2.4, 4.6],
    [9.3, -1.2, 3.1],
  ] as const) {
    add(new THREE.CylinderGeometry(0.025, 0.04, h, 8).translate(x, h / 2, z), steel, 0.8);
    for (let i = 0; i < 7; i++) add(new THREE.CylinderGeometry(0.01, 0.01, 1.35 - i * 0.12, 6).rotateX(Math.PI / 2).translate(x, h - 0.1 - i * 0.17, z), steel, 0.8);
  }
  for (const [x, z, s] of [
    [-3.4, -2.3, 1],
    [6.7, -2.2, 1.25],
    [7.6, 1.8, 0.9],
  ] as const) {
    add(new THREE.CylinderGeometry(0.17 * s, 0.17 * s, 0.7 * s, 24).translate(x, 0.35 * s, z), '#3a4a80');
    add(
      lathe(
        [
          [0, 0.34],
          [0.16, 0.32],
          [0.3, 0.2],
          [0.36, 0.05],
          [0.34, 0],
          [0.18, 0.03],
        ],
        32,
      )
        .scale(s, s, s)
        .translate(x, 0.66 * s, z),
      steel,
      0.7,
    );
  }
  return done();
}

/** A clamshell in ice-blue plastic with a handle, of no particular make. */
function laptop() {
  const { add, done } = workshop();
  add(block(0.56, 0.05, 0.4, 0, 0.028, 0, 0.024), '#bfe9f7');
  add(block(0.5, 0.012, 0.22, 0, 0.054, 0.05, 0.005), '#f3f7ff');
  for (let r = 0; r < 4; r++) for (let c = 0; c < 12; c++) add(block(0.034, 0.012, 0.038, -0.215 + c * 0.039, 0.063, -0.035 + r * 0.046, 0.006), '#dfe9fb');
  const lid = new THREE.Matrix4().makeRotationX(-0.24).setPosition(0, 0.05, -0.19);
  add(block(0.56, 0.42, 0.045, 0, 0.215, -0.012, 0.022).applyMatrix4(lid), '#9fdcf0');
  add(block(0.3, 0.19, 0.02, 0, 0.225, -0.035, 0.009).applyMatrix4(lid), '#d9f5ff');
  add(tube([v(-0.1, 0.42, -0.02), v(-0.08, 0.475, -0.02), v(0.08, 0.475, -0.02), v(0.1, 0.42, -0.02)], 0.014, 20, 10).applyMatrix4(lid), '#eef8ff');
  return { geometry: done(), lid };
}

export function buildRoof(night: Night) {
  const group = new THREE.Group();
  const material = enamel({ roughness: 0.62, clearcoat: 0.15 });
  group.add(new THREE.Mesh(furniture(), material));

  const computer = laptop();
  const plastic = enamel({ roughness: 0.3, clearcoat: 1, emissive: '#2a7fa8', emissiveIntensity: 0.12 });
  const screenUniforms = { uCode: { value: night.uniforms.uCode.value }, uScroll: night.uniforms.uScroll, uType: { value: 0 } };
  const screen = new THREE.Mesh(
    new THREE.PlaneGeometry(0.48, 0.34),
    new THREE.ShaderMaterial({
      uniforms: screenUniforms,
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
      varying vec2 vUv; uniform sampler2D uCode; uniform float uScroll, uType;
      void main() {
        vec2 p = vUv * vec2(0.5, 0.34) + vec2(0.02, -floor(uScroll * 4.0) / 32.0);
        float row = floor((1.0 - vUv.y) * 0.34 * 32.0);
        float typed = row < 9.0 ? 1.0 : step(vUv.x, uType);
        vec3 c = vec3(0.10, 0.26, 0.62) + texture2D(uCode, p).rgb * 2.6 * typed;
        gl_FragColor = vec4(c * 1.35, 1.0);
      }`,
    }),
  );
  screen.applyMatrix4(new THREE.Matrix4().makeTranslation(0, 0.215, 0.014).premultiply(computer.lid));
  for (const [i, at] of LAPTOPS.entries()) {
    const machine = new THREE.Group();
    machine.position.copy(at);
    machine.rotation.y = i ? -0.12 : 0.08;
    machine.scale.setScalar(0.76);
    machine.add(new THREE.Mesh(computer.geometry, plastic), i ? screen.clone() : screen);
    group.add(machine);
  }

  // Tar paper after rain. The puddles reflect the sky itself.
  const wet = {
    ...night.uniforms,
    uLaptop: { value: 1 },
    uJet: { value: new THREE.Vector4(0, 1, 0, 0) },
    uJetColour: { value: new THREE.Color('#ffffff') },
    uShade: { value: Array.from({ length: 3 }, () => new THREE.Vector4(0, 0, 0, 0)) },
  };
  const deck = new THREE.Mesh(
    new THREE.PlaneGeometry(40, 34).rotateX(-Math.PI / 2).translate(0, 0, 13.4),
    new THREE.ShaderMaterial({
      uniforms: wet,
      vertexShader: 'varying vec3 vW; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: /* glsl */ `
      varying vec3 vW;
      uniform float uLaptop; uniform vec4 uJet, uShade[3]; uniform vec3 uJetColour;
      ${night.sky}
      void main() {
        vec3 eye = normalize(vW - cameraPosition);
        vec2 p = vW.xz;
        float grit = nNoise(p * 60.0) * 0.6 + nNoise(p * 23.0) * 0.4;
        float seam = smoothstep(0.03, 0.0, abs(fract(p.x / 1.9 + 0.5) - 0.5) * 1.9);
        float pool = smoothstep(0.46, 0.56, nFbm(p * 0.42 + 2.0) + 0.05 * grit);
        vec3 base = mix(vec3(0.020, 0.034, 0.085), vec3(0.034, 0.052, 0.120), grit) * (1.0 - 0.45 * seam) * (1.0 - 0.45 * pool);
        vec3 to = vec3(0.0, 0.78, -0.45) - vW;
        float d = dot(to, to);
        base += base * vec3(0.55, 1.10, 1.70) * uLaptop * 2.4 * max(to.y / sqrt(d), 0.0) / (0.25 + d);
        vec3 jet = uJet.xyz - vW;
        float e = dot(jet, jet);
        base += (base * 2.0 + 0.012) * uJetColour * uJet.w * 26.0 * max(jet.y / sqrt(e), 0.05) / (1.2 + e);
        float shade = 1.0;
        for (int i = 0; i < 3; i++) shade *= 1.0 - 0.75 * uShade[i].w * exp(-dot(p - uShade[i].xy, p - uShade[i].xy) / (uShade[i].z * uShade[i].z + 1e-4));
        vec2 ripple = (vec2(nNoise(p * 9.0), nNoise(p * 9.0 + 40.0)) - 0.5) * mix(0.16, 0.012, pool);
        vec3 r = normalize(vec3(eye.x + ripple.x, abs(eye.y) + 0.02, eye.z + ripple.y));
        float f = 0.04 + 0.96 * pow(1.0 - clamp(-eye.y, 0.0, 1.0), 5.0);
        vec3 mirror = codeSky(r, mix(9.0, 0.6, pool));
        mirror += uJetColour * uJet.w * 3.0 * pow(max(dot(r, normalize(jet)), 0.0), mix(8.0, 90.0, pool));
        vec3 c = base * shade + mirror * f * mix(0.35, 1.0, pool) * mix(1.0, shade, 0.6);
        gl_FragColor = vec4(c, 1.0);
      }`,
    }),
  );
  group.add(deck);

  const glow = new THREE.PointLight('#a8e4ff', 1.6, 6, 1.7);
  glow.position.set(-0.12, 1.0, -0.78);
  group.add(glow);
  return { group, glow, screen: screenUniforms, wet };
}
