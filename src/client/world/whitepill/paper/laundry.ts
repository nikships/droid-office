import * as THREE from 'three';
import { glyphChunk } from './glyphs';
import { DARK, paperChunk } from './light';

const MOST = 20;

const vertex = /* glsl */ `
uniform float uTime;
attribute vec4 aHow; attribute vec3 aTone, aInk;
varying vec3 vWorld, vTone, vInk; varying vec2 vAt; varying vec2 vWhat;
void main() {
  vec3 p = vec3(position.xy, 0.0);
  float slack = 1.0 - max(aHow.x, aHow.y);
  // It hangs from its shoulders in the wind until somebody sees to it.
  p.z += slack * (0.075 * sin(p.y * 9.0 + uTime * 9.0 + aHow.w * 5.0) + 0.05 * sin(p.x * 11.0 - uTime * 7.0)) * (0.5 - p.y);
  float out1 = abs(p.x) - 0.235;
  if (out1 > 0.0) {
    float a = 3.0 * aHow.x;
    p.x = sign(p.x) * (0.235 + out1 * cos(a));
    p.z += out1 * sin(a);
  }
  if (p.y < 0.0) {
    float a = 3.05 * aHow.y;
    p.yz = vec2(p.y * cos(a) - p.z * sin(a), -p.y * sin(a) + p.z * cos(a));
  }
  vec4 world = instanceMatrix * vec4(p, 1.0);
  vWorld = world.xyz; vAt = position.xy + 0.5; vTone = aTone; vInk = aInk; vWhat = aHow.zw;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;
const cut = /* glsl */ `
varying vec3 vWorld, vTone, vInk; varying vec2 vAt; varying vec2 vWhat;
${glyphChunk}
`;

/** Paper shirts and socks as big as houses, that fold themselves up in the air. */
export function buildLaundry(uniforms: Record<string, THREE.IUniform>) {
  const geometry = new THREE.PlaneGeometry(1, 1, 16, 16);
  const attribute = (name: string, size: number) => {
    const made = new THREE.InstancedBufferAttribute(new Float32Array(MOST * size), size);
    made.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name, made);
    return made;
  };
  const [how, tones, inks] = [attribute('aHow', 4), attribute('aTone', 3), attribute('aInk', 3)];
  const own = { ...uniforms, uTime: { value: 0 } };
  const mesh = new THREE.InstancedMesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms: own,
      side: THREE.DoubleSide,
      vertexShader: vertex,
      fragmentShader: /* glsl */ `
${paperChunk}
${cut}
void main() {
  float d = glyph(int(vWhat.x + 0.5), vAt);
  if (d < 0.0) discard;
  // Every crease and every ripple is a facet: it is paper, and not cotton.
  vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld))), view = normalize(cameraPosition - vWorld);
  if (dot(n, view) < 0.0) n = -n;
  vec3 base = vTone;
  float w = fwidth(vAt.y) * 1.5;
  float kind = mod(vWhat.y, 3.0);
  float mark;
  if (kind < 0.5) mark = smoothstep(-w, w, 0.022 - abs(fract(vAt.y * 9.0) - 0.5) / 9.0);
  else if (kind < 1.5) {
    vec2 cell = fract(vAt * 8.0 + vec2(0.5 * step(0.5, fract(vAt.y * 4.0)), 0.0)) - 0.5;
    mark = smoothstep(0.27 + w * 8.0, 0.27 - w * 8.0, length(cell));
  } else {
    vec2 g = step(0.5, fract(vAt * 6.0));
    mark = (g.x + g.y) * 0.5;
  }
  if (!gl_FrontFacing) mark *= 0.16;
  base = mix(base, vInk, mark * 0.9);
  base = mix(base, vInk * 0.7, smoothstep(0.03, 0.024, d));
  gl_FragColor = vec4(airy(paper(vWorld, n, view, vAt * 9.0, base, 0.95, 0.0), vWorld), 1.0);
}`,
    }),
    MOST,
  );
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const caster = new THREE.InstancedMesh(
    geometry,
    new THREE.ShaderMaterial({ uniforms: own, side: THREE.DoubleSide, vertexShader: vertex, fragmentShader: `${cut}\n${DARK.replace('{', '{ if (glyph(int(vWhat.x + 0.5), vAt) < 0.0) discard;')}` }),
    MOST,
  );
  caster.instanceMatrix = mesh.instanceMatrix;
  mesh.frustumCulled = caster.frustumCulled = false;
  let count = 0;
  return {
    mesh,
    caster,
    clear(time: number) {
      count = 0;
      own.uTime.value = time;
    },
    /** `shape` is `SHIRT` or `SOCK`, `sides` and `half` how far each fold has got. */
    put(at: THREE.Matrix4, shape: number, sides: number, half: number, tone: THREE.Color, ink: THREE.Color) {
      if (count >= MOST) return;
      mesh.setMatrixAt(count, at);
      how.setXYZW(count, sides, half, shape, count);
      tones.setXYZ(count, tone.r, tone.g, tone.b);
      inks.setXYZ(count, ink.r, ink.g, ink.b);
      count++;
    },
    commit() {
      mesh.count = caster.count = count;
      mesh.visible = caster.visible = count > 0;
      for (const each of [how, tones, inks, mesh.instanceMatrix]) each.needsUpdate = true;
    },
  };
}
