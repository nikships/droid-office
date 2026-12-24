import * as THREE from 'three';
import { clamp01 } from '../stage/kit';
import { glyphChunk, GLYPHS } from './glyphs';
import { DARK, paperChunk } from './light';
import { ALPHA_CARBONS, HELICES, SEQUENCE, STRANDS } from './ubiquitin';

/** Metres to an ångström. */
const SCALE = 0.75;
/** Rings to a residue. */
const FINE = 7;
/** Straight through the middle of the folded chain there is a way that nothing comes nearer to than four ångströms. These are left, up and along it, and where it starts. */
const LEFT = new THREE.Vector3(-0.73614, 0, 0.67683);
const UPWARD = new THREE.Vector3(0.38466, -0.8228, 0.41837);
const ALONG = new THREE.Vector3(0.55689, 0.56833, 0.60569);
const MIDDLE = new THREE.Vector3(30.443, 29.009, 15.516).addScaledVector(LEFT, -1.5).addScaledVector(UPWARD, -1.5);
/** How wide the tape is before it folds, and metres of it to a residue. */
const TAPE = { wide: 3.1, long: 2.35 };
const N = ALPHA_CARBONS.length;

const within = (ranges: readonly (readonly [number, number])[], residue: number) => ranges.find(([from, to]) => residue >= from && residue <= to);

