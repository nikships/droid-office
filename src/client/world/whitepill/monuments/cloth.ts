import * as THREE from 'three';
import { splice, type Quarry } from './materials';

/** Hanging and flying cloth, posed in its vertex shader. `out` is 0 furled and 1 full. */
export function cloth(quarry: Quarry, width: number, height: number, style: 'banner' | 'flag', look: { map?: THREE.Texture; checks?: boolean; dark?: string }) {
  const uniforms = { uOut: { value: 0 }, uClock: { value: 0 }, uSize: { value: new THREE.Vector2(width, height) }, uDark: { value: new THREE.Color(look.dark ?? '#140d14') } };
  const geometry = new THREE.PlaneGeometry(width, height, 48, 20);
  // Banners hang from their top edge, flags fly from their left one.
  geometry.translate(style === 'flag' ? width / 2 : 0, -height / 2, 0);
  const material = quarry.keep(new THREE.MeshStandardMaterial({ map: look.map ?? null, roughness: 0.78, side: THREE.DoubleSide, envMap: quarry.sky, envMapIntensity: 0.25 }));
  const banner = /* glsl */ `
    float hang = -p.y / uSize.y;
    float shown = max(uOut, 0.02);
    p.y *= shown;
    float loose = smoothstep(0.0, 1.0, hang) * uOut;
    p.z += (sin(p.x * 0.55 + uClock * 2.1) * 0.22 + sin(p.x * 1.3 - uClock * 3.0 + hang * 2.0) * 0.09) * loose;
    // What has not dropped yet stays rolled on its batten.
    p.z += sin(hang * 6.2832 * 2.0) * 0.35 * (1.0 - shown);`;
  const flag = /* glsl */ `
    float away = p.x / uSize.x;
    float fly = uOut;
    float wave = sin(away * 7.5 - uClock * 6.5 + p.y * 0.35) * 0.7 + sin(away * 13.0 - uClock * 9.0) * 0.22;
    p.z = wave * away * mix(0.18, 0.85, fly) * uSize.x * 0.16;
    p.x *= mix(0.16, 0.95, fly);
    p.y -= away * uSize.x * mix(0.95, 0.10, fly) * mix(1.0, 0.6, away);
    p.y += sin(away * 5.0 - uClock * 5.0) * 0.25 * away * fly;`;
  splice(material, `cloth-${style}-${look.map ? 'map' : 'plain'}`, uniforms, {
    vertexHead: `uniform float uOut, uClock; uniform vec2 uSize; varying vec2 vCloth;
      vec3 drape(vec3 p) { ${style === 'flag' ? flag : banner} return p; }`,
    normal: `vec3 e = drape(position + vec3(0.05, 0.0, 0.0)) - drape(position - vec3(0.05, 0.0, 0.0));
      vec3 f = drape(position + vec3(0.0, 0.05, 0.0)) - drape(position - vec3(0.0, 0.05, 0.0));
      objectNormal = normalize(cross(e, f) + vec3(0.0, 0.0, 1e-5)); vCloth = uv;`,
    vertex: 'transformed = drape(position);',
    head: 'uniform float uOut; uniform vec3 uDark; uniform vec2 uSize; varying vec2 vCloth;',
    color: look.checks
      ? `vec2 sq = floor(vCloth * vec2(uSize.x / uSize.y * 5.0, 5.0)); float odd = mod(sq.x + sq.y, 2.0);
         diffuseColor.rgb = mix(uDark, mix(vec3(0.02, 0.016, 0.022), vec3(0.96, 0.92, 0.82), odd), smoothstep(0.1, 0.6, uOut));`
      : '#include <color_fragment>',
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return {
    mesh,
    set(out: number, clock: number) {
      uniforms.uOut.value = out;
      uniforms.uClock.value = clock;
    },
  };
}
