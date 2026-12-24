import * as THREE from 'three';
import { SANS } from '../../../fonts';
import { PALETTE } from '../act';
import { painted, patch } from '../stage/kit';

/** A white pill lying on its side with words pressed into its face. Its length runs along x and the words face +z. */
export function titlePill(text: string, radius: number, length: number) {
  const straight = length - radius * 2;
  // Red is the depth of the press, blurred so its walls slope. Green is a wide blur, for the shade that pools round the letters.
  const [width, height] = [4096, 1024];
  const press = painted(
    width,
    height,
    (c) => {
      const write = (color: string, blur: number) => {
        c.globalCompositeOperation = 'lighter';
        c.filter = `blur(${blur}px)`;
        c.fillStyle = color;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        let size = 900;
        do c.font = `800 ${(size -= 10)}px ${SANS}`;
        while (c.measureText(text).width > width * 0.93);
        c.fillText(text, width / 2, height * 0.53);
      };
      c.fillStyle = '#000';
      c.fillRect(0, 0, width, height);
      write('#f00', 5);
      write('#0f0', 26);
    },
    false,
  );
  press.wrapS = press.wrapT = THREE.ClampToEdgeWrapping;
  const span = straight * 1.16;
  const material = patch(
    new THREE.MeshPhysicalMaterial({ color: PALETTE.white, roughness: 0.34, clearcoat: 0.7, clearcoatRoughness: 0.18, envMapIntensity: 0.45, emissive: '#dfe6ff', emissiveIntensity: 0.3, fog: false }),
    'title-pill',
    { press: { value: press }, pressSize: { value: new THREE.Vector2(span, (span * height) / width) }, pillRadius: { value: radius } },
    {
      head: 'varying vec3 vPill, vAlong;',
      vertex: { begin_vertex: 'vPill = position;\nvAlong = normalize(normalMatrix * vec3(1.0, 0.0, 0.0));' },
      fragmentHead: /* glsl */ `
varying vec3 vPill, vAlong;
uniform sampler2D press; uniform vec2 pressSize; uniform float pillRadius;
vec2 pressAt() { return vec2(vPill.x, atan(vPill.y, vPill.z) * pillRadius) / pressSize + 0.5; }`,
      fragment: {
        color_fragment: /* glsl */ `
vec2 pressUv = pressAt();
vec2 pressed = texture2D(press, pressUv).rg;
// The wall nearest the light throws its shade down into the letter.
float overhang = texture2D(press, pressUv + vec2(-0.0035, 0.013)).r;
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.43, 0.022, 0.002), smoothstep(0.25, 0.75, pressed.r));
diffuseColor.rgb *= mix(vec3(1.0), vec3(0.42, 0.25, 0.32), clamp(pressed.r - overhang, 0.0, 1.0));
diffuseColor.rgb *= 1.0 - 0.16 * pressed.g * (1.0 - pressed.r);`,
        roughnessmap_fragment: 'roughnessFactor = mix(roughnessFactor, 0.95, pressed.r);',
        lights_physical_fragment: 'material.clearcoat *= 1.0 - pressed.r;\nmaterial.specularColor *= 1.0 - pressed.r;',
        emissivemap_fragment: 'totalEmissiveRadiance *= 1.0 - pressed.r;',
        normal_fragment_maps: /* glsl */ `
{
  vec2 uvP = pressAt(), e = vec2(1.5 / 4096.0, 1.5 / 1024.0);
  float dx = texture2D(press, uvP + vec2(e.x, 0.0)).r - texture2D(press, uvP - vec2(e.x, 0.0)).r;
  float dy = texture2D(press, uvP + vec2(0.0, e.y)).r - texture2D(press, uvP - vec2(0.0, e.y)).r;
  vec3 along = normalize(vAlong - normal * dot(vAlong, normal));
  normal = normalize(normal + (along * dx + cross(normal, along) * dy) * 1.9);
}`,
      },
    },
  );
  const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(radius, straight, 40, 128, 1).rotateZ(Math.PI / 2), material);
  return { mesh, material, press };
}
