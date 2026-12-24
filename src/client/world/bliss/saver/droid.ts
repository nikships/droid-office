import * as THREE from 'three';
import { FOOT_LOCAL_L, SHIN_LOCAL_L, WORKER_PIVOTS as P } from '../../character/worker-model';
import { colourful } from '../../concert/crowd/crowd';
import { material, type Atmosphere } from './gloss';

/** The workers' own colours and a few sweets. Tangerine is the headliner's, so nobody else is orange. */
export function wardrobe(workers: readonly { color: string }[]): string[] {
  const hsl = { h: 0, s: 0, l: 0 };
  const own = workers.map(({ color }) => color).filter((color) => colourful(color) && (new THREE.Color(color).getHSL(hsl), hsl.s < 0.5 || hsl.h < 0.02 || hsl.h > 0.1));
  return [...own, '#7fe3f5', '#b4e33f', '#fff04a', '#2f6bff', '#fbfdff', '#ff5f8f', '#3cbf48'];
}

const f = (x: number) => x.toFixed(5);
const v = (p: { x: number; y: number; z: number }) => `vec3(${f(p.x)}, ${f(p.y)}, ${f(p.z)})`;
const LEG = SHIN_LOCAL_L.length() + FOOT_LOCAL_L.length();

/** `dance(p, n, joint, beat, style, air)` poses the crowd's droid geometry from the beat alone. `air` 0 is feet down, 1 is a leap. */
export const DANCE = /* glsl */ `
attribute vec4 aPaint, aJoint;
mat3 rx(float a) { float s = sin(a), c = cos(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }
mat3 ry(float a) { float s = sin(a), c = cos(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
mat3 rz(float a) { float s = sin(a), c = cos(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }
void hinge(inout vec3 p, inout vec3 n, vec3 at, mat3 m) { p = m * (p - at) + at; n = m * n; }
void dance(inout vec3 p, inout vec3 n, float joint, float beat, float style, float air) {
  int bone = int(joint + 0.5);
  float side = p.x < 0.0 ? -1.0 : 1.0;
  float down = pow(0.5 + 0.5 * cos(6.2831853 * beat), 2.0) * (1.0 - air);
  float swing = sin(3.14159265 * beat + style * 6.2831853);
  float other = mix(side, 1.0, step(0.5, style));
  float raise = clamp(0.5 + 0.55 * swing * other, 0.0, 1.0);
  raise = mix(raise, 0.92, air);
  float bend = 0.75 * down + 0.12;
  if (bone >= 7 && bone <= 12) {
    vec3 mirror = vec3(side, 1.0, 1.0);
    float kick = air * (0.55 + 0.35 * swing * side);
    float thigh = -bend - kick, shin = 2.0 * bend + kick * 1.3;
    if (bone >= 11) hinge(p, n, ${v(P.footR)} * mirror, rx(-thigh - shin + air * 0.6));
    if (bone >= 9) hinge(p, n, ${v(P.shinR)} * mirror, rx(shin));
    hinge(p, n, ${v(P.thighR)} * mirror, rx(thigh) * rz(side * (0.1 + 0.42 * air)));
  } else {
    if (bone == 1) hinge(p, n, ${v(P.rotor)}, rz(-beat * 0.8));
    if (bone == 5 || bone == 6) hinge(p, n, vec3(side * ${f(P.forearmR.x)}, ${f(P.forearmR.y)}, ${f(P.forearmR.z)}), rx(mix(-1.2, -0.25, raise)));
    if (bone >= 3 && bone <= 6) {
      p.y = ${f(P.armR.y)} + (p.y - ${f(P.armR.y)}) * (1.0 + 0.4 * raise);
      hinge(p, n, vec3(side * ${f(P.armR.x)}, ${f(P.armR.y)}, ${f(P.armR.z)}), rx(mix(-0.35, -2.75, raise)) * rz(side * (0.18 + 0.42 * raise)));
    }
    if (bone == 2 || bone == 13) hinge(p, n, ${v(P.neck)}, rx(-0.12 - 0.12 * down) * rz(-0.14 * swing));
    hinge(p, n, ${v(P.thighL)} * vec3(0.0, 1.0, 1.0), ry(0.22 * swing * (1.0 - air)) * rz(-0.1 * swing) * rx(0.05 + 0.2 * down - 0.18 * air));
  }
  p.y -= ${f(LEG)} * (1.0 - cos(bend)) * (1.0 - air) + 0.08;
}`;

/** Paints a droid by the kind of each vertex: its own colour, the worker's shell, or something that glows. */
export const SHELL_VERTEX = /* glsl */ `
varying vec3 vN, vP, vShell; varying vec4 vGlow;
void shell(vec3 skin) {
  // The black parts are dyed too, all but the face, or a droid this small is a dark smudge.
  vec3 own = aPaint.rgb / 255.0; own *= own;
  int kind = int(aPaint.a + 0.5);
  int bone = int(aJoint.x + 0.5);
  vShell = kind == 1 || kind == 4 ? skin * own : kind == 0 && bone != 2 && bone != 13 ? mix(own, skin, 0.85) : own;
  vGlow = kind == 2 ? vec4(1.0, 0.3, 0.05, 1.0) : kind == 3 ? vec4(0.62, 0.85, 1.0, 1.0) : kind == 4 ? vec4(skin * 1.4, 1.0) : vec4(0.0);
}`;

/** `lit` is how much of its own colour it gives off, for sweets that must stay clean in their own shade. */
export function droidMaterial(air: Atmosphere, uniforms: Record<string, THREE.IUniform>, head: string, main: string, lit = 0): THREE.ShaderMaterial {
  return material(
    air,
    uniforms,
    `${DANCE}\n${SHELL_VERTEX}\n${head}\nvoid main() {\n${main}\n}`,
    /* glsl */ `varying vec3 vN, vP, vShell; varying vec4 vGlow;
void main() {
  vec3 toEye = cameraPosition - vP;
  vec3 c = mix(candy(vShell, normalize(vN), normalize(toEye), 0.0) + vShell * ${lit.toFixed(2)}, vGlow.rgb, vGlow.a);
  gl_FragColor = vec4(distant(c, toEye), 1.0);
}`,
  );
}
