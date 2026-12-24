import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Moulded plastic, for people who stand on it: the fine tooth the mould leaves, and the dust since anybody last wiped it. */
export function moulded<M extends THREE.MeshPhysicalMaterial>(material: M, grain: THREE.Texture): M {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.grain = { value: grain };
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vAt;\nvarying vec3 vUp;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvAt = position;\nvUp = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vAt;\nvarying vec3 vUp;\nuniform sampler2D grain;\nfloat dust;')
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        vec3 way = abs(vUp);
        vec2 p = way.y > max(way.x, way.z) ? vAt.xz : way.x > way.z ? vAt.zy : vAt.xy;
        float tooth = texture2D(grain, p * 6.5).r;
        vec4 lies = texture2D(grain, p * 0.21);
        dust = smoothstep(0.35, 1.0, vUp.y) * (0.25 * smoothstep(0.3, 0.7, lies.g) + 0.75 * smoothstep(0.60, 0.70, texture2D(grain, p * 1.9).b) * smoothstep(0.42, 0.6, lies.r));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.50, 0.47, 0.42), dust * 0.55);`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(roughness + 0.16 * tooth + 0.5 * dust, 0.0, 1.0);')
      .replace('#include <clearcoat_normal_fragment_begin>', 'vec3 clearcoatNormal = normalize(nonPerturbedNormal + vec3(dFdx(tooth), dFdy(tooth), 0.0) * -0.10);')
      .replace('#include <normal_fragment_maps>', 'normal = normalize(normal + vec3(dFdx(tooth), dFdy(tooth), 0.0) * -0.35);');
  };
  material.customProgramCacheKey = () => 'bliss-moulded';
  return material;
}

/** Slots in the back of a warm machine, laid on its skin, with the light of the tube down inside them. */
function slots(middles: readonly (readonly [x: number, z: number])[], [wide, long]: readonly [number, number], skin: (x: number, z: number) => number) {
  const uniforms = { uGlow: { value: 1 } };
  const one = middles.map(([x, z], n) => {
    const slot = new THREE.PlaneGeometry(wide, long, 1, 8).rotateX(-Math.PI / 2).translate(x, 0, z);
    const at = slot.getAttribute('position');
    for (let i = 0; i < at.count; i++) at.setY(i, skin(at.getX(i), at.getZ(i)) + 0.006);
    slot.setAttribute('aSlot', new THREE.BufferAttribute(new Float32Array(at.count).fill(n), 1));
    return slot;
  });
  const mesh = new THREE.Mesh(
    mergeGeometries(one),
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      vertexShader: /* glsl */ `
      attribute float aSlot;
      varying vec2 vP; varying vec3 vE; varying float vN;
      void main() {
        vP = uv * 2.0 - 1.0; vN = aSlot;
        vec4 at = modelMatrix * vec4(position, 1.0);
        vE = at.xyz - cameraPosition;
        gl_Position = projectionMatrix * viewMatrix * at;
      }`,
      fragmentShader: /* glsl */ `
      varying vec2 vP; varying vec3 vE; varying float vN; uniform float uGlow;
      const vec2 HALF = vec2(${(wide / 2).toFixed(3)}, ${(long / 2).toFixed(3)});
      float shape(vec2 p) { vec2 q = abs(p) - HALF + HALF.x; return length(max(q, 0.0)) - HALF.x; }
      void main() {
        vec2 p = vP * HALF;
        float d = shape(p), w = fwidth(d);
        if (d > w) discard;
        // Where the look goes in, and how far it gets before it meets the side.
        vec3 e = normalize(vE);
        vec2 deep = p + e.xz / max(0.15, -e.y) * 0.16;
        float side = smoothstep(-0.01, 0.03, shape(deep));
        vec3 tube = vec3(0.36, 0.86, 1.0) * exp(-3.0 * dot(vP * vec2(0.3, 0.8), vP * vec2(0.3, 0.8))) * (1.1 + 0.3 * sin(vN * 2.3));
        vec3 c = mix(tube * 1.5, vec3(0.03, 0.07, 0.13) + tube * 0.22, side) * uGlow + vec3(0.004, 0.008, 0.02);
        c += vec3(0.35, 0.5, 0.8) * smoothstep(-0.022, 0.0, d) * (0.3 + 0.2 * uGlow);
        gl_FragColor = vec4(c, smoothstep(w, 0.0, d));
      }`,
    }),
  );
  for (const part of one) part.dispose();
  return { mesh, glow: uniforms.uGlow };
}

function label() {
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 384;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#f3ead2';
  g.beginPath();
  g.roundRect(6, 6, 756, 372, 34);
  g.fill();
  g.strokeStyle = g.fillStyle = '#23408f';
  g.lineWidth = 8;
  g.beginPath();
  g.roundRect(26, 26, 716, 332, 22);
  g.stroke();
  // Somebody sitting, crossed out.
  g.lineCap = 'round';
  g.lineWidth = 20;
  g.beginPath();
  g.arc(172, 118, 24, 0, Math.PI * 2);
  g.fill();
  g.beginPath();
  g.moveTo(168, 164);
  g.lineTo(166, 226);
  g.lineTo(222, 228);
  g.lineTo(224, 284);
  g.moveTo(168, 178);
  g.lineTo(212, 200);
  g.stroke();
  g.strokeStyle = '#d2362f';
  g.lineWidth = 16;
  g.beginPath();
  g.arc(188, 192, 122, 0, Math.PI * 2);
  g.moveTo(102, 106);
  g.lineTo(274, 278);
  g.stroke();
  g.fillStyle = '#23408f';
  g.font = '700 54px "Trebuchet MS", "Helvetica Neue", Arial, sans-serif';
  g.fillText('Please do not', 344, 130);
  g.fillText('sit on the', 344, 194);
  g.fillText('monitor.', 344, 258);
  g.font = '500 27px "Trebuchet MS", "Helvetica Neue", Arial, sans-serif';
  g.fillText('It is old, and it was here first.', 344, 314);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** What is on top of the monitor for anybody who gets up there. `skin` is its height, all in its own metres. */
export function buildLid(skin: (x: number, z: number) => number) {
  const group = new THREE.Group();
  const middles = [-1.25, -1.95].flatMap((z) => Array.from({ length: 19 }, (_, i) => [(i - 9) * 0.2, z] as const));
  const { mesh, glow } = slots(middles, [0.095, 0.56], skin);
  group.add(mesh);
  const sticker = new THREE.Mesh(
    new THREE.PlaneGeometry(1.16, 0.58).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ map: label(), roughness: 0.55, transparent: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, envMapIntensity: 0.5 }),
  );
  sticker.position.set(1.05, skin(1.05, -0.28) + 0.006, -0.28);
  sticker.rotation.y = 0.07;
  sticker.receiveShadow = true;
  group.add(sticker);
  return {
    group,
    /** The tube, by day and at night. */
    glow(power: number) {
      glow.value = power;
    },
  };
}
