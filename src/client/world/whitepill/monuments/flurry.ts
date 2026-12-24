import * as THREE from 'three';
import { seeded } from '../stage/kit';
import type { Quarry } from './materials';

type Shape = 'paper' | 'petal' | 'pill' | 'spark' | 'feather';
export type FlurryOptions = {
  shape: Shape;
  count: number;
  colors: readonly string[];
  /** Pieces start in this box, or along its floor when they rise. */
  box: readonly [number, number, number];
  size: number;
  /** Metres a second they are thrown outward and up. */
  throw?: readonly [out: number, up: number];
  /** Metres a second they drift down once slowed by the air. Negative rises. */
  fall?: number;
  /** Seconds over which they are let go. */
  over?: number;
  /** Repeat every so many seconds; 0 plays once. */
  loop?: number;
  /** Metres round the eye that they keep out of, so none of them fills the view. */
  clear?: number;
  seed?: number;
};

/** Confetti, petals or sparks, each a closed-form fall from the moment it is let go. */
export function flurry(quarry: Pick<Quarry, 'keep' | 'sky'>, options: FlurryOptions) {
  const { shape, count, colors, box, size, throw: [out, up] = [0, 0], fall = 1.6, over = 0.3, loop = 0, clear = 0, seed = 1 } = options;
  const random = seeded(seed);
  const base =
    shape === 'pill'
      ? new THREE.CapsuleGeometry(0.5, 1, 4, 10)
      : shape === 'spark'
        ? new THREE.IcosahedronGeometry(0.5, 0)
        : shape === 'feather'
          ? new THREE.PlaneGeometry(0.46, 1.5, 2, 6)
          : new THREE.PlaneGeometry(1, shape === 'petal' ? 1.25 : 0.62, 2, 2);
  if (shape === 'petal') {
    const p = base.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const [x, y] = [p.getX(i), p.getY(i)];
      p.setXYZ(i, x * (1 - 0.55 * Math.max(0, -y)), y, 0.55 * (x * x + 0.4 * y * y));
    }
    base.computeVertexNormals();
  }
  if (shape === 'feather') {
    // A quill that curls, narrow at the root and round at the tip.
    const p = base.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const [x, y] = [p.getX(i), p.getY(i)];
      const u = y / 1.5 + 0.5;
      p.setXYZ(i, x * Math.sin(Math.PI * Math.min(0.97, 0.06 + u * 0.9)) ** 0.7, y, 0.4 * y * y + 1.1 * x * x);
    }
    base.computeVertexNormals();
  }
  const mesh = new THREE.InstancedMesh(base, undefined, count);
  const start = new Float32Array(count * 4);
  const kick = new Float32Array(count * 4);
  const color = new THREE.Color();
  for (let i = 0; i < count; i++) {
    start.set([(random() - 0.5) * box[0], random() * box[1], (random() - 0.5) * box[2], random()], i * 4);
    const angle = random() * Math.PI * 2;
    const speed = out * (0.25 + 0.75 * random());
    kick.set([Math.cos(angle) * speed, up * (0.45 + 0.55 * random()), Math.sin(angle) * speed, random()], i * 4);
    mesh.setColorAt(i, color.set(colors[Math.floor(random() * colors.length)]));
  }
  base.setAttribute('aStart', new THREE.InstancedBufferAttribute(start, 4));
  base.setAttribute('aKick', new THREE.InstancedBufferAttribute(kick, 4));
  const uniforms = { uAge: { value: -1 }, uShow: { value: 1 }, uFall: { value: fall }, uOver: { value: over }, uLoop: { value: loop }, uPiece: { value: size }, uClear: { value: clear } };
  const glowing = shape === 'spark';
  const material = quarry.keep(glowing ? new THREE.MeshBasicMaterial() : new THREE.MeshStandardMaterial({ roughness: shape === 'pill' ? 0.25 : 0.7, side: THREE.DoubleSide, envMap: quarry.sky, envMapIntensity: 0.4 }));
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec4 aStart, aKick; uniform float uAge, uShow, uFall, uOver, uLoop, uPiece, uClear;
        float age() { float a = uAge - aStart.w * uOver; return uLoop > 0.0 ? mod(a, uLoop) : a; }
        mat3 tumble(float a) {
          float x = a * (2.0 + 5.0 * aKick.w) + aStart.w * 40.0, y = a * (1.5 + 4.0 * aStart.w) + aKick.w * 30.0;
          float cx = cos(x), sx = sin(x), cy = cos(y), sy = sin(y);
          return mat3(cy, sx * sy, -cx * sy, 0.0, cx, sx, sy, -sx * cy, cx * cy);
        }`,
      )
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nobjectNormal = tumble(max(age(), 0.0)) * objectNormal;')
      .replace(
        '#include <begin_vertex>',
        `float a = age(); float t = max(a, 0.0);
        float slow = (1.0 - exp(-1.9 * t)) / 1.9;
        float life = uLoop > 0.0 ? smoothstep(0.0, 0.12, t / uLoop) * (1.0 - smoothstep(0.8, 1.0, t / uLoop)) : 1.0;
        vec3 middle = aStart.xyz + aKick.xyz * slow;
        middle.y -= uFall * (t - slow);
        middle.xz += vec2(sin(t * 2.3 + aKick.w * 20.0), cos(t * 1.9 + aStart.w * 20.0)) * 0.35 * min(t, 1.0);
        float near = uClear > 0.0 ? smoothstep(uClear * 0.5, uClear, distance((modelMatrix * vec4(middle, 1.0)).xyz, cameraPosition)) : 1.0;
        vec3 transformed = middle + tumble(t) * position * uPiece * (0.6 + 0.8 * aKick.w) * uShow * life * near * step(0.0, a);`,
      );
    if (glowing) shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= 3.0;');
  };
  material.customProgramCacheKey = () => `whitepill-flurry-${glowing}`;
  mesh.material = material;
  mesh.frustumCulled = false;
  return {
    mesh,
    /** `age` is seconds since the first piece was let go. */
    set(age: number, show = 1) {
      uniforms.uAge.value = age;
      uniforms.uShow.value = show;
      mesh.visible = show > 0.001 && age > 0;
    },
  };
}