/** Ubiquitin: a paper tape with its seventy-six letters on it, that folds itself up into the shape it has in everybody. */
export function buildProtein(uniforms: Record<string, THREE.IUniform>) {
  const beads = ALPHA_CARBONS.map(([x, y, z]) => {
    const p = new THREE.Vector3(x, y, z).sub(MIDDLE);
    return new THREE.Vector3(-p.dot(LEFT), p.dot(UPWARD), -p.dot(ALONG)).multiplyScalar(SCALE);
  });
  const path = new THREE.CatmullRomCurve3(beads, false, 'centripetal');
  // Which way the ribbon is wide: square to the bend at each residue, without turning over between two of them.
  const wide = beads.map((bead, i) => {
    const [before, after] = [beads[Math.max(0, i - 1)], beads[Math.min(N - 1, i + 1)]];
    return bead.clone().sub(before).cross(after.clone().sub(bead)).normalize();
  });
  wide[0].copy(wide[1]);
  wide[N - 1].copy(wide[N - 2]);
  for (let i = 1; i < N; i++) if (wide[i].dot(wide[i - 1]) < 0) wide[i].negate();

  const rings = (N - 1) * FINE + 1;
  const position = new Float32Array(rings * 8 * 3);
  const along = new Float32Array(rings * 8 * 3);
  const across = new Float32Array(rings * 8 * 3);
  // Which side of the ribbon, how far along the chain, how wide it gets, and what it becomes.
  const place = new Float32Array(rings * 8 * 4);
  const face = new Float32Array(rings * 8 * 2);
  const tangent = new THREE.Vector3();
  const point = new THREE.Vector3();
  const side = new THREE.Vector3();
  for (let i = 0, v = 0; i < rings; i++) {
    const s = i / FINE;
    const [a, k] = [Math.min(N - 2, Math.floor(s)), s - Math.min(N - 2, Math.floor(s))];
    path.getPoint(s / (N - 1), point);
    path.getTangent(s / (N - 1), tangent);
    side.lerpVectors(wide[a], wide[a + 1], k);
    side.addScaledVector(tangent, -side.dot(tangent)).normalize();
    const residue = s + 1;
    const strand = within(STRANDS, residue);
    const helix = within(HELICES, residue);
    // A strand ends in an arrow, as everybody draws them.
    const half = strand ? (strand[1] - residue < 1.6 ? 0.25 + 1.15 * ((strand[1] - residue) / 1.6) : 0.85) : helix ? 0.95 : 0.24;
    for (let edge = 0; edge < 4; edge++)
      for (const corner of [-1, 1]) {
        const flat = edge < 2;
        const sign = edge % 2 ? 1 : -1;
        point.toArray(position, v * 3);
        tangent.toArray(along, v * 3);
        side.toArray(across, v * 3);
        place.set([flat ? corner * sign : sign, s, half * SCALE * 1.5, helix ? 1 : strand ? 2 : 0], v * 4);
        face.set(flat ? [0, sign] : [sign, corner], v * 2);
        v++;
      }
  }
  const index: number[] = [];
  for (let i = 0; i < rings - 1; i++)
    for (let edge = 0; edge < 4; edge++) {
      const a = (i * 4 + edge) * 2;
      index.push(a, a + 1, a + 8, a + 1, a + 9, a + 8);
    }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('aAlong', new THREE.BufferAttribute(along, 3));
  geometry.setAttribute('aAcross', new THREE.BufferAttribute(across, 3));
  geometry.setAttribute('aPlace', new THREE.BufferAttribute(place, 4));
  geometry.setAttribute('aFace', new THREE.BufferAttribute(face, 2));
  geometry.setIndex(index);
  const own = { ...uniforms, uFold: { value: 0 }, uTime: { value: 0 }, uGone: { value: 0 } };
  const vertex = /* glsl */ `
uniform float uFold, uTime, uGone;
attribute vec3 aAlong, aAcross; attribute vec4 aPlace; attribute vec2 aFace;
varying vec3 vWorld, vNormal2; varying vec3 vPlace; varying float vFolded, vKind;
void main() {
  float s = aPlace.y;
  // It folds from both ends at once, and the middle last.
  float late = 1.0 - abs(s / ${(N - 1).toFixed(1)} - 0.5) * 2.0;
  float k = clamp(uFold * 1.7 - late * 0.7, 0.0, 1.0);
  k = k * k * (3.0 - 2.0 * k);
  float x = (s - ${((N - 1) / 2).toFixed(1)}) * ${TAPE.long.toFixed(2)};
  float wave = x * 0.085 + uTime * 2.2;
  vec3 tape = vec3(x, 3.4 * sin(wave) + 0.0024 * x * x, 2.5 * cos(wave * 0.7) + 5.0);
  vec3 tapeAlong = normalize(vec3(1.0, 0.29 * cos(wave) + 0.0048 * x, -0.15 * sin(wave * 0.7)));
  vec3 tapeAcross = normalize(vec3(0.12 * sin(wave * 0.8), 1.0, 0.25 * sin(wave * 0.5)));
  vec3 p = mix(tape, position, k);
  // On its way it winds itself in, and not straight there.
  float turn = 2.6 * k * (1.0 - k) * (1.0 + 0.4 * sin(s * 0.35));
  float c = cos(turn), r = sin(turn);
  p.xy = mat2(c, r, -r, c) * p.xy;
  vec3 along = normalize(mix(tapeAlong, aAlong, k)), across = mix(tapeAcross, aAcross, k);
  along.xy = mat2(c, r, -r, c) * along.xy;
  across.xy = mat2(c, r, -r, c) * across.xy;
  across = normalize(across - along * dot(across, along) + vec3(0.0, 0.001, 0.0));
  vec3 up = cross(along, across);
  p *= 1.0 - uGone;
  float wide = mix(${(TAPE.wide / 2).toFixed(2)}, aPlace.z, k) * (1.0 - uGone);
  p += across * aPlace.x * wide + up * (aFace.x == 0.0 ? aFace.y : aFace.y) * mix(0.04, 0.12, k);
  vec3 n = aFace.x == 0.0 ? up * aFace.y : across * aFace.x;
  vPlace = vec3(aPlace.x, s, aFace.x == 0.0 ? aFace.y : 0.0);
  vFolded = k; vKind = aPlace.w;
  vec4 world = modelMatrix * vec4(p, 1.0);
  vWorld = world.xyz;
  vNormal2 = mat3(modelMatrix) * n;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms: own,
      side: THREE.DoubleSide,
      vertexShader: vertex,
      fragmentShader: /* glsl */ `
${paperChunk}
${glyphChunk}
uniform vec2 uLetters[${N}];
varying vec3 vWorld, vNormal2; varying vec3 vPlace; varying float vFolded, vKind;
void main() {
  vec3 view = normalize(cameraPosition - vWorld), n = normalize(vNormal2);
  if (!gl_FrontFacing) n = -n;
  vec3 tone = vKind < 0.5 ? vec3(0.86, 0.45, 0.07) : vKind < 1.5 ? vec3(0.64, 0.035, 0.03) : vec3(0.025, 0.15, 0.36);
  vec3 base = mix(vec3(0.9, 0.8, 0.6), tone, smoothstep(0.1, 0.8, vFolded) * 0.94);
  vec3 ink = mix(tone, vec3(0.95, 0.88, 0.74), smoothstep(0.3, 0.7, vFolded));
  float at = vPlace.y + 0.5;
  int residue = int(clamp(floor(at), 0.0, ${(N - 1).toFixed(1)}));
  vec2 q = vec2(fract(at) - 0.5, vPlace.x * vPlace.z * ${(TAPE.wide / TAPE.long / 2).toFixed(3)});
  if (vPlace.z > 0.0) q.y = -q.y;
  float d = glyph(int(uLetters[residue].x + 0.5), q / 1.05 + 0.5);
  float w = max(fwidth(d), 0.004);
  float show = abs(vPlace.z) * (vKind < 0.5 ? 1.0 - vFolded : 1.0);
  base = mix(base, ink, smoothstep(-w, w, d) * show * 0.92);
  // Rules along both edges, and a fold between two letters.
  base = mix(base, tone, step(0.88, abs(vPlace.x)) * (1.0 - vFolded) * 0.9);
  base *= 1.0 - 0.3 * smoothstep(0.06, 0.0, min(fract(at), 1.0 - fract(at))) * abs(vPlace.z);
  gl_FragColor = vec4(airy(paper(vWorld, n, view, vec2(vPlace.y * 2.0, vPlace.x), base, 0.95, 0.0), vWorld), 1.0);
}`,
    }),
  );
  (mesh.material as THREE.ShaderMaterial).uniforms.uLetters = { value: [...SEQUENCE].map((letter) => new THREE.Vector2(GLYPHS.indexOf(letter), 0)) };
  const caster = new THREE.Mesh(geometry, new THREE.ShaderMaterial({ uniforms: own, side: THREE.DoubleSide, vertexShader: vertex, fragmentShader: DARK }));
  mesh.frustumCulled = caster.frustumCulled = false;
  return {
    mesh,
    caster,
    /** `fold` from a tape to a protein, and `gone` crumples it up to nothing. */
    update(at: THREE.Vector3, yaw: number, time: number, fold: number, gone: number) {
      mesh.visible = caster.visible = gone < 1;
      mesh.position.copy(at);
      mesh.rotation.set(0, yaw, 0);
      caster.position.copy(mesh.position);
      caster.rotation.copy(mesh.rotation);
      own.uFold.value = clamp01(fold);
      own.uTime.value = time;
      own.uGone.value = gone;
    },
  };
}
