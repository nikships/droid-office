import * as THREE from 'three';
import { CLOUD, glyphChunk, GLYPHS } from './glyphs';
import { DARK, paperChunk } from './light';

const MOST = 260;
/** Bare, with a letter printed on it, with one cut out of it, off a calendar, a side of a box, or cut to the shape of the letter. */
export type Ink = 'plain' | 'print' | 'cut' | 'day' | 'bit' | 'shape';
const INKS: readonly Ink[] = ['plain', 'print', 'cut', 'day', 'bit', 'shape'];

const vertex = /* glsl */ `
attribute vec3 aSize, aTone, aInk; attribute vec4 aFace;
varying vec3 vWorld, vNormal2, vAt, vTone, vInk; varying vec4 vFace; varying vec3 vSize; varying float vSide;
void main() {
  vec4 p = instanceMatrix * vec4(position * aSize, 1.0);
  vWorld = p.xyz;
  vNormal2 = mat3(instanceMatrix) * normal;
  vAt = position * aSize; vSize = aSize; vTone = aTone; vInk = aInk; vFace = aFace; vSide = normal.z;
  gl_Position = projectionMatrix * viewMatrix * p;
}`;
// What is not there at all: the inside of a letter that is cut out, or all that is outside one.
const missing = 'if ((vFace.w > 1.5 && vFace.w < 2.5 && d > 0.0) || (vFace.w > 4.5 && d < 0.0)) discard;';
const marks = /* glsl */ `
varying vec3 vWorld, vNormal2, vAt, vTone, vInk; varying vec4 vFace; varying vec3 vSize; varying float vSide;
${glyphChunk}
// Metres inside the letter on this side of the leaf, negative outside it.
float letter() {
  if (abs(vSide) < 0.5) return -1.0;
  int which = int((vSide > 0.0 ? vFace.x : vFace.y) + 0.5);
  if (which > ${CLOUD}) return -1.0;
  vec2 p = vAt.xy * vec2(sign(vSide), 1.0) / vFace.z;
  if (vFace.w > 2.5 && vFace.w < 3.5) p.y += 0.07;
  return glyph(which, p + 0.5) * vFace.z;
}`;

/** Stiff leaves of paper that stand about: with a letter printed on them or cut out of them, on both sides. They are dealt out afresh for every frame. */
export function buildCards(uniforms: Record<string, THREE.IUniform>) {
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const attribute = (name: string, size: number) => {
    const made = new THREE.InstancedBufferAttribute(new Float32Array(MOST * size), size);
    made.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name, made);
    return made;
  };
  const [sizes, tones, inks, faces] = [attribute('aSize', 3), attribute('aTone', 3), attribute('aInk', 3), attribute('aFace', 4)];
  const mesh = new THREE.InstancedMesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: vertex,
      fragmentShader: /* glsl */ `
${paperChunk}
${marks}
void main() {
  float d = letter();
  ${missing}
  vec3 n = normalize(vNormal2), view = normalize(cameraPosition - vWorld);
  vec3 base = vTone;
  float soft = max(fwidth(d), 1e-4), wet = 0.0;
  bool printed = vFace.w > 0.5 && vFace.w < 4.5 && !(vFace.w > 1.5 && vFace.w < 2.5);
  if (printed) wet = smoothstep(-soft, soft, d);
  if (vFace.w > 2.5 && vFace.w < 3.5 && abs(vSide) > 0.5) {
    // A leaf off the calendar: a band across the top, two holes and a rule round it.
    float top = vSize.y * 0.5 - vAt.y;
    wet = max(wet, 1.0 - step(vSize.y * 0.17, top));
    for (float s = -1.0; s < 2.0; s += 2.0) if (distance(vec2(vAt.x, top), vec2(s * vSize.x * 0.27, vSize.y * 0.085)) < vSize.y * 0.035) discard;
  }
  if (vFace.w > 3.5 && vFace.w < 4.5) {
    // Every side of a bit is a sheet of its own, with a margin.
    vec3 q = abs(vAt) / vSize;
    float lip = max(max(min(q.x, q.y), min(q.y, q.z)), min(q.x, q.z));
    wet = 0.0;
    base = mix(base, base * vec3(0.72, 0.7, 0.72), smoothstep(0.455, 0.475, lip));
  }
  // Ink sinks into the fibres and lies thicker at the edge of what was pressed.
  float rim = printed ? 0.82 + 0.18 * smoothstep(0.0, 0.05 * vFace.z, d) : 1.0;
  base = mix(base, vInk * rim, wet * 0.93);
  vec2 at = abs(vSide) > 0.5 ? vAt.xy : vAt.zy + vAt.x;
  float low = smoothstep(-0.5, 0.0, (vAt.y + vSize.y * 0.5) / 5.0 - 0.5);
  vec3 c = paper(vWorld, n, view, at + vFace.x * 7.0, base, 0.72 + 0.28 * low, vFace.w > 3.5 && vFace.w < 4.5 ? 1.0 : 0.0);
  gl_FragColor = vec4(airy(c, vWorld), 1.0);
}`,
    }),
    MOST,
  );
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  const caster = new THREE.InstancedMesh(geometry, new THREE.ShaderMaterial({ uniforms, vertexShader: vertex, fragmentShader: `${marks}\n${DARK.replace('{', `{ float d = letter(); ${missing}`)}` }), MOST);
  caster.instanceMatrix = mesh.instanceMatrix;
  caster.frustumCulled = false;
  let count = 0;
  return {
    mesh,
    caster,
    clear() {
      count = 0;
    },
    /** `front` and `back` are letters, digits or the number of a shape, `tall` how high a line of them is. */
    put(
      at: THREE.Matrix4,
      size: readonly [number, number, number],
      tone: THREE.Color,
      ink: Ink = 'plain',
      { front = '', back = front, tall = size[1], color = tone }: { front?: string | number; back?: string | number; tall?: number; color?: THREE.Color } = {},
    ) {
      if (count >= MOST) return;
      mesh.setMatrixAt(count, at);
      sizes.setXYZ(count, ...size);
      tones.setXYZ(count, tone.r, tone.g, tone.b);
      inks.setXYZ(count, color.r, color.g, color.b);
      const index = (letter: string | number) => (typeof letter === 'number' ? letter : letter ? GLYPHS.indexOf(letter) : 99);
      faces.setXYZW(count, index(front), index(back), tall, INKS.indexOf(ink));
      count++;
    },
    commit() {
      mesh.count = caster.count = count;
      for (const each of [sizes, tones, inks, faces, mesh.instanceMatrix]) each.needsUpdate = true;
    },
  };
}
export type Cards = ReturnType<typeof buildCards>;
