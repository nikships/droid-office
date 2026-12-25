import * as THREE from 'three';
import { painted } from '../stage/kit';
import { ROTOR_I } from './enigma';
import { typeface } from './glyphs';
import { DARK, paperChunk } from './light';
import { TICK, TICKS } from './when';

export const ROTOR = { radius: 14, high: 0.8 };
const STEP = (Math.PI * 2) / 26;

const eased = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
/** How far round it is, in radians: one letter to every tick. */
export const turned = (time: number) => TICKS.reduce((sum, at) => sum + STEP * eased((time - at) / TICK), 0);

/** A wheel of an Enigma as wide as a circus ring: twenty-six letters, and the wire that joins each to another. */
export async function buildRotor(uniforms: Record<string, THREE.IUniform>) {
  const face = await typeface();
  const shape = new THREE.Shape();
  for (let i = 0; i <= 26 * 6; i++) {
    const a = (i / (26 * 6)) * Math.PI * 2;
    const r = ROTOR.radius - (i % 6 === 0 ? 0.7 : i % 6 === 1 || i % 6 === 5 ? 0.35 : 0);
    if (i) shape.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    else shape.moveTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: ROTOR.high + 1.4, bevelEnabled: true, bevelSize: 0.09, bevelThickness: 0.09, bevelSegments: 3, curveSegments: 1 }).rotateX(-Math.PI / 2).translate(0, -1.4 - 0.09, 0);
  const across = (c: CanvasRenderingContext2D) => {
    c.translate(1024, 1024);
    c.scale(1024 / ROTOR.radius, 1024 / ROTOR.radius);
  };
  const spot = (i: number, r: number): [number, number] => [Math.sin(i * STEP) * r, -Math.cos(i * STEP) * r];
  const wires = (c: CanvasRenderingContext2D) => {
    c.lineWidth = 0.15;
    for (let i = 0; i < 26; i++) {
      const to = ROTOR_I.charCodeAt(i) - 65;
      const [[ax, ay], [bx, by]] = [spot(i, 9.3), spot(to, 3.1)];
      const [[px, py], [qx, qy]] = [spot(i, 6.4), spot(to, 5.6)];
      c.beginPath();
      c.moveTo(ax, ay);
      c.bezierCurveTo(px, py, qx, qy, bx, by);
      c.stroke();
    }
  };
  const print = painted(2048, 2048, (c) => {
    across(c);
    c.fillStyle = '#efe2c4';
    c.fillRect(-20, -20, 40, 40);
    c.fillStyle = '#b5121b';
    c.beginPath();
    c.arc(0, 0, 13.35, 0, 7);
    c.arc(0, 0, 10.35, 7, 0, true);
    c.fill();
    c.fillStyle = '#f4e9d0';
    c.font = `800 2.2px ${face}`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (let i = 0; i < 26; i++) {
      const [x, y] = spot(i, 11.85);
      c.save();
      c.translate(x, y);
      c.rotate(i * STEP);
      c.fillText(String.fromCharCode(65 + i), 0, 0.08);
      c.restore();
    }
    c.strokeStyle = '#1c3a6e';
    wires(c);
    for (let i = 0; i < 26; i++)
      for (const [r, wide] of [
        [9.7, 0.36],
        [2.75, 0.17],
      ]) {
        const [x, y] = spot(i, r);
        c.fillStyle = '#c98a2b';
        c.beginPath();
        c.arc(x, y, wide, 0, 7);
        c.fill();
      }
    c.strokeStyle = '#b5121b';
    c.lineWidth = 0.12;
    for (const r of [2.2, 1.2]) {
      c.beginPath();
      c.arc(0, 0, r, 0, 7);
      c.stroke();
    }
    c.fillStyle = '#b5121b';
    c.beginPath();
    c.arc(0, 0, 0.55, 0, 7);
    c.fill();
  });
  const live = painted(
    1024,
    1024,
    (c) => {
      c.scale(0.5, 0.5);
      across(c);
      c.strokeStyle = '#fff';
      wires(c);
    },
    false,
  );
  const own = { ...uniforms, tPrint: { value: print }, tLive: { value: live }, uLive: { value: 0 }, uRun: { value: 0 } };
  const vertex =
    'varying vec3 vWorld, vNormal2, vAt; varying float vUp; void main() { vec4 p = modelMatrix * vec4(position, 1.0); vWorld = p.xyz; vNormal2 = mat3(modelMatrix) * normal; vAt = position; vUp = normal.y; gl_Position = projectionMatrix * viewMatrix * p; }';
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms: own,
      vertexShader: vertex,
      fragmentShader: /* glsl */ `
${paperChunk}
uniform sampler2D tPrint, tLive; uniform float uLive, uRun;
varying vec3 vWorld, vNormal2, vAt; varying float vUp;
void main() {
  vec2 q = vAt.xz / ${(ROTOR.radius * 2).toFixed(1)} + 0.5;
  q.y = 1.0 - q.y;
  vec3 view = normalize(cameraPosition - vWorld);
  vec3 base = vUp > 0.5 ? texture2D(tPrint, q).rgb : vec3(0.78, 0.6, 0.36);
  // Stamped as well as printed: the ink lies in a dent.
  vec3 n = normalize(vNormal2);
  vec3 c = paper(vWorld, n, view, vAt.xz, base, 1.0, 1.0);
  float r = length(vAt.xz);
  float on = vUp > 0.5 ? texture2D(tLive, q).r : 0.0;
  c += on * uLive * vec3(2.6, 1.35, 0.4) * (0.25 + 1.6 * exp(-5.0 * fract((9.3 - r) / 7.0 + uRun)));
  gl_FragColor = vec4(airy(c, vWorld), 1.0);
}`,
    }),
  );
  const caster = new THREE.Mesh(geometry, new THREE.ShaderMaterial({ vertexShader: vertex, fragmentShader: DARK }));
  return {
    mesh,
    caster,
    /** `up` is how far it has come out of the paper, `live` how much current is in the wires. */
    update(x: number, z: number, yaw: number, angle: number, up: number, live: number, run: number) {
      mesh.visible = caster.visible = up > 0.001;
      mesh.position.set(x, -(1 - up) * (ROTOR.high + 0.4), z);
      mesh.rotation.y = yaw + angle;
      caster.position.copy(mesh.position);
      caster.rotation.copy(mesh.rotation);
      own.uLive.value = live;
      own.uRun.value = run;
    },
  };
}
